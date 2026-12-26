import { useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { ArrowLeft, Lightbulb, RefreshCw } from 'lucide-react';
import { CATEGORIES } from '../../shared/categories';
import { api } from '../lib/api';
import { friendlyApiMessage } from '../lib/errors';
import { recordPerformanceMetric } from '../lib/performance';

type Challenge = Awaited<ReturnType<typeof api.newPracticeChallenge>>;

export function PracticePage() {
  const [categoryId, setCategoryId] = useState('europe-top5');
  const [challenge, setChallenge] = useState<Challenge | null>(null);
  const [cluesShown, setCluesShown] = useState(1);
  const [answer, setAnswer] = useState('');
  const [attemptsRemaining, setAttemptsRemaining] = useState(5);
  const [result, setResult] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [imageRetry, setImageRetry] = useState(0);
  const [imageFailed, setImageFailed] = useState(false);
  const [imageLoaded, setImageLoaded] = useState(false);
  const imageLoadStartedAtRef = useRef<number | null>(null);

  const clues = challenge ? [
    `Competition: ${challenge.categoryLabel}`,
    `Position: ${challenge.position || 'No position listed'}`,
    `Nationality: ${challenge.nationality || 'No nationality listed'}`,
  ] : [];

  async function startChallenge() {
    setBusy(true);
    setError(null);
    setResult(null);
    setFeedback(null);
    setAnswer('');
    setCluesShown(1);
    setAttemptsRemaining(5);
    setImageFailed(false);
    setImageLoaded(false);
    try {
      const nextChallenge = await api.newPracticeChallenge({ categoryId });
      imageLoadStartedAtRef.current = performance.now();
      setChallenge(nextChallenge);
    } catch (err) {
      setChallenge(null);
      setError(friendlyApiMessage(err, 'Could not load a practice player. Please try again.'));
    } finally {
      setBusy(false);
    }
  }

  async function submitGuess(event: React.FormEvent) {
    event.preventDefault();
    if (!challenge || !answer.trim() || busy || result) return;
    setBusy(true);
    const submittedAt = performance.now();
    setError(null);
    setFeedback(null);
    try {
      const response = await api.guessPracticeChallenge({ challengeId: challenge.challengeId, answer: answer.trim() });
      setAttemptsRemaining(response.attemptsRemaining);
      if (response.correct) setResult(`Correct! The player was ${response.answer}.`);
      else if (response.finished) setResult(`Out of guesses. The player was ${response.answer}.`);
      else {
        setFeedback('Not quite. Try another name or reveal a clue.');
        setCluesShown((value) => Math.min(clues.length, value + 1));
      }
      setAnswer('');
      await new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve())));
      recordPerformanceMetric('guess_to_state_visible_ms', performance.now() - submittedAt);
    } catch (err) {
      setError(friendlyApiMessage(err, 'Could not submit that guess.'));
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="play-page">
      <Link className="nav-action inline-flex items-center gap-2" to="/play"><ArrowLeft size={16} /> Back to duel setup</Link>
      <header className="play-page-heading mt-6">
        <p className="home-kicker">Practice mode</p>
        <h1 className="play-title">Take your time<span className="text-pink">.</span></h1>
        <p className="home-description">Guess from the database catalog. Reveal clues gradually; this mode does not affect timed duels.</p>
      </header>

      {!challenge && (
        <div className="home-form mt-6 max-w-xl">
          <label className="label" htmlFor="practice-category">Competition</label>
          <select id="practice-category" className="input mt-2" value={categoryId} onChange={(event) => setCategoryId(event.target.value)}>
            {CATEGORIES.map((category) => <option key={category.id} value={category.id}>{category.label}</option>)}
          </select>
          <button type="button" className="btn-primary mt-4 w-full" onClick={() => void startChallenge()} disabled={busy}>{busy ? 'Finding a player...' : 'Start practice round'}</button>
        </div>
      )}

      {challenge && (
        <div className="room-game-panel mt-6 max-w-3xl">
          <div className="image-frame overflow-hidden">
            {imageFailed ? (
              <div className="flex h-[340px] flex-col items-center justify-center gap-3 bg-[#faf9f6] text-muted" role="status">
                <p>The player photo did not load.</p>
                <button type="button" className="btn-secondary" onClick={() => { setImageFailed(false); setImageRetry((value) => value + 1); }}>Retry image</button>
              </div>
            ) : <img
              key={imageRetry}
              src={challenge.imageUrl}
              alt="Footballer to guess"
              className={`mx-auto h-[340px] w-full max-w-[420px] object-contain bg-[#faf9f6] transition-opacity duration-150 motion-reduce:transition-none ${imageLoaded ? 'opacity-100' : 'opacity-75'}`}
              loading="eager"
              fetchPriority="high"
              decoding="async"
              onLoad={(event) => {
                // Let the browser finish decoding before reporting the photo as visible.
                const image = event.currentTarget;
                void image.decode().catch(() => {}).then(() => requestAnimationFrame(() => {
                  setImageLoaded(true);
                  if (imageLoadStartedAtRef.current !== null) {
                    recordPerformanceMetric('image_load_ms', performance.now() - imageLoadStartedAtRef.current);
                    imageLoadStartedAtRef.current = null;
                  }
                }));
              }}
              onError={() => {
                recordPerformanceMetric('image_load_failure', 1);
                setImageFailed(true);
              }}
            />}
          </div>
          <div className="mt-5 space-y-2" aria-live="polite">
            {clues.slice(0, cluesShown).map((clue) => <p key={clue} className="rounded-lg bg-[#faf9f6] px-4 py-3 text-ink">{clue}</p>)}
          </div>
          {cluesShown < clues.length && !result && <button type="button" className="btn-secondary mt-3" onClick={() => setCluesShown((value) => Math.min(clues.length, value + 1))}><Lightbulb size={16} /> Reveal a clue</button>}
          <form onSubmit={(event) => void submitGuess(event)} className="mt-5 space-y-3">
            <label className="label" htmlFor="practice-answer">Your answer · {attemptsRemaining} guesses left</label>
            <div className="flex flex-col gap-3 sm:flex-row">
              <input id="practice-answer" className="input" maxLength={80} value={answer} onChange={(event) => setAnswer(event.target.value)} placeholder="Type the footballer's name" disabled={busy || !!result || imageFailed} />
              <button type="submit" className="btn-primary sm:min-w-[140px]" aria-busy={busy} disabled={busy || !answer.trim() || !!result || imageFailed}>{busy ? 'Checking...' : 'Guess'}</button>
            </div>
            {busy && challenge && <p className="text-sm text-muted" role="status" aria-live="polite">Checking your guess…</p>}
          </form>
          {feedback && <p className="room-alert room-alert-warning mt-4" role="status">{feedback}</p>}
          {result && <p className="room-alert room-alert-warning mt-4" role="status">{result}</p>}
          {error && <p className="room-alert room-alert-error mt-4" role="alert">{error}</p>}
          <button type="button" className="btn-secondary mt-4" onClick={() => void startChallenge()} disabled={busy}><RefreshCw size={16} /> New player</button>
        </div>
      )}

      {error && !challenge && <p className="room-alert room-alert-error mt-4 max-w-xl" role="alert">{error}</p>}
    </section>
  );
}
