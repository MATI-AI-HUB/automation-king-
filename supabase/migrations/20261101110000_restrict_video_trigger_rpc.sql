-- Trigger-only SECURITY DEFINER functions are not public RPC APIs.
-- Existing triggers continue to invoke these functions; EXECUTE is checked when
-- a trigger is created, not on each trigger firing. Keep explicit service_role
-- permission for administrative tooling while denying direct client RPC access.

revoke all on function public.video_generation_guard_transition() from public;
revoke all on function public.video_generation_guard_transition() from anon, authenticated;
grant execute on function public.video_generation_guard_transition() to service_role;

revoke all on function public.video_generation_record_event() from public;
revoke all on function public.video_generation_record_event() from anon, authenticated;
grant execute on function public.video_generation_record_event() to service_role;

revoke all on function public.video_generation_set_updated_at() from public;
revoke all on function public.video_generation_set_updated_at() from anon, authenticated;
grant execute on function public.video_generation_set_updated_at() to service_role;
