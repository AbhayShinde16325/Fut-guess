-- Restrict public database access to the tables and functions used by the server only.

revoke all on public.match_used_players from anon, authenticated;
revoke all on public.rematch_requests from anon, authenticated;
drop policy if exists "match_used_players_select_public" on public.match_used_players;
drop policy if exists "rematch_requests_select_public" on public.rematch_requests;

alter function public.reserve_api_request(integer) set search_path = pg_catalog, public;
alter function public.create_match_shell(uuid, uuid, text, uuid) set search_path = pg_catalog, public;
alter function public.commit_match_turn(uuid, uuid, uuid, integer, integer, text, text, jsonb, text, timestamptz, timestamptz) set search_path = pg_catalog, public;
alter function public.submit_answer_atomic(uuid, uuid, uuid, integer, text, boolean) set search_path = pg_catalog, public;
alter function public.claim_timeout_atomic(uuid, uuid, integer) set search_path = pg_catalog, public;
alter function public.leave_room_atomic(uuid, uuid) set search_path = pg_catalog, public;
alter function public.fail_match_technical_atomic(uuid, text) set search_path = pg_catalog, public;
alter function public.request_rematch_atomic(uuid, uuid, uuid, text) set search_path = pg_catalog, public;
alter function public.accept_rematch_atomic(uuid, uuid, uuid) set search_path = pg_catalog, public;
alter function public.cleanup_game_data() set search_path = pg_catalog, public;

revoke all on function public.reserve_api_request(integer) from public, anon, authenticated;
revoke all on function public.create_match_shell(uuid, uuid, text, uuid) from public, anon, authenticated;
revoke all on function public.commit_match_turn(uuid, uuid, uuid, integer, integer, text, text, jsonb, text, timestamptz, timestamptz) from public, anon, authenticated;
revoke all on function public.submit_answer_atomic(uuid, uuid, uuid, integer, text, boolean) from public, anon, authenticated;
revoke all on function public.claim_timeout_atomic(uuid, uuid, integer) from public, anon, authenticated;
revoke all on function public.leave_room_atomic(uuid, uuid) from public, anon, authenticated;
revoke all on function public.fail_match_technical_atomic(uuid, text) from public, anon, authenticated;
revoke all on function public.request_rematch_atomic(uuid, uuid, uuid, text) from public, anon, authenticated;
revoke all on function public.accept_rematch_atomic(uuid, uuid, uuid) from public, anon, authenticated;
revoke all on function public.cleanup_game_data() from public, anon, authenticated;

revoke all on function public.set_updated_at() from public, anon, authenticated;

grant execute on function public.reserve_api_request(integer) to service_role;
grant execute on function public.create_match_shell(uuid, uuid, text, uuid) to service_role;
grant execute on function public.commit_match_turn(uuid, uuid, uuid, integer, integer, text, text, jsonb, text, timestamptz, timestamptz) to service_role;
grant execute on function public.submit_answer_atomic(uuid, uuid, uuid, integer, text, boolean) to service_role;
grant execute on function public.claim_timeout_atomic(uuid, uuid, integer) to service_role;
grant execute on function public.leave_room_atomic(uuid, uuid) to service_role;
grant execute on function public.fail_match_technical_atomic(uuid, text) to service_role;
grant execute on function public.request_rematch_atomic(uuid, uuid, uuid, text) to service_role;
grant execute on function public.accept_rematch_atomic(uuid, uuid, uuid) to service_role;
grant execute on function public.cleanup_game_data() to service_role;
grant execute on function public.set_updated_at() to service_role;
