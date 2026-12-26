import type { VercelRequest, VercelResponse } from '@vercel/node';
import { z } from 'zod';
import { ensureRequestId, handleError, ok, requireMethod, unauthorized, badRequest } from '../../_lib/http.js';
import { readJsonBody } from '../../_lib/request.js';
import { getSupabaseAdmin } from '../../_lib/supabaseAdmin.js';
import { syncCatalogFromCachedPages } from '../../_lib/playerCatalog.js';
import { cachePlayerImage, markImageCacheFailure, getCachedImage } from '../../_lib/imageCache.js';
import { fetchPlayersPage } from '../../_lib/footballApi.js';
import { getCategory, CATEGORIES } from '../../../shared/categories.js';
import { logger } from '../../_lib/logger.js';
import crypto from 'node:crypto';
import { getClientIp, rateLimitOrThrow } from '../../_lib/rateLimit.js';
import { getPlayerCatalogProvider } from '../../_lib/env.js';

const schema = z.object({
  action: z.enum(['sync_catalog', 'cache_images', 'warm_game_pool', 'import_pages', 'status']),
  categoryId: z.string().min(1).optional(),
  provider: z.enum(['all', 'transfermarkt', 'api-football']).optional(),
  limit: z.number().int().min(1).max(2000).optional(),
  concurrency: z.number().int().min(1).max(10).optional(),
  dryRun: z.boolean().optional(),
  // import_pages options
  league: z.number().int().positive().optional(),
  season: z.number().int().positive().optional(),
  pageStart: z.number().int().min(1).optional(),
  pages: z.number().int().min(1).max(20).optional(),
});

function getAdminSecret(req: VercelRequest): string {
  const secret = process.env.ADMIN_BACKFILL_SECRET?.trim();
  if (!secret) {
    throw unauthorized('ADMIN_BACKFILL_SECRET is not configured');
  }
  const header = req.headers['x-admin-secret'];
  const provided = Array.isArray(header) ? header[0] : header;
  if (!provided) throw unauthorized('Invalid admin secret');
  const expectedBuffer = Buffer.from(secret);
  const providedBuffer = Buffer.from(provided);
  if (expectedBuffer.length !== providedBuffer.length || !crypto.timingSafeEqual(expectedBuffer, providedBuffer)) {
    throw unauthorized('Invalid admin secret');
  }
  return secret;
}

async function getStatus(categoryId?: string) {
  const supabase = getSupabaseAdmin();

  const playersQuery = supabase.from('football_players').select('provider_player_id', { count: 'exact', head: true });
  if (categoryId) {
    // Count players that have stats in this category.
    const { data: statRows, error: statErr } = await supabase
      .from('football_player_stats')
      .select('provider_player_id')
      .eq('category_id', categoryId)
      .limit(10000);
    if (statErr) throw statErr;
    const ids = Array.from(new Set((statRows ?? []).map((r) => String(r.provider_player_id))));
    return {
      categoryId,
      playersInCategory: ids.length,
      note: 'Use without categoryId for global image cache counts.',
    };
  }

  const { count: totalPlayers, error: pErr } = await playersQuery;
  if (pErr) throw pErr;

  const { count: cachedImages, error: cErr } = await supabase
    .from('image_cache')
    .select('provider_player_id', { count: 'exact', head: true })
    .eq('status', 'cached')
    .neq('public_url', '');
  if (cErr) throw cErr;

  const { count: failedImages, error: fErr } = await supabase
    .from('image_cache')
    .select('provider_player_id', { count: 'exact', head: true })
    .eq('status', 'failed');
  if (fErr) throw fErr;

  const { count: catalogCached, error: ccErr } = await supabase
    .from('football_players')
    .select('provider_player_id', { count: 'exact', head: true })
    .eq('image_status', 'cached');
  if (ccErr) throw ccErr;

  const { count: catalogMissing, error: cmErr } = await supabase
    .from('football_players')
    .select('provider_player_id', { count: 'exact', head: true })
    .neq('image_status', 'cached');
  if (cmErr) throw cmErr;

  return {
    totalPlayers: totalPlayers ?? 0,
    imageCacheCached: cachedImages ?? 0,
    imageCacheFailed: failedImages ?? 0,
    catalogCached: catalogCached ?? 0,
    catalogNotCached: catalogMissing ?? 0,
  };
}

