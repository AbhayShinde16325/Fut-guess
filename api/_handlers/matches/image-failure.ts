import type { VercelRequest, VercelResponse } from '@vercel/node';
import { z } from 'zod';
import { authenticatePlayer, getGuestTokenFromCookie } from '../../_lib/auth.js';
import { endMatchAsTechnicalFailure, getMatchById, getRoomPlayers } from '../../_lib/game.js';
import { ensureRequestId, handleError, HttpError, ok, requireMethod } from '../../_lib/http.js';
import { readJsonBody } from '../../_lib/request.js';
import { rateLimitOrThrow, getClientIp } from '../../_lib/rateLimit.js';
import { logger } from '../../_lib/logger.js';

const bodySchema = z.object({
  roomCode: z.string().trim().length(6),
  playerId: z.string().uuid(),
  matchId: z.string().uuid(),
  turnNumber: z.number().int().positive(),
});

export default async function handler(req: VercelRequest, res: VercelResponse): Promise<void> {
  ensureRequestId(req, res);
  try {
    requireMethod(req, ['POST']);
    const body = bodySchema.parse(await readJsonBody<unknown>(req));
    await rateLimitOrThrow({ key: `image-failure-ip:${getClientIp(req)}`, limit: 30, windowMs: 60_000 });
    const auth = await authenticatePlayer({ ...body, guestToken: getGuestTokenFromCookie(req, body.playerId) });
    await rateLimitOrThrow({ key: `image-failure-player:${auth.player.id}`, limit: 4, windowMs: 60_000 });
    const match = await getMatchById(body.matchId);
    if (!match || match.room_id !== auth.room.id) throw new HttpError(404, 'match_not_found', 'Match not found');
    if (match.status !== 'active' || match.turn_number !== body.turnNumber) {
      throw new HttpError(409, 'turn_changed', 'This turn has already changed. Refresh the room.');
    }
    if (match.current_player_id !== auth.player.id) throw new HttpError(403, 'not_your_turn', 'Only the active player can report this image problem.');
    const players = await getRoomPlayers(auth.room.id);
    if (!players.some((player) => player.id === auth.player.id)) throw new HttpError(403, 'not_in_room', 'You are not a player in this room');
    logger.warn('game.client_image_unavailable', { categoryId: match.category_id, turnNumber: match.turn_number });
    await endMatchAsTechnicalFailure(match.id, 'image_unavailable_client');
    ok(res, { ok: true });
  } catch (error) {
    handleError(res, error);
  }
}
