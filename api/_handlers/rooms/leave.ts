import type { VercelRequest, VercelResponse } from '@vercel/node';
import { z } from 'zod';
import { authenticatePlayer, getGuestTokenFromCookie, clearGuestTokenCookie } from '../../_lib/auth.js';
import { getSupabaseAdmin } from '../../_lib/supabaseAdmin.js';
import { ensureRequestId, handleError, ok, requireMethod } from '../../_lib/http.js';
import { readJsonBody } from '../../_lib/request.js';
import { logger } from '../../_lib/logger.js';
import { rateLimitOrThrow, getClientIp } from '../../_lib/rateLimit.js';

const schema = z.object({
  roomCode: z.string().trim().length(6),
  playerId: z.string().uuid(),
});

export default async function handler(req: VercelRequest, res: VercelResponse): Promise<void> {
  ensureRequestId(req, res);
  try {
    requireMethod(req, ['POST']);
    const input = schema.parse(await readJsonBody<unknown>(req));
    await rateLimitOrThrow({ key: `leave-ip:${getClientIp(req)}`, limit: 60, windowMs: 60_000 });
    const auth = await authenticatePlayer({ ...input, guestToken: getGuestTokenFromCookie(req, input.playerId) });
    await rateLimitOrThrow({ key: `leave-player:${auth.player.id}`, limit: 20, windowMs: 60_000 });
    const supabase = getSupabaseAdmin();

    const { error } = await supabase.rpc('leave_room_atomic', {
      p_room_id: auth.room.id,
      p_player_id: auth.player.id,
    });
    if (error) throw error;
    clearGuestTokenCookie(res, input.playerId);

    logger.info('room.left');
    ok(res, { ok: true });
  } catch (err) {
    handleError(res, err);
  }
}
