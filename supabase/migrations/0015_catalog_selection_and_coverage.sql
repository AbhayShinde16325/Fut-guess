-- Fair unique-player selection and read-only catalog coverage reporting.

create or replace function public.select_game_candidates(
  p_category_id text,
  p_provider text,
  p_min_appearances integer default 0,
  p_max_appearances integer default null,
  p_unranked boolean default false,
  p_used_provider_player_ids text[] default '{}',
  p_limit integer default 100
)
returns table(
  provider text,
  provider_player_id text,
  appearances integer,
  name text,
  normalized_name text,
  photo_source_url text,
  image_cached_url text,
  accepted_answers jsonb
)
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
begin
  if p_provider not in ('all', 'transfermarkt', 'api-football') then
    raise exception 'invalid_catalog_provider';
  end if;

  return query
  with player_stats as (
    select s.provider as stats_provider,
           s.provider_player_id as stats_player_id,
           max(s.appearances)::integer as max_appearances
    from public.football_player_stats s
    where s.category_id = p_category_id
      and (p_provider = 'all' or s.provider = p_provider)
    group by s.provider, s.provider_player_id
  ), category_players as (
    select ps.stats_provider,
           ps.stats_player_id,
           ps.max_appearances,
           p.name as player_name,
           p.normalized_name as player_normalized_name,
           p.photo_source_url,
           p.image_cached_url,
           p.accepted_answers
    from player_stats ps
    join public.football_players p
      on p.provider = ps.stats_provider
     and p.provider_player_id = ps.stats_player_id
    where p.name is not null
      and jsonb_typeof(p.accepted_answers) = 'array'
      and jsonb_array_length(p.accepted_answers) > 0
      and (p.image_cached_url is not null or p.photo_source_url is not null)
  ), candidates as (
    select cp.*
    from category_players cp
    where not (cp.stats_player_id = any(coalesce(p_used_provider_player_ids, array[]::text[])))
      and (p_unranked or (cp.max_appearances >= p_min_appearances
        and (p_max_appearances is null or cp.max_appearances <= p_max_appearances)))
  )
  select c.stats_provider,
         c.stats_player_id,
         c.max_appearances,
         c.player_name,
         c.player_normalized_name,
         c.photo_source_url,
         c.image_cached_url,
         coalesce((
           select jsonb_agg(a.alias order by a.alias)
           from jsonb_array_elements_text(c.accepted_answers) as a(alias)
         ), '[]'::jsonb)
  from candidates c
  order by random()
  limit greatest(1, least(p_limit, 500));
end;
$$;

create or replace function public.get_player_catalog_coverage()
returns jsonb
language sql
security definer
set search_path = pg_catalog, public
as $$
  with player_stats as (
    select s.provider,
           s.category_id,
           s.provider_player_id,
           count(*)::integer as stat_rows,
           min(s.season)::integer as first_season,
           max(s.season)::integer as last_season,
           max(s.appearances)::integer as max_appearances,
           bool_or(s.appearances > 0) as has_positive_appearances,
           max(s.updated_at) as latest_stats_update,
           p.name,
           p.image_status,
           p.image_cached_url,
           p.photo_source_url,
           p.last_seen_at as player_last_seen_at
    from public.football_player_stats s
    join public.football_players p
      on p.provider = s.provider
     and p.provider_player_id = s.provider_player_id
    group by s.provider, s.category_id, s.provider_player_id,
             p.name, p.image_status, p.image_cached_url, p.photo_source_url, p.last_seen_at
  ), aliases as (
    select category_id, provider, alias, count(distinct provider_player_id) as owners
    from player_stats ps
    join public.football_players p using (provider, provider_player_id)
    cross join lateral jsonb_array_elements_text(p.accepted_answers) as a(alias)
    group by category_id, provider, alias
  ), coverage as (
    select category_id,
           provider,
           count(*)::integer as unique_players,
           sum(stat_rows)::integer as stat_rows,
           count(*) filter (where has_positive_appearances)::integer as players_with_positive_appearances,
           count(*) filter (where image_cached_url is not null)::integer as cached_images,
           count(*) filter (where photo_source_url is not null)::integer as source_images,
           min(first_season)::integer as first_season,
           max(last_season)::integer as last_season,
           max(greatest(latest_stats_update, player_last_seen_at)) as latest_catalog_update,
           count(*) filter (where max_appearances >= 20)::integer as easy_eligible,
           count(*) filter (where max_appearances between 5 and 20)::integer as moderate_eligible,
           count(*) filter (where max_appearances between 0 and 8)::integer as unrecognizable_eligible
    from player_stats
    group by category_id, provider
  ), ambiguous as (
    select category_id, provider, count(*)::integer as ambiguous_single_word_aliases
    from aliases
    where owners > 1 and position(' ' in alias) = 0
    group by category_id, provider
  )
  select jsonb_build_object(
    'totalPlayers', (select count(*) from public.football_players),
    'playersWithStats', (select count(distinct (provider, provider_player_id)) from public.football_player_stats),
    'playersWithoutStats', (
      select count(*) from public.football_players p
      where not exists (
        select 1 from public.football_player_stats s
        where s.provider = p.provider and s.provider_player_id = p.provider_player_id
      )
    ),
    'byCategoryProvider', coalesce((
      select jsonb_agg(jsonb_build_object(
        'categoryId', c.category_id,
        'provider', c.provider,
        'uniquePlayers', c.unique_players,
        'statRows', c.stat_rows,
        'playersWithPositiveAppearances', c.players_with_positive_appearances,
        'cachedImages', c.cached_images,
        'sourceImages', c.source_images,
        'firstSeason', c.first_season,
        'lastSeason', c.last_season,
        'latestCatalogUpdate', c.latest_catalog_update,
        'easyEligible', c.easy_eligible,
        'moderateEligible', c.moderate_eligible,
        'unrecognizableEligible', c.unrecognizable_eligible,
        'ambiguousSingleWordAliases', coalesce(a.ambiguous_single_word_aliases, 0)
      ) order by c.category_id, c.provider)
      from coverage c
      left join ambiguous a using (category_id, provider)
    ), '[]'::jsonb),
    'imageStatusByProvider', coalesce((
      select jsonb_agg(jsonb_build_object('provider', p.provider, 'status', p.image_status, 'count', p.n)
        order by p.provider, p.image_status)
      from (
        select provider, image_status, count(*)::integer as n
        from public.football_players
        group by provider, image_status
      ) p
    ), '[]'::jsonb),
    'generatedAt', now()
  );
$$;

revoke all on function public.select_game_candidates(text, text, integer, integer, boolean, text[], integer) from public, anon, authenticated;
revoke all on function public.get_player_catalog_coverage() from public, anon, authenticated;
grant execute on function public.select_game_candidates(text, text, integer, integer, boolean, text[], integer) to service_role;
grant execute on function public.get_player_catalog_coverage() to service_role;
