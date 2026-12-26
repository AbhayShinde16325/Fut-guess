-- Atomic RPCs for game state changes.
-- NOTE: External footballer selection happens in the app; these RPCs make DB state transitions atomic.

create or replace function public.create_match_shell(
  p_room_id uuid,
  p_match_id uuid,
  p_category_id text,
  p_first_player_id uuid
)
returns void
language plpgsql
security definer
as $$
declare
  v_room public.rooms%rowtype;
  v_player_count int;
begin
  select * into v_room from public.rooms where id = p_room_id for update;
  if not found then
    raise exception 'room_not_found';
  end if;
  if v_room.status <> 'waiting' then
    raise exception 'room_not_waiting';
  end if;

  select count(*) into v_player_count from public.room_players rp where rp.room_id = p_room_id;
  if v_player_count <> 2 then
    raise exception 'room_not_ready';
  end if;

  if not exists (
    select 1 from public.room_players rp where rp.id = p_first_player_id and rp.room_id = p_room_id
  ) then
    raise exception 'invalid_first_player';
  end if;

  if exists (select 1 from public.matches m where m.room_id = p_room_id and m.status = 'active') then
    raise exception 'match_already_active';
  end if;

  insert into public.matches (
    id, room_id, category_id, status, current_player_id, turn_number,
    turn_started_at, turn_deadline_at, current_provider_player_id,
    current_display_name, current_accepted_answers, current_image_url,
    round_count, created_at, updated_at
  ) values (
    p_match_id, p_room_id, p_category_id, 'active', p_first_player_id, 1,
    now(), now(), 'pending', 'Pending', '[]'::jsonb, null, 0, now(), now()
  );

  update public.rooms set status = 'active', updated_at = now() where id = p_room_id;
end;
$$;

create or replace function public.commit_match_turn(
  p_match_id uuid,
  p_room_id uuid,
  p_player_id uuid,
  p_turn_number integer,
  p_round_count integer,
  p_provider_player_id text,
  p_display_name text,
  p_accepted_answers jsonb,
  p_image_url text,
  p_turn_started_at timestamptz,
  p_turn_deadline_at timestamptz
)
returns void
language plpgsql
security definer
as $$
declare
  v_match public.matches%rowtype;
begin
  select * into v_match from public.matches where id = p_match_id and room_id = p_room_id for update;
  if not found then raise exception 'match_not_found'; end if;
  if v_match.status <> 'active' then raise exception 'match_not_active'; end if;
  if v_match.turn_number <> p_turn_number then raise exception 'turn_number_mismatch'; end if;

  insert into public.match_used_players (match_id, provider_player_id, display_name, image_url, used_at)
  values (p_match_id, p_provider_player_id, p_display_name, p_image_url, p_turn_started_at);

  insert into public.match_turns (
    match_id, turn_number, player_id, provider_player_id, display_name,
    accepted_answers, image_url, turn_started_at, turn_deadline_at, status
  ) values (
    p_match_id, p_turn_number, p_player_id, p_provider_player_id, p_display_name,
    p_accepted_answers, p_image_url, p_turn_started_at, p_turn_deadline_at, 'active'
  );

  update public.matches
  set current_player_id = p_player_id,
      turn_number = p_turn_number,
      turn_started_at = p_turn_started_at,
      turn_deadline_at = p_turn_deadline_at,
      current_provider_player_id = p_provider_player_id,
      current_display_name = p_display_name,
      current_accepted_answers = p_accepted_answers,
      current_image_url = p_image_url,
      round_count = p_round_count,
      status = 'active',
      updated_at = now()
  where id = p_match_id;
end;
$$;

create or replace function public.submit_answer_atomic(
  p_room_id uuid,
  p_match_id uuid,
  p_player_id uuid,
  p_turn_number integer,
  p_answer_text text,
  p_is_correct boolean
)
returns table(result text, match_status text, winner_player_id uuid, correct_answer text)
language plpgsql
security definer
as $$
declare
  v_match public.matches%rowtype;
  v_turn public.match_turns%rowtype;
  v_opponent_id uuid;
  v_now timestamptz := now();
begin
  select * into v_match from public.matches where id = p_match_id and room_id = p_room_id for update;
  if not found then raise exception 'match_not_found'; end if;
  if v_match.status <> 'active' then
    return query select 'already_resolved', v_match.status, v_match.winner_player_id, v_match.current_display_name;
    return;
  end if;
  if v_match.turn_number <> p_turn_number then
    return query select 'stale_turn', v_match.status, v_match.winner_player_id, null::text;
    return;
  end if;
  if v_match.current_player_id <> p_player_id then
    raise exception 'not_your_turn';
  end if;
  if v_now > v_match.turn_deadline_at then
    return query select 'timeout', 'active'::text, null::uuid, v_match.current_display_name;
    return;
  end if;

  select * into v_turn from public.match_turns
    where match_id = p_match_id and turn_number = p_turn_number for update;
  if not found or v_turn.status <> 'active' then
    return query select 'already_resolved', v_match.status, v_match.winner_player_id, v_match.current_display_name;
    return;
  end if;

  select id into v_opponent_id from public.room_players
    where room_id = p_room_id and id <> p_player_id
    limit 1;

  if p_is_correct then
    update public.match_turns
      set submitted_at = v_now, answer_text = p_answer_text, is_correct = true, status = 'correct'
      where id = v_turn.id;
    return query select 'correct', 'active'::text, null::uuid, null::text;
    return;
  end if;

  update public.match_turns
    set submitted_at = v_now, answer_text = p_answer_text, is_correct = false, status = 'incorrect'
    where id = v_turn.id;

  update public.matches
    set status = 'completed',
        winner_player_id = v_opponent_id,
        end_reason = 'wrong_answer',
        ended_at = v_now,
        updated_at = v_now,
        current_accepted_answers = '[]'::jsonb
    where id = p_match_id;

  update public.rooms set status = 'completed', updated_at = v_now where id = p_room_id;

  return query select 'incorrect', 'completed'::text, v_opponent_id, v_match.current_display_name;
