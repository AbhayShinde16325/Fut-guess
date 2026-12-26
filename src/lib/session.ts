export type GuestSession = {
  roomCode: string;
  roomId: string;
  playerId: string;
  playerNumber: 1 | 2;
};

export type RoomMode = 'online' | 'same_device';

export type RoomSessionBundle = {
  roomCode: string;
  roomId: string;
  mode: RoomMode;
  /** Which local player session is currently active in this browser. */
  activePlayerId: string;
  sessions: GuestSession[];
};

const PREFIX = 'fg:session:';

function key(roomCode: string): string {
  return `${PREFIX}${roomCode.toUpperCase()}`;
}

function isGuestSession(v: unknown): v is GuestSession {
  if (!v || typeof v !== 'object') return false;
  const o = v as Record<string, unknown>;
  return (
    typeof o.roomCode === 'string' &&
    typeof o.roomId === 'string' &&
    typeof o.playerId === 'string' &&
    (o.playerNumber === 1 || o.playerNumber === 2)
  );
}

function normalizeBundle(roomCode: string, raw: unknown): RoomSessionBundle | null {
  if (!raw || typeof raw !== 'object') return null;
  const o = raw as Record<string, unknown>;

  // New bundle format
  if (Array.isArray(o.sessions)) {
    const sessions = o.sessions.filter(isGuestSession).map((s) => ({
      roomCode: s.roomCode,
      roomId: s.roomId,
      playerId: s.playerId,
      playerNumber: s.playerNumber,
    }));
    if (sessions.length === 0) return null;
    const mode: RoomMode = o.mode === 'same_device' ? 'same_device' : 'online';
    const roomId = typeof o.roomId === 'string' ? o.roomId : sessions[0]!.roomId;
    const activePlayerId =
      typeof o.activePlayerId === 'string' && sessions.some((s) => s.playerId === o.activePlayerId)
        ? (o.activePlayerId as string)
        : sessions[0]!.playerId;
    return {
      roomCode: roomCode.toUpperCase(),
      roomId,
      mode,
      activePlayerId,
      sessions,
    };
  }

  // Legacy single-session format
  if (isGuestSession(raw)) {
    return {
      roomCode: raw.roomCode.toUpperCase(),
      roomId: raw.roomId,
      mode: 'online',
      activePlayerId: raw.playerId,
      sessions: [{
        roomCode: raw.roomCode,
        roomId: raw.roomId,
        playerId: raw.playerId,
        playerNumber: raw.playerNumber,
      }],
    };
  }

  return null;
}

export function saveSessionBundle(bundle: RoomSessionBundle): void {
  sessionStorage.setItem(key(bundle.roomCode), JSON.stringify(bundle));
}

export function loadSessionBundle(roomCode: string): RoomSessionBundle | null {
  const raw = sessionStorage.getItem(key(roomCode));
  if (!raw) return null;
  try {
    const bundle = normalizeBundle(roomCode, JSON.parse(raw));
    if (bundle) {
      const clean = JSON.stringify(bundle);
      if (clean !== raw) sessionStorage.setItem(key(roomCode), clean);
    } else {
      sessionStorage.removeItem(key(roomCode));
    }
    return bundle;
  } catch {
    sessionStorage.removeItem(key(roomCode));
    return null;
  }
}

export function saveSession(session: GuestSession, mode: RoomMode = 'online'): void {
  const existing = loadSessionBundle(session.roomCode);
  if (existing && existing.mode === mode) {
    const sessions = existing.sessions.some((s) => s.playerId === session.playerId)
      ? existing.sessions.map((s) => (s.playerId === session.playerId ? session : s))
      : [...existing.sessions, session];
    saveSessionBundle({
      ...existing,
      roomId: session.roomId,
      sessions,
      activePlayerId: existing.activePlayerId || session.playerId,
    });
    return;
  }

  saveSessionBundle({
    roomCode: session.roomCode.toUpperCase(),
    roomId: session.roomId,
    mode,
    activePlayerId: session.playerId,
    sessions: [session],
  });
}

export function loadSession(roomCode: string): GuestSession | null {
  const bundle = loadSessionBundle(roomCode);
  if (!bundle) return null;
  return bundle.sessions.find((s) => s.playerId === bundle.activePlayerId) ?? bundle.sessions[0] ?? null;
}

export function setActiveSession(roomCode: string, playerId: string): RoomSessionBundle | null {
  const bundle = loadSessionBundle(roomCode);
  if (!bundle) return null;
  if (!bundle.sessions.some((s) => s.playerId === playerId)) return bundle;
  const next = { ...bundle, activePlayerId: playerId };
  saveSessionBundle(next);
  return next;
}

export function getSessionForPlayer(roomCode: string, playerId: string): GuestSession | null {
  const bundle = loadSessionBundle(roomCode);
  if (!bundle) return null;
  return bundle.sessions.find((s) => s.playerId === playerId) ?? null;
}

export function clearSession(roomCode: string): void {
  sessionStorage.removeItem(key(roomCode));
}

// Remove guest tokens left by earlier versions from every saved room entry.
if (typeof window !== 'undefined') {
  for (let index = sessionStorage.length - 1; index >= 0; index -= 1) {
    const storedKey = sessionStorage.key(index);
    if (storedKey?.startsWith(PREFIX)) {
      const roomCode = storedKey.slice(PREFIX.length);
      loadSessionBundle(roomCode);
    }
  }
}
