import type { VercelRequest, VercelResponse } from '@vercel/node';
import { z } from 'zod';
import crypto from 'node:crypto';
import { authenticatePlayer, getGuestTokenFromCookie } from '../../_lib/auth.js';
import { getSupabaseAdmin } from '../../_lib/supabaseAdmin.js';
import { createTurnForMatch, endMatchAsTechnicalFailure, createMatchShell } from '../../_lib/game.js';
import { ensureRequestId, handleError, ok, requireMethod, badRequest, conflict } from '../../_lib/http.js';
import { readJsonBody } from '../../_lib/request.js';
import { getCategory } from '../../../shared/categories.js';
import { logger } from '../../_lib/logger.js';
import { rateLimitOrThrow, getClientIp } from '../../_lib/rateLimit.js';

const schema = z.object({
  roomCode: z.string().trim().length(6),
  playerId: z.string().uuid(),
  matchId: z.string().uuid(),
});

export default async function handler(req: VercelRequest, res: VercelResponse): Promise<void> {
  ensureRequestId(req, res);
  try {
    requireMethod(req, ['POST']);
    const input = schema.parse(await readJsonBody<unknown>(req));
    await rateLimitOrThrow({ key: `rematch-accept-ip:${getClientIp(req)}`, limit: 60, windowMs: 60_000 });
    const auth = await authenticatePlayer({ ...input, guestToken: getGuestTokenFromCookie(req, input.playerId) });
    await rateLimitOrThrow({ key: `rematch-accept-player:${auth.player.id}`, limit: 20, windowMs: 60_000 });
    const supabase = getSupabaseAdmin();

    const { data: players, error: playersError } = await supabase
      .from('room_players')
      .select('id')
      .eq('room_id', auth.room.id)
      .order('player_number', { ascending: true });
    if (playersError) throw playersError;
    if (!players || players.length !== 2) {
      throw conflict('room_not_ready', 'Both players must be present for a rematch.');
    }

    const { data, error } = await supabase.rpc('accept_rematch_atomic', {
      p_room_id: auth.room.id,
      p_match_id: input.matchId,
      p_player_id: auth.player.id,
    });
    if (error) {
      const msg = String(error.message ?? '');
      if (msg.includes('no_pending_rematch')) throw badRequest('no_pending_rematch', 'No pending rematch request found.');
      if (msg.includes('cannot_accept_own_request')) throw conflict('cannot_accept_own_request', 'Waiting for the other player to accept the rematch.');
      if (msg.includes('match_already_active')) throw conflict('match_already_active', 'A match is already active.');
      throw error;
    }

    const row = Array.isArray(data) ? data[0] : data;
    const categoryId = String(row?.category_id ?? auth.room.category_id);
    if (!getCategory(categoryId)) throw badRequest('invalid_category', 'Invalid category');

    const firstPlayer = players[Math.floor(Math.random() * players.length)]!;
    const matchId = crypto.randomUUID();

    await createMatchShell({
      roomId: auth.room.id,
      matchId,
      categoryId,
      firstPlayerId: firstPlayer.id,
    });

    try {
      await createTurnForMatch({
        matchId,
        roomId: auth.room.id,
        categoryId,
        currentPlayerId: firstPlayer.id,
        turnNumber: 1,
        roundCount: 0,
      });
    } catch (err) {
      await endMatchAsTechnicalFailure(matchId, err instanceof Error ? err.message : 'turn_selection_failed');
      throw err;
    }

    logger.info('match.rematch_accepted', { categoryId });
    ok(res, { ok: true, matchId });
  } catch (err) {
    handleError(res, err);
  }
}
