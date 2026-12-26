import type { VercelRequest, VercelResponse } from '@vercel/node';
import { z } from 'zod';
import { authenticatePlayer, getGuestTokenFromCookie } from '../../_lib/auth.js';
import { getSupabaseAdmin } from '../../_lib/supabaseAdmin.js';
import { isAnswerCorrect } from '../../_lib/answers.js';
import { createTurnForMatch, endMatchAsTechnicalFailure, getRoomPlayers, getOpponentId } from '../../_lib/game.js';
import { ensureRequestId, handleError, ok, requireMethod, conflict, badRequest } from '../../_lib/http.js';
import { readJsonBody } from '../../_lib/request.js';
import { MAX_ANSWER_LENGTH } from '../../../shared/constants.js';
import { logger } from '../../_lib/logger.js';
import { rateLimitOrThrow, getClientIp } from '../../_lib/rateLimit.js';
import { getPublicRoomState } from '../../_lib/state.js';

async function respondWithState(
  res: VercelResponse,
  roomCode: string,
  playerId: string,
  body: Record<string, unknown>,
): Promise<void> {
  try {
    const state = await getPublicRoomState(roomCode, playerId);
    ok(res, { ...body, state });
  } catch (error) {
    logger.warn('match.submit_state_fetch_failed', {}, error);
    ok(res, body);
  }
}

const schema = z.object({
  roomCode: z.string().trim().length(6),
  playerId: z.string().uuid(),
  matchId: z.string().uuid(),
  turnNumber: z.number().int().positive(),
  answer: z.string().trim().min(1).max(MAX_ANSWER_LENGTH),
});

export default async function handler(req: VercelRequest, res: VercelResponse): Promise<void> {
  ensureRequestId(req, res);
  try {
    requireMethod(req, ['POST']);
    const input = schema.parse(await readJsonBody<unknown>(req));
    await rateLimitOrThrow({ key: `submit-ip:${getClientIp(req)}`, limit: 120, windowMs: 60_000 });
    const auth = await authenticatePlayer({ ...input, guestToken: getGuestTokenFromCookie(req, input.playerId) });
    await rateLimitOrThrow({ key: `submit-player:${auth.player.id}`, limit: 20, windowMs: 60_000 });
    const supabase = getSupabaseAdmin();

    const { data: match, error: matchError } = await supabase
      .from('matches')
      .select('*')
      .eq('id', input.matchId)
      .eq('room_id', auth.room.id)
      .maybeSingle();
    if (matchError) throw matchError;
    if (!match) throw badRequest('match_not_found', 'Match not found');

    if (match.status !== 'active' || match.turn_number !== input.turnNumber) {
      await respondWithState(res, input.roomCode, input.playerId, { result: 'already_resolved', matchStatus: match.status, correctAnswer: match.status !== 'active' ? match.current_display_name : undefined });
      return;
    }
    if (match.current_player_id !== auth.player.id) {
      throw conflict('not_your_turn', 'It is not your turn.');
    }

    const now = new Date();
    const deadline = new Date(match.turn_deadline_at);
    if (now.getTime() > deadline.getTime()) {
      const { data: timeoutData, error: timeoutError } = await supabase.rpc('claim_timeout_atomic', {
        p_room_id: auth.room.id,
        p_match_id: match.id,
        p_turn_number: match.turn_number,
      });
      if (timeoutError) throw timeoutError;
      const row = Array.isArray(timeoutData) ? timeoutData[0] : timeoutData;
      logger.info('match.answer_timeout', { turnNumber: match.turn_number, applied: row?.applied });
      await respondWithState(res, input.roomCode, input.playerId, { result: 'timeout', correctAnswer: row?.correct_answer ?? match.current_display_name, matchStatus: row?.match_status ?? 'completed' });
      return;
    }

    const acceptedAnswers = Array.isArray(match.current_accepted_answers) ? (match.current_accepted_answers as string[]) : [];
    const correct = isAnswerCorrect(input.answer, acceptedAnswers);

    const { data: submitData, error: submitError } = await supabase.rpc('submit_answer_atomic', {
      p_room_id: auth.room.id,
      p_match_id: match.id,
      p_player_id: auth.player.id,
      p_turn_number: input.turnNumber,
      p_answer_text: input.answer,
      p_is_correct: correct,
    });
    if (submitError) {
      if (submitError.code === 'P0001' && submitError.message === 'not_your_turn') throw conflict('not_your_turn', 'It is not your turn.');
      throw submitError;
    }

    const row = Array.isArray(submitData) ? submitData[0] : submitData;
    const result = String(row?.result ?? (correct ? 'correct' : 'incorrect'));

    if (result === 'incorrect') {
      logger.info('match.answer_incorrect', { turnNumber: match.turn_number, roundCount: match.round_count });
      await respondWithState(res, input.roomCode, input.playerId, { result: 'incorrect', correctAnswer: row?.correct_answer ?? match.current_display_name, matchStatus: 'completed' });
      return;
    }

    if (result === 'timeout') {
      // Race: deadline passed at DB moment; use timeout RPC.
      const { data: timeoutData } = await supabase.rpc('claim_timeout_atomic', {
        p_room_id: auth.room.id,
        p_match_id: match.id,
        p_turn_number: match.turn_number,
      });
      const trow = Array.isArray(timeoutData) ? timeoutData[0] : timeoutData;
      await respondWithState(res, input.roomCode, input.playerId, { result: 'timeout', correctAnswer: trow?.correct_answer ?? match.current_display_name, matchStatus: trow?.match_status ?? 'completed' });
      return;
    }

    if (result !== 'correct') {
      await respondWithState(res, input.roomCode, input.playerId, { result, matchStatus: row?.match_status ?? match.status, correctAnswer: row?.correct_answer ?? undefined });
      return;
    }

    // Correct: advance turn (external selection, then atomic commit)
    const players = await getRoomPlayers(auth.room.id);
    const nextPlayerId = getOpponentId(players, auth.player.id);
    const nextTurnNumber = match.turn_number + 1;
    const nextRoundCount = (match.round_count ?? 0) + 1;

    try {
      await createTurnForMatch({
        matchId: match.id,
        roomId: auth.room.id,
        categoryId: match.category_id,
        currentPlayerId: nextPlayerId,
        turnNumber: nextTurnNumber,
        roundCount: nextRoundCount,
      });

      logger.info('match.answer_correct', { turnNumber: match.turn_number, nextTurnNumber, roundCount: nextRoundCount });
      await respondWithState(res, input.roomCode, input.playerId, { result: 'correct', matchStatus: 'active' });
    } catch {
      await endMatchAsTechnicalFailure(match.id, 'next_turn_failed');
      await respondWithState(res, input.roomCode, input.playerId, { result: 'technical_failure', matchStatus: 'technical_failure' });
    }
  } catch (err) {
    handleError(res, err);
  }
}
