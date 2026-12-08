-- 0009_rollback.sql: undoes 0009_client_groups_admin_guard.sql. Run by hand in the SQL editor if needed.
-- Not a numbered migration (it lives in migrations/rollback/ so it is never applied by accident).
--
-- What you lose: every group and every client's group assignment. Clients, people and their access
-- (client_users) are NOT touched. The portal keeps working: it falls back to "no groups" by itself.

drop trigger if exists guard_last_admin on public.profiles;
drop function if exists public.protect_last_admin();

alter table public.clients drop column if exists group_id;
drop table if exists public.client_groups;
