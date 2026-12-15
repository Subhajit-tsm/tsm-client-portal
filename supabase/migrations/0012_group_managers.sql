-- 0012: let a super admin allow individual admins to manage client groups. NOT APPLIED. Needs 0011 first.
-- A group manager (admin with admin_permissions.can_manage_groups) may create groups and put clients into or take
-- them out of a group, but only for clients they can access (assigned to them). A super admin always may.
-- Moving a client into a group goes through set_client_group(): clients stay editable by a super admin only.

begin;

create table if not exists public.admin_permissions (
  admin_id          uuid primary key references public.profiles(id) on delete cascade,
  can_manage_groups boolean not null default false,
  updated_at        timestamptz not null default now()
);
alter table public.admin_permissions enable row level security;

drop policy if exists "super all admin_permissions" on public.admin_permissions;
create policy "super all admin_permissions" on public.admin_permissions for all to authenticated
  using (public.is_super_admin()) with check (public.is_super_admin());
drop policy if exists "admin reads own permissions" on public.admin_permissions;
create policy "admin reads own permissions" on public.admin_permissions for select to authenticated
  using (admin_id = (select auth.uid()));
revoke all on public.admin_permissions from anon, authenticated;
grant select, insert, update, delete on public.admin_permissions to authenticated;

create or replace function public.can_manage_groups()
returns boolean language sql stable security definer set search_path = public as $$
  select public.is_super_admin() or exists (
    select 1 from public.admin_permissions ap
    join public.profiles p on p.id = ap.admin_id and p.role = 'admin'
    where ap.admin_id = auth.uid() and ap.can_manage_groups);
$$;

-- Groups: super admin or a group manager creates and renames; only a super admin deletes.
drop policy if exists "super writes client_groups" on public.client_groups;
drop policy if exists "managers insert client_groups" on public.client_groups;
create policy "managers insert client_groups" on public.client_groups for insert to authenticated
  with check (public.can_manage_groups());
drop policy if exists "managers update client_groups" on public.client_groups;
create policy "managers update client_groups" on public.client_groups for update to authenticated
  using (public.can_manage_groups()) with check (public.can_manage_groups());
drop policy if exists "super deletes client_groups" on public.client_groups;
create policy "super deletes client_groups" on public.client_groups for delete to authenticated
  using (public.is_super_admin());

-- Put a client in a group (null = take it out). Only the group column changes.
create or replace function public.set_client_group(p_client uuid, p_group uuid)
returns void language plpgsql security definer set search_path = public as $$
declare actor_mail text;
begin
  if not public.can_manage_groups() then
    raise exception 'You are not allowed to manage groups' using errcode = 'insufficient_privilege';
  end if;
  if not public.can_access_client(p_client) then
    raise exception 'That client is not assigned to you' using errcode = 'insufficient_privilege';
  end if;
  update public.clients set group_id = p_group where id = p_client;
  select email into actor_mail from public.profiles where id = auth.uid();
  insert into public.admin_actions (actor_id, actor_email, action, client_id, detail)
  values (auth.uid(), actor_mail, case when p_group is null then 'group_remove' else 'group_assign' end, p_client,
          jsonb_build_object('group_id', p_group));
end $$;

-- Log permission changes.
alter table public.admin_actions drop constraint if exists admin_actions_action_check;
alter table public.admin_actions add constraint admin_actions_action_check check (action in (
  'invite','revoke','grant','group_create','group_assign','group_remove','promote','demote',
  'role_change','assign_client','unassign_client','set_limit','set_max_admins','set_permission'));

create or replace function public.log_permission_change()
returns trigger language plpgsql security definer set search_path = public as $$
declare actor_mail text; tgt text;
begin
  select email into actor_mail from public.profiles where id = auth.uid();
  select email into tgt from public.profiles where id = new.admin_id;
  insert into public.admin_actions (actor_id, actor_email, action, target_email, detail)
  values (auth.uid(), actor_mail, 'set_permission', tgt, jsonb_build_object('can_manage_groups', new.can_manage_groups));
  return new;
end $$;
drop trigger if exists log_admin_permissions on public.admin_permissions;
create trigger log_admin_permissions after insert or update on public.admin_permissions
  for each row execute function public.log_permission_change();

revoke execute on function public.can_manage_groups(), public.set_client_group(uuid, uuid) from public, anon;
grant execute on function public.can_manage_groups(), public.set_client_group(uuid, uuid) to authenticated;
revoke execute on function public.log_permission_change() from public, anon, authenticated;

-- A demoted admin loses the permission.
create or replace function public.clear_permissions_on_demote()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if old.role = 'admin' and new.role <> 'admin' then
    delete from public.admin_permissions where admin_id = old.id;
  end if;
  return new;
end $$;
drop trigger if exists clear_permissions_on_demote on public.profiles;
create trigger clear_permissions_on_demote after update of role on public.profiles
  for each row execute function public.clear_permissions_on_demote();
revoke execute on function public.clear_permissions_on_demote() from public, anon, authenticated;

commit;
