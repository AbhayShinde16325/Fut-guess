import type { VercelRequest, VercelResponse } from '@vercel/node';
import { z } from 'zod';
import { authenticatePlayer, getGuestTokenFromCookie } from '../_lib/auth.js';
import { getSupabaseAdmin } from '../_lib/supabaseAdmin.js';
import { ensureRequestId, handleError, ok, requireMethod, badRequest, forbidden } from '../_lib/http.js';
import { readJsonBody } from '../_lib/request.js';
import { cachePlayerImage, getCachedImage, isAllowedImageUrl } from '../_lib/imageCache.js';
import { logger } from '../_lib/logger.js';
import { rateLimitOrThrow, getClientIp } from '../_lib/rateLimit.js';

const schema = z.object({
  roomCode: z.string().trim().length(6),
  playerId: z.string().uuid(),
  matchId: z.string().uuid(),
  turnNumber: z.number().int().positive(),
  providerPlayerId: z.string().min(1).max(50),
  imageUrl: z.string().url(),
});

export default async function handler(req: VercelRequest, res: VercelResponse): Promise<void> {
  ensureRequestId(req, res);
  try {
    requireMethod(req, ['POST']);
    const input = schema.parse(await readJsonBody<unknown>(req));
    await rateLimitOrThrow({ key: `image-cache-ip:${getClientIp(req)}`, limit: 60, windowMs: 60_000 });
    const auth = await authenticatePlayer({
      roomCode: input.roomCode,
      playerId: input.playerId,
      guestToken: getGuestTokenFromCookie(req, input.playerId),
    });
    await rateLimitOrThrow({ key: `image-cache-player:${auth.player.id}`, limit: 30, windowMs: 60_000 });

    if (!isAllowedImageUrl(input.imageUrl)) {
      throw badRequest('invalid_image_url', 'Image URL is not allowed');
    }

    const supabase = getSupabaseAdmin();
    const { data: turn, error: turnError } = await supabase
      .from('match_turns')
      .select('id, match_id, provider_player_id, image_url')
      .eq('match_id', input.matchId)
      .eq('turn_number', input.turnNumber)
      .maybeSingle();
    if (turnError) throw turnError;
    if (!turn) throw badRequest('turn_not_found', 'Turn not found');

    const { data: match, error: matchError } = await supabase
      .from('matches')
      .select('id, room_id')
      .eq('id', input.matchId)
      .maybeSingle();
    if (matchError) throw matchError;
    if (!match || match.room_id !== auth.room.id) {
      throw forbidden('Match does not belong to this room');
    }

    if (String(turn.provider_player_id) !== String(input.providerPlayerId)) {
      throw badRequest('provider_player_mismatch', 'Provider player does not match turn');
    }

    if (turn.image_url !== input.imageUrl) {
      const existing = await getCachedImage(String(input.providerPlayerId));
      if (!existing || existing.imageUrl !== input.imageUrl) {
        throw badRequest('image_url_mismatch', 'Image URL does not match turn');
      }
      ok(res, { ok: true, cached: true, imageUrl: existing.imageUrl, reason: 'already_cached' });
      return;
    }

    const result = await cachePlayerImage({
      providerPlayerId: String(input.providerPlayerId),
      sourceUrl: input.imageUrl,
    });

    logger.info('image_cache.request_result', {
      turnNumber: input.turnNumber,
      cached: result.cached,
      reason: result.reason,
    });

    ok(res, { ok: true, ...result });
  } catch (err) {
    handleError(res, err);
  }
}
