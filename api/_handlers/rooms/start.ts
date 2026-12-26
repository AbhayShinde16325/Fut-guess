import type { VercelRequest, VercelResponse } from '@vercel/node';
import { z } from 'zod';
import crypto from 'node:crypto';
import { authenticatePlayer, assertCreator, getGuestTokenFromCookie } from '../../_lib/auth.js';
import { getSupabaseAdmin } from '../../_lib/supabaseAdmin.js';
import { createTurnForMatch, endMatchAsTechnicalFailure, createMatchShell } from '../../_lib/game.js';
import { ensureRequestId, handleError, ok, requireMethod, conflict } from '../../_lib/http.js';
import { readJsonBody } from '../../_lib/request.js';
import { logger } from '../../_lib/logger.js';
import { rateLimitOrThrow, getClientIp } from '../../_lib/rateLimit.js';
import { getPublicRoomState } from '../../_lib/state.js';

const schema = z.object({
  roomCode: z.string().trim().length(6),
  playerId: z.string().uuid(),
});

export default async function handler(req: VercelRequest, res: VercelResponse): Promise<void> {
  ensureRequestId(req, res);
  try {
    requireMethod(req, ['POST']);
    const input = schema.parse(await readJsonBody<unknown>(req));
    await rateLimitOrThrow({ key: `start-ip:${getClientIp(req)}`, limit: 60, windowMs: 60_000 });
    const auth = await authenticatePlayer({ ...input, guestToken: getGuestTokenFromCookie(req, input.playerId) });
    await rateLimitOrThrow({ key: `start-player:${auth.player.id}`, limit: 10, windowMs: 60_000 });
    assertCreator(auth);

    const supabase = getSupabaseAdmin();
    const { data: players, error: playersError } = await supabase
      .from('room_players')
      .select('id')
      .eq('room_id', auth.room.id)
      .order('player_number', { ascending: true });
    if (playersError) throw playersError;
    if (!players || players.length !== 2) {
      throw conflict('room_not_ready', 'Two players must be in the room before starting.');
    }

    const firstPlayer = players[Math.floor(Math.random() * players.length)]!;
    const matchId = crypto.randomUUID();

    try {
      await createMatchShell({
        roomId: auth.room.id,
        matchId,
        categoryId: auth.room.category_id,
        firstPlayerId: firstPlayer.id,
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : '';
      if (msg.includes('room_not_waiting')) throw conflict('room_not_waiting', 'This room has already started or is closed.');
      if (msg.includes('match_already_active')) throw conflict('match_already_active', 'A match is already active.');
      if (msg.includes('room_not_ready')) throw conflict('room_not_ready', 'Two players must be in the room before starting.');
      throw err;
    }

    try {
      await createTurnForMatch({
        matchId,
        roomId: auth.room.id,
        categoryId: auth.room.category_id,
        currentPlayerId: firstPlayer.id,
        turnNumber: 1,
        roundCount: 0,
      });
    } catch (err) {
      await endMatchAsTechnicalFailure(matchId, err instanceof Error ? err.message : 'turn_selection_failed');
      throw err;
    }

    logger.info('match.started', { categoryId: auth.room.category_id });
    let state;
    try {
      state = await getPublicRoomState(input.roomCode, input.playerId);
    } catch (error) {
      logger.warn('match.started_state_fetch_failed', { categoryId: auth.room.category_id }, error);
    }
    ok(res, { matchId, ...(state ? { state } : {}) });
  } catch (err) {
    handleError(res, err);
  }
}
