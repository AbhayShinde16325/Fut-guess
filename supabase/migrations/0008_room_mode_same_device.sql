-- Add same-device (pass-and-play) room mode

alter table public.rooms
  add column if not exists mode text not null default 'online'
  check (mode in ('online', 'same_device'));

-- Update leave_room_atomic: do not force draw for same-device rooms.
-- (Client should usually just clear local session, but this is a safety guard.)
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
  v_room_mode text;
begin
  select mode into v_room_mode from public.rooms where id = p_room_id;

  update public.room_players
    set connection_status = 'disconnected', last_seen_at = v_now
    where id = p_player_id and room_id = p_room_id;

  select id into v_match_id from public.matches
    where room_id = p_room_id and status = 'active'
    order by created_at desc
    limit 1
    for update;

  if v_match_id is not null then
    if coalesce(v_room_mode, 'online') = 'same_device' then
      -- Same-device pass-and-play: don't end the match as a draw on leave.
      update public.rooms set updated_at = v_now where id = p_room_id;
      return;
    end if;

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

grant execute on function public.leave_room_atomic(uuid, uuid) to service_role;
