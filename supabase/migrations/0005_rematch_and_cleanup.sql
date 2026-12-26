-- Rematch RPCs and cleanup/retention

create or replace function public.request_rematch_atomic(
  p_room_id uuid,
  p_match_id uuid,
  p_player_id uuid,
  p_category_id text
)
returns void
language plpgsql
security definer
as $$
declare
  v_match public.matches%rowtype;
  v_now timestamptz := now();
begin
  select * into v_match from public.matches where id = p_match_id and room_id = p_room_id for update;
  if not found then raise exception 'match_not_found'; end if;
  if v_match.status = 'active' then raise exception 'match_still_active'; end if;

  update public.rematch_requests
    set status = 'cancelled', resolved_at = v_now
    where room_id = p_room_id and status = 'pending';

  insert into public.rematch_requests (room_id, match_id, requested_by_player_id, category_id, status, created_at)
  values (p_room_id, p_match_id, p_player_id, p_category_id, 'pending', v_now);

  update public.rooms set category_id = p_category_id, updated_at = v_now where id = p_room_id;
end;
$$;

create or replace function public.accept_rematch_atomic(
  p_room_id uuid,
  p_match_id uuid,
  p_player_id uuid
)
returns table(category_id text)
language plpgsql
security definer
as $$
declare
  v_req public.rematch_requests%rowtype;
  v_now timestamptz := now();
begin
  select * into v_req
  from public.rematch_requests
  where room_id = p_room_id and match_id = p_match_id and status = 'pending'
  for update;

  if not found then raise exception 'no_pending_rematch'; end if;
  if v_req.requested_by_player_id = p_player_id then raise exception 'cannot_accept_own_request'; end if;
  if exists (select 1 from public.matches where room_id = p_room_id and status = 'active') then
    raise exception 'match_already_active';
  end if;

  update public.rematch_requests set status = 'accepted', resolved_at = v_now where id = v_req.id;
  update public.rooms set category_id = v_req.category_id, updated_at = v_now where id = p_room_id;

  return query select v_req.category_id;
end;
$$;

grant execute on function public.request_rematch_atomic(uuid, uuid, uuid, text) to service_role;
grant execute on function public.accept_rematch_atomic(uuid, uuid, uuid) to service_role;

-- Cleanup / retention
create or replace function public.cleanup_game_data()
returns jsonb
language plpgsql
security definer
as $$
declare
  v_deleted_rooms int := 0;
  v_deleted_matches int := 0;
  v_cancelled_rematches int := 0;
  v_deleted_api_cache int := 0;
  v_deleted_rate_limits int := 0;
begin
  -- Cancel stale pending rematches (>24h)
  update public.rematch_requests
    set status = 'cancelled', resolved_at = now()
    where status = 'pending' and created_at < now() - interval '24 hours';
  get diagnostics v_cancelled_rematches = row_count;

  -- Delete old ended matches (>30 days) (cascades turns/used players)
  delete from public.matches
    where status in ('completed','draw','technical_failure')
      and coalesce(ended_at, created_at) < now() - interval '30 days';
  get diagnostics v_deleted_matches = row_count;

  -- Delete old inactive rooms (>7 days) with no active match
  delete from public.rooms r
    where r.status in ('waiting','completed','draw','technical_failure')
      and r.updated_at < now() - interval '7 days'
      and not exists (select 1 from public.matches m where m.room_id = r.id and m.status = 'active');
  get diagnostics v_deleted_rooms = row_count;

  -- Keep player page cache for quota savings, but remove very old entries (>90 days)
  delete from public.api_player_page_cache
    where fetched_at < now() - interval '90 days';
  get diagnostics v_deleted_api_cache = row_count;

  if to_regclass('public.api_rate_limits') is not null then
    delete from public.api_rate_limits as target
    where target.ctid in (
      select candidate.ctid from public.api_rate_limits as candidate
      where candidate.expires_at < now()
      order by candidate.expires_at
      limit 5000
    );
    get diagnostics v_deleted_rate_limits = row_count;
  end if;

  return jsonb_build_object(
    'cancelled_rematches', v_cancelled_rematches,
    'deleted_matches', v_deleted_matches,
    'deleted_rooms', v_deleted_rooms,
    'deleted_api_cache_rows', v_deleted_api_cache,
    'deleted_rate_limit_rows', v_deleted_rate_limits
  );
end;
$$;

grant execute on function public.cleanup_game_data() to service_role;
