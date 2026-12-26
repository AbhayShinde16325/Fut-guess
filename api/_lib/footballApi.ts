import { getApiFootballKey } from './env.js';
import { HttpError } from './http.js';
import { logger } from './logger.js';
import { getSupabaseAdmin } from './supabaseAdmin.js';
import { reserveApiFootballRequest } from './quota.js';
import { upsertPlayersFromApiPage } from './playerCatalog.js';

const API_BASE = 'https://v3.football.api-sports.io';

type ApiFootballResponse<T> = {
  get?: string;
  parameters?: Record<string, string>;
  errors?: Record<string, string> | string[] | [];
  results?: number;
  paging?: { current: number; total: number };
  response: T;
};

let requestCount = 0;

function safeProviderParams(params: Record<string, string | number | undefined>): Record<string, number> {
  return Object.fromEntries(
    ['league', 'season', 'page'].flatMap((key) => {
      const value = params[key];
      return typeof value === 'number' && Number.isFinite(value) ? [[key, value]] : [];
    }),
  );
}

function getHeaderNumber(headers: Headers, names: string[]): number | null {
  for (const name of names) {
    const value = headers.get(name);
    if (!value) continue;
    const num = Number(value);
    if (Number.isFinite(num)) return num;
  }
  return null;
}

function getUsage(headers: Headers): { remainingToday: number | null; limit: number | null; used: number | null } {
  return {
    remainingToday: getHeaderNumber(headers, [
      'x-ratelimit-requests-remaining',
      'x-ratelimit-remaining',
      'x-requests-remaining',
    ]),
    limit: getHeaderNumber(headers, [
      'x-ratelimit-requests-limit',
      'x-ratelimit-limit',
      'x-requests-limit',
    ]),
    used: getHeaderNumber(headers, [
      'x-ratelimit-requests-used',
      'x-ratelimit-used',
    ]),
  };
}

export type ApiFootballPlayer = {
  player: {
    id: number;
    name: string;
    firstname?: string | null;
    lastname?: string | null;
    age?: number | null;
    nationality?: string | null;
    photo?: string | null;
  };
  statistics?: Array<{
    games?: { appearances?: number | null; minutes?: number | null };
    goals?: { total?: number | null };
    league?: { id?: number; name?: string; season?: number | string };
  }>;
};

type CachedPlayersPage = { players: ApiFootballPlayer[]; paging: { current: number; total: number } };

export async function getCachedPlayersPage(league: number, season: number, page: number): Promise<CachedPlayersPage | null> {
  const supabase = getSupabaseAdmin();
  const { data, error } = await supabase
    .from('api_player_page_cache')
    .select('payload')
    .eq('league_id', league)
    .eq('season', season)
    .eq('page', page)
    .maybeSingle();

  if (error) {
    logger.warn('api_cache.read_failed', { league, season, page }, error);
    return null;
  }
  if (!data?.payload) return null;

  const payload = data.payload as CachedPlayersPage;
  if (!Array.isArray(payload.players) || !payload.paging) return null;
  logger.info('api_cache.hit', { league, season, page, players: payload.players.length, paging: payload.paging });
  return payload;
}

async function setCachedPlayersPage(league: number, season: number, page: number, payload: CachedPlayersPage): Promise<void> {
  const supabase = getSupabaseAdmin();
  const { error } = await supabase.from('api_player_page_cache').upsert({
    league_id: league,
    season,
    page,
    payload,
    fetched_at: new Date().toISOString(),
  });
  if (error) {
    logger.warn('api_cache.write_failed', { league, season, page }, error);
  } else {
    logger.info('api_cache.stored', { league, season, page, players: payload.players.length });
  }
}

export async function apiFootballGet<T>(path: string, params: Record<string, string | number | undefined>): Promise<ApiFootballResponse<T>> {
  const url = new URL(path, API_BASE);
  for (const [key, value] of Object.entries(params)) {
    if (value !== undefined && value !== '') url.searchParams.set(key, String(value));
  }

  // Guard quota before making the external request.
  const reservation = await reserveApiFootballRequest();
  requestCount += 1;
  const startedAt = Date.now();
  logger.info('api_football.request_started', {
    countThisServerProcess: requestCount,
    endpoint: url.pathname,
    params: safeProviderParams(params),
    dailyRequestCount: reservation.requestCount,
    dailyRemaining: reservation.remaining,
    dailyLimit: reservation.effectiveLimit,
  });

  const res = await fetch(url.toString(), {
    method: 'GET',
    headers: {
      'x-apisports-key': getApiFootballKey(),
      Accept: 'application/json',
    },
  });

  const durationMs = Date.now() - startedAt;
  const usage = getUsage(res.headers);
  logger.info('api_football.request_completed', {
    countThisServerProcess: requestCount,
    endpoint: url.pathname,
    params,
    status: res.status,
    durationMs,
    ...usage,
    dailyRequestCount: reservation.requestCount,
    dailyRemaining: reservation.remaining,
  });

  if (res.status === 429) {
    throw new HttpError(503, 'provider_rate_limited', 'Football data provider rate limit reached. Please try again later.');
  }
  if (!res.ok) {
    await res.body?.cancel().catch(() => {});
    logger.error('api_football.http_error', { status: res.status, endpoint: url.pathname });
    throw new HttpError(502, 'provider_error', 'Football data provider request failed.');
  }

  const data = (await res.json()) as ApiFootballResponse<T>;
  if (data.errors && !Array.isArray(data.errors) && Object.keys(data.errors).length > 0) {
    logger.error('api_football.payload_error', { endpoint: url.pathname, errorCount: Object.keys(data.errors).length });
    throw new HttpError(502, 'provider_error', 'Football data provider returned an error.');
  }
  if (Array.isArray(data.errors) && data.errors.length > 0) {
    logger.error('api_football.payload_error', { endpoint: url.pathname, errorCount: Object.keys(data.errors).length });
    throw new HttpError(502, 'provider_error', 'Football data provider returned an error.');
  }
  return data;
}

export async function fetchPlayersPage(params: {
  league: number;
  season: number;
  page: number;
}): Promise<{ players: ApiFootballPlayer[]; paging: { current: number; total: number } }> {
  const cached = await getCachedPlayersPage(params.league, params.season, params.page);
  if (cached) {
    // Best-effort: keep normalized player catalog in sync when serving cached pages.
    void upsertPlayersFromApiPage({ ...params, players: cached.players }).catch((err) => {
      logger.warn('player_catalog.sync_cached_page_failed', { ...params, source: 'cache_hit' }, err);
    });
    return cached;
  }

  const data = await apiFootballGet<ApiFootballPlayer[]>('/players', {
    league: params.league,
    season: params.season,
    page: params.page,
  });

  const payload: CachedPlayersPage = {
    players: Array.isArray(data.response) ? data.response : [],
    paging: data.paging ?? { current: params.page, total: params.page },
  };

  await setCachedPlayersPage(params.league, params.season, params.page, payload);
  void upsertPlayersFromApiPage({ ...params, players: payload.players }).catch((err) => {
    logger.warn('player_catalog.sync_cached_page_failed', { ...params, source: 'api_fetch' }, err);
  });
  return payload;
}

export function getApiRequestCount(): number {
  return requestCount;
}
