import { lazy, Suspense, useEffect } from 'react';
import { AnimatePresence, motion, MotionConfig } from 'motion/react';
import { Link, useLocation, Navigate, Route, Routes } from 'react-router-dom';
import { uiTransition } from './lib/motion';
import { loadPracticePage, loadRoomPage } from './lib/lazyPages';
import { HomeInfoPage } from './pages/HomeInfoPage';
import { HomePage } from './pages/HomePage';

const RoomPage = lazy(loadRoomPage);
const PracticePage = lazy(loadPracticePage);

function RouteLoading() {
  return <div className="mx-auto mt-8 max-w-3xl rounded-xl border border-ink/10 bg-white px-5 py-4 text-sm text-muted" role="status" aria-live="polite">Opening the game…</div>;
}

export function App() {
  const location = useLocation();
  const isHome = location.pathname === '/';
  const isPlay = location.pathname === '/play';
  const isPractice = location.pathname === '/practice';

  useEffect(() => {
    document.title = isHome ? 'Fut-guess' : isPlay ? 'Play a game · Fut-guess' : isPractice ? 'Practice · Fut-guess' : 'Room · Fut-guess';
  }, [isHome, isPlay, isPractice]);

  return (
    <MotionConfig reducedMotion="user">
      <div className="site-shell">
        <a className="skip-link" href="#main-content">Skip to game</a>
        <div className="site-topbar" aria-label="Game information">
          <span className="topbar-status"><i className="status-dot" aria-hidden="true" /> Private 1v1 football quiz</span>
          <span className="topbar-note">30 seconds · One image · One name</span>
          <span className="topbar-side">Free to play</span>
        </div>
        <div className="site-wrap">
          <header className="site-header">
            <a href="/" className="site-brand" aria-label="Fut-guess home">
              <img src="/logo.svg" alt="" aria-hidden="true" />
              <span>Fut-guess</span>
            </a>
            <nav className="site-nav" aria-label="Main navigation">
              {isHome && <Link className="nav-action" to="/play">Play a game <span aria-hidden="true">→</span></Link>}
              {isPlay && <Link className="nav-action" to="/">Home <span aria-hidden="true">←</span></Link>}
              {isPractice && <Link className="nav-action" to="/play">Play a duel <span aria-hidden="true">→</span></Link>}
              {!isPractice && <Link className="nav-action" to="/practice">Practice <span aria-hidden="true">→</span></Link>}
            </nav>
          </header>
        </div>

        <main id="main-content" className="site-content" tabIndex={-1}>
          <AnimatePresence mode="wait" initial={false}>
            <motion.div
              key={location.pathname}
              initial={{ opacity: 0, y: 8 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -8 }}
              transition={uiTransition}
            >
              <Routes location={location}>
                <Route path="/" element={<HomeInfoPage />} />
                <Route path="/play" element={<HomePage />} />
                <Route path="/practice" element={<Suspense fallback={<RouteLoading />}><PracticePage /></Suspense>} />
                <Route path="/room/:roomCode" element={<Suspense fallback={<RouteLoading />}><RoomPage /></Suspense>} />
                <Route path="*" element={<Navigate to="/" replace />} />
              </Routes>
            </motion.div>
          </AnimatePresence>
        </main>
      </div>
    </MotionConfig>
  );
}
