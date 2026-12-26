import type {
  AuthenticatedRequest,
  CreateRoomRequest,
  CreateRoomResponse,
  JoinRoomRequest,
  JoinRoomResponse,
  PublicRoomState,
  RematchAcceptPayload,
  RematchRequestPayload,
  StartMatchResponse,
  SubmitAnswerRequest,
  SubmitAnswerResponse,
  TimeoutRequest,
} from '../../shared/types';

type ApiErrorBody = { error?: string; code?: string };

export class ApiClientError extends Error {
  status: number;
  code: string;
  retryAfterSeconds: number | null;
  constructor(status: number, code: string, message: string, retryAfterSeconds: number | null = null) {
    super(message);
    this.status = status;
    this.code = code;
    this.retryAfterSeconds = retryAfterSeconds;
  }
}

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(path, {
    ...init,
    credentials: 'same-origin',
    headers: {
      'Content-Type': 'application/json',
      ...(init?.headers ?? {}),
    },
  });

  const text = await res.text();
  let data: unknown = null;
  if (text) {
    try {
      data = JSON.parse(text) as unknown;
    } catch {
      throw new ApiClientError(res.status, 'invalid_response', 'The server returned an invalid response.');
    }
  }

  if (!res.ok) {
    const err = (data ?? {}) as ApiErrorBody;
    throw new ApiClientError(res.status, err.code ?? 'request_failed', err.error ?? 'Request failed');
  }

  return data as T;
}

export const api = {
  newPracticeChallenge(input: { categoryId: string }): Promise<{ challengeId: string; categoryId: string; categoryLabel: string; imageUrl: string; position: string | null; nationality: string | null }> {
    return request('/api/practice/new', { method: 'POST', body: JSON.stringify(input) });
  },
  guessPracticeChallenge(input: { challengeId: string; answer: string }): Promise<{ correct: boolean; finished: boolean; attemptsRemaining: number; answer?: string }> {
    return request('/api/practice/guess', { method: 'POST', body: JSON.stringify(input) });
  },
  createRoom(input: CreateRoomRequest): Promise<CreateRoomResponse> {
    return request('/api/rooms/create', { method: 'POST', body: JSON.stringify(input) });
  },
  joinRoom(input: JoinRoomRequest): Promise<JoinRoomResponse> {
    return request('/api/rooms/join', { method: 'POST', body: JSON.stringify(input) });
  },
  getState(input: AuthenticatedRequest): Promise<PublicRoomState> {
    return request('/api/rooms/state', { method: 'POST', body: JSON.stringify(input) });
  },
  startRoom(input: AuthenticatedRequest): Promise<StartMatchResponse> {
    return request('/api/rooms/start', { method: 'POST', body: JSON.stringify(input) });
  },
  leaveRoom(input: AuthenticatedRequest): Promise<{ ok: boolean }> {
    return request('/api/rooms/leave', { method: 'POST', body: JSON.stringify(input) });
  },
  clearGuestSessions(playerIds: string[]): Promise<{ ok: boolean }> {
    return request('/api/session/clear', { method: 'POST', body: JSON.stringify({ playerIds }) });
  },
  submitAnswer(input: SubmitAnswerRequest): Promise<SubmitAnswerResponse> {
    return request('/api/matches/submit', { method: 'POST', body: JSON.stringify(input) });
  },
  timeout(input: TimeoutRequest): Promise<{ ok: boolean; matchStatus: string; state?: PublicRoomState }> {
    return request('/api/matches/timeout', { method: 'POST', body: JSON.stringify(input) });
  },
  reportImageFailure(input: { roomCode: string; playerId: string; matchId: string; turnNumber: number }): Promise<{ ok: boolean }> {
    return request('/api/matches/image-failure', { method: 'POST', body: JSON.stringify(input) });
  },
  requestRematch(input: RematchRequestPayload): Promise<{ ok: boolean }> {
    return request('/api/matches/rematch-request', { method: 'POST', body: JSON.stringify(input) });
  },
  acceptRematch(input: RematchAcceptPayload): Promise<{ ok: boolean; matchId: string }> {
    return request('/api/matches/rematch-accept', { method: 'POST', body: JSON.stringify(input) });
  },
  cacheImage(input: {
    roomCode: string;
    playerId: string;
    matchId: string;
    turnNumber: number;
    providerPlayerId: string;
    imageUrl: string;
  }): Promise<{ ok: boolean; cached: boolean; reason?: string; imageUrl?: string }> {
    return request('/api/images/cache', { method: 'POST', body: JSON.stringify(input) });
  },
};
