import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { api, ApiClientError } from '../lib/api';
import { friendlyApiMessage } from '../lib/errors';
import {
  loadSessionBundle,
  saveSessionBundle,
  saveSession,
  clearSession,
  setActiveSession,
  type GuestSession,
  type RoomSessionBundle,
} from '../lib/session';
import { getSupabaseClient } from '../lib/supabase';
import { consumeRoomHandoff } from '../lib/roomHandoff';
import type { PublicRoomState, RoomMode } from '../../shared/types';

type UseRoomResult = {
  session: GuestSession | null;
  bundle: RoomSessionBundle | null;
  state: PublicRoomState | null;
  loading: boolean;
  error: string | null;
  actionError: string | null;
  setActionError: (value: string | null) => void;
  refresh: () => Promise<void>;
  activatePlayer: (playerId: string) => Promise<void>;
  createRoom: (input: {
    categoryId: string;
    displayName?: string;
    mode?: RoomMode;
    secondDisplayName?: string;
  }) => Promise<GuestSession>;
  joinRoom: (input: { roomCode: string; displayName?: string }) => Promise<GuestSession>;
  startMatch: () => Promise<void>;
  leaveRoom: () => Promise<void>;
  submitAnswer: (answer: string) => Promise<void>;
  claimTimeout: () => Promise<void>;
  requestRematch: (categoryId: string) => Promise<void>;
  acceptRematch: () => Promise<void>;
};

