export const ROOM_CODE_LENGTH = 6;
export const ROOM_CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'; // no ambiguous chars
export const MAX_DISPLAY_NAME_LENGTH = 24;
export const MIN_DISPLAY_NAME_LENGTH = 1;
export const TURN_SECONDS_DEFAULT = 30;
export const MAX_ANSWER_LENGTH = 80;
export const IMAGE_CACHE_MAX_BYTES_DEFAULT = 524_288_000; // 500 MB

export const MATCH_STATUS = {
  ACTIVE: 'active',
  COMPLETED: 'completed',
  DRAW: 'draw',
  TECHNICAL_FAILURE: 'technical_failure',
} as const;

export const ROOM_STATUS = {
  WAITING: 'waiting',
  ACTIVE: 'active',
  COMPLETED: 'completed',
  DRAW: 'draw',
  TECHNICAL_FAILURE: 'technical_failure',
} as const;
