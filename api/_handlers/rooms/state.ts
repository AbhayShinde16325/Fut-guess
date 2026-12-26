import type { VercelRequest, VercelResponse } from '@vercel/node';
import { z } from 'zod';
import { authenticatePlayer, getGuestTokenFromCookie } from '../../_lib/auth.js';
import { getPublicRoomState } from '../../_lib/state.js';
import { readJsonBody } from '../../_lib/request.js';
import { ensureRequestId, handleError, ok, requireMethod } from '../../_lib/http.js';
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
    await rateLimitOrThrow({ key: `state-ip:${getClientIp(req)}`, limit: 180, windowMs: 60_000 });
    const auth = await authenticatePlayer({
      roomCode: input.roomCode,
      playerId: input.playerId,
      guestToken: getGuestTokenFromCookie(req, input.playerId),
    });
    await rateLimitOrThrow({ key: `state-player:${auth.player.id}`, limit: 90, windowMs: 60_000 });

    const state = await getPublicRoomState(input.roomCode, input.playerId);
    ok(res, state);
  } catch (err) {
    handleError(res, err);
  }
}
