import type { PublicRoomState } from '../../shared/types';

const handoffs = new Map<string, PublicRoomState>();

function key(roomCode: string, playerId: string): string {
  return `${roomCode.trim().toUpperCase()}:${playerId}`;
}

export function setRoomHandoff(state: PublicRoomState, playerId: string): void {
  handoffs.set(key(state.room.roomCode, playerId), state);
}

export function consumeRoomHandoff(roomCode: string, playerId: string): PublicRoomState | null {
  const k = key(roomCode, playerId);
  const value = handoffs.get(k) ?? null;
  if (value) handoffs.delete(k);
  return value;
}
