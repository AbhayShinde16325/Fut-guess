-- Explicitly lock down shared rate-limit definer functions.

alter function public.consume_rate_limit(text, timestamptz, timestamptz, integer) set search_path = pg_catalog, public;
alter function public.cleanup_expired_rate_limits(integer) set search_path = pg_catalog, public;

revoke all on function public.consume_rate_limit(text, timestamptz, timestamptz, integer) from public, anon, authenticated;
revoke all on function public.cleanup_expired_rate_limits(integer) from public, anon, authenticated;

grant execute on function public.consume_rate_limit(text, timestamptz, timestamptz, integer) to service_role;
grant execute on function public.cleanup_expired_rate_limits(integer) to service_role;
