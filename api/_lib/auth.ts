import crypto from 'node:crypto';
import { ROOM_CODE_ALPHABET, ROOM_CODE_LENGTH } from '../../shared/constants.js';
import { getSupabaseAdmin } from './supabaseAdmin.js';
import { unauthorized, forbidden, notFound } from './http.js';
import type { VercelRequest, VercelResponse } from '@vercel/node';

function guestCookieName(playerId: string): string {
  return `fg_guest_${playerId}`;
}

export function getGuestTokenFromCookie(req: VercelRequest, playerId: string): string {
  const header = req.headers.cookie;
  if (typeof header !== 'string') throw unauthorized('Invalid player session');
  const wanted = guestCookieName(playerId);
  for (const part of header.split(';')) {
    const separator = part.indexOf('=');
    if (separator < 0 || part.slice(0, separator).trim() !== wanted) continue;
    const value = part.slice(separator + 1).trim();
    if (value && value.length <= 128 && /^[A-Za-z0-9_-]+$/.test(value)) return value;
  }
  throw unauthorized('Invalid player session');
}

export function setGuestTokenCookie(res: VercelResponse, playerId: string, token: string): void {
  const cookie = `${guestCookieName(playerId)}=${token}; Path=/api; HttpOnly; SameSite=Strict${process.env.NODE_ENV === 'production' ? '; Secure' : ''}`;
  const current = res.getHeader('Set-Cookie');
  const cookies = Array.isArray(current) ? current.map(String) : typeof current === 'string' ? [current] : [];
  res.setHeader('Set-Cookie', [...cookies, cookie]);
}

export function clearGuestTokenCookie(res: VercelResponse, playerId: string): void {
  const cookie = `${guestCookieName(playerId)}=; Path=/api; HttpOnly; SameSite=Strict; Max-Age=0${process.env.NODE_ENV === 'production' ? '; Secure' : ''}`;
  const current = res.getHeader('Set-Cookie');
  const cookies = Array.isArray(current) ? current.map(String) : typeof current === 'string' ? [current] : [];
  res.setHeader('Set-Cookie', [...cookies, cookie]);
}

export function generateRoomCode(): string {
  const bytes = crypto.randomBytes(ROOM_CODE_LENGTH);
  let code = '';
  for (let i = 0; i < ROOM_CODE_LENGTH; i++) {
    code += ROOM_CODE_ALPHABET[bytes[i]! % ROOM_CODE_ALPHABET.length];
  }
  return code;
}

export function generateGuestToken(): string {
  return crypto.randomBytes(32).toString('base64url');
}

export function hashToken(token: string): string {
  return crypto.createHash('sha256').update(token).digest('hex');
}

export function safeEqualHex(a: string, b: string): boolean {
  const aBuf = Buffer.from(a, 'hex');
  const bBuf = Buffer.from(b, 'hex');
  if (aBuf.length !== bBuf.length || aBuf.length === 0) return false;
  return crypto.timingSafeEqual(aBuf, bBuf);
}

export type AuthenticatedPlayer = {
  player: {
    id: string;
    room_id: string;
    player_number: 1 | 2;
    display_name: string;
    guest_token_hash: string;
    is_creator: boolean;
  };
  room: {
    id: string;
    room_code: string;
    category_id: string;
    status: string;
    created_by_player_id: string | null;
  };
};

export async function authenticatePlayer(params: {
  roomCode: string;
  playerId: string;
  guestToken: string;
}): Promise<AuthenticatedPlayer> {
  const supabase = getSupabaseAdmin();
  const roomCode = params.roomCode.trim().toUpperCase();

  const { data: room, error: roomError } = await supabase
    .from('rooms')
    .select('id, room_code, category_id, status, created_by_player_id')
    .eq('room_code', roomCode)
    .maybeSingle();

  if (roomError) throw roomError;
  if (!room) throw notFound('Room not found');

  const { data: player, error: playerError } = await supabase
    .from('room_players')
    .select('id, room_id, player_number, display_name, guest_token_hash, is_creator')
    .eq('id', params.playerId)
    .eq('room_id', room.id)
    .maybeSingle();

  if (playerError) throw playerError;
  if (!player) throw unauthorized('Invalid player session');

  const expected = player.guest_token_hash as string;
  const actual = hashToken(params.guestToken);
  if (!safeEqualHex(expected, actual)) {
    throw unauthorized('Invalid player session');
  }

  return {
    room: room as AuthenticatedPlayer['room'],
    player: player as AuthenticatedPlayer['player'],
  };
}

export function assertCreator(auth: AuthenticatedPlayer): void {
  if (!auth.player.is_creator) {
    throw forbidden('Only the room creator can perform this action');
  }
}
