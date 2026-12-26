-- Footballer Guessing Game MVP schema
-- Run in Supabase SQL editor or as a migration.

create extension if not exists pgcrypto;

-- ---------- ENUM-LIKE CHECKS VIA TEXT ----------
-- (using text + checks for flexibility in MVP)

create table if not exists public.rooms (
  id uuid primary key default gen_random_uuid(),
  room_code char(6) not null unique,
  category_id text not null,
  status text not null default 'waiting' check (status in ('waiting', 'active', 'completed', 'draw', 'technical_failure')),
  created_by_player_id uuid null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.room_players (
  id uuid primary key default gen_random_uuid(),
  room_id uuid not null references public.rooms(id) on delete cascade,
  player_number smallint not null check (player_number in (1, 2)),
  display_name text not null,
  guest_token_hash text not null,
  is_creator boolean not null default false,
  connection_status text not null default 'connected' check (connection_status in ('connected', 'disconnected')),
  joined_at timestamptz not null default now(),
  last_seen_at timestamptz not null default now(),
  unique (room_id, player_number),
  unique (room_id, id)
);

create table if not exists public.matches (
  id uuid primary key default gen_random_uuid(),
  room_id uuid not null references public.rooms(id) on delete cascade,
  category_id text not null,
  status text not null default 'active' check (status in ('active', 'completed', 'draw', 'technical_failure')),
  current_player_id uuid not null references public.room_players(id),
  turn_number integer not null default 1 check (turn_number > 0),
  turn_started_at timestamptz not null,
  turn_deadline_at timestamptz not null,
  current_provider_player_id text not null,
  current_display_name text not null,
  current_accepted_answers jsonb not null default '[]'::jsonb,
  current_image_url text null,
  winner_player_id uuid null references public.room_players(id),
  end_reason text null check (end_reason in ('wrong_answer', 'timeout', 'disconnect', 'technical_failure')),
  round_count integer not null default 0 check (round_count >= 0),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  ended_at timestamptz null
);

create index if not exists matches_room_id_idx on public.matches(room_id);
create index if not exists matches_status_idx on public.matches(status);

create table if not exists public.match_used_players (
  id uuid primary key default gen_random_uuid(),
  match_id uuid not null references public.matches(id) on delete cascade,
  provider_player_id text not null,
  display_name text not null,
  image_url text null,
  used_at timestamptz not null default now(),
  unique (match_id, provider_player_id)
);

create index if not exists match_used_players_match_id_idx on public.match_used_players(match_id);

create table if not exists public.match_turns (
  id uuid primary key default gen_random_uuid(),
  match_id uuid not null references public.matches(id) on delete cascade,
  turn_number integer not null check (turn_number > 0),
  player_id uuid not null references public.room_players(id),
  provider_player_id text not null,
  display_name text not null,
  accepted_answers jsonb not null default '[]'::jsonb,
  image_url text null,
  turn_started_at timestamptz not null,
  turn_deadline_at timestamptz not null,
  submitted_at timestamptz null,
  answer_text text null,
  is_correct boolean null,
  status text not null default 'active' check (status in ('active', 'correct', 'incorrect', 'timeout', 'technical_failure')),
  created_at timestamptz not null default now(),
  unique (match_id, turn_number)
);

create index if not exists match_turns_match_id_idx on public.match_turns(match_id);

create table if not exists public.image_cache (
  provider_player_id text primary key,
  storage_path text not null,
  public_url text not null,
  source_url text not null,
  bytes integer not null check (bytes >= 0),
  content_type text null,
  created_at timestamptz not null default now()
);

create table if not exists public.rematch_requests (
  id uuid primary key default gen_random_uuid(),
  room_id uuid not null references public.rooms(id) on delete cascade,
  match_id uuid not null references public.matches(id) on delete cascade,
  requested_by_player_id uuid not null references public.room_players(id),
  category_id text not null,
  status text not null default 'pending' check (status in ('pending', 'accepted', 'declined', 'cancelled')),
  created_at timestamptz not null default now(),
  resolved_at timestamptz null
);

create unique index if not exists rematch_requests_one_pending_per_match_idx
  on public.rematch_requests(match_id)
  where status = 'pending';

create index if not exists rematch_requests_room_id_idx on public.rematch_requests(room_id);

-- ---------- SAFE PUBLIC VIEWS (hide secrets) ----------
create or replace view public.public_room_players as
select
  id,
  room_id,
  player_number,
  display_name,
  is_creator,
  connection_status,
  joined_at,
  last_seen_at
from public.room_players;

create or replace view public.public_matches as
select
  id,
  room_id,
  category_id,
  status,
  current_player_id,
  turn_number,
  turn_started_at,
  turn_deadline_at,
  current_provider_player_id,
  current_display_name,
  -- current_accepted_answers intentionally omitted
  current_image_url,
  winner_player_id,
  end_reason,
  round_count,
  created_at,
  updated_at,
  ended_at
from public.matches;

create or replace view public.public_match_turns as
select
  id,
  match_id,
  turn_number,
  player_id,
  provider_player_id,
  display_name,
  -- accepted_answers intentionally omitted
  image_url,
  turn_started_at,
  turn_deadline_at,
  submitted_at,
  answer_text,
  is_correct,
  status,
  created_at
from public.match_turns;

-- ---------- RLS ----------
alter table public.rooms enable row level security;
alter table public.room_players enable row level security;
alter table public.matches enable row level security;
alter table public.match_used_players enable row level security;
alter table public.match_turns enable row level security;
alter table public.image_cache enable row level security;
alter table public.rematch_requests enable row level security;

-- Public read access for non-sensitive data used by the UI/realtime.
-- Writes are performed only by server-side functions using the service role key.
drop policy if exists "rooms_select_public" on public.rooms;
create policy "rooms_select_public" on public.rooms for select using (true);

drop policy if exists "room_players_no_direct_select" on public.room_players;
-- No direct select policy on room_players (contains guest_token_hash). Use public_room_players view.

drop policy if exists "matches_no_direct_select" on public.matches;
-- No direct select policy on matches (contains current_accepted_answers). Use public_matches view.

drop policy if exists "match_turns_no_direct_select" on public.match_turns;
-- No direct select policy on match_turns (contains accepted_answers). Use public_match_turns view.

drop policy if exists "match_used_players_select_public" on public.match_used_players;
create policy "match_used_players_select_public" on public.match_used_players for select using (true);

drop policy if exists "rematch_requests_select_public" on public.rematch_requests;
create policy "rematch_requests_select_public" on public.rematch_requests for select using (true);

-- No insert/update/delete policies for anon/authenticated: service role bypasses RLS.

-- Grants
grant usage on schema public to anon, authenticated, service_role;
grant all on all tables in schema public to service_role;
grant all on all sequences in schema public to service_role;

-- Grants for views/tables readable by anon clients (safe columns only)
grant select on public.public_room_players to anon, authenticated;
grant select on public.public_matches to anon, authenticated;
grant select on public.public_match_turns to anon, authenticated;
grant select on public.rooms to anon, authenticated;
grant select on public.match_used_players to anon, authenticated;
grant select on public.rematch_requests to anon, authenticated;

-- ---------- REALTIME ----------
-- Add tables/views to supabase_realtime publication as needed.
-- Note: views are not published for realtime; subscribe to base tables that are safe or use postgres changes on rooms.
do $$
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime') then
    begin alter publication supabase_realtime add table public.rooms; exception when duplicate_object then null; end;
    begin alter publication supabase_realtime add table public.match_used_players; exception when duplicate_object then null; end;
    begin alter publication supabase_realtime add table public.rematch_requests; exception when duplicate_object then null; end;
  end if;
end $$;

-- For matches/room_players we expose safe views for reads; realtime on base tables would require select access.
-- Instead of exposing base tables, clients will poll/refetch state endpoint on realtime room change + local timer.
-- (Simpler and avoids leaking sensitive columns.)

-- ---------- STORAGE ----------
-- Create bucket for cached player images (public read). Writes via service role only.
insert into storage.buckets (id, name, public)
values ('player-images', 'player-images', true)
on conflict (id) do nothing;

-- Allow public read of cached images
drop policy if exists "player_images_public_read" on storage.objects;
create policy "player_images_public_read" on storage.objects
for select using (bucket_id = 'player-images');

-- No public write policies. Service role uploads.