async function cacheMissingImages(params: { categoryId?: string; limit: number; concurrency: number; dryRun: boolean }) {
  const supabase = getSupabaseAdmin();

  let playerIds: string[] | null = null;
  if (params.categoryId) {
    const { data: statRows, error: statErr } = await supabase
      .from('football_player_stats')
      .select('provider_player_id')
      .eq('category_id', params.categoryId)
      .limit(10000);
    if (statErr) throw statErr;
    playerIds = Array.from(new Set((statRows ?? []).map((r) => String(r.provider_player_id))));
    if (playerIds.length === 0) {
      return { scanned: 0, cached: 0, skipped: 0, failed: 0, dryRun: params.dryRun, message: 'No catalog players found for category. Run sync_catalog first.' };
    }
  }

  let q = supabase
    .from('football_players')
    .select('provider_player_id, photo_source_url, image_status, image_cached_url')
    .neq('image_status', 'cached')
    .not('photo_source_url', 'is', null)
    .order('last_seen_at', { ascending: false })
    .limit(params.limit);

  if (playerIds) {
    // Supabase .in has practical limits; chunk if needed.
    q = q.in('provider_player_id', playerIds.slice(0, 1000));
  }

  const { data, error } = await q;
  if (error) throw error;

  const rows = (data ?? []) as Array<{ provider_player_id: string; photo_source_url: string | null; image_status: string; image_cached_url: string | null }>;
  if (params.dryRun) {
    return { scanned: rows.length, cached: 0, skipped: 0, failed: 0, dryRun: true, sample: rows.slice(0, 10).map((r) => r.provider_player_id) };
  }

  let cached = 0;
  let skipped = 0;
  let failed = 0;

  const queue = [...rows];
  const workers = Array.from({ length: Math.min(params.concurrency, queue.length || 1) }, async () => {
    while (queue.length > 0) {
      const row = queue.shift();
      if (!row) return;
      const providerPlayerId = String(row.provider_player_id);
      const sourceUrl = row.photo_source_url;
      if (!sourceUrl) {
        skipped += 1;
        continue;
      }

      try {
        const existing = await getCachedImage(providerPlayerId);
        if (existing) {
          // Sync catalog for pre-existing cached images.
          await getSupabaseAdmin()
            .from('football_players')
            .update({
              image_cached_url: existing.imageUrl,
              image_storage_path: existing.storagePath || null,
              image_status: 'cached',
              image_last_error: null,
              image_last_attempt_at: new Date().toISOString(),
              updated_at: new Date().toISOString(),
            })
            .eq('provider', 'api-football')
            .eq('provider_player_id', providerPlayerId);
          skipped += 1;
          continue;
        }
        const result = await cachePlayerImage({ providerPlayerId, sourceUrl });
        if (result.cached) {
          cached += 1;
        } else if (result.reason === 'budget_exceeded' || result.reason === 'disabled') {
          logger.warn('image_backfill.stopped', { providerPlayerId, reason: result.reason });
          queue.length = 0;
          return;
        } else {
          failed += 1;
          await markImageCacheFailure(providerPlayerId, sourceUrl, result.reason ?? 'unknown');
        }
      } catch (err) {
        failed += 1;
        const reason = err instanceof Error ? err.message : 'error';
        await markImageCacheFailure(providerPlayerId, sourceUrl, reason).catch(() => {});
        logger.warn('image_backfill.item_failed', { providerPlayerId, reason });
      }
    }
  });

  await Promise.all(workers);

  return { scanned: rows.length, cached, skipped, failed, dryRun: false };
}

async function importPages(params: { categoryId?: string; league?: number; season?: number; pageStart: number; pages: number }) {
  const targets: Array<{ league: number; season: number }> = [];
  if (params.league && params.season) {
    targets.push({ league: params.league, season: params.season });
  } else if (params.categoryId) {
    const cat = getCategory(params.categoryId);
    if (!cat) throw badRequest('invalid_category', 'Unknown category');
    for (const league of cat.leagueIds) for (const season of cat.seasons) targets.push({ league, season });
  } else {
    for (const cat of CATEGORIES) {
      for (const league of cat.leagueIds) for (const season of cat.seasons) targets.push({ league, season });
    }
  }

  const results: Array<{ league: number; season: number; page: number; players: number; totalPages: number | null; error?: string }> = [];
  for (const target of targets) {
    for (let i = 0; i < params.pages; i++) {
      const page = params.pageStart + i;
      try {
        const r = await fetchPlayersPage({ league: target.league, season: target.season, page });
        results.push({ league: target.league, season: target.season, page, players: r.players.length, totalPages: r.paging?.total ?? null });
        // If we went past the end, stop this target.
        if (r.paging?.total && page >= r.paging.total) break;
        if (r.players.length === 0) break;
      } catch (err) {
        const message = err instanceof Error ? err.message : 'error';
        results.push({ league: target.league, season: target.season, page, players: 0, totalPages: null, error: message });
        // Quota/rate/plan errors should stop the whole batch.
        const lower = message.toLowerCase();
        if (lower.includes('quota') || lower.includes('rate') || lower.includes('plan') || lower.includes('maximum value')) {
          return { stoppedEarly: true, results };
        }
      }
    }
  }
  return { stoppedEarly: false, results };
}

