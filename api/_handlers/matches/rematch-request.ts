import type { VercelRequest, VercelResponse } from '@vercel/node';
import { z } from 'zod';
import { authenticatePlayer, getGuestTokenFromCookie } from '../../_lib/auth.js';
import { getSupabaseAdmin } from '../../_lib/supabaseAdmin.js';
import { ensureRequestId, handleError, ok, requireMethod, badRequest, conflict } from '../../_lib/http.js';
import { readJsonBody } from '../../_lib/request.js';
import { getCategory } from '../../../shared/categories.js';
import { logger } from '../../_lib/logger.js';
import { rateLimitOrThrow, getClientIp } from '../../_lib/rateLimit.js';

const schema = z.object({
  roomCode: z.string().trim().length(6),
  playerId: z.string().uuid(),
  matchId: z.string().uuid(),
  categoryId: z.string().min(1),
});

export default async function handler(req: VercelRequest, res: VercelResponse): Promise<void> {
  ensureRequestId(req, res);
  try {
    requireMethod(req, ['POST']);
    const input = schema.parse(await readJsonBody<unknown>(req));
    await rateLimitOrThrow({ key: `rematch-request-ip:${getClientIp(req)}`, limit: 60, windowMs: 60_000 });
    const auth = await authenticatePlayer({ ...input, guestToken: getGuestTokenFromCookie(req, input.playerId) });
    await rateLimitOrThrow({ key: `rematch-request-player:${auth.player.id}`, limit: 20, windowMs: 60_000 });
    const supabase = getSupabaseAdmin();

    if (!getCategory(input.categoryId)) {
      throw badRequest('invalid_category', 'Invalid category');
    }

    const { error } = await supabase.rpc('request_rematch_atomic', {
      p_room_id: auth.room.id,
      p_match_id: input.matchId,
      p_player_id: auth.player.id,
      p_category_id: input.categoryId,
    });
    if (error) {
      if (error.code === 'P0001' && error.message === 'match_not_found') throw badRequest('match_not_found', 'Match not found');
      if (error.code === 'P0001' && error.message === 'match_still_active') throw conflict('match_still_active', 'Cannot request rematch while match is active.');
      throw error;
    }

    logger.info('match.rematch_requested', { categoryId: input.categoryId });
    ok(res, { ok: true });
  } catch (err) {
    handleError(res, err);
  }
}
