-- Allow creating a new match shell for rematches (room may be completed/draw/technical_failure)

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

  if v_room.status = 'active' then
    -- If there is an active match, block. If not, allow recovery from stale active room state.
    if exists (select 1 from public.matches m where m.room_id = p_room_id and m.status = 'active') then
      raise exception 'room_not_waiting';
    end if;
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

  update public.rooms set status = 'active', updated_at = now(), category_id = p_category_id where id = p_room_id;
end;
$$;

grant execute on function public.create_match_shell(uuid, uuid, text, uuid) to service_role;
