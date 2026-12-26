-- Safe realtime signal rows avoid exposing private match fields.
create table if not exists public.match_change_signals (
  match_id uuid primary key references public.matches(id) on delete cascade,
  room_id uuid not null references public.rooms(id) on delete cascade,
  version bigint not null default 1,
  updated_at timestamptz not null default now()
);
create index if not exists match_change_signals_room_idx on public.match_change_signals(room_id);
alter table public.match_change_signals enable row level security;
drop policy if exists match_change_signals_read on public.match_change_signals;
create policy match_change_signals_read on public.match_change_signals for select using (true);
revoke all on public.match_change_signals from public;
grant select on public.match_change_signals to anon, authenticated;
grant all on public.match_change_signals to service_role;

create or replace function public.publish_match_change_signal()
returns trigger
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
begin
  if new.current_provider_player_id = 'pending' then
    return new;
  end if;
  insert into public.match_change_signals(match_id, room_id, version, updated_at)
  values (new.id, new.room_id, 1, now())
  on conflict (match_id) do update
    set room_id = excluded.room_id,
        version = public.match_change_signals.version + 1,
        updated_at = excluded.updated_at;
  return new;
end;
$$;
revoke all on function public.publish_match_change_signal() from public, anon, authenticated;

drop trigger if exists publish_match_change_signal on public.matches;
create trigger publish_match_change_signal
after insert or update of status, current_player_id, turn_number, turn_deadline_at, current_image_url, winner_player_id, end_reason
on public.matches
for each row execute function public.publish_match_change_signal();

do $$
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime') then
    begin
      alter publication supabase_realtime add table public.match_change_signals;
    exception when duplicate_object then null;
    end;
  end if;
end;
$$;

-- Batch warmup candidates by appearance so the strongest launch pool can be
-- cached before play. This path is service-role-only and is never used by a
-- normal Start/Submit request.
create or replace function public.get_image_warmup_candidates(
  p_category_id text,
  p_provider text default 'all',
  p_limit integer default 100
)
returns table(provider text, provider_player_id text, photo_source_url text, max_appearances integer)
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
begin
  if p_provider not in ('all', 'transfermarkt', 'api-football') then
    raise exception 'invalid_catalog_provider';
  end if;
  return query
  select p.provider,
         p.provider_player_id,
         p.photo_source_url,
         max(s.appearances)::integer
  from public.football_players p
  join public.football_player_stats s
    on s.provider = p.provider and s.provider_player_id = p.provider_player_id
  where s.category_id = p_category_id
    and (p_provider = 'all' or p.provider = p_provider)
    and p.image_cached_url is null
    and p.photo_source_url is not null
    and (p.image_status <> 'failed' or p.image_last_attempt_at is null or p.image_last_attempt_at < now() - interval '1 day')
  group by p.provider, p.provider_player_id, p.photo_source_url
  order by max(s.appearances) desc, p.provider, p.provider_player_id
  limit greatest(1, least(p_limit, 500));
end;
$$;
revoke all on function public.get_image_warmup_candidates(text, text, integer) from public, anon, authenticated;
grant execute on function public.get_image_warmup_candidates(text, text, integer) to service_role;
