-- Game-state constraints and supporting indexes

-- Supporting indexes
create index if not exists room_players_room_id_idx on public.room_players(room_id);
create index if not exists matches_room_created_at_idx on public.matches(room_id, created_at desc);
create index if not exists matches_room_status_idx on public.matches(room_id, status);
create index if not exists rematch_requests_room_status_created_idx on public.rematch_requests(room_id, status, created_at desc);

-- One active match per room
create unique index if not exists matches_one_active_per_room_idx
  on public.matches(room_id)
  where status = 'active';

-- One active turn per match
create unique index if not exists match_turns_one_active_per_match_idx
  on public.match_turns(match_id)
  where status = 'active';

-- Optional but useful: one pending rematch per room
create unique index if not exists rematch_requests_one_pending_per_room_idx
  on public.rematch_requests(room_id)
  where status = 'pending';

-- updated_at trigger helper
create or replace function public.set_updated_at()
returns trigger
language plpgsql
as $$
begin
  new.updated_at = now();
  return new;
end;
$$;

drop trigger if exists set_rooms_updated_at on public.rooms;
create trigger set_rooms_updated_at
before update on public.rooms
for each row execute function public.set_updated_at();

drop trigger if exists set_matches_updated_at on public.matches;
create trigger set_matches_updated_at
before update on public.matches
for each row execute function public.set_updated_at();

drop trigger if exists set_api_request_daily_updated_at on public.api_request_daily;
create trigger set_api_request_daily_updated_at
before update on public.api_request_daily
for each row execute function public.set_updated_at();
