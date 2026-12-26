-- Read-only readiness probe and server-owned timeout resolution.

-- Supabase projects can have pg_cron disabled. Attempt to enable it, but keep
-- schema migrations usable when the hosting role cannot install extensions.
do $$
begin
  create extension if not exists pg_cron with schema pg_catalog;
exception
  when insufficient_privilege or undefined_file or feature_not_supported then
    raise notice 'pg_cron is unavailable; enable Supabase Cron to schedule timeout and cleanup jobs';
end;
$$;

create or replace function public.expire_overdue_matches(
  p_grace_seconds integer default 120,
  p_batch_size integer default 500
)
returns integer
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  v_match record;
  v_applied boolean;
  v_count integer := 0;
begin
  for v_match in
    select m.id, m.room_id, m.turn_number
    from public.matches m
    where m.status = 'active'
      and m.turn_deadline_at < now() - make_interval(secs => greatest(0, least(p_grace_seconds, 3600)))
    order by m.turn_deadline_at
    limit greatest(1, least(p_batch_size, 1000))
    for update skip locked
  loop
    select t.applied into v_applied
    from public.claim_timeout_atomic(v_match.room_id, v_match.id, v_match.turn_number) t;
    if coalesce(v_applied, false) then
      v_count := v_count + 1;
    end if;
  end loop;
  if v_count > 0 then
    raise log 'game.timeout_sweeper_resolved count=%', v_count;
  end if;
  return v_count;
end;
$$;

create or replace function public.health_check()
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  v_tables_ok boolean;
  v_rpcs_ok boolean;
  v_sweeper_ok boolean := false;
  v_practice_cleanup_ok boolean := false;
  v_rate_limit_cleanup_ok boolean := false;
begin
  select bool_and(to_regclass('public.' || required.name) is not null)
    into v_tables_ok
  from (values
    ('rooms'), ('room_players'), ('matches'), ('match_turns'), ('match_used_players'),
    ('rematch_requests'), ('football_players'), ('football_player_stats'),
    ('image_cache'), ('api_rate_limits'), ('practice_challenges')
  ) as required(name);

  select bool_and(to_regprocedure(required.signature) is not null)
    into v_rpcs_ok
  from (values
    ('public.create_match_shell(uuid,uuid,text,uuid)'),
    ('public.commit_match_turn(uuid,uuid,uuid,integer,integer,text,text,jsonb,text,timestamptz,timestamptz)'),
    ('public.submit_answer_atomic(uuid,uuid,uuid,integer,text,boolean)'),
    ('public.claim_timeout_atomic(uuid,uuid,integer)'),
    ('public.leave_room_atomic(uuid,uuid)'),
    ('public.fail_match_technical_atomic(uuid,text)'),
    ('public.request_rematch_atomic(uuid,uuid,uuid,text)'),
    ('public.accept_rematch_atomic(uuid,uuid,uuid)'),
    ('public.consume_rate_limit(text,timestamp with time zone,timestamp with time zone,integer)'),
    ('public.cleanup_game_data()'),
    ('public.expire_overdue_matches(integer,integer)'),
    ('public.cleanup_expired_rate_limits(integer)'),
    ('public.health_check()'),
    ('public.select_game_candidates(text,text,integer,integer,boolean,text[],integer)'),
    ('public.get_player_catalog_coverage()'),
    ('public.cleanup_practice_challenges()')
  ) as required(signature);

  if to_regclass('cron.job') is not null then
    execute 'select exists (select 1 from cron.job where jobname = $1)'
      into v_sweeper_ok using 'expire-overdue-football-matches';
    execute 'select exists (select 1 from cron.job where jobname = $1)'
      into v_practice_cleanup_ok using 'cleanup-football-practice-challenges';
    execute 'select exists (select 1 from cron.job where jobname = $1)'
      into v_rate_limit_cleanup_ok using 'cleanup-expired-api-rate-limits';
  end if;

  return jsonb_build_object(
    'schemaOk', coalesce(v_tables_ok, false),
    'rpcOk', coalesce(v_rpcs_ok, false),
    'timeoutSweeperOk', v_sweeper_ok,
    'practiceCleanupOk', v_practice_cleanup_ok,
    'rateLimitCleanupOk', v_rate_limit_cleanup_ok
  );
end;
$$;

revoke all on function public.expire_overdue_matches(integer, integer) from public, anon, authenticated;
revoke all on function public.health_check() from public, anon, authenticated;
grant execute on function public.expire_overdue_matches(integer, integer) to service_role;
grant execute on function public.health_check() to service_role;

do $$
declare
  v_job_exists boolean;
begin
  if to_regclass('cron.job') is not null then
    execute 'select exists (select 1 from cron.job where jobname = $1)'
      into v_job_exists using 'expire-overdue-football-matches';
    if not v_job_exists then
      execute 'select cron.schedule($1, $2, $3)'
        using 'expire-overdue-football-matches', '* * * * *', 'select public.expire_overdue_matches(120, 500);';
    end if;
  end if;
end;
$$;
