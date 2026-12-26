import type { VercelRequest, VercelResponse } from '@vercel/node';
import { z } from 'zod';
import crypto from 'node:crypto';
import { getSupabaseAdmin } from '../../_lib/supabaseAdmin.js';
import { generateRoomCode, generateGuestToken, hashToken, setGuestTokenCookie } from '../../_lib/auth.js';
import { ensureRequestId, handleError, ok, requireMethod, conflict } from '../../_lib/http.js';
import { readJsonBody } from '../../_lib/request.js';
import { getCategory } from '../../../shared/categories.js';
import { MAX_DISPLAY_NAME_LENGTH } from '../../../shared/constants.js';
import { logger } from '../../_lib/logger.js';
import { rateLimitOrThrow, getClientIp } from '../../_lib/rateLimit.js';
import { createMatchShell, createTurnForMatch, endMatchAsTechnicalFailure } from '../../_lib/game.js';
import { getPublicRoomState } from '../../_lib/state.js';

const schema = z.object({
  categoryId: z.string().min(1),
  displayName: z.string().trim().min(1).max(MAX_DISPLAY_NAME_LENGTH).optional(),
  mode: z.enum(['online', 'same_device']).optional(),
  secondDisplayName: z.string().trim().min(1).max(MAX_DISPLAY_NAME_LENGTH).optional(),
});

export default async function handler(req: VercelRequest, res: VercelResponse): Promise<void> {
  ensureRequestId(req, res);
  try {
    requireMethod(req, ['POST']);
    await rateLimitOrThrow({ key: `create:${getClientIp(req)}`, limit: 20, windowMs: 60_000 });
    const body = await readJsonBody<unknown>(req);
    const input = schema.parse(body);

    const category = getCategory(input.categoryId);
    if (!category) {
      res.status(400).json({ error: 'Invalid category', code: 'invalid_category' });
      return;
    }

    const supabase = getSupabaseAdmin();
    const mode = input.mode ?? 'online';
    const displayName = input.displayName?.trim() || 'Player 1';
    const secondDisplayName = input.secondDisplayName?.trim() || 'Player 2';
    const guestToken = generateGuestToken();
    const guestTokenHash = hashToken(guestToken);

    // Try a few times in case of room code collision.
    for (let attempt = 0; attempt < 5; attempt++) {
      const roomCode = generateRoomCode();
      const roomId = crypto.randomUUID();
      const playerId = crypto.randomUUID();
      const player2Id = crypto.randomUUID();
      const guestToken2 = generateGuestToken();
      const guestToken2Hash = hashToken(guestToken2);

      const { error: roomError } = await supabase.from('rooms').insert({
        id: roomId,
        room_code: roomCode,
        category_id: input.categoryId,
        status: 'waiting',
        mode,
        created_by_player_id: null,
      });

      if (roomError) {
        if (roomError.code === '23505') continue; // unique collision, retry
        throw roomError;
      }

      const playersToInsert = [
        {
          id: playerId,
          room_id: roomId,
          player_number: 1,
          display_name: displayName,
          guest_token_hash: guestTokenHash,
          is_creator: true,
          connection_status: 'connected',
        },
        ...(mode === 'same_device'
          ? [
              {
                id: player2Id,
                room_id: roomId,
                player_number: 2,
                display_name: secondDisplayName,
                guest_token_hash: guestToken2Hash,
                is_creator: false,
                connection_status: 'connected',
              },
            ]
          : []),
      ];

      const { error: playerError } = await supabase.from('room_players').insert(playersToInsert);

      if (playerError) {
        // cleanup room best-effort
        await supabase.from('room_players').delete().eq('room_id', roomId);
        await supabase.from('rooms').delete().eq('id', roomId);
        throw playerError;
      }

      const { error: roomUpdateError } = await supabase
        .from('rooms')
        .update({ created_by_player_id: playerId })
        .eq('id', roomId);
      if (roomUpdateError) {
        await supabase.from('room_players').delete().eq('room_id', roomId);
        await supabase.from('rooms').delete().eq('id', roomId);
        throw roomUpdateError;
      }

      logger.info('room.created', { categoryId: input.categoryId, mode });
      setGuestTokenCookie(res, playerId, guestToken);
      if (mode === 'same_device') setGuestTokenCookie(res, player2Id, guestToken2);

      let matchId: string | null = null;
      let state: Awaited<ReturnType<typeof getPublicRoomState>> | undefined;

      if (mode === 'same_device') {
        const firstPlayerId = Math.random() < 0.5 ? playerId : player2Id;
        const newMatchId = crypto.randomUUID();
        let shellCreated = false;
        try {
          await createMatchShell({
            roomId,
            matchId: newMatchId,
            categoryId: input.categoryId,
            firstPlayerId,
          });
          shellCreated = true;
          await createTurnForMatch({
            matchId: newMatchId,
            roomId,
            categoryId: input.categoryId,
            currentPlayerId: firstPlayerId,
            turnNumber: 1,
            roundCount: 0,
          });
          matchId = newMatchId;
          state = await getPublicRoomState(roomCode, playerId);
          logger.info('match.auto_started', { categoryId: input.categoryId, mode });
        } catch (err) {
          if (shellCreated) {
            await endMatchAsTechnicalFailure(newMatchId, err instanceof Error ? err.message : 'auto_start_failed');
          }
          logger.error('match.auto_start_failed', { roomId, categoryId: input.categoryId }, err);
          // Fallback: return created room so user can start manually.
          matchId = null;
          state = undefined;
        }
      }

      ok(res, {
        roomCode,
        roomId,
        matchId,
        playerId,
        playerNumber: 1 as const,
        mode,
        ...(mode === 'same_device'
          ? {
              players: [
                { playerId, playerNumber: 1 as const, displayName },
                { playerId: player2Id, playerNumber: 2 as const, displayName: secondDisplayName },
              ],
            }
          : {}),
        ...(state ? { state } : {}),
      });
      return;
    }

    throw conflict('room_code_collision', 'Could not generate a unique room code. Please try again.');
  } catch (err) {
    handleError(res, err);
  }
}
