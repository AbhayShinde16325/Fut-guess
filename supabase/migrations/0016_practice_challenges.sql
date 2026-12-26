-- Practice challenges keep accepted answers server-side and expire automatically.
create table if not exists public.practice_challenges (
  id uuid primary key,
  category_id text not null,
  display_name text not null,
  accepted_answers jsonb not null check (jsonb_typeof(accepted_answers) = 'array'),
  image_url text not null,
  position text null,
  nationality text null,
  attempt_count integer not null default 0 check (attempt_count between 0 and 5),
  solved_at timestamptz null,
  created_at timestamptz not null default now(),
  expires_at timestamptz not null
);

create index if not exists practice_challenges_expires_idx
  on public.practice_challenges(expires_at);
alter table public.practice_challenges enable row level security;
revoke all on public.practice_challenges from public, anon, authenticated;
grant all on public.practice_challenges to service_role;

-- Keep at most unexpired challenges; this also bounds storage if the daily cron is paused.
create or replace function public.cleanup_practice_challenges()
returns integer
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  v_deleted integer;
begin
  delete from public.practice_challenges where expires_at < now();
  get diagnostics v_deleted = row_count;
  return v_deleted;
end;
$$;

revoke all on function public.cleanup_practice_challenges() from public, anon, authenticated;
grant execute on function public.cleanup_practice_challenges() to service_role;

do $$
declare
  v_job_exists boolean;
begin
  if to_regclass('cron.job') is not null then
    execute 'select exists (select 1 from cron.job where jobname = $1)'
      into v_job_exists using 'cleanup-football-practice-challenges';
    if not v_job_exists then
      execute 'select cron.schedule($1, $2, $3)'
        using 'cleanup-football-practice-challenges', '17 3 * * *', 'select public.cleanup_practice_challenges();';
    end if;
  end if;
end;
$$;
