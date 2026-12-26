# Fut-guess design system

## Register
Product game UI with an editorial sports-poster voice. The lobby helps players configure a match; the room keeps turn, player, timer, answer, and result states immediately scannable.

## Color system
Values are wired in `src/styles/index.css` and consumed by the shell, home, forms, and room styles.

| Role | Token | Value |
|---|---|---|
| Canvas | `--bg` | `#f2f1ec` |
| Surface | `--surface` | `#faf9f6` |
| Raised surface | `--surface-raised` | `#fff` |
| Primary text | `--text` | `#0e0e0e` |
| Muted text | `--text-muted` | `#62615c` |
| Inverse muted text | `--text-inverse-muted` | `#a9a7a0` |
| Divider | `--line` | `rgba(14, 14, 14, .14)` |
| Strong divider | `--line-strong` | `rgba(14, 14, 14, .4)` |
| Dark divider | `--line-inverse` | `rgba(242, 241, 236, .16)` |
| Brand pink | `--pink` | `#fc1e89` |
| Accessible pink text | `--pink-text` | `#c8005f` |
| Pink hover | `--pink-hover` | `#ff4fa3` |
| Brand yellow | `--yellow` | `#fee23c` |
| Accessible yellow text | `--yellow-text` | `#856800` |
| Brand cyan | `--cyan` | `#20c7fc` |
| Accessible cyan text | `--cyan-text` | `#06739a` |
| Error | `--error` | `#b42318` |
| Error surface | `--error-bg` | `#fef0ee` |
| Success | `--success` | `#176b45` |

## Typography
- Display: `--font-display`, Archivo-first condensed stack, heavy weights, uppercase headings.
- Body: `--font-body`, Archivo-first system sans stack.
- Metadata: `--font-mono`, system monospace for labels, indices, codes, and utility strip.
- Display headlines use tight leading and negative tracking; body copy uses 1.45–1.55 line-height with constrained measure; metadata uses tracked uppercase.
- The reference uses self-hosted Geist and Archivo. This project has no local font files, so the site avoids remote font loading and uses existing/local system fallbacks.

## Layout and spacing
- Page gutter: `--gutter: clamp(16px, 4vw, 56px)`.
- Content maximum: `--content-width: 1680px`.
- Home (`/`): information-only overview with the game headline, description, and game-format stats.
- Play (`/play`): category selection plus create/join forms; categories and forms share an editorial split at wide widths and stack at narrow widths.
- Room: player/status column beside the primary game surface; collapses to one column, then to a single player/rematch lane on narrow screens.
- Hairline rules separate editorial groups; space carries hierarchy before additional containers.

## Components
- Primary action: `.btn-primary`, near-black fill with paper text; pink hover on fine pointers.
- Secondary action: `.btn-secondary`, transparent with dark outline; dark fill on hover.
- Segmented choice: `.mode-switch` with a dark selected mode.
- Input: `.input`, white surface and visible focus border/ring.
- Lobby surfaces: `.home-form`, rule-separated flat panels.
- Room surface: `.room-game-panel`, one quiet raised plane; game states remain keyed Motion surfaces.
- State colors always pair with text or shape. Errors use `.room-alert-error` / `.home-error`; warnings use `.room-alert-warning`; active player uses a visible “Active turn” label.

## Edges, depth, and focus
- Flat editorial structure with hairline separators; raised game panel uses `--shadow-soft` only.
- Form controls and navigation keep defined, visible interaction boundaries.
- Keyboard focus uses a 2px `--pink-text` outline with 3px offset; forced-colors uses system `Highlight`.
- Touch controls keep at least 44px interactive height where applicable.

## Motion
- Existing Motion for React system remains in place. Route and semantic game-state transitions use shared `uiTransition`, `feedbackTransition`, and `surfaceVariants` in `src/lib/motion.ts`.
- `MotionConfig reducedMotion="user"` honors OS reduced-motion preferences.
- Button press feedback uses a small CSS scale and short duration; colors and borders transition by named properties. The countdown digits themselves do not animate.

## Anti-references
- No Media Gremlin business copy, wordmark, case-study images, or sales content.
- No remote font calls, custom cursor, parallax, scroll-jacking, or perpetual decor in the gameplay UI.
- No card-within-card treatment, heavy offset shadows, or color-only game status.