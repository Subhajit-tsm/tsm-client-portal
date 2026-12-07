-- 0005: stop the public API from calling internal trigger functions.
-- These run only as triggers (or an event trigger). Postgres checks EXECUTE when a trigger is
-- created, not each time it fires, so revoking it does not change how the triggers behave.
-- is_admin() is left callable: the RLS policies call it as the signed-in user.

revoke execute on function public.enforce_portal_enabled() from public, anon, authenticated;
revoke execute on function public.handle_new_user() from public, anon, authenticated;
revoke execute on function public.rls_auto_enable() from public, anon, authenticated;
