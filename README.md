# Footballer Guessing Game (MVP)

Private two-player footballer guessing game built with React + TypeScript + Vite, Vercel Functions, Supabase, and API-Football.

## What this implements

- Private rooms with 6-character codes (2 players max)
- Guest sessions (no accounts) with server-validated guest tokens
- Server-authoritative 30-second turns (configurable from 5 to 120 seconds)
- Database-only player selection, with an explicit provider setting (`all`, `transfermarkt`, or `api-football`)
- On-demand image caching in Supabase Storage with a 500 MB app-level ceiling
- Realtime room sync (Supabase Realtime signal + polling fallback)
- Correct answer passes turn; wrong answer/timeout ends match
- Disconnect/leave ends match as draw
- Provider/API failure ends match as technical termination (no winner)
- Rematch flow (both players must accept, category can change)
- Shareable room invitation URLs
- Separate practice mode with gradual clues and server-side answer validation

## Project structure

```text
api/                    Vercel server functions (authoritative game logic)
  _lib/                 Supabase admin, auth, API-Football, game engine, validation
  rooms/                create/join/start/state/leave
  matches/              submit/timeout/rematch-request/rematch-accept
shared/                 Shared types/categories/constants
src/                    React frontend
supabase/migrations/    SQL schema + RLS/views/storage bucket
```
![Architecture](image.png)
## Setup

1. Install dependencies:

```bash
npm install
```

2. Create a Supabase project and run the SQL migrations (in order):

- `supabase/migrations/0001_init.sql`
- `supabase/migrations/0002_api_cache_and_quota.sql`
- `supabase/migrations/0003_game_state_constraints.sql`
- `supabase/migrations/0004_game_state_rpcs.sql`
- `supabase/migrations/0005_rematch_and_cleanup.sql`
- `supabase/migrations/0006_fix_rpc_ambiguity.sql`
- `supabase/migrations/0007_fix_commit_match_turn.sql`
- `supabase/migrations/0008_room_mode_same_device.sql`
- `supabase/migrations/0009_player_catalog_and_image_status.sql`
- `supabase/migrations/0010_fix_rematch_room_status.sql`
- `supabase/migrations/0011_security_hardening.sql`
- `supabase/migrations/0012_shared_rate_limits.sql`
- `supabase/migrations/0013_rate_limit_function_acl.sql`
- `supabase/migrations/0014_health_and_timeout_sweeper.sql`
- `supabase/migrations/0015_catalog_selection_and_coverage.sql`
- `supabase/migrations/0016_practice_challenges.sql`
- `supabase/migrations/0017_single_name_aliases.sql`
- `supabase/migrations/0018_single_name_acceptance.sql`
- `supabase/migrations/0019_match_signals_and_image_warmup.sql`

3. Create environment variables (see `.env.example`).

For local Vercel dev, set server vars in `.env`/Vercel project settings. For Vite client vars, use `VITE_*`.

Required:

```env
VITE_SUPABASE_URL=...
VITE_SUPABASE_ANON_KEY=...
SUPABASE_URL=...
SUPABASE_SERVICE_ROLE_KEY=...
```

Optional server settings:

```env
API_FOOTBALL_KEY=... # needed only for API-Football imports
PLAYER_CATALOG_PROVIDER=all # all | transfermarkt | api-football
APP_IMAGE_CACHE_MAX_BYTES=524288000
APP_TURN_SECONDS=30
IMAGE_CACHE_ENABLED=false
API_FOOTBALL_DAILY_LIMIT=100
API_FOOTBALL_DAILY_SAFETY_BUFFER=5
RATE_LIMIT_SECRET=... # distinct random value, at least 32 characters
ADMIN_BACKFILL_SECRET=... # only for /api/admin/backfill-images
CRON_SECRET=... # Vercel scheduled cleanup endpoint
SENTRY_DSN=... # optional server exception delivery
VITE_SENTRY_DSN=... # optional browser exception delivery
```

`SUPABASE_URL` and `SUPABASE_SERVICE_ROLE_KEY` are the core server settings. Missing import/admin/cron secrets no longer blocks normal gameplay. Without `RATE_LIMIT_SECRET` or the shared rate-limit RPC, a bounded per-instance limiter is used and emits a structured warning; it cannot provide a global limit across serverless instances.

4. Run locally:

```bash
npx vercel dev
```

Then open the URL printed by Vercel (usually `http://localhost:3000`).

This serves both the Vite frontend and the `/api` server functions.

## Player catalog + image backfill (DB-first)

After applying all migrations, you can sync player data from cached API pages and pre-cache images into Supabase:

`POST /api/admin/backfill-images` with header `x-admin-secret: <ADMIN_BACKFILL_SECRET>`

Body examples:

```json
{ "action": "sync_catalog", "limit": 500 }
```

```json
{ "action": "cache_images", "limit": 100, "concurrency": 3 }
```

```json
{ "action": "import_pages", "categoryId": "world-cup", "pageStart": 1, "pages": 5 }
```

```json
{ "action": "status" }
```