end;
$$;

create or replace function public.claim_timeout_atomic(
  p_room_id uuid,
  p_match_id uuid,
  p_turn_number integer
)
returns table(applied boolean, match_status text, winner_player_id uuid, correct_answer text)
language plpgsql
security definer
as $$
declare
  v_match public.matches%rowtype;
  v_opponent_id uuid;
  v_now timestamptz := now();
  v_updated_turn_id uuid;
begin
  select * into v_match from public.matches where id = p_match_id and room_id = p_room_id for update;
  if not found then raise exception 'match_not_found'; end if;

  if v_match.status <> 'active' or v_match.turn_number <> p_turn_number then
    return query select false, v_match.status, v_match.winner_player_id, case when v_match.status='active' then null else v_match.current_display_name end;
    return;
  end if;

  if v_now <= v_match.turn_deadline_at then
    return query select false, v_match.status, v_match.winner_player_id, null::text;
    return;
  end if;

  update public.match_turns
    set status = 'timeout', submitted_at = v_now, is_correct = false
    where match_id = p_match_id and turn_number = p_turn_number and status = 'active'
    returning id into v_updated_turn_id;

  if v_updated_turn_id is null then
    return query select false, v_match.status, v_match.winner_player_id, v_match.current_display_name;
    return;
  end if;

  select id into v_opponent_id from public.room_players
    where room_id = p_room_id and id <> v_match.current_player_id
    limit 1;

  update public.matches
    set status = 'completed', winner_player_id = v_opponent_id, end_reason = 'timeout',
        ended_at = v_now, updated_at = v_now, current_accepted_answers = '[]'::jsonb
    where id = p_match_id;

  update public.rooms set status = 'completed', updated_at = v_now where id = p_room_id;

  return query select true, 'completed'::text, v_opponent_id, v_match.current_display_name;
end;
$$;

create or replace function public.leave_room_atomic(
  p_room_id uuid,
  p_player_id uuid
)
returns void
language plpgsql
security definer
as $$
declare
  v_now timestamptz := now();
  v_match_id uuid;
begin
  update public.room_players
    set connection_status = 'disconnected', last_seen_at = v_now
    where id = p_player_id and room_id = p_room_id;

  select id into v_match_id from public.matches
    where room_id = p_room_id and status = 'active'
    order by created_at desc
    limit 1
    for update;

  if v_match_id is not null then
    update public.match_turns
      set status = 'timeout', is_correct = false, submitted_at = coalesce(submitted_at, v_now)
      where match_id = v_match_id and status = 'active';

    update public.matches
      set status = 'draw', end_reason = 'disconnect', winner_player_id = null,
          ended_at = v_now, updated_at = v_now, current_accepted_answers = '[]'::jsonb
      where id = v_match_id and status = 'active';

    update public.rooms set status = 'draw', updated_at = v_now where id = p_room_id;
  else
    update public.rooms set updated_at = v_now where id = p_room_id;
  end if;
end;
$$;

create or replace function public.fail_match_technical_atomic(
  p_match_id uuid,
  p_reason text default 'technical_failure'
)
returns void
language plpgsql
security definer
as $$
declare
  v_room_id uuid;
  v_now timestamptz := now();
begin
  select room_id into v_room_id from public.matches where id = p_match_id for update;
  if v_room_id is null then return; end if;

  update public.match_turns
    set status = 'technical_failure'
    where match_id = p_match_id and status = 'active';

  update public.matches
    set status = 'technical_failure', end_reason = 'technical_failure',
        ended_at = v_now, updated_at = v_now, current_accepted_answers = '[]'::jsonb
    where id = p_match_id and status = 'active';

  update public.rooms set status = 'technical_failure', updated_at = v_now where id = v_room_id;
end;
$$;

grant execute on function public.create_match_shell(uuid, uuid, text, uuid) to service_role;
grant execute on function public.commit_match_turn(uuid, uuid, uuid, integer, integer, text, text, jsonb, text, timestamptz, timestamptz) to service_role;
grant execute on function public.submit_answer_atomic(uuid, uuid, uuid, integer, text, boolean) to service_role;
grant execute on function public.claim_timeout_atomic(uuid, uuid, integer) to service_role;
grant execute on function public.leave_room_atomic(uuid, uuid) to service_role;
grant execute on function public.fail_match_technical_atomic(uuid, text) to service_role;
