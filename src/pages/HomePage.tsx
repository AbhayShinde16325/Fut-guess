import { useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import { useNavigate } from 'react-router-dom';
import { ArrowRight, Gamepad2, Globe, Lock, Users } from 'lucide-react';
import { CATEGORIES } from '../../shared/categories';
import { feedbackTransition, uiTransition } from '../lib/motion';
import { api } from '../lib/api';
import { saveSession, saveSessionBundle } from '../lib/session';
import { friendlyApiMessage } from '../lib/errors';
import { preloadRoomPage } from '../lib/lazyPages';
import { trackEvent } from '../lib/analytics';
import { setRoomHandoff } from '../lib/roomHandoff';

export function HomePage() {
  const navigate = useNavigate();
  const [categoryId, setCategoryId] = useState('europe-top5');
  const [mode, setMode] = useState<'online' | 'same_device'>('online');
  const [createName, setCreateName] = useState('');
  const [secondName, setSecondName] = useState('');
  const [joinName, setJoinName] = useState('');
  const [roomCode, setRoomCode] = useState('');
  const [busy, setBusy] = useState<'create' | 'join' | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function handleCreate(e: React.FormEvent) {
    e.preventDefault();
    preloadRoomPage();
    setError(null);
    setBusy('create');
    trackEvent({ event: 'room_create_clicked', categoryId, mode });
    try {
      const res = await api.createRoom({ categoryId, displayName: createName.trim() || undefined, mode, secondDisplayName: mode === 'same_device' ? (secondName.trim() || undefined) : undefined });
      if (res.mode === 'same_device' && res.players?.length) {
        saveSessionBundle({ roomCode: res.roomCode, roomId: res.roomId, mode: 'same_device', activePlayerId: res.playerId, sessions: res.players.map((p) => ({ roomCode: res.roomCode, roomId: res.roomId, playerId: p.playerId, playerNumber: p.playerNumber })) });
      } else {
        saveSession({ roomCode: res.roomCode, roomId: res.roomId, playerId: res.playerId, playerNumber: res.playerNumber });
      }
      if (res.state) {
        setRoomHandoff(res.state, res.playerId);
      }
      navigate(`/room/${res.roomCode}`);
    } catch (err) { setError(friendlyApiMessage(err, 'Could not create room.')); } finally { setBusy(null); }
  }

  async function handleJoin(e: React.FormEvent) {
    e.preventDefault();
    preloadRoomPage();
    setError(null);
    setBusy('join');
    trackEvent({ event: 'room_join_clicked' });
    try {
      const code = roomCode.trim().toUpperCase();
      const res = await api.joinRoom({ roomCode: code, displayName: joinName.trim() || undefined });
      saveSession({ roomCode: res.roomCode, roomId: res.roomId, playerId: res.playerId, playerNumber: res.playerNumber });
      navigate(`/room/${res.roomCode}`);
    } catch (err) { setError(friendlyApiMessage(err, 'Could not join room.')); } finally { setBusy(null); }
  }

  return (
    <motion.div
      className="play-page"
      initial="hidden"
      animate="visible"
      variants={{ hidden: {}, visible: { transition: { staggerChildren: 0.06 } } }}
    >
      <motion.section
        className="play-categories"
        variants={{ hidden: { opacity: 0, y: 8 }, visible: { opacity: 1, y: 0 } }}
        transition={uiTransition}
      >
        <header className="play-page-heading">
          <p className="home-kicker">
            <span className="color-dots" aria-hidden="true"><i style={{ background: 'var(--pink)' }} /><i style={{ background: 'var(--yellow)' }} /><i style={{ background: 'var(--cyan)' }} /></span>
            Set up a match
          </p>
          <h1 className="play-title">Choose your competition<span className="text-pink">.</span></h1>
          <p className="home-description">Pick the player pool, then create a room or join a friend.</p>
        </header>
        <div className="category-section">
          <div className="category-heading">
            <h2>Choose category</h2>
            <span>{String(CATEGORIES.length - 1).padStart(2, '0')} available</span>
          </div>
          <div className="category-list" role="radiogroup" aria-label="Choose a football category">
            {CATEGORIES.map((category, index) => {
              const available = category.id !== 'world-cup';
              return (
              <motion.label
                key={category.id}
                className={`category-option ${categoryId === category.id ? 'is-selected' : ''} ${available ? '' : 'is-disabled'}`}
                aria-disabled={!available}
                whileHover={available ? { x: 3 } : undefined}
                whileTap={{ scale: 0.995 }}
                transition={feedbackTransition}
              >
                <input
                  type="radio"
                  name="category"
                  value={category.id}
                  checked={categoryId === category.id}
                  disabled={!available}
                  onChange={() => { if (available) setCategoryId(category.id); }}
                  className="sr-only"
                />
                <span className="category-index" aria-hidden="true">{String(index + 1).padStart(2, '0')}</span>
                <span className="category-mark">
                  <img src={category.logo} alt={category.logoAlt} loading="lazy" />
                </span>
                <span className="category-copy">
                  <span className="category-name">{category.label}</span>
                  <span className="category-description">{category.description}</span>
                </span>
                <span className="category-select" aria-hidden="true">{available ? (categoryId === category.id ? 'Selected' : 'Select') : 'No players yet'}</span>
              </motion.label>
              );
            })}
          </div>
        </div>
      </motion.section>

      <motion.section
        className="home-actions"
        variants={{ hidden: { opacity: 0, y: 8 }, visible: { opacity: 1, y: 0 } }}
        transition={uiTransition}
      >
        <motion.form
          onSubmit={handleCreate}
          className="home-form"
          variants={{ hidden: { opacity: 0, y: 8 }, visible: { opacity: 1, y: 0 } }}
          transition={uiTransition}
        >
          <div className="home-form-head">
            <div>
              <p className="home-form-index">01 / Create</p>
              <h2 className="home-form-title">Create a game</h2>
            </div>
            <span className="home-form-icon"><Gamepad2 size={19} aria-hidden="true" /></span>
          </div>

          <div className="mode-switch">
            <button type="button" onClick={() => setMode('online')} className={`mode-button px-3 py-2.5 text-sm font-semibold ${mode === 'online' ? 'bg-ink text-white' : 'text-ink/60 hover:text-ink'}`}>
              <span className="inline-flex items-center gap-2"><Globe size={15} /> Online</span>
            </button>
            <button type="button" onClick={() => setMode('same_device')} className={`mode-button px-3 py-2.5 text-sm font-semibold ${mode === 'same_device' ? 'bg-ink text-white' : 'text-ink/60 hover:text-ink'}`}>
              <span className="inline-flex items-center gap-2"><Users size={15} /> Same device</span>
            </button>
          </div>

          <div className="home-fields">
            <div>
              <label className="label" htmlFor="create-name">Player 1 name (optional)</label>
              <input id="create-name" className="input" value={createName} onChange={(e) => setCreateName(e.target.value)} placeholder="Player 1" maxLength={24} />
            </div>
            <AnimatePresence initial={false}>
              {mode === 'same_device' && (
                <motion.div
                  key="second-player-name"
                  initial={{ opacity: 0, y: 8 }}
                  animate={{ opacity: 1, y: 0 }}
                  exit={{ opacity: 0, y: -4 }}
                  transition={feedbackTransition}
                >
                  <label className="label" htmlFor="create-name-p2">Player 2 name (optional)</label>
                  <input id="create-name-p2" className="input" value={secondName} onChange={(e) => setSecondName(e.target.value)} placeholder="Player 2" maxLength={24} />
                </motion.div>
              )}
            </AnimatePresence>
          </div>

          <div className="home-context">
            {(() => {
              const selected = CATEGORIES.find((c) => c.id === categoryId);
              return (
                <div className="flex items-center gap-3">
                  {selected && (
                    <div className="home-context-mark">
                      <img src={selected.logo} alt="" aria-hidden="true" className="h-full w-full object-contain" />
                    </div>
                  )}
                  <div>
                    <span className="font-semibold text-ink">{selected?.label}</span>
                    <span className="ml-2">{mode === 'same_device' ? 'Pass & play on this device.' : "You'll get a code to share."}</span>
                  </div>
                </div>
              );
            })()}
          </div>

          <button type="submit" className="btn-primary mt-5 w-full" disabled={busy !== null}>
            {busy === 'create' ? (mode === 'same_device' ? 'Preparing first player...' : 'Creating room...') : mode === 'same_device' ? 'Start same-device game' : 'Create room'}
            {busy !== 'create' && <ArrowRight size={18} />}
          </button>
          {busy === 'create' && mode === 'same_device' && (
            <p className="mt-3 text-sm text-muted" role="status" aria-live="polite">Finding a verified player photo and starting your match. This can take a few seconds.</p>
          )}
        </motion.form>

        <motion.form
          onSubmit={handleJoin}
          className="home-form"
          variants={{ hidden: { opacity: 0, y: 8 }, visible: { opacity: 1, y: 0 } }}
          transition={uiTransition}
        >
          <div className="home-form-head">
            <div>
              <p className="home-form-index">02 / Join</p>
              <h2 className="home-form-title">Join a room</h2>
            </div>
            <span className="home-form-icon" style={{ background: 'var(--cyan)' }}><Lock size={18} aria-hidden="true" /></span>
          </div>
          <div className="home-fields">
            <div>
              <label className="label" htmlFor="room-code">Room code</label>
              <input id="room-code" className="input uppercase tracking-[0.25em]" value={roomCode} onChange={(e) => setRoomCode(e.target.value.toUpperCase())} placeholder="ABC123" maxLength={6} minLength={6} required />
            </div>
            <div>
              <label className="label" htmlFor="join-name">Display name (optional)</label>
              <input id="join-name" className="input" value={joinName} onChange={(e) => setJoinName(e.target.value)} placeholder="Player 2" maxLength={24} />
            </div>
          </div>
          <button type="submit" className="btn-secondary mt-5 w-full" disabled={busy !== null}>
            {busy === 'join' ? 'Joining...' : 'Join room'}
            {busy !== 'join' && <ArrowRight size={18} />}
          </button>
        </motion.form>

        <AnimatePresence initial={false}>
          {error && (
            <motion.div
              key="home-error"
              role="alert"
              className="home-error"
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              transition={feedbackTransition}
            >
              {error}
            </motion.div>
          )}
        </AnimatePresence>
      </motion.section>
    </motion.div>
  );
}
