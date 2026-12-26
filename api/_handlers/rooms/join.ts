import type { VercelRequest, VercelResponse } from '@vercel/node';
import { z } from 'zod';
import crypto from 'node:crypto';
import { getSupabaseAdmin } from '../../_lib/supabaseAdmin.js';
import { generateGuestToken, hashToken, setGuestTokenCookie } from '../../_lib/auth.js';
import { ensureRequestId, handleError, ok, requireMethod, notFound, conflict } from '../../_lib/http.js';
import { readJsonBody } from '../../_lib/request.js';
import { MAX_DISPLAY_NAME_LENGTH } from '../../../shared/constants.js';
import { logger } from '../../_lib/logger.js';
import { rateLimitOrThrow, getClientIp } from '../../_lib/rateLimit.js';

const schema = z.object({
  roomCode: z.string().trim().length(6),
  displayName: z.string().trim().min(1).max(MAX_DISPLAY_NAME_LENGTH).optional(),
});

export default async function handler(req: VercelRequest, res: VercelResponse): Promise<void> {
  ensureRequestId(req, res);
  try {
    requireMethod(req, ['POST']);
    await rateLimitOrThrow({ key: `join:${getClientIp(req)}`, limit: 30, windowMs: 60_000 });
    const body = await readJsonBody<unknown>(req);
    const input = schema.parse(body);
    const roomCode = input.roomCode.trim().toUpperCase();
    const displayName = input.displayName?.trim() || 'Player 2';

    const supabase = getSupabaseAdmin();
    const { data: room, error: roomError } = await supabase
      .from('rooms')
      .select('id, room_code, status, mode, created_at')
      .eq('room_code', roomCode)
      .maybeSingle();
    if (roomError) throw roomError;
    if (!room) throw notFound('Room not found');

    if ((room as { mode?: string }).mode === 'same_device') {
      throw conflict('room_not_joinable', 'This is a same-device room. Open it on the original device.');
    }

    if (room.status !== 'waiting') {
      throw conflict('room_not_joinable', 'This room is not accepting new players.');
    }

    const { data: existingPlayers, error: playersError } = await supabase
      .from('room_players')
      .select('id, player_number')
      .eq('room_id', room.id)
      .order('player_number', { ascending: true });
    if (playersError) throw playersError;

    if ((existingPlayers ?? []).length >= 2) {
      throw conflict('room_full', 'This room already has two players.');
    }

    const hasPlayer2 = (existingPlayers ?? []).some((p: { player_number: number }) => p.player_number === 2);
    if (hasPlayer2) {
      throw conflict('room_full', 'This room already has two players.');
    }

    const playerId = crypto.randomUUID();
    const guestToken = generateGuestToken();
    const guestTokenHash = hashToken(guestToken);

    const { error: insertError } = await supabase.from('room_players').insert({
      id: playerId,
      room_id: room.id,
      player_number: 2,
      display_name: displayName,
      guest_token_hash: guestTokenHash,
      is_creator: false,
      connection_status: 'connected',
    });

    if (insertError) {
      if (insertError.code === '23505') {
        throw conflict('room_full', 'This room already has two players.');
      }
      throw insertError;
    }

    const createdAtMs = new Date(room.created_at).getTime();
    logger.info('room.joined', {
      mode: room.mode,
      createdToJoinSeconds: Number.isFinite(createdAtMs) ? Math.max(0, Math.round((Date.now() - createdAtMs) / 1000)) : null,
    });
    setGuestTokenCookie(res, playerId, guestToken);
    ok(res, {
      roomCode: room.room_code,
      roomId: room.id,
      playerId,
      playerNumber: 2 as const,
    });
  } catch (err) {
    handleError(res, err);
  }
}