- `sync_catalog` reads existing `api_player_page_cache` rows and upserts normalized players/stats (no API-Football quota used).
- `cache_images` downloads player photos from stored `photo_source_url`s into Supabase Storage and updates `image_cache`/player image fields (no API-Football quota used; uses image URLs only).
- `import_pages` fetches API-Football player pages and stores them (uses API-Football quota; quota guard applies). Use this gradually to expand the catalog.
- Run in batches (Vercel/local timeouts) until status shows most/all images cached.
- `GET /api/catalog/status` reports provider, per-category player and stat coverage, image coverage, seasons, freshness, ambiguity, and appearance-tier counts.
- Game selection is database-only. It deduplicates by provider/player before applying a randomized candidate limit, then checks image availability before committing a turn. Set `PLAYER_CATALOG_PROVIDER=transfermarkt` to keep selection strictly on Transfermarkt rows.
- Answers accept a full name or any single normalized name token, even when another player shares that token. This lets a surname such as `Doué` count for the player shown.
- Image caching supports API-Football and Transfermarkt source hosts. Images are byte-verified when cached, then reused without a blocking storage HEAD check; browser load failures remain visible and can end a duel as a technical failure.
- Warm the likely game pool before play with `POST /api/admin/backfill-images` and `{ "action": "warm_game_pool", "categoryId": "europe-top5", "provider": "all", "limit": 20 }`. The action processes up to 50 high-appearance players per batch and never runs in a Start/Submit request. Repeat it to expand the ready pool; the 500 MB cache budget still applies.
- The current Transfermarkt import has no usable World Cup appearance rows. World Cup therefore remains marked unranked and may use existing API-Football database rows when provider is `all`; it is not eligible with `transfermarkt` only until that dataset gap is filled. No appearances are inferred or fabricated.

## Notes / operational constraints

- **API-Football Free tier** has limited daily quota. The app limits calls and caches images on demand.
- **Image caching** stores fetched portraits in Supabase Storage bucket `player-images` and tracks bytes in `image_cache`. Caching stops when the 500 MB app ceiling is reached.
- **Server-authoritative timing:** the browser countdown is visual; the server validates deadlines using `turn_deadline_at`.
- **Guest auth:** room code is for joining. Guest credentials are HttpOnly, SameSite cookies scoped to `/api`; request bodies contain only room/player identifiers.
- **Category/difficulty:** categories are configured in `shared/categories.ts`. Appearance tiers come from aggregated database stats. Categories marked `difficultySource: 'unranked'` do not present incomplete statistics as difficulty.
- **Practice:** `/practice` uses the same catalog/provider and verified-image path as duels. Its answer is stored server-side and expires after 24 hours. Practice does not alter duel rules or scores.

## Production operations

- GitHub Actions runs typecheck, tests, lint, production build, local Supabase migration startup/lint, and `npm audit --audit-level=high` for pushes and pull requests. Dependabot opens weekly npm update PRs.
- Button-facing API routes emit `api.response_completed` structured logs with route, status, and server duration, and return the same duration in the `Server-Timing` response header. Compare server duration in logs with total request duration in the browser Network panel to separate backend work from network/cold-start time.
- Configure the `production` GitHub environment with `SUPABASE_ACCESS_TOKEN`, `SUPABASE_DB_PASSWORD` secrets and `SUPABASE_PROJECT_ID` variable. The database workflow runs `supabase db push --dry-run` followed by `supabase db push` when migration files change on `main` (or manually via workflow dispatch).
- In Vercel Project Settings → Git → Deployment Checks, require the successful `Database migrations` check before production promotion. Keep production deployment checks enabled so new API code cannot receive traffic before migrations finish. The GitHub database workflow uses the production environment and may require its configured reviewers.
- `GET /api/health` checks core configuration, database access, required schema/RPCs, and the scheduled overdue-turn and practice cleanup jobs. It returns 503 until migrations and both `pg_cron` jobs are present. Use it as the post-deploy verification gate as well.
- Migration `0014` attempts to enable Supabase Cron (`pg_cron`) and guards job-table access. If the migration reports Cron unavailable, enable it under Supabase Dashboard → Integrations → Cron, then rerun the migration so timeout and cleanup jobs are registered. Supabase documents extension setup and the `cron.job` table [here](https://supabase.com/docs/guides/cron/install).
- When the shared database or rate-limit configuration is unavailable, a bounded process-local limiter keeps gameplay available and emits `api.rate_limit_local_fallback_active` / `api.rate_limit_store_failed`. Process-local limits are best effort across serverless instances, so keep endpoint limits conservative and monitor those events.
- Set `SENTRY_DSN` in production for exception delivery. External monitoring remains optional; Vercel structured function logs include request IDs and error codes.

## Verification

```bash
npm ci
npm run typecheck
npm test
npm run lint
npm run build
npm run test:smoke # against local/deployed app; requires configured Supabase and migrations
```

The cookie-aware smoke test creates and joins a room, verifies credentials are not returned in JSON, starts a match, and submits a guess. It does not run automatically in CI because it requires a live database.

## Transfermarkt player catalog import

The `scripts/import-transfermarkt.py` importer reads the public [Transfermarkt datasets](https://github.com/dcaribou/transfermarkt-datasets) snapshot (CC0, data current through 2026-07-06) and upserts into the existing `football_players` and `football_player_stats` schema under provider `transfermarkt`. Download `players.csv.gz`, `appearances.csv.gz`, `games.csv.gz`, `competitions.csv.gz`, and `clubs.csv.gz` from the dataset's public R2 data directory into `.cache/transfermarkt/`, then run `python scripts/import-transfermarkt.py` for a preview or add `--apply` to import. It does not overwrite API-Football provider rows. Transfermarkt IDs are namespaced as `tm-<id>`; the Europe Top 5 aggregate uses `league_id=0` to fit the current table's unique key while preserving each league's own stats rows.

## Scripts

- `npm run dev` - start Vite dev server
- `npm run build` - typecheck/build
- `npm run typecheck` - TypeScript check
- `npm run lint` - ESLint
![alt text](image-1.png)
![alt text](image-2.png)