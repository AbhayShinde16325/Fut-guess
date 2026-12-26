-- Fix commit_match_turn to allow advancing to next turn number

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

  -- Allow initial commit (same turn number, no turn row yet) or next turn.
  if not (
    p_turn_number = v_match.turn_number
    or p_turn_number = v_match.turn_number + 1
  ) then
    raise exception 'turn_number_mismatch';
  end if;

  if exists (
    select 1 from public.match_turns mt where mt.match_id = p_match_id and mt.turn_number = p_turn_number
  ) then
    raise exception 'turn_already_exists';
  end if;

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

grant execute on function public.commit_match_turn(uuid, uuid, uuid, integer, integer, text, text, jsonb, text, timestamptz, timestamptz) to service_role;
