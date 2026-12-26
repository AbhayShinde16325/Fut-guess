-- Shared atomic rate limits for serverless API instances.

create table if not exists public.api_rate_limits (
  key_hash text not null,
  window_start timestamptz not null,
  request_count integer not null default 0 check (request_count >= 0),
  expires_at timestamptz not null,
  primary key (key_hash, window_start)
);

create index if not exists api_rate_limits_expires_at_idx on public.api_rate_limits(expires_at);
alter table public.api_rate_limits enable row level security;
revoke all on public.api_rate_limits from anon, authenticated;
grant all on public.api_rate_limits to service_role;

create or replace function public.consume_rate_limit(
  p_key_hash text,
  p_window_start timestamptz,
  p_expires_at timestamptz,
  p_limit integer
)
returns table(allowed boolean, request_count integer, retry_after_seconds integer)
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  v_count integer;
  v_retry integer;
begin
  if p_limit < 1 or p_expires_at <= p_window_start then
    raise exception 'invalid_rate_limit_parameters';
  end if;

  insert into public.api_rate_limits (key_hash, window_start, request_count, expires_at)
  values (p_key_hash, p_window_start, 1, p_expires_at)
  on conflict (key_hash, window_start) do update
    set request_count = public.api_rate_limits.request_count + 1,
        expires_at = excluded.expires_at
    where public.api_rate_limits.request_count < p_limit
  returning public.api_rate_limits.request_count into v_count;

  if v_count is not null then
    return query select true, v_count, 0;
    return;
  end if;

  select r.request_count,
         greatest(1, ceil(extract(epoch from (r.expires_at - now())))::integer)
    into v_count, v_retry
    from public.api_rate_limits r
    where r.key_hash = p_key_hash and r.window_start = p_window_start;

  return query select false, coalesce(v_count, p_limit), coalesce(v_retry, 1);
end;
$$;

revoke all on function public.consume_rate_limit(text, timestamptz, timestamptz, integer) from public, anon, authenticated;
grant execute on function public.consume_rate_limit(text, timestamptz, timestamptz, integer) to service_role;

create or replace function public.cleanup_expired_rate_limits(p_batch_size integer default 5000)
returns integer
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  v_deleted integer;
begin
  delete from public.api_rate_limits as target
  where target.ctid in (
    select candidate.ctid
    from public.api_rate_limits as candidate
    where candidate.expires_at < now()
    order by candidate.expires_at
    limit greatest(1, least(p_batch_size, 10000))
  );
  get diagnostics v_deleted = row_count;
  return v_deleted;
end;
$$;

revoke all on function public.cleanup_expired_rate_limits(integer) from public, anon, authenticated;
grant execute on function public.cleanup_expired_rate_limits(integer) to service_role;

-- Guard cron access behind to_regclass so the migration succeeds when pg_cron is disabled.
do $$
declare
  v_job_exists boolean;
begin
  if to_regclass('cron.job') is not null then
    execute 'select exists (select 1 from cron.job where jobname = $1)'
      into v_job_exists using 'cleanup-expired-api-rate-limits';
    if not v_job_exists then
      execute 'select cron.schedule($1, $2, $3)'
        using 'cleanup-expired-api-rate-limits', '*/15 * * * *', 'select public.cleanup_expired_rate_limits(5000);';
    end if;
  end if;
end;
$$;