async function warmGamePool(params: { categoryId: string; provider: 'all' | 'transfermarkt' | 'api-football'; limit: number; concurrency: number }) {
  const supabase = getSupabaseAdmin();
  const { data, error } = await supabase.rpc('get_image_warmup_candidates', {
    p_category_id: params.categoryId,
    p_provider: params.provider,
    p_limit: Math.min(params.limit, 50),
  });
  if (error) throw error;

  const rows = (data ?? []) as Array<{ provider: string; provider_player_id: string; photo_source_url: string }>;
  const queue = [...rows];
  let cached = 0;
  let verifiedButNotCached = 0;
  let failed = 0;
  const workers = Array.from({ length: Math.min(params.concurrency, queue.length || 1) }, async () => {
    while (queue.length > 0) {
      const row = queue.shift();
      if (!row) return;
      try {
        const result = await cachePlayerImage({ providerPlayerId: row.provider_player_id, sourceUrl: row.photo_source_url });
        if (result.cached) cached += 1;
        else if (result.sourceVerified) verifiedButNotCached += 1;
        else {
          failed += 1;
          await markImageCacheFailure(row.provider_player_id, row.photo_source_url, result.reason ?? 'warmup_failed');
        }
      } catch (error) {
        failed += 1;
        logger.warn('image_warmup.item_failed', { provider: row.provider }, error);
      }
    }
  });
  await Promise.all(workers);
  logger.info('image_warmup.complete', { categoryId: params.categoryId, provider: params.provider, scanned: rows.length, cached, verifiedButNotCached, failed });
  return { scanned: rows.length, cached, verifiedButNotCached, failed };
}

export default async function handler(req: VercelRequest, res: VercelResponse): Promise<void> {
  ensureRequestId(req, res);
  try {
    requireMethod(req, ['POST']);
    const adminSecret = getAdminSecret(req);
    await rateLimitOrThrow({ key: `admin-backfill-secret:${adminSecret}`, limit: 5, windowMs: 60_000 });
    await rateLimitOrThrow({ key: `admin-backfill-ip:${getClientIp(req)}`, limit: 10, windowMs: 60_000 });
    const input = schema.parse(await readJsonBody<unknown>(req));

    if (input.action === 'status') {
      const status = await getStatus(input.categoryId);
      ok(res, { ok: true, status });
      return;
    }

    if (input.action === 'sync_catalog') {
      const result = await syncCatalogFromCachedPages({
        categoryId: input.categoryId,
        limitPages: input.limit ?? 500,
      });
      ok(res, { ok: true, action: 'sync_catalog', result });
      return;
    }

    if (input.action === 'cache_images') {
      const result = await cacheMissingImages({
        categoryId: input.categoryId,
        limit: input.limit ?? 50,
        concurrency: input.concurrency ?? 3,
        dryRun: input.dryRun ?? false,
      });
      ok(res, { ok: true, action: 'cache_images', result });
      return;
    }

    if (input.action === 'warm_game_pool') {
      if (!input.categoryId || !getCategory(input.categoryId)) {
        throw badRequest('invalid_category', 'A valid categoryId is required to warm the game image pool.');
      }
      const result = await warmGamePool({
        categoryId: input.categoryId,
        provider: input.provider ?? getPlayerCatalogProvider(),
        limit: input.limit ?? 20,
        concurrency: Math.min(input.concurrency ?? 2, 3),
      });
      ok(res, { ok: true, action: 'warm_game_pool', result });
      return;
    }

    if (input.action === 'import_pages') {
      const result = await importPages({
        categoryId: input.categoryId,
        league: input.league,
        season: input.season,
        pageStart: input.pageStart ?? 1,
        pages: input.pages ?? 5,
      });
      ok(res, { ok: true, action: 'import_pages', result });
      return;
    }

    throw badRequest('invalid_action', 'Unsupported action');
  } catch (err) {
    handleError(res, err);
  }
}
