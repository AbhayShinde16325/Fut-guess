export type RoomStatus = 'waiting' | 'active' | 'completed' | 'draw' | 'technical_failure';
export type MatchStatus = 'active' | 'completed' | 'draw' | 'technical_failure';
export type TurnStatus = 'active' | 'correct' | 'incorrect' | 'timeout' | 'technical_failure';
export type EndReason = 'wrong_answer' | 'timeout' | 'disconnect' | 'technical_failure' | null;
export type ConnectionStatus = 'connected' | 'disconnected';
export type RoomMode = 'online' | 'same_device';

export interface Category {
  id: string;
  label: string;
  description: string;
  /** Public path to an official logo (SVG/PNG) shown in the UI. */
  logo: string;
  /** Short alt text for the logo. */
  logoAlt: string;
  /** API-Football league IDs (league or cup). */
  leagueIds: number[];
  /** Seasons to sample from (API-Football uses the starting year, e.g. 2022 for 2022 WC). */
  seasons: number[];
  /** 'league' uses /players?league=&season=, 'cup' uses /players?league=&season= as well (API-Football treats cups as leagues). */
  kind: 'league' | 'cup';
  difficultySource?: 'appearances' | 'unranked';
}

export interface PublicPlayer {
  id: string;
  playerNumber: 1 | 2;
  displayName: string;
  connectionStatus: ConnectionStatus;
  isCreator: boolean;
}

export interface PublicRoomState {
  room: {
    id: string;
    roomCode: string;
    categoryId: string;
    status: RoomStatus;
    mode: RoomMode;
    createdAt: string;
  };
  players: PublicPlayer[];
  match: PublicMatchState | null;
  pendingRematch: PublicRematchState | null;
  /** Included only for the requesting player. */
  you: {
    playerId: string;
    playerNumber: 1 | 2;
    isCreator: boolean;
  };
}

export interface PublicMatchState {
  id: string;
  roomId: string;
  categoryId: string;
  status: MatchStatus;
  currentPlayerId: string;
  turnNumber: number;
  turnStartedAt: string;
  turnDeadlineAt: string;
  roundCount: number;
  winnerPlayerId: string | null;
  endReason: EndReason;
  currentProviderPlayerId: string | null;
  currentImageUrl: string | null;
  currentPlayerName: string | null; // revealed only when match ended / turn resolved
  correctAnswersByPlayer: Record<string, number>;
  totalTurnsCompleted: number;
}

export interface PublicRematchState {
  requestedByPlayerId: string;
  categoryId: string;
  status: 'pending';
}

export interface ApiError {
  error: string;
  code: string;
}

export interface GuestSessionPayload {
  playerId: string;
  playerNumber: 1 | 2;
  displayName: string;
}

export interface CreateRoomRequest {
  categoryId: string;
  displayName?: string;
  mode?: RoomMode;
  /** Used only when mode is same_device. */
  secondDisplayName?: string;
}
export interface CreateRoomResponse {
  roomCode: string;
  roomId: string;
  matchId: string | null;
  playerId: string;
  playerNumber: 1 | 2;
  mode: RoomMode;
  /** Present for same-device rooms so the client can control both players locally. */
  players?: GuestSessionPayload[];
  /** Present when the server auto-started a same-device match. */
  state?: PublicRoomState;
}

export interface JoinRoomRequest {
  roomCode: string;
  displayName?: string;
}
export interface JoinRoomResponse {
  roomCode: string;
  roomId: string;
  playerId: string;
  playerNumber: 1 | 2;
}

export interface AuthenticatedRequest {
  roomCode: string;
  playerId: string;
}

export interface StartMatchResponse {
  matchId: string;
  state?: PublicRoomState;
}

export interface SubmitAnswerRequest extends AuthenticatedRequest {
  matchId: string;
  turnNumber: number;
  answer: string;
}

export interface SubmitAnswerResponse {
  result: 'correct' | 'incorrect' | 'timeout' | 'technical_failure' | 'already_resolved';
  correctAnswer?: string;
  matchStatus: MatchStatus;
  state?: PublicRoomState;
}

export interface TimeoutRequest extends AuthenticatedRequest {
  matchId: string;
  turnNumber: number;
}

export interface RematchRequestPayload extends AuthenticatedRequest {
  matchId: string;
  categoryId: string;
}

export interface RematchAcceptPayload extends AuthenticatedRequest {
  matchId: string;
}
