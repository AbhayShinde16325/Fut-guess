import { useEffect, useMemo, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { CATEGORIES, getCategory } from '../../shared/categories';
import { useRoom } from '../hooks/useRoom';
import { api } from '../lib/api';
import { friendlyApiMessage } from '../lib/errors';
import { trackEvent } from '../lib/analytics';
import { feedbackTransition, surfaceVariants, uiTransition } from '../lib/motion';
import { recordPerformanceMetric } from '../lib/performance';
import { Copy, RefreshCw, LogOut, Trophy, Timer, Users, Sparkles, Share2 } from 'lucide-react';

function formatCode(code: string): string {
  return code.toUpperCase();
}

function secondsLeft(deadlineIso: string, nowMs: number): number {
  const deadline = new Date(deadlineIso).getTime();
  return Math.max(0, Math.ceil((deadline - nowMs) / 1000));
}

export function RoomPage() {
  const { roomCode: roomCodeParam } = useParams();
  const roomCode = (roomCodeParam ?? '').toUpperCase();
  const navigate = useNavigate();
  const room = useRoom(roomCode);

  const [joinName, setJoinName] = useState('');
  const [joinBusy, setJoinBusy] = useState(false);
  const [joinError, setJoinError] = useState<string | null>(null);
  const [answer, setAnswer] = useState('');
  const [submitBusy, setSubmitBusy] = useState(false);
  const [startBusy, setStartBusy] = useState(false);
  const [startElapsedSeconds, setStartElapsedSeconds] = useState(0);
  const [rematchBusy, setRematchBusy] = useState(false);
  const [rematchCategory, setRematchCategory] = useState('');
  const [copied, setCopied] = useState(false);
  const [nowMs, setNowMs] = useState(Date.now());
  const [imageRetry, setImageRetry] = useState(0);
  const [imageFailedKey, setImageFailedKey] = useState<string | null>(null);
  const [imageFailureBusy, setImageFailureBusy] = useState(false);
  const [ackedTurnKey, setAckedTurnKey] = useState<string | null>(null);
  const [imageLoadedKey, setImageLoadedKey] = useState<string | null>(null);
  const timeoutFiredRef = useRef<string | null>(null);
  const imageCacheRequestedRef = useRef<Set<string>>(new Set());
  const startClickedAtRef = useRef<number | null>(null);
  const imageLoadStartedAtRef = useRef<{ key: string; startedAt: number } | null>(null);

  const state = room.state;
  const match = state?.match ?? null;
  const you = state?.you ?? null;
  const isSameDevice = state?.room.mode === 'same_device' || room.bundle?.mode === 'same_device';
  const trackedResultRef = useRef<string | null>(null);
  const isActivePlayer = !!(match && you && match.status === 'active' && match.currentPlayerId === you.playerId);
  const activePlayer = state?.players.find((p) => p.id === match?.currentPlayerId) ?? null;
  const turnKey = match ? `${match.id}:${match.turnNumber}` : null;
  const needsPass = !!(isSameDevice && match?.status === 'active' && turnKey && ackedTurnKey !== turnKey);

  useEffect(() => {
    // The timer displays whole seconds; 250ms updates re-rendered the whole room
    // four times per second without improving the visible countdown.
    const id = window.setInterval(() => setNowMs(Date.now()), 1000);
    return () => window.clearInterval(id);
  }, []);

  useEffect(() => {
    if (!startBusy) {
      setStartElapsedSeconds(0);
      return;
    }
    const startedAt = Date.now();
    const id = window.setInterval(() => setStartElapsedSeconds(Math.floor((Date.now() - startedAt) / 1000)), 1000);
    return () => window.clearInterval(id);
  }, [startBusy]);

  useEffect(() => {
    if (match?.categoryId) setRematchCategory((prev) => prev || match.categoryId);
    if (state?.room.categoryId) setRematchCategory((prev) => prev || state.room.categoryId);
  }, [match?.categoryId, state?.room.categoryId]);

  // Reset local answer when turn changes.
  useEffect(() => {
    setAnswer('');
    setSubmitBusy(false);
    setImageFailedKey(null);
    setImageLoadedKey(null);
    setImageRetry(0);
    if (turnKey && match?.currentImageUrl) imageLoadStartedAtRef.current = { key: turnKey, startedAt: performance.now() };
  }, [match?.id, match?.turnNumber, match?.currentImageUrl, turnKey]);

  // Reset pass acknowledgement when leaving same-device mode context / new room.
  useEffect(() => {
    if (!isSameDevice) setAckedTurnKey(null);
  }, [isSameDevice, roomCode]);

  // Fire timeout claim once when local timer reaches zero.
  useEffect(() => {
    if (!match || match.status !== 'active' || !you) return;
    const key = `${match.id}:${match.turnNumber}`;
    const left = secondsLeft(match.turnDeadlineAt, nowMs);
    if (left > 0) return;
    if (timeoutFiredRef.current === key) return;
    // In same-device mode either local session can claim; online only the active player claims to avoid noise.
    if (!isSameDevice && match.currentPlayerId !== you.playerId) return;
    timeoutFiredRef.current = key;
    void room.claimTimeout();
  }, [match, nowMs, room, you, isSameDevice]);

  // Best-effort image caching (non-blocking, does not affect turn speed).
  useEffect(() => {
    if (!match || !you || !room.session) return;
    if (!match.currentImageUrl || !match.currentProviderPlayerId) return;
    try {
      const imagePath = new URL(match.currentImageUrl, window.location.origin).pathname;
      if (imagePath.includes('/storage/v1/object/public/player-images/')) return; // already cached in Supabase Storage
    } catch {
      // Let the existing cache endpoint validate malformed/unusual URLs.
    }
    const key = `${match.id}:${match.turnNumber}:${match.currentProviderPlayerId}`;
    if (imageCacheRequestedRef.current.has(key)) return;
    imageCacheRequestedRef.current.add(key);

    void api.cacheImage({
      roomCode: room.session.roomCode,
      playerId: room.session.playerId,
      matchId: match.id,
      turnNumber: match.turnNumber,
      providerPlayerId: match.currentProviderPlayerId,
      imageUrl: match.currentImageUrl,
    }).catch(() => {
      // Best-effort: ignore cache failures
    });
  }, [match, room.session, you]);

  useEffect(() => {
    if (!match || !state) return;
    if (match.status === 'active') return;
    const key = match.id + ':' + match.status;
    if (trackedResultRef.current === key) return;
    trackedResultRef.current = key;
    if (match.status === 'completed' || match.status === 'draw') {
      trackEvent({ event: 'match_completed_viewed', categoryId: match.categoryId, mode: state.room.mode });
    } else if (match.status === 'technical_failure') {
      trackEvent({ event: 'match_technical_failure_viewed', categoryId: match.categoryId, mode: state.room.mode });
    }
  }, [match, state]);

  useEffect(() => {
    if (!room.actionError) return;
    const msg = room.actionError.toLowerCase();
    if (msg.includes('daily') || msg.includes('quota') || msg.includes('rate limit')) {
      trackEvent({ event: 'quota_error_viewed', categoryId: state?.room.categoryId, mode: state?.room.mode });
    }
  }, [room.actionError, roomCode, state?.room.categoryId, state?.room.mode]);

  const timeLeft = useMemo(() => {
    if (!match || match.status !== 'active') return 0;
    return secondsLeft(match.turnDeadlineAt, nowMs);
  }, [match, nowMs]);

  async function handleJoin(e: React.FormEvent) {
    e.preventDefault();
    setJoinError(null);
    setJoinBusy(true);
    try {
      await room.joinRoom({ roomCode, displayName: joinName.trim() || undefined });
      await room.refresh();
    } catch (err) {
      setJoinError(friendlyApiMessage(err, 'Could not join room.'));
    } finally {
      setJoinBusy(false);
    }
  }

  async function handleStart() {
    startClickedAtRef.current = performance.now();
    setStartBusy(true);
    room.setActionError(null);
    try {
      await room.startMatch();
    } catch (err) {
      startClickedAtRef.current = null;
      room.setActionError(friendlyApiMessage(err, 'Could not start match.'));
    } finally {
      setStartBusy(false);
    }
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!answer.trim() || !isActivePlayer || submitBusy || needsPass) return;
    setSubmitBusy(true);
    const submittedAt = performance.now();
    room.setActionError(null);
    try {
      await room.submitAnswer(answer.trim());
      setAnswer('');
      await new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve())));
      recordPerformanceMetric('guess_to_state_visible_ms', performance.now() - submittedAt);
    } catch (err) {
      room.setActionError(friendlyApiMessage(err, 'Could not submit answer.'));
      // Recover if the server committed the turn but the response/state refresh was lost.
      await room.refresh().catch(() => {});
    } finally {
      setSubmitBusy(false);
    }
  }

  function handleActiveImageLoad(image: HTMLImageElement, loadedTurnKey: string | null): void {
    if (!loadedTurnKey) return;
    void image.decode().catch(() => {}).then(() => {
      requestAnimationFrame(() => {
        if (turnKey !== loadedTurnKey) return;
        setImageLoadedKey(loadedTurnKey);
        if (imageLoadStartedAtRef.current?.key === loadedTurnKey) {
          recordPerformanceMetric('image_load_ms', performance.now() - imageLoadStartedAtRef.current.startedAt);
          imageLoadStartedAtRef.current = null;
        }
        if (startClickedAtRef.current !== null) {
          recordPerformanceMetric('start_to_image_visible_ms', performance.now() - startClickedAtRef.current);
          startClickedAtRef.current = null;
        }
      });
    });
  }

  async function handleLeave() {
    try {
      await room.leaveRoom();
    } finally {
      navigate('/');
    }
  }

  async function handleRematchRequest() {
    setRematchBusy(true);
    try {
      const category = rematchCategory || state?.room.categoryId || CATEGORIES[0]!.id;
      if (isSameDevice) {
        await room.requestRematch(category);
        await room.acceptRematch();
      } else {
        await room.requestRematch(category);
      }
    } catch (err) {
      room.setActionError(friendlyApiMessage(err, 'Could not start rematch.'));
    } finally {
      setRematchBusy(false);
    }
  }

  async function handleRematchAccept() {
    setRematchBusy(true);
    try {
      await room.acceptRematch();
    } catch (err) {
      room.setActionError(friendlyApiMessage(err, 'Could not accept rematch.'));
    } finally {
      setRematchBusy(false);
    }
  }

  async function copyCode() {
    try {
      await navigator.clipboard.writeText(roomCode);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1500);
    } catch {
      setCopied(false);
    }
  }

  async function shareRoom() {
    const url = new URL(`/room/${roomCode}`, window.location.origin).toString();
    try {
      if (navigator.share) await navigator.share({ title: 'Join my Fut-guess game', text: `Join my football guessing game with room code ${roomCode}.`, url });
      else await navigator.clipboard.writeText(url);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1500);
    } catch {
      // User cancellation is normal; clipboard errors are shown by the existing copy control.
    }
  }

  async function handleImageFailure() {
    if (!match || !room.session || imageFailureBusy) return;
    setImageFailureBusy(true);
    try {
      await api.reportImageFailure({ roomCode: room.session.roomCode, playerId: room.session.playerId, matchId: match.id, turnNumber: match.turnNumber });
      await room.refresh();
    } catch (err) {
      room.setActionError(friendlyApiMessage(err, 'Could not report the image problem. Refresh the room and try again.'));
    } finally {
      setImageFailureBusy(false);
    }
  }

  if (!roomCode || roomCode.length !== 6) {
    return <div className="room-panel room-message">Invalid room code. <Link className="text-pink underline" to="/">Go home</Link></div>;
  }

  if (room.loading && !state) {
    return (
      <motion.div className="room-panel room-message" initial="initial" animate="animate" variants={surfaceVariants} transition={uiTransition}>
        Loading room...
      </motion.div>
    );
  }

  // No session on this device: offer join (online only).
  if (!room.session) {
    return (
      <motion.main className="room-join" initial="initial" animate="animate" variants={surfaceVariants} transition={uiTransition}>
        <div className="room-join-panel">
          <p className="text-sm font-semibold uppercase tracking-[0.18em] text-muted">Join room</p>
          <h1 className="mt-2 text-3xl font-black text-ink">Room {formatCode(roomCode)}</h1>
          <p className="mt-2 text-muted">Enter a display name to join this private room as Player 2.</p>
          <form onSubmit={handleJoin} className="mt-6 space-y-4">
            <div>
              <label className="label" htmlFor="join-name">Display name (optional)</label>
              <input id="join-name" className="input" value={joinName} onChange={(e) => setJoinName(e.target.value)} maxLength={24} placeholder="Player 2" />
            </div>
            <AnimatePresence initial={false}>
              {joinError && (
                <motion.div key="join-error" className="room-alert room-alert-error" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} transition={feedbackTransition}>
                  {joinError}
                </motion.div>
              )}
              {room.error && (
                <motion.div key="room-error" className="room-alert room-alert-error" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} transition={feedbackTransition}>
                  {room.error}
                </motion.div>
              )}
            </AnimatePresence>
            <button type="submit" className="btn-primary w-full" disabled={joinBusy}>{joinBusy ? 'Joining...' : 'Join room'}</button>
          </form>
          <p className="mt-4 text-xs text-ink/45">If this is a same-device room, open it on the original device where it was created.</p>
          <Link to="/" className="mt-4 inline-block text-sm text-muted underline">Back to home</Link>
        </div>
      </motion.main>
    );
  }

  if (!state) {
    return (
      <motion.div className="room-panel room-message" initial="initial" animate="animate" variants={surfaceVariants} transition={uiTransition}>
        <div className="text-muted">{room.error ?? 'Room not found.'}</div>
        <Link to="/" className="mt-4 inline-block text-sm text-pink underline">Back to home</Link>
      </motion.div>
    );
  }

  const category = getCategory(state.room.categoryId);

  return (
    <main className="room-page">
      <div className="room-heading">
        <div>
          <p className="eyebrow">
            <Sparkles size={14} className="text-pink" aria-hidden="true" />
            {isSameDevice ? 'Same-device game' : 'Private room'}
          </p>
          <div className="mt-2 flex flex-wrap items-center gap-3">
            <h1 className="room-title">{isSameDevice ? (category?.label ?? 'Same-device game') : formatCode(state.room.roomCode)}</h1>
            {!isSameDevice && (
              <button type="button" onClick={copyCode} className="btn-secondary room-copy-code px-3 py-2 text-sm" aria-label="Copy room code">
                <Copy size={15} />
                  {copied ? 'Copied!' : 'Copy code'}
              </button>
            )}
            {!isSameDevice && (
              <button type="button" onClick={() => void shareRoom()} className="btn-secondary room-copy-code px-3 py-2 text-sm" aria-label="Share room invitation">
                <Share2 size={15} /> Share invite
              </button>
            )}
            {!isSameDevice && (
              <span className="room-category">
                {category?.logo && (
                  <img src={category.logo} alt="" aria-hidden="true" className="h-5 w-5 object-contain" />
                )}
                {category?.label ?? state.room.categoryId}
              </span>
            )}
            {isSameDevice && (
              <span className="room-mode">
                Pass & play
              </span>
            )}
          </div>
        </div>
        <div className="room-actions">
          <button type="button" onClick={() => void room.refresh()} className="btn-secondary" aria-label="Refresh room state"><RefreshCw size={16} /> Refresh</button>
          <button type="button" onClick={handleLeave} className="btn-secondary" aria-label={isSameDevice ? 'Exit game' : 'Leave room'}><LogOut size={16} /> {isSameDevice ? 'Exit' : 'Leave room'}</button>
        </div>
      </div>

      <AnimatePresence initial={false}>
        {room.error && (
          <motion.div key="room-status-error" role="status" aria-live="polite" className="room-alert room-alert-warning" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} transition={feedbackTransition}>
            {room.error}
          </motion.div>
        )}
        {room.actionError && (
          <motion.div key="room-action-error" role="alert" className="room-alert room-alert-error" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} transition={feedbackTransition}>
            {room.actionError}
          </motion.div>
        )}
      </AnimatePresence>

      <motion.div className="room-layout" initial="initial" animate="animate" variants={surfaceVariants} transition={uiTransition}>
        <div className="room-column">
        <section className="room-panel">
          <h2 className="room-section-title"><Users size={17} aria-hidden="true" /> Players</h2>
          <div className="room-player-list">
            {[1, 2].map((num) => {
              const p = state.players.find((pl) => pl.playerNumber === num);
              const isYou = p?.id === you?.playerId;
              const isTurn = !!(match && match.status === 'active' && p?.id === match.currentPlayerId);
              return (
                <div key={num} className={`player-card ${isTurn ? 'player-current' : ''}`}>
                  <div className="flex items-center justify-between gap-3">
                    <div>
                      <div className="font-semibold text-ink">
                        {p ? p.displayName : `Waiting for Player ${num}...`}
                        {isYou ? <span className="ml-2 text-xs font-medium text-pink">{isSameDevice ? '(current)' : '(you)'}</span> : null}
                      </div>
                      <div className="mt-1 text-sm text-muted">
                        Player {num}{p?.isCreator ? ' • Creator' : ''}{p ? ` • ${p.connectionStatus}` : ''}
                      </div>
                    </div>
                    {isTurn && <span className="active-turn-label">Active turn</span>}
                  </div>
                </div>
              );
            })}
          </div>

          {state.room.status === 'waiting' && (
            <div className="mt-6 space-y-4">
              <p className="text-sm text-muted">
                {isSameDevice
                  ? 'Both players are on this device. Start when you are ready.'
                  : state.players.length < 2
                    ? 'Share the room code with one friend. The match can start once both players are here.'
                    : you?.isCreator
                      ? 'Both players are here. Start the match when ready.'
                      : 'Both players are here. Waiting for the creator to start the match.'}
              </p>
              {you?.isCreator && (
                <button type="button" className="btn-primary w-full" onClick={handleStart} disabled={startBusy || state.players.length < 2}>
                  {startBusy ? 'Preparing first player...' : 'Start game'}
                </button>
              )}
              {startBusy && (
                <p className="text-sm text-muted" role="status" aria-live="polite">
                  Checking a player photo and starting the match. Keep this page open.
                  {startElapsedSeconds >= 8 ? ' This is taking longer than usual; the game will show a clear error if the image cannot be prepared.' : ''}
                </p>
              )}
            </div>
          )}

          {match && match.status !== 'active' && (
            <div className="room-subsection">
              <h3>Rematch</h3>
              <p className="mt-1 text-sm text-muted">
                {isSameDevice ? 'Play again on this device. You can change category.' : 'Both players must accept. You can change category.'}
              </p>
              <div className="mt-4">
                <label className="label" htmlFor="rematch-category">Category</label>
                <select
                  id="rematch-category"
                  className="input"
                  value={rematchCategory || state.room.categoryId}
                  onChange={(e) => setRematchCategory(e.target.value)}
                >
                  {CATEGORIES.map((c) => <option key={c.id} value={c.id}>{c.label}</option>)}
                </select>
              </div>

              {state.pendingRematch ? (
                <div className="room-rematch">
                  <p className="text-sm text-ink/80">
                    Rematch requested by{' '}
                    <span className="font-semibold text-ink">
                      {state.players.find((p) => p.id === state.pendingRematch?.requestedByPlayerId)?.displayName ?? 'a player'}
                    </span>
                    {' '}({getCategory(state.pendingRematch.categoryId)?.label ?? state.pendingRematch.categoryId}).
                  </p>
                  {isSameDevice ? (
                    <button type="button" className="btn-primary mt-4 w-full" onClick={handleRematchAccept} disabled={rematchBusy}>
                      {rematchBusy ? 'Starting...' : 'Play again'}
                    </button>
                  ) : state.pendingRematch.requestedByPlayerId === you?.playerId ? (
                    <p className="mt-3 text-sm text-pink">Waiting for the other player to accept...</p>
                  ) : (
                    <button type="button" className="btn-primary mt-4 w-full" onClick={handleRematchAccept} disabled={rematchBusy}>
                      {rematchBusy ? 'Accepting...' : 'Accept rematch'}
                    </button>
                  )}
                </div>
              ) : (
                <button type="button" className="btn-primary mt-4 w-full" onClick={handleRematchRequest} disabled={rematchBusy}>
                  {rematchBusy ? 'Starting...' : isSameDevice ? 'Play again' : 'Request rematch'}
                </button>
              )}
            </div>
          )}
        </section>
        </div>

        <section className="room-game-panel">
          <AnimatePresence mode="wait" initial={false}>
          {!match && state.room.status === 'waiting' && (
            <motion.div key="waiting" className="game-waiting flex min-h-[320px] flex-col items-center justify-center text-center" initial="initial" animate="animate" exit="exit" variants={surfaceVariants} transition={uiTransition}>
              <div className="state-label">
                {isSameDevice ? 'Pass & play' : 'Waiting room'}
              </div>
              <h2 className="mt-5 text-2xl font-bold text-ink">Ready when you are</h2>
              <p className="mt-3 max-w-md text-muted">
                {isSameDevice
                  ? 'Both players are set up on this device. Start the match, then pass the device when the turn changes.'
                  : 'The creator will start the match. Both players will see the same footballer image and the same 30-second countdown.'}
              </p>
            </motion.div>
          )}

          {match && match.status === 'active' && needsPass && (
            <motion.div key={`pass:${turnKey ?? 'turn'}`} className="game-pass flex min-h-[420px] flex-col items-center justify-center text-center" initial="initial" animate="animate" exit="exit" variants={surfaceVariants} transition={uiTransition}>
              <div className="pass-label">
                Pass the device
              </div>
              <h2 className="mt-5 text-3xl font-black text-ink">
                {activePlayer?.displayName ?? 'Next player'}, it’s your turn
              </h2>
              <p className="mt-3 max-w-md text-muted">
                Hand the device to {activePlayer?.displayName ?? 'the next player'}. Don’t show the answer screen until they’re ready.
              </p>
              <button type="button" className="btn-primary mt-8 px-8" onClick={() => { setAckedTurnKey(turnKey); if (activePlayer) void room.activatePlayer(activePlayer.id); }}>
                I&apos;m {activePlayer?.displayName ?? 'ready'}
              </button>
            </motion.div>
          )}

          {match && match.status === 'active' && !needsPass && (
            <motion.div key={`turn:${turnKey ?? 'turn'}`} initial="initial" animate="animate" exit="exit" variants={surfaceVariants} transition={uiTransition}>
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <p className="text-sm font-semibold uppercase tracking-[0.18em] text-muted">Round {match.roundCount + 1}</p>
                  <h2 className="mt-1 text-2xl font-bold text-ink">
                    {isActivePlayer ? 'Your turn' : `${activePlayer?.displayName ?? 'Opponent'}'s turn`}
                  </h2>
                  {isSameDevice && activePlayer && (
                    <p className="mt-1 text-sm text-pink">{activePlayer.displayName} is answering now</p>
                  )}
                </div>
                <div className={`timer-state ${timeLeft <= 5 ? 'timer-urgent' : ''}`}>
                  <div className="flex items-center justify-center gap-1 text-xs font-semibold uppercase tracking-[0.18em]"><Timer size={12} /> Time left</div>
                  <div className="text-3xl font-black" aria-live="polite">{timeLeft}s</div>
                </div>
              </div>

              <div className="image-frame mt-6 overflow-hidden">
                {match.currentImageUrl ? (
                  imageFailedKey === turnKey ? (
                    <div className="flex h-[340px] flex-col items-center justify-center gap-3 bg-[#faf9f6] px-4 text-center text-muted" role="status">
                      <p>The player photo did not load.</p>
                      <div className="flex flex-wrap justify-center gap-2">
                        <button type="button" className="btn-secondary" onClick={() => { setImageFailedKey(null); setImageRetry((value) => value + 1); }}>Retry image</button>
                        <button type="button" className="btn-secondary" onClick={() => void handleImageFailure()} disabled={imageFailureBusy}>{imageFailureBusy ? 'Reporting...' : 'End game with technical issue'}</button>
                      </div>
                    </div>
                  ) : <motion.img
                    key={`${turnKey ?? 'img'}:${imageRetry}`}
                    src={match.currentImageUrl || '/player-placeholder.svg'}
                    alt="Footballer to guess"
                    className="mx-auto h-[340px] w-full max-w-[420px] object-contain bg-[#faf9f6]"
                    initial={{ opacity: 0.72, scale: 0.99 }}
                    animate={imageLoadedKey === turnKey ? { opacity: 1, scale: 1 } : { opacity: 0.72, scale: 0.99 }}
                    transition={feedbackTransition}
                    loading="eager"
                    fetchPriority="high"
                    decoding="async"
                    onLoad={(event) => handleActiveImageLoad(event.currentTarget, turnKey)}
                    onError={() => {
                      recordPerformanceMetric('image_load_failure', 1);
                      setImageFailedKey(turnKey);
                    }}
                  />
                ) : (
                  <div className="flex h-[340px] items-center justify-center bg-[#faf9f6] text-muted">Loading image...</div>
                )}
              </div>

              <div className="mt-6">
                {isActivePlayer ? (
                  <form onSubmit={handleSubmit} className="space-y-3">
                    <label className="label" htmlFor="answer">Your answer</label>
                    <div className="flex flex-col gap-3 sm:flex-row">
                      <input
                        id="answer"
                        className="input"
                        value={answer}
                        onChange={(e) => setAnswer(e.target.value)}
                        placeholder="Type the footballer's name"
                        maxLength={80}
                        autoComplete="off"
                        disabled={submitBusy || timeLeft <= 0}
                      />
                      <button type="submit" className="btn-primary sm:min-w-[140px]" aria-busy={submitBusy} disabled={submitBusy || !answer.trim() || timeLeft <= 0}>
                        {submitBusy ? 'Submitting...' : 'Submit'}
                      </button>
                    </div>
                    {submitBusy && <p className="text-sm text-muted" role="status" aria-live="polite">Checking your answer and updating the turn…</p>}
                    <p className="text-sm text-muted">Full names and common aliases are accepted. Wrong answer ends the match.</p>
                  </form>
                ) : (
                  <div className="rounded-xl border border-ink/10 bg-[#faf9f6] px-4 py-4 text-ink/80">
                    Waiting for <span className="font-semibold text-ink">{activePlayer?.displayName ?? 'the other player'}</span> to answer...
                  </div>
                )}
              </div>
            </motion.div>
          )}

          {match && match.status !== 'active' && (
            <motion.div key={match.id + ':' + match.status} className="result-surface" initial="initial" animate="animate" exit="exit" variants={surfaceVariants} transition={uiTransition}>
            <ResultPanel
              matchStatus={match.status}
              endReason={match.endReason}
              winnerPlayerId={match.winnerPlayerId}
              youId={you?.playerId ?? ''}
              players={state.players}
              correctAnswersByPlayer={match.correctAnswersByPlayer}
              roundCount={match.roundCount}
              correctName={match.currentPlayerName}
              isSameDevice={isSameDevice}
            />
            </motion.div>
          )}
          </AnimatePresence>
        </section>
      </motion.div>
    </main>
  );
}

