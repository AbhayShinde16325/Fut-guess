import { motion } from 'motion/react';
import { Clock3, Gamepad2, Users } from 'lucide-react';
import { uiTransition } from '../lib/motion';

export function HomeInfoPage() {
  return (
    <motion.main
      className="home-info-page"
      initial="hidden"
      animate="visible"
      variants={{ hidden: {}, visible: { transition: { staggerChildren: 0.06 } } }}
    >
      <motion.section
        className="home-intro"
        variants={{ hidden: { opacity: 0, y: 8 }, visible: { opacity: 1, y: 0 } }}
        transition={uiTransition}
      >
        <div>
          <p className="home-kicker">
            <span className="color-dots" aria-hidden="true"><i style={{ background: 'var(--pink)' }} /><i style={{ background: 'var(--yellow)' }} /><i style={{ background: 'var(--cyan)' }} /></span>
            Footballer guessing game
          </p>
          <h1 className="home-title">
            Guess the
            <span className="block">footballer<span className="text-pink">.</span></span>
          </h1>
          <p className="home-description">
            30 seconds. One image. One name. Play online with a code or pass-and-play on the same device.
          </p>
        </div>

        <div className="home-stats" aria-label="Game format">
          <div className="home-stat">
            <div className="home-stat-label"><Clock3 size={15} aria-hidden="true" /> Timer</div>
            <strong className="home-stat-value">30s</strong>
            <span className="home-stat-note">Per turn</span>
          </div>
          <div className="home-stat">
            <div className="home-stat-label"><Users size={15} aria-hidden="true" /> Players</div>
            <strong className="home-stat-value">1v1</strong>
            <span className="home-stat-note">Online or same device</span>
          </div>
          <div className="home-stat">
            <div className="home-stat-label"><Gamepad2 size={15} aria-hidden="true" /> Mode</div>
            <strong className="home-stat-value">Sudden death</strong>
            <span className="home-stat-note">One miss ends it</span>
          </div>
        </div>
      </motion.section>
    </motion.main>
  );
}
