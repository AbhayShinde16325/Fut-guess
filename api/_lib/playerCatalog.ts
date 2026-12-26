import { getSupabaseAdmin } from './supabaseAdmin.js';
import { buildAcceptedAnswers } from './answers.js';
import { logger } from './logger.js';
import { getCategory } from '../../shared/categories.js';
import type { ApiFootballPlayer } from './footballApi.js';

function normalizeText(s: string): string {
  return s
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function getAppearances(player: ApiFootballPlayer): number {
  const apps = player.statistics?.[0]?.games?.appearances;
  return typeof apps === 'number' && Number.isFinite(apps) ? apps : 0;
}

function getMinutes(player: ApiFootballPlayer): number | null {
  const v = player.statistics?.[0]?.games?.minutes;
  return typeof v === 'number' && Number.isFinite(v) ? v : null;
}

function getLineups(player: ApiFootballPlayer): number | null {
  const v = (player.statistics?.[0]?.games as { lineups?: number | null } | undefined)?.lineups;
  return typeof v === 'number' && Number.isFinite(v) ? v : null;
}

function getPosition(player: ApiFootballPlayer): string | null {
  const v = (player.statistics?.[0]?.games as { position?: string | null } | undefined)?.position;
  return typeof v === 'string' && v.trim() ? v.trim() : null;
}

function getTeamName(player: ApiFootballPlayer): string | null {
  const v = (player.statistics?.[0] as { team?: { name?: string | null } } | undefined)?.team?.name;
  return typeof v === 'string' && v.trim() ? v.trim() : null;
}

export function toAcceptedAnswers(player: ApiFootballPlayer): string[] {
  const p = player.player;
  const full = p.name?.trim();
  const first = p.firstname?.trim() ?? undefined;
  const last = p.lastname?.trim() ?? undefined;
  const combined = first && last ? `${first} ${last}` : undefined;
  return buildAcceptedAnswers([full, combined, first, last, p.name]);
}

export function playerDisplayName(player: ApiFootballPlayer): string {
  return player.player.name?.trim() || 'Unknown player';
}

export function hasUsablePhoto(player: ApiFootballPlayer): boolean {
  const photo = player.player.photo;
  if (!photo) return false;
  return /^https?:\/\//i.test(photo);
}

export function categoryIdForLeague(leagueId: number): string | null {
  // Map league IDs to our configured category IDs.
  const categories = [
    { id: 'world-cup', leagues: [1] },
    { id: 'premier-league', leagues: [39] },
    { id: 'la-liga', leagues: [140] },
    { id: 'uefa-champions-league', leagues: [2] },
  ];
  return categories.find((c) => c.leagues.includes(leagueId))?.id ?? null;
}

export async function upsertPlayersFromApiPage(params: {
  league: number;
  season: number;
  page: number;
  players: ApiFootballPlayer[];
}): Promise<{ upsertedPlayers: number; upsertedStats: number; skipped: number }> {
  const supabase = getSupabaseAdmin();
  const categoryId = categoryIdForLeague(params.league);
  const category = categoryId ? getCategory(categoryId) : null;
  if (!categoryId || !category) {
    return { upsertedPlayers: 0, upsertedStats: 0, skipped: params.players.length };
  }

  const now = new Date().toISOString();
  const playerRows: Array<Record<string, unknown>> = [];
  const statRows: Array<Record<string, unknown>> = [];

  for (const p of params.players) {
    const id = p?.player?.id;
    const name = p?.player?.name?.trim();
    if (!id || !name) continue;
    const providerPlayerId = String(id);
    const acceptedAnswers = toAcceptedAnswers(p);
    if (acceptedAnswers.length === 0) continue;

    const photo = typeof p.player.photo === 'string' && /^https?:\/\//i.test(p.player.photo) ? p.player.photo : null;
    playerRows.push({
      provider: 'api-football',
      provider_player_id: providerPlayerId,
      name,
      firstname: p.player.firstname ?? null,
      lastname: p.player.lastname ?? null,
      normalized_name: normalizeText(name),
      photo_source_url: photo,
      accepted_answers: acceptedAnswers,
      last_seen_at: now,
      updated_at: now,
    });

    statRows.push({
      provider: 'api-football',
      provider_player_id: providerPlayerId,
      category_id: categoryId,
      league_id: params.league,
      season: params.season,
      appearances: getAppearances(p),
      minutes: getMinutes(p),
      lineups: getLineups(p),
      team_name: getTeamName(p),
      position: getPosition(p),
      nationality: p.player.nationality ?? null,
      last_seen_at: now,
      updated_at: now,
    });
  }

  if (playerRows.length === 0) {
    return { upsertedPlayers: 0, upsertedStats: 0, skipped: params.players.length };
  }

  // Upsert players first (stats FK depends on them)
  const { error: playersError } = await supabase
    .from('football_players')
    .upsert(playerRows, { onConflict: 'provider,provider_player_id' });
  if (playersError) {
    logger.error('player_catalog.upsert_players_failed', { league: params.league, season: params.season, page: params.page }, playersError);
    throw playersError;
  }

  const { error: statsError } = await supabase
    .from('football_player_stats')
    .upsert(statRows, { onConflict: 'provider,provider_player_id,league_id,season' });
  if (statsError) {
    logger.error('player_catalog.upsert_stats_failed', { league: params.league, season: params.season, page: params.page }, statsError);
    throw statsError;
  }

  return {
    upsertedPlayers: playerRows.length,
    upsertedStats: statRows.length,
    skipped: Math.max(0, params.players.length - playerRows.length),
  };
}

export async function syncCatalogFromCachedPages(params?: {
  categoryId?: string;
  limitPages?: number;
}): Promise<{ pagesScanned: number; playersUpserted: number; statsUpserted: number; skipped: number }> {
  const supabase = getSupabaseAdmin();
  const limitPages = Math.max(1, Math.min(params?.limitPages ?? 500, 2000));

  let query = supabase
    .from('api_player_page_cache')
    .select('league_id, season, page, payload')
    .order('fetched_at', { ascending: false })
    .limit(limitPages);

  if (params?.categoryId) {
    const category = getCategory(params.categoryId);
    if (category) {
      // Filter by league IDs in JS after fetch would be simpler, but we can do IN.
      query = query.in('league_id', category.leagueIds);
    }
  }

  const { data, error } = await query;
  if (error) throw error;

  let pagesScanned = 0;
  let playersUpserted = 0;
  let statsUpserted = 0;
  let skipped = 0;

  for (const row of (data ?? []) as Array<{ league_id: number; season: number; page: number; payload: unknown }>) {
    const payload = row.payload as { players?: unknown } | null;
    const players = Array.isArray(payload?.players) ? (payload.players as ApiFootballPlayer[]) : [];
    if (players.length === 0) continue;
    const res = await upsertPlayersFromApiPage({
      league: Number(row.league_id),
      season: Number(row.season),
      page: Number(row.page),
      players,
    });
    pagesScanned += 1;
    playersUpserted += res.upsertedPlayers;
    statsUpserted += res.upsertedStats;
    skipped += res.skipped;
  }

  logger.info('player_catalog.sync_cached_pages_complete', { pagesScanned, playersUpserted, statsUpserted, skipped, categoryId: params?.categoryId ?? null });
  return { pagesScanned, playersUpserted, statsUpserted, skipped };
}
