-- 0013: undo 0012 (group managers). NOT APPLIED. Owner asked to remove the group-manager feature.
-- Drops only objects 0012 created; restores the 0011 client_groups write policy (super admin only).
-- No data tables touched. admin_permissions is empty (feature was never used).
begin;
drop trigger if exists clear_permissions_on_demote on public.profiles;
drop function if exists public.clear_permissions_on_demote();
drop function if exists public.set_client_group(uuid, uuid);
drop policy if exists "managers insert client_groups" on public.client_groups;
drop policy if exists "managers update client_groups" on public.client_groups;
drop policy if exists "super deletes client_groups" on public.client_groups;
drop policy if exists "super writes client_groups" on public.client_groups;
create policy "super writes client_groups" on public.client_groups for all to authenticated
  using (public.is_super_admin()) with check (public.is_super_admin());
drop table if exists public.admin_permissions;   -- its log trigger goes with it
drop function if exists public.log_permission_change();
drop function if exists public.can_manage_groups();
delete from public.admin_actions where action = 'set_permission';
alter table public.admin_actions drop constraint if exists admin_actions_action_check;
alter table public.admin_actions add constraint admin_actions_action_check check (action in (
  'invite','revoke','grant','group_create','group_assign','group_remove','promote','demote',
  'role_change','assign_client','unassign_client','set_limit','set_max_admins'));
commit;