function ResultPanel(props: {
  matchStatus: 'active' | 'completed' | 'draw' | 'technical_failure';
  endReason: string | null;
  winnerPlayerId: string | null;
  youId: string;
  players: Array<{ id: string; displayName: string; playerNumber: 1 | 2 }>;
  correctAnswersByPlayer: Record<string, number>;
  roundCount: number;
  correctName: string | null;
  isSameDevice: boolean;
}) {
  const { matchStatus, endReason, winnerPlayerId, youId, players, correctAnswersByPlayer, roundCount, correctName, isSameDevice } = props;
  const winner = players.find((p) => p.id === winnerPlayerId) ?? null;

  let title = 'Match ended';
  let tone = 'text-ink';
  let detail = '';

  if (matchStatus === 'completed') {
    if (isSameDevice) {
      title = winner ? `${winner.displayName} wins!` : 'Match completed';
      tone = 'text-green-700';
    } else {
      const youWon = winnerPlayerId === youId;
      title = youWon ? 'You won!' : 'You lost';
      tone = youWon ? 'text-pink' : 'text-red-700';
    }
    detail = endReason === 'timeout'
      ? 'The match ended on a timeout.'
      : endReason === 'wrong_answer'
        ? 'The match ended on an incorrect answer.'
        : 'The match ended.';
  } else if (matchStatus === 'draw') {
    title = 'Draw';
    tone = 'text-amber-800';
    detail = 'A player left or disconnected. No winner is awarded.';
  } else if (matchStatus === 'technical_failure') {
    title = 'Technical issue';
    tone = 'text-amber-800';
    detail = 'The match ended because of a technical problem. No winner and no penalty.';
  }

  return (
    <div className="result-panel">
      <p className="eyebrow"><Trophy size={14} className="text-pink" aria-hidden="true" /> Result</p>
      <h2 className={`result-heading ${tone}`}>{title}</h2>
      <p className="mt-3 text-muted">{detail}</p>

      {correctName && matchStatus === 'completed' && (
          <div className="result-answer">
          <div className="text-sm text-muted">Correct answer</div>
          <div className="mt-1 text-xl font-bold text-ink">{correctName}</div>
        </div>
      )}

      <div className="mt-6 grid gap-3 sm:grid-cols-2">
        {players.map((p) => (
          <div key={p.id} className="score-card">
            <div className="text-sm text-muted">
              {p.displayName}
              {!isSameDevice && p.id === youId ? ' (you)' : ''}
              {isSameDevice && p.id === winnerPlayerId ? ' (winner)' : ''}
            </div>
            <div className="mt-2 text-3xl font-black text-pink">{correctAnswersByPlayer[p.id] ?? 0}</div>
            <div className="mt-1 text-sm text-muted">Correct answers</div>
          </div>
        ))}
      </div>

      <div className="mt-4 rounded-xl border border-ink/10 bg-[#faf9f6] px-4 py-4 text-sm text-muted">
        Rounds completed (correct turns): <span className="font-semibold text-ink">{roundCount}</span>
      </div>
    </div>
  );
}
