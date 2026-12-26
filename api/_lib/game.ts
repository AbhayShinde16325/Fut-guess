import { getSupabaseAdmin } from './supabaseAdmin.js';
import { getPlayerCatalogProvider, getTurnSeconds } from './env.js';
import { getCategory } from '../../shared/categories.js';
import { HttpError } from './http.js';
import { logger } from './logger.js';
import { cachePlayerImage, getCachedImage, markImageCacheFailure } from './imageCache.js';
import type { MatchStatus } from '../../shared/types.js';
import { difficultyForRound } from './difficulty.js';

type MatchRow = {
  id: string;
  room_id: string;
  category_id: string;
  status: MatchStatus;
  current_player_id: string;
  turn_number: number;
  turn_started_at: string;
  turn_deadline_at: string;
  current_provider_player_id: string;
  current_accepted_answers: string[];
  current_image_url: string | null;
  winner_player_id: string | null;
  end_reason: string | null;
  round_count: number;
};

export type SelectedFootballer = {
  providerPlayerId: string;
  displayName: string;
  acceptedAnswers: string[];
  imageUrl: string;
  imageSource: 'cache' | 'provider_verified';
};

async function getUsedProviderIds(matchId: string): Promise<Set<string>> {
  const supabase = getSupabaseAdmin();
  const { data, error } = await supabase
    .from('match_used_players')
    .select('provider_player_id')
    .eq('match_id', matchId);
  if (error) throw error;
  return new Set((data ?? []).map((r: { provider_player_id: string | number }) => String(r.provider_player_id)));
}

type CatalogCandidate = {
  provider: string;
  provider_player_id: string;
  appearances: number;
  name: string;
  normalized_name: string;
  photo_source_url: string | null;
  image_cached_url: string | null;
  accepted_answers: string[] | unknown;
};

async function selectFootballerFromCatalog(params: {
  matchId: string;
  categoryId: string;
  roundCount: number;
}): Promise<SelectedFootballer | null> {
  const difficulty = difficultyForRound(params.roundCount);
  const category = getCategory(params.categoryId);
  const used = await getUsedProviderIds(params.matchId);
  const unrankedCategory = category?.difficultySource === 'unranked';
  const query = async (unranked: boolean) => {
    const { data, error } = await getSupabaseAdmin().rpc('select_game_candidates', {
      p_category_id: params.categoryId,
      p_provider: getPlayerCatalogProvider(),
      p_min_appearances: difficulty.minAppearances,
      p_max_appearances: difficulty.maxAppearances ?? null,
      p_unranked: unranked,
      p_used_provider_player_ids: [...used],
      p_limit: 40,
    });
    if (error) {
      logger.warn('game.catalog_select_failed', { categoryId: params.categoryId, matchId: params.matchId }, error);
      throw new HttpError(503, 'player_catalog_unavailable', 'The player catalog is temporarily unavailable. Please try again.');
    }
    return (data ?? []) as CatalogCandidate[];
  };

  let candidates = await query(unrankedCategory);
  let classified = !unrankedCategory;
  if (candidates.length === 0 && !unrankedCategory) {
    candidates = await query(true);
    classified = false;
    if (candidates.length) {
      logger.warn('game.difficulty_unranked_fallback', { categoryId: params.categoryId, roundCount: params.roundCount });
    }
  }

  // The SQL function returns one row per player in random order. Try cached
  // images first, then a bounded number of source URLs that pass a real image
  // response/body check before a turn is committed.
  const ordered = [...candidates].sort((a, b) => Number(Boolean(b.image_cached_url)) - Number(Boolean(a.image_cached_url)));
  for (const candidate of ordered.slice(0, 12)) {
    const acceptedAnswers = Array.isArray(candidate.accepted_answers)
      ? candidate.accepted_answers.filter((answer): answer is string => typeof answer === 'string' && answer.length > 0)
      : [];
    if (!acceptedAnswers.length) continue;

    const providerPlayerId = String(candidate.provider_player_id);
    let image: { imageUrl: string; source: 'cache' | 'provider_verified' } | null = null;
    try {
      if (candidate.image_cached_url) {
        // Cached rows are written only after the server validates image bytes.
        // Trust this DB marker in the hot path instead of waiting on a storage HEAD.
        image = { imageUrl: candidate.image_cached_url, source: 'cache' };
      } else if (candidate.photo_source_url) {
        const result = await cachePlayerImage({ providerPlayerId, sourceUrl: candidate.photo_source_url });
        if (result.cached && result.imageUrl) image = { imageUrl: result.imageUrl, source: 'cache' };
        else if (result.sourceVerified && result.imageUrl) image = { imageUrl: result.imageUrl, source: 'provider_verified' };
        else await markImageCacheFailure(providerPlayerId, candidate.photo_source_url, result.reason ?? 'source_unavailable');
      } else {
        const cached = await getCachedImage(providerPlayerId);
        if (cached) image = { imageUrl: cached.imageUrl, source: 'cache' };
      }
    } catch (error) {
      logger.warn('game.player_image_verification_failed', { providerPlayerId }, error);
    }
    if (!image) {
      logger.warn('game.player_image_unavailable', { providerPlayerId, categoryId: params.categoryId });
      continue;
    }

    logger.info('game.select_player_success', {
      matchId: params.matchId,
      categoryId: params.categoryId,
      roundCount: params.roundCount,
      difficulty: classified ? difficulty.label : 'unranked',
      providerPlayerId,
      imageSource: image.source,
      provider: candidate.provider,
      source: 'catalog',
    });
    return {
      providerPlayerId,
      displayName: candidate.name,
      acceptedAnswers,
      imageUrl: image.imageUrl,
      imageSource: image.source,
    };
  }
  return null;
}

