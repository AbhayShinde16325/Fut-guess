-- API quota tracking and player-page cache for low-quota public launch

create table if not exists public.api_request_daily (
  request_date date primary key,
  request_count integer not null default 0 check (request_count >= 0),
  updated_at timestamptz not null default now()
);

create table if not exists public.api_player_page_cache (
  league_id integer not null,
  season integer not null,
  page integer not null check (page > 0),
  payload jsonb not null,
  fetched_at timestamptz not null default now(),
  primary key (league_id, season, page)
);

create index if not exists api_player_page_cache_fetched_at_idx
  on public.api_player_page_cache (fetched_at desc);

alter table public.api_request_daily enable row level security;
alter table public.api_player_page_cache enable row level security;

-- No public policies. Service role only.
grant all on public.api_request_daily to service_role;
grant all on public.api_player_page_cache to service_role;

-- Atomically reserve one API request slot for the day.
-- Returns: allowed (bool), request_count (int), remaining (int)
create or replace function public.reserve_api_request(daily_limit integer)
returns table(allowed boolean, request_count integer, remaining integer)
language plpgsql
security definer
as $$
declare
  today date := (now() at time zone 'utc')::date;
  new_count integer;
begin
  insert into public.api_request_daily (request_date, request_count, updated_at)
  values (today, 1, now())
  on conflict (request_date) do update
    set request_count = public.api_request_daily.request_count + 1,
        updated_at = now()
    where public.api_request_daily.request_count < daily_limit
  returning public.api_request_daily.request_count into new_count;

  if new_count is null then
    return query
      select false, d.request_count, greatest(daily_limit - d.request_count, 0)
      from public.api_request_daily d
      where d.request_date = today;
    return;
  end if;

  return query select true, new_count, greatest(daily_limit - new_count, 0);
end;
$$;

grant execute on function public.reserve_api_request(integer) to service_role;
