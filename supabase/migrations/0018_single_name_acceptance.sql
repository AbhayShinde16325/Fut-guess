-- Include all normalized name tokens in a selected player's answer set.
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

revoke all on function public.select_game_candidates(text, text, integer, integer, boolean, text[], integer) from public, anon, authenticated;
grant execute on function public.select_game_candidates(text, text, integer, integer, boolean, text[], integer) to service_role;