export function useRoom(roomCode?: string): UseRoomResult {
  const normalizedCode = roomCode?.trim().toUpperCase();
  const [bundle, setBundle] = useState<RoomSessionBundle | null>(() =>
    normalizedCode ? loadSessionBundle(normalizedCode) : null,
  );
  const [state, setState] = useState<PublicRoomState | null>(null);
  const [loading, setLoading] = useState<boolean>(!!normalizedCode);
  const [error, setError] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const stateRef = useRef<PublicRoomState | null>(null);
  const inflightRef = useRef(false);

  const session = useMemo(() => {
    if (!bundle) return null;
    return bundle.sessions.find((s) => s.playerId === bundle.activePlayerId) ?? bundle.sessions[0] ?? null;
  }, [bundle]);

  useEffect(() => {
    stateRef.current = state;
  }, [state]);

  useEffect(() => {
    if (!normalizedCode) return;
    const b = loadSessionBundle(normalizedCode);
    setBundle(b);
    const active = b?.sessions.find((s) => s.playerId === b.activePlayerId) ?? b?.sessions[0] ?? null;
    if (active) {
      const handoff = consumeRoomHandoff(normalizedCode, active.playerId);
      if (handoff) {
        stateRef.current = handoff;
        setState(handoff);
        setLoading(false);
        setError(null);
      }
    }
  }, [normalizedCode]);

  const refresh = useCallback(async () => {
    if (!normalizedCode) return;
    let currentBundle = loadSessionBundle(normalizedCode);
    if (!currentBundle || currentBundle.sessions.length === 0) {
      setBundle(null);
      setState(null);
      setLoading(false);
      setError(null);
      return;
    }

    if (inflightRef.current) return;
    inflightRef.current = true;
    try {
      const fetchState = async (b: RoomSessionBundle) => {
        const active = b.sessions.find((s) => s.playerId === b.activePlayerId) ?? b.sessions[0]!;
        return api.getState({
          roomCode: active.roomCode,
          playerId: active.playerId,
        });
      };

      let next = await fetchState(currentBundle);

      // Same-device: keep the local "active" session aligned with the player whose turn it is.
      if (currentBundle.mode === 'same_device' && next.match?.status === 'active') {
        const turnPlayerId = next.match.currentPlayerId;
        if (turnPlayerId !== currentBundle.activePlayerId && currentBundle.sessions.some((s) => s.playerId === turnPlayerId)) {
          const switched = setActiveSession(normalizedCode, turnPlayerId) ?? { ...currentBundle, activePlayerId: turnPlayerId };
          currentBundle = switched;
          // Avoid extra network round-trip: patch "you" locally for this session.
          const youPlayer = next.players.find((p) => p.id === turnPlayerId);
          if (youPlayer) {
            next = {
              ...next,
              you: {
                playerId: youPlayer.id,
                playerNumber: youPlayer.playerNumber,
                isCreator: youPlayer.isCreator,
              },
            };
          } else {
            next = await fetchState(switched);
          }
        }
      }

      // Keep bundle mode in sync with server truth.
      if (next.room.mode !== currentBundle.mode) {
        const synced = { ...currentBundle, mode: next.room.mode };
        saveSessionBundle(synced);
        currentBundle = synced;
      }

      setBundle(currentBundle);
      stateRef.current = next;
      setState(next);
      setError(null);
    } catch (err) {
      if (err instanceof ApiClientError) {
        if (err.status === 401 || err.status === 404) {
          clearSession(normalizedCode);
          setBundle(null);
          setState(null);
        }
        setError(friendlyApiMessage(err, 'Failed to load room state.'));
      } else {
        setError(friendlyApiMessage(err, 'Failed to load room state.'));
      }
    } finally {
      inflightRef.current = false;
      setLoading(false);
    }
  }, [normalizedCode]);

  useEffect(() => {
    if (!normalizedCode) return;
    void refresh();
  }, [normalizedCode, refresh]);

  // Polling is only a slow recovery fallback. Realtime remains the primary sync path.
  // Stop the timer while hidden to avoid idle requests; refresh once on return.
  useEffect(() => {
    if (!normalizedCode) return;
    let timer: number | undefined;
    let delay = 8000;
    let stopped = false;
    const schedule = () => {
      if (stopped || document.visibilityState !== 'visible') return;
      timer = window.setTimeout(async () => {
        await refresh();
        delay = Math.min(30_000, Math.max(8000, delay * 1.5));
        schedule();
      }, delay);
    };
    const onVisibility = () => {
      if (timer !== undefined) window.clearTimeout(timer);
      timer = undefined;
      if (document.visibilityState === 'visible') {
        delay = 8000;
        void refresh();
        schedule();
      }
    };
    schedule();
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      stopped = true;
      if (timer !== undefined) window.clearTimeout(timer);
      document.removeEventListener('visibilitychange', onVisibility);
    };
  }, [normalizedCode, refresh]);

  // Realtime signal: refetch when room row changes.
  useEffect(() => {
    if (!normalizedCode) return;
    const supabase = getSupabaseClient();
    if (!supabase) return;

    const channel = supabase
      .channel(`room:${normalizedCode}`)
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'rooms', filter: `room_code=eq.${normalizedCode}` },
        () => {
          void refresh();
        },
      );
    if (state?.room.id) {
      channel.on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'match_change_signals', filter: `room_id=eq.${state.room.id}` },
        () => {
          void refresh();
        },
      );
    }
    channel.subscribe();

    return () => {
      void supabase.removeChannel(channel);
    };
  }, [normalizedCode, refresh, state?.room.id]);

  const activatePlayer = useCallback(async (playerId: string) => {
    if (!normalizedCode) return;
    const next = setActiveSession(normalizedCode, playerId);
    if (next) {
      setBundle(next);
      // Patch local "you" immediately so same-device pass/turn controls don't wait on a network refresh.
      const current = stateRef.current;
      const player = current?.players.find((p) => p.id === playerId);
      if (current && player) {
        const patched: PublicRoomState = {
          ...current,
          you: { playerId: player.id, playerNumber: player.playerNumber, isCreator: player.isCreator },
        };
        stateRef.current = patched;
        setState(patched);
      }
      await refresh();
    }
  }, [normalizedCode, refresh]);

  const createRoom = useCallback(async (input: { categoryId: string; displayName?: string; mode?: RoomMode; secondDisplayName?: string }) => {
    setActionError(null);
    const res = await api.createRoom(input);
    const mode = res.mode ?? input.mode ?? 'online';
    const baseSession: GuestSession = {
      roomCode: res.roomCode,
      roomId: res.roomId,
      playerId: res.playerId,
      playerNumber: res.playerNumber,
    };

    if (mode === 'same_device' && res.players?.length) {
      const sessions: GuestSession[] = res.players.map((p) => ({
        roomCode: res.roomCode,
        roomId: res.roomId,
        playerId: p.playerId,
        playerNumber: p.playerNumber,
      }));
      const nextBundle: RoomSessionBundle = {
        roomCode: res.roomCode,
        roomId: res.roomId,
        mode: 'same_device',
        activePlayerId: res.playerId,
        sessions,
      };
      saveSessionBundle(nextBundle);
      setBundle(nextBundle);
      if (res.state) {
        stateRef.current = res.state;
        setState(res.state);
        setLoading(false);
      }
      return baseSession;
    }

    saveSession(baseSession, mode);
    setBundle(loadSessionBundle(res.roomCode));
    return baseSession;
  }, []);

  const joinRoom = useCallback(async (input: { roomCode: string; displayName?: string }) => {
    setActionError(null);
    const res = await api.joinRoom({ roomCode: input.roomCode.trim().toUpperCase(), displayName: input.displayName });
    const nextSession: GuestSession = {
      roomCode: res.roomCode,
      roomId: res.roomId,
      playerId: res.playerId,
      playerNumber: res.playerNumber,
    };
    saveSession(nextSession, 'online');
    setBundle(loadSessionBundle(res.roomCode));
    return nextSession;
  }, []);

  const requireSession = useCallback((): GuestSession => {
    const b = (normalizedCode ? loadSessionBundle(normalizedCode) : null) ?? bundle;
    const s = b?.sessions.find((x) => x.playerId === b.activePlayerId) ?? b?.sessions[0] ?? null;
    if (!s) throw new Error('No active session.');
    return s;
  }, [normalizedCode, bundle]);

  const requireSessionForPlayer = useCallback((playerId: string): GuestSession => {
    const b = (normalizedCode ? loadSessionBundle(normalizedCode) : null) ?? bundle;
    const s = b?.sessions.find((x) => x.playerId === playerId) ?? null;
    if (!s) throw new Error('No local session for this player.');
    return s;
  }, [normalizedCode, bundle]);

  const applyActionState = useCallback((incoming: PublicRoomState) => {
    let nextBundle = (normalizedCode ? loadSessionBundle(normalizedCode) : null) ?? bundle;
    let nextState = incoming;
    if (nextBundle?.mode === 'same_device' && incoming.match?.status === 'active') {
      const currentPlayerId = incoming.match.currentPlayerId;
      if (currentPlayerId !== nextBundle.activePlayerId && nextBundle.sessions.some((player) => player.playerId === currentPlayerId)) {
        nextBundle = setActiveSession(nextBundle.roomCode, currentPlayerId) ?? { ...nextBundle, activePlayerId: currentPlayerId };
        const player = incoming.players.find((entry) => entry.id === currentPlayerId);
        if (player) nextState = { ...incoming, you: { playerId: player.id, playerNumber: player.playerNumber, isCreator: player.isCreator } };
      }
    }
    if (nextBundle) setBundle(nextBundle);
    stateRef.current = nextState;
    setState(nextState);
    setError(null);
  }, [normalizedCode, bundle]);

  const startMatch = useCallback(async () => {
    setActionError(null);
    const b = (normalizedCode ? loadSessionBundle(normalizedCode) : null) ?? bundle;
    const creator = b?.sessions.find((s) => s.playerNumber === 1) ?? requireSession();
    const response = await api.startRoom({ roomCode: creator.roomCode, playerId: creator.playerId });
    if (response.state) applyActionState(response.state);
    else await refresh();
  }, [applyActionState, refresh, requireSession, normalizedCode, bundle]);

  const leaveRoom = useCallback(async () => {
    setActionError(null);
    const b = (normalizedCode ? loadSessionBundle(normalizedCode) : null) ?? bundle;
    const s = requireSession();
    // Same-device: leaving locally should not end the match as a draw.
    if (b?.mode === 'same_device') {
      await api.clearGuestSessions(b.sessions.map((player) => player.playerId));
      clearSession(s.roomCode);
      setBundle(null);
      setState(null);
      return;
    }
    await api.leaveRoom({ roomCode: s.roomCode, playerId: s.playerId });
    clearSession(s.roomCode);
    setBundle(null);
    setState(null);
  }, [requireSession, normalizedCode, bundle]);

  const submitAnswer = useCallback(async (answer: string) => {
    setActionError(null);
    const current = stateRef.current;
    if (!current?.match) throw new Error('No active match.');
    const b = (normalizedCode ? loadSessionBundle(normalizedCode) : null) ?? bundle;
    const s = b?.mode === 'same_device'
      ? requireSessionForPlayer(current.match.currentPlayerId)
      : requireSession();
    const response = await api.submitAnswer({
      roomCode: s.roomCode,
      playerId: s.playerId,
      matchId: current.match.id,
      turnNumber: current.match.turnNumber,
      answer,
    });
    if (response.state) applyActionState(response.state);
    else await refresh();
  }, [applyActionState, refresh, requireSession, requireSessionForPlayer, normalizedCode, bundle]);

  const claimTimeout = useCallback(async () => {
    const current = stateRef.current;
    if (!current?.match) return;
    const b = (normalizedCode ? loadSessionBundle(normalizedCode) : null) ?? bundle;
    if (!b) return;
    const sessionToUse =
      b.mode === 'same_device'
        ? b.sessions.find((x) => x.playerId === current.match?.currentPlayerId) ?? b.sessions[0] ?? null
        : b.sessions.find((x) => x.playerId === b.activePlayerId) ?? b.sessions[0] ?? null;
    if (!sessionToUse) return;
    try {
      const response = await api.timeout({
        roomCode: sessionToUse.roomCode,
        playerId: sessionToUse.playerId,
        matchId: current.match.id,
        turnNumber: current.match.turnNumber,
      });
      if (response.state) applyActionState(response.state);
      else await refresh();
    } catch {
      // Timeout claims are best-effort; next refresh/poll will reconcile.
    }
  }, [applyActionState, refresh, normalizedCode, bundle]);

  const requestRematch = useCallback(async (categoryId: string) => {
    setActionError(null);
    const current = stateRef.current;
    if (!current?.match) throw new Error('No match to rematch.');
    const b = (normalizedCode ? loadSessionBundle(normalizedCode) : null) ?? bundle;
    // Prefer player 1 / active; any player can request.
    const s = b?.sessions.find((x) => x.playerId === b.activePlayerId) ?? b?.sessions[0] ?? requireSession();
    await api.requestRematch({
      roomCode: s.roomCode,
      playerId: s.playerId,
      matchId: current.match.id,
      categoryId,
    });
    await refresh();
  }, [refresh, requireSession, normalizedCode, bundle]);

  const acceptRematch = useCallback(async () => {
    setActionError(null);
    const current = stateRef.current;
    if (!current?.match) throw new Error('No match to rematch.');
    const b = (normalizedCode ? loadSessionBundle(normalizedCode) : null) ?? bundle;
    const pending = current.pendingRematch;
    // Use the player who did NOT request the rematch.
    const s = pending
      ? b?.sessions.find((x) => x.playerId !== pending.requestedByPlayerId) ?? requireSession()
      : requireSession();
    await api.acceptRematch({
      roomCode: s.roomCode,
      playerId: s.playerId,
      matchId: current.match.id,
    });
    await refresh();
  }, [refresh, requireSession, normalizedCode, bundle]);

  return useMemo(
    () => ({
      session,
      bundle,
      state,
      loading,
      error,
      actionError,
      setActionError,
      refresh,
      activatePlayer,
      createRoom,
      joinRoom,
      startMatch,
      leaveRoom,
      submitAnswer,
      claimTimeout,
      requestRematch,
      acceptRematch,
    }),
    [session, bundle, state, loading, error, actionError, refresh, activatePlayer, createRoom, joinRoom, startMatch, leaveRoom, submitAnswer, claimTimeout, requestRematch, acceptRematch],
  );
}
