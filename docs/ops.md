# Ops / Deployment Notes

## Health check
- Endpoint: `GET /api/health`
- Use this for uptime monitoring (Vercel Cron Monitor, Better Stack, UptimeRobot, etc.).
- Returns `200` when DB check passes, `503` when DB check fails.

## Cleanup job (DB retention)
- RPC: `public.cleanup_game_data()` (defined in `0005_rematch_and_cleanup.sql`)
- API route: `POST/GET /api/admin/cleanup`
- Vercel Cron is configured in `vercel.json` to call `/api/admin/cleanup` daily at `03:00 UTC`.
- Protect with `CRON_SECRET` (Vercel cron bearer token) or `ADMIN_BACKFILL_SECRET` (`x-admin-secret` header).

## Error monitoring (Sentry)
Optional. Set env vars to enable:
- Server (Vercel): `SENTRY_DSN`
- Client (Vercel): `VITE_SENTRY_DSN`

If DSNs are not set, app logs to console only.

## Backups / restore (Supabase)
- Enable Supabase backups (automatic on paid plans; verify plan settings).
- Before schema changes: apply migrations in staging first.
- Keep migrations in `supabase/migrations/` as source of truth (ordered).
- For manual backup/restore:
  - Export DB schema/data from Supabase dashboard or `pg_dump`.
  - Restore into a fresh Supabase project, then run any missing migrations.
- Storage bucket (`player-images`) contains cached images; it can be rebuilt via `/api/admin/backfill-images`.

## Secret rotation
- Rotate `ADMIN_BACKFILL_SECRET`, `CRON_SECRET`, and API keys if exposed.
- Never commit `.env`.

## Rate limits / quota
- API-Football free plan is limited (100/day configured). Quota guard uses `api_request_daily` table.
- `/api/admin/backfill-images` `import_pages` consumes quota; `sync_catalog` and `cache_images` do not.

## Data/content ops

### Player catalog + image backfill
- Use POST /api/admin/backfill-images with x-admin-secret.
- Recommended order: import_pages (quota-limited) -> sync_catalog -> cache_images -> status.
- Free-plan constraint: API-Football player pages are limited to 1-3.
- Retry rate-limited imports later; skip seasons/leagues that return provider plan errors.

### Image/license attribution
- Player photos are sourced from API-Football/media URLs. Review API-Football terms before public launch.
- Add attribution in UI/footer if required by your API-Football plan/terms.
- Do not redistribute data beyond what terms allow.

### Cache retention / storage budget
- Images are stored in Supabase Storage bucket player-images and tracked in image_cache.
- Budget limit is controlled by APP_IMAGE_CACHE_MAX_BYTES.
- Monitor status endpoint results and Supabase storage usage.
- Cleanup RPC (cleanup_game_data) removes old API cache rows (>90 days) and old room/match data; image cache rows are retained.
