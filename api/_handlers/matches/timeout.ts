import type { VercelRequest, VercelResponse } from '@vercel/node';
import { z } from 'zod';
import { authenticatePlayer, getGuestTokenFromCookie } from '../../_lib/auth.js';
import { getSupabaseAdmin } from '../../_lib/supabaseAdmin.js';
import { ensureRequestId, handleError, ok, requireMethod, badRequest } from '../../_lib/http.js';
import { readJsonBody } from '../../_lib/request.js';
import { logger } from '../../_lib/logger.js';
import { rateLimitOrThrow, getClientIp } from '../../_lib/rateLimit.js';
import { getPublicRoomState } from '../../_lib/state.js';

const schema = z.object({
  roomCode: z.string().trim().length(6),
  playerId: z.string().uuid(),
  matchId: z.string().uuid(),
  turnNumber: z.number().int().positive(),
});

export default async function handler(req: VercelRequest, res: VercelResponse): Promise<void> {
  ensureRequestId(req, res);
  try {
    requireMethod(req, ['POST']);
    const input = schema.parse(await readJsonBody<unknown>(req));
    await rateLimitOrThrow({ key: `timeout-ip:${getClientIp(req)}`, limit: 120, windowMs: 60_000 });
    const auth = await authenticatePlayer({ ...input, guestToken: getGuestTokenFromCookie(req, input.playerId) });
    await rateLimitOrThrow({ key: `timeout-player:${auth.player.id}`, limit: 30, windowMs: 60_000 });
    const supabase = getSupabaseAdmin();

    const { data, error } = await supabase.rpc('claim_timeout_atomic', {
      p_room_id: auth.room.id,
      p_match_id: input.matchId,
      p_turn_number: input.turnNumber,
    });
    if (error) {
      if (error.code === 'P0001' && error.message === 'match_not_found') throw badRequest('match_not_found', 'Match not found');
      throw error;
    }

    const row = Array.isArray(data) ? data[0] : data;
    if (row?.applied) {
      logger.info('match.timeout', { turnNumber: input.turnNumber, applied: Boolean(row?.applied) });
    }

    try {
      const state = await getPublicRoomState(input.roomCode, input.playerId);
      ok(res, { ok: true, matchStatus: row?.match_status ?? 'active', alreadyResolved: !row?.applied, state });
    } catch (stateError) {
      logger.warn('match.timeout_state_fetch_failed', {}, stateError);
      ok(res, { ok: true, matchStatus: row?.match_status ?? 'active', alreadyResolved: !row?.applied });
    }
  } catch (err) {
    handleError(res, err);
  }
}