export async function selectFootballerForTurn(params: {
  matchId: string;
  categoryId: string;
  roundCount: number;
}): Promise<SelectedFootballer> {
  // Gameplay is database-only: never fall back to cached or live provider pages.
  const category = getCategory(params.categoryId);
  if (!category) {
    throw new HttpError(400, 'invalid_category', 'Unknown category');
  }
  const selected = await selectFootballerFromCatalog(params);
  if (selected) return selected;

  logger.error('game.select_player_failed', {
    matchId: params.matchId,
    categoryId: params.categoryId,
    roundCount: params.roundCount,
    difficulty: difficultyForRound(params.roundCount).label,
  });
  throw new HttpError(503, 'no_eligible_player', 'Could not find an eligible footballer for this category right now.');
}

export async function createTurnForMatch(params: {
  matchId: string;
  roomId: string;
  categoryId: string;
  currentPlayerId: string;
  turnNumber: number;
  roundCount: number;
}): Promise<{ turnStartedAt: string; turnDeadlineAt: string; selected: SelectedFootballer }> {
  const supabase = getSupabaseAdmin();
  const selected = await selectFootballerForTurn({
    matchId: params.matchId,
    categoryId: params.categoryId,
    roundCount: params.roundCount,
  });

  logger.info('game.turn_selected', {
    matchId: params.matchId,
    roomId: params.roomId,
    turnNumber: params.turnNumber,
    roundCount: params.roundCount,
    currentPlayerId: params.currentPlayerId,
    providerPlayerId: selected.providerPlayerId,
  });

  const turnStartedAt = new Date();
  const turnDeadlineAt = new Date(turnStartedAt.getTime() + getTurnSeconds() * 1000);
  const startedIso = turnStartedAt.toISOString();
  const deadlineIso = turnDeadlineAt.toISOString();

  const { error } = await supabase.rpc('commit_match_turn', {
    p_match_id: params.matchId,
    p_room_id: params.roomId,
    p_player_id: params.currentPlayerId,
    p_turn_number: params.turnNumber,
    p_round_count: params.roundCount,
    p_provider_player_id: selected.providerPlayerId,
    p_display_name: selected.displayName,
    p_accepted_answers: selected.acceptedAnswers,
    p_image_url: selected.imageUrl,
    p_turn_started_at: startedIso,
    p_turn_deadline_at: deadlineIso,
  });
  if (error) throw error;

  return { turnStartedAt: startedIso, turnDeadlineAt: deadlineIso, selected };
}

export async function getMatchById(matchId: string): Promise<MatchRow | null> {
  const supabase = getSupabaseAdmin();
  const { data, error } = await supabase.from('matches').select('*').eq('id', matchId).maybeSingle();
  if (error) throw error;
  return (data as MatchRow | null) ?? null;
}

export async function getRoomPlayers(roomId: string): Promise<Array<{ id: string; player_number: 1 | 2; display_name: string; is_creator: boolean }>> {
  const supabase = getSupabaseAdmin();
  const { data, error } = await supabase
    .from('room_players')
    .select('id, player_number, display_name, is_creator')
    .eq('room_id', roomId)
    .order('player_number', { ascending: true });
  if (error) throw error;
  return (data ?? []) as Array<{ id: string; player_number: 1 | 2; display_name: string; is_creator: boolean }>;
}

export function getOpponentId(players: Array<{ id: string }>, playerId: string): string {
  const other = players.find((p) => p.id !== playerId);
  if (!other) throw new HttpError(500, 'invalid_match_state', 'Match is missing an opponent');
  return other.id;
}

export async function endMatchAsTechnicalFailure(matchId: string, reasonMessage?: string): Promise<void> {
  const supabase = getSupabaseAdmin();
  logger.error('game.technical_failure', { matchId, reasonMessage });
  const { error } = await supabase.rpc('fail_match_technical_atomic', {
    p_match_id: matchId,
    p_reason: reasonMessage ?? 'technical_failure',
  });
  if (error) {
    logger.error('game.technical_failure_rpc_failed', { matchId }, error);
  }
}

export async function createMatchShell(params: {
  roomId: string;
  matchId: string;
  categoryId: string;
  firstPlayerId: string;
}): Promise<void> {
  const supabase = getSupabaseAdmin();
  const { error } = await supabase.rpc('create_match_shell', {
    p_room_id: params.roomId,
    p_match_id: params.matchId,
    p_category_id: params.categoryId,
    p_first_player_id: params.firstPlayerId,
  });
  if (error) throw error;
}
