-- Player catalog + image metadata for DB-first retrieval and bulk image caching

-- Extend image_cache with status/attempt metadata (for bulk backfill)
alter table public.image_cache
  add column if not exists status text not null default 'cached' check (status in ('pending', 'cached', 'failed')),
  add column if not exists last_error text null,
  add column if not exists last_attempt_at timestamptz null,
  add column if not exists updated_at timestamptz not null default now();

create index if not exists image_cache_status_idx on public.image_cache(status);
create index if not exists image_cache_updated_at_idx on public.image_cache(updated_at desc);

-- Normalized player catalog (one row per provider player)
create table if not exists public.football_players (
  provider text not null default 'api-football',
  provider_player_id text not null,
  name text not null,
  firstname text null,
  lastname text null,
  normalized_name text not null,
  photo_source_url text null,
  image_storage_path text null,
  image_cached_url text null,
  image_status text not null default 'missing' check (image_status in ('missing', 'pending', 'cached', 'failed')),
  image_last_error text null,
  image_last_attempt_at timestamptz null,
  accepted_answers jsonb not null default '[]'::jsonb,
  last_seen_at timestamptz not null default now(),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  primary key (provider, provider_player_id)
);

create index if not exists football_players_image_status_idx on public.football_players(image_status);
create index if not exists football_players_last_seen_at_idx on public.football_players(last_seen_at desc);

-- Per-category/league/season stats for retrieval + difficulty filtering
create table if not exists public.football_player_stats (
  provider text not null default 'api-football',
  provider_player_id text not null,
  category_id text not null,
  league_id integer not null,
  season integer not null,
  appearances integer not null default 0,
  minutes integer null,
  lineups integer null,
  team_name text null,
  position text null,
  nationality text null,
  last_seen_at timestamptz not null default now(),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  primary key (provider, provider_player_id, league_id, season),
  foreign key (provider, provider_player_id)
    references public.football_players(provider, provider_player_id)
    on delete cascade
);

create index if not exists football_player_stats_category_idx
  on public.football_player_stats(category_id, season, league_id);
create index if not exists football_player_stats_retrieval_idx
  on public.football_player_stats(category_id, appearances, provider_player_id);
create index if not exists football_player_stats_player_idx
  on public.football_player_stats(provider_player_id);

-- RLS (service role only; server reads/writes)
alter table public.football_players enable row level security;
alter table public.football_player_stats enable row level security;

grant all on public.football_players to service_role;
grant all on public.football_player_stats to service_role;

-- updated_at triggers
drop trigger if exists set_football_players_updated_at on public.football_players;
create trigger set_football_players_updated_at
before update on public.football_players
for each row execute function public.set_updated_at();

drop trigger if exists set_football_player_stats_updated_at on public.football_player_stats;
create trigger set_football_player_stats_updated_at
before update on public.football_player_stats
for each row execute function public.set_updated_at();

drop trigger if exists set_image_cache_updated_at on public.image_cache;
create trigger set_image_cache_updated_at
before update on public.image_cache
for each row execute function public.set_updated_at();
