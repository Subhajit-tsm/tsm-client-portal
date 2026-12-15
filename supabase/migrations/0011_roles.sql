-- 0011: roles. NOT APPLIED anywhere. Review, try it on a Supabase dev branch, then apply with approval.
-- (0008 is already taken by campaign_status, so this is 0011.) Needs 0009 and 0010 applied first.
--
-- Roles on profiles.role:
--   super_admin : everything. The old 'tsm_admin' rows become super_admin.
--   admin       : staff who see ONLY the clients assigned to them (admin_clients). Cannot add clients,
--                 press Refresh, change roles, or manage other admins. May invite/revoke client logins
--                 for clients they can access.
--   client      : unchanged (client_users).
-- A super admin sets: how many admins may exist (app_settings.max_admins), how many clients each admin may
-- hold (admin_limits.max_clients, else app_settings.default_max_clients), and which clients each admin has.
-- Role changes go only through set_user_role(): super admin only, never demotes the last super admin,
-- respects max_admins, clears an admin's assignments when they become a client, and writes admin_actions.

begin;

-- 1. Role column -------------------------------------------------------------------------------
drop trigger if exists guard_last_admin on public.profiles;   -- 0009's guard checks 'tsm_admin'; re-added below
alter table public.profiles drop constraint if exists profiles_role_check;
update public.profiles set role = 'super_admin' where role = 'tsm_admin';
alter table public.profiles
  add constraint profiles_role_check check (role in ('super_admin', 'admin', 'client'));

-- 2. Helpers (security definer so policies can read profiles/admin_clients without recursion) -----
create or replace function public.is_super_admin()
returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.profiles p where p.id = auth.uid() and p.role = 'super_admin');
$$;

create or replace function public.is_staff()
returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.profiles p where p.id = auth.uid() and p.role in ('super_admin', 'admin'));
$$;

-- Old name kept: anything that still calls is_admin() now means "staff".
-- Every policy that exposes client data is replaced below with can_access_client().
create or replace function public.is_admin()
returns boolean language sql stable security definer set search_path = public as $$
  select public.is_staff();
$$;

-- Staff only: a super admin reaches every client, an admin only the clients assigned to them.
-- Created before admin_clients exists, so it is plpgsql (body is not checked until it runs).
create or replace function public.can_access_client(p_client uuid)
returns boolean language plpgsql stable security definer set search_path = public as $$
begin
  return public.is_super_admin()
      or exists (
           select 1
           from public.admin_clients ac
           join public.profiles p on p.id = ac.admin_id and p.role = 'admin'
           where ac.admin_id = auth.uid() and ac.client_id = p_client
         );
end $$;

-- 3. New tables ---------------------------------------------------------------------------------
create table if not exists public.app_settings (
  id                  boolean primary key default true check (id),  -- one row only
  max_admins          integer not null default 5  check (max_admins >= 0),
  default_max_clients integer not null default 10 check (default_max_clients >= 0),
  updated_at          timestamptz not null default now()
);
insert into public.app_settings (id) values (true) on conflict do nothing;

create table if not exists public.admin_limits (
  admin_id    uuid primary key references public.profiles(id) on delete cascade,
  max_clients integer not null check (max_clients >= 0),
  updated_at  timestamptz not null default now()
);

create table if not exists public.admin_clients (
  admin_id    uuid not null references public.profiles(id) on delete cascade,
  client_id   uuid not null references public.clients(id) on delete cascade,
  assigned_by uuid references public.profiles(id) on delete set null,
  created_at  timestamptz not null default now(),
  primary key (admin_id, client_id)
);
create index if not exists admin_clients_client_idx on public.admin_clients (client_id);

alter table public.app_settings  enable row level security;
alter table public.admin_limits  enable row level security;
alter table public.admin_clients enable row level security;

drop policy if exists "staff reads app_settings" on public.app_settings;
create policy "staff reads app_settings" on public.app_settings for select to authenticated using (public.is_staff());
drop policy if exists "super updates app_settings" on public.app_settings;
create policy "super updates app_settings" on public.app_settings for update to authenticated
  using (public.is_super_admin()) with check (public.is_super_admin());

drop policy if exists "super all admin_limits" on public.admin_limits;
create policy "super all admin_limits" on public.admin_limits for all to authenticated
  using (public.is_super_admin()) with check (public.is_super_admin());
drop policy if exists "admin reads own limit" on public.admin_limits;
create policy "admin reads own limit" on public.admin_limits for select to authenticated
  using (admin_id = (select auth.uid()));

drop policy if exists "super all admin_clients" on public.admin_clients;
create policy "super all admin_clients" on public.admin_clients for all to authenticated
  using (public.is_super_admin()) with check (public.is_super_admin());
drop policy if exists "admin reads own assignments" on public.admin_clients;
create policy "admin reads own assignments" on public.admin_clients for select to authenticated
  using (admin_id = (select auth.uid()));

revoke all on public.app_settings, public.admin_limits, public.admin_clients from anon, authenticated;
grant select, update on public.app_settings to authenticated;
grant select, insert, update, delete on public.admin_limits, public.admin_clients to authenticated;

-- 4. Audit log: reuse admin_actions (0010) with more action types -------------------------------------
alter table public.admin_actions drop constraint if exists admin_actions_action_check;
alter table public.admin_actions add constraint admin_actions_action_check check (action in (
  'invite','revoke','grant','group_create','group_assign','group_remove','promote','demote',
  'role_change','assign_client','unassign_client','set_limit','set_max_admins'));
drop policy if exists "admin reads admin_actions" on public.admin_actions;
drop policy if exists "super reads admin_actions" on public.admin_actions;
create policy "super reads admin_actions" on public.admin_actions for select to authenticated
  using (public.is_super_admin());

-- 5. Enforce limits and log every assignment / limit change -----------------------------------------------
create or replace function public.admin_clients_guard()
returns trigger language plpgsql security definer set search_path = public as $$
declare cap integer; have integer;
begin
  if not exists (select 1 from public.profiles where id = new.admin_id and role = 'admin') then
    raise exception 'Clients can only be assigned to an admin' using errcode = 'check_violation';
  end if;
  select coalesce((select max_clients from public.admin_limits where admin_id = new.admin_id),
                  (select default_max_clients from public.app_settings)) into cap;
  select count(*) into have from public.admin_clients where admin_id = new.admin_id;
  if have >= cap then
    raise exception 'This admin is limited to % clients', cap using errcode = 'check_violation';
  end if;
  new.assigned_by := coalesce(new.assigned_by, auth.uid());
  return new;
end $$;
drop trigger if exists admin_clients_guard on public.admin_clients;
create trigger admin_clients_guard before insert on public.admin_clients
  for each row execute function public.admin_clients_guard();

create or replace function public.log_staff_change()
returns trigger language plpgsql security definer set search_path = public as $$
declare actor_mail text; tgt text; act text; cid uuid; det jsonb;
begin
  select email into actor_mail from public.profiles where id = auth.uid();
  if tg_table_name = 'admin_clients' then
    act := case tg_op when 'INSERT' then 'assign_client' else 'unassign_client' end;
    select email into tgt from public.profiles where id = coalesce(new.admin_id, old.admin_id);
    cid := coalesce(new.client_id, old.client_id);
    det := '{}'::jsonb;
  elsif tg_table_name = 'admin_limits' then
    act := 'set_limit';
    select email into tgt from public.profiles where id = new.admin_id;
    det := jsonb_build_object('max_clients', new.max_clients);
  else
    act := 'set_max_admins';
    det := jsonb_build_object('max_admins', new.max_admins, 'default_max_clients', new.default_max_clients);
  end if;
  insert into public.admin_actions (actor_id, actor_email, action, target_email, client_id, detail)
  values (auth.uid(), actor_mail, act, tgt, cid, det);
  return coalesce(new, old);
end $$;
drop trigger if exists log_admin_clients on public.admin_clients;
create trigger log_admin_clients after insert or delete on public.admin_clients
  for each row execute function public.log_staff_change();
drop trigger if exists log_admin_limits on public.admin_limits;
create trigger log_admin_limits after insert or update on public.admin_limits
  for each row execute function public.log_staff_change();
drop trigger if exists log_app_settings on public.app_settings;
create trigger log_app_settings after update on public.app_settings
  for each row execute function public.log_staff_change();

-- 6. Last super admin guard (replaces 0009's, which checked 'tsm_admin') ---------------------------------
create or replace function public.protect_last_admin()
returns trigger language plpgsql set search_path = public as $$
begin
  if old.role = 'super_admin' and new.role is distinct from 'super_admin' then
    if not exists (select 1 from public.profiles p where p.role = 'super_admin' and p.id <> old.id) then
      raise exception 'Cannot remove the last super admin' using errcode = 'check_violation';
    end if;
  end if;
  return new;
end $$;
drop trigger if exists guard_last_admin on public.profiles;
create trigger guard_last_admin before update of role on public.profiles
  for each row execute function public.protect_last_admin();

-- 7. The one way to change a role ----------------------------------------------------------------------
create or replace function public.set_user_role(p_user uuid, p_role text, p_keep_client uuid default null)
returns void language plpgsql security definer set search_path = public as $$
declare old_role text; actor_mail text; tgt_mail text; cap integer; n integer;
begin
  if not public.is_super_admin() then
    raise exception 'Only a super admin can change roles' using errcode = 'insufficient_privilege';
  end if;
  if p_role not in ('super_admin', 'admin', 'client') then
    raise exception 'Unknown role %', p_role using errcode = 'invalid_parameter_value';
  end if;
  if p_user = auth.uid() then
    raise exception 'You cannot change your own role' using errcode = 'check_violation';
  end if;
  select role, email into old_role, tgt_mail from public.profiles where id = p_user for update;
  if old_role is null then raise exception 'Person not found' using errcode = 'no_data_found'; end if;
  if old_role = p_role then return; end if;

  if p_role = 'admin' then
    select max_admins into cap from public.app_settings;
    select count(*) into n from public.profiles where role = 'admin' and id <> p_user;
    if n >= cap then
      raise exception 'The admin limit (%) is reached. Raise it first.', cap using errcode = 'check_violation';
    end if;
  end if;
  if p_role = 'client' and p_keep_client is null then
    raise exception 'Pick the client this person keeps' using errcode = 'invalid_parameter_value';
  end if;

  if p_role = 'client' then
    delete from public.admin_clients where admin_id = p_user;
    delete from public.admin_limits  where admin_id = p_user;
  else
    delete from public.client_users where user_id = p_user;   -- staff are not linked to a client
  end if;
  if old_role = 'admin' and p_role = 'super_admin' then
    delete from public.admin_clients where admin_id = p_user; -- a super admin sees all; drop the old list
    delete from public.admin_limits  where admin_id = p_user;
  end if;

  update public.profiles set role = p_role where id = p_user;   -- last-super-admin trigger fires here

  if p_role = 'client' then
    insert into public.client_users (user_id, client_id) values (p_user, p_keep_client) on conflict do nothing;
  end if;

  select email into actor_mail from public.profiles where id = auth.uid();
  insert into public.admin_actions (actor_id, actor_email, action, target_email, client_id, detail)
  values (auth.uid(), actor_mail, 'role_change', tgt_mail, p_keep_client,
          jsonb_build_object('from', old_role, 'to', p_role));
end $$;

-- 8. Staff policies: can_access_client() instead of is_admin() ------------------------------------------
-- profiles: super admin reads all; an admin reads people linked to clients they can access (plus own row).
-- Nobody updates profiles through the API; roles change only via set_user_role().
drop policy if exists "admin reads profiles" on public.profiles;
drop policy if exists "super reads profiles" on public.profiles;
create policy "super reads profiles" on public.profiles for select to authenticated
  using (public.is_super_admin());
drop policy if exists "admin reads own clients people" on public.profiles;
create policy "admin reads own clients people" on public.profiles for select to authenticated
  using (public.is_staff() and exists (
    select 1 from public.client_users cu where cu.user_id = profiles.id and public.can_access_client(cu.client_id)));
drop policy if exists "admin updates profiles" on public.profiles;
revoke update on public.profiles from anon, authenticated;

-- clients: staff read what they can access; only a super admin inserts or updates.
drop policy if exists "admin all clients" on public.clients;
drop policy if exists "staff reads accessible clients" on public.clients;
create policy "staff reads accessible clients" on public.clients for select to authenticated
  using (public.can_access_client(id));
drop policy if exists "admin insert clients" on public.clients;
drop policy if exists "super inserts clients" on public.clients;
create policy "super inserts clients" on public.clients for insert to authenticated
  with check (public.is_super_admin());
drop policy if exists "admin update clients" on public.clients;
drop policy if exists "super updates clients" on public.clients;
create policy "super updates clients" on public.clients for update to authenticated
  using (public.is_super_admin()) with check (public.is_super_admin());

drop policy if exists "admin all account_metrics" on public.account_metrics;
drop policy if exists "staff reads account_metrics" on public.account_metrics;
create policy "staff reads account_metrics" on public.account_metrics for select to authenticated
  using (public.can_access_client(client_id));
drop policy if exists "admin all campaign_metrics" on public.campaign_metrics;
drop policy if exists "staff reads campaign_metrics" on public.campaign_metrics;
create policy "staff reads campaign_metrics" on public.campaign_metrics for select to authenticated
  using (public.can_access_client(client_id));
drop policy if exists "admin all sync_runs" on public.sync_runs;
drop policy if exists "staff reads sync_runs" on public.sync_runs;
create policy "staff reads sync_runs" on public.sync_runs for select to authenticated
  using (public.can_access_client(client_id));
drop policy if exists "admin all meta_daily_insights" on public.meta_daily_insights;
drop policy if exists "staff reads meta_daily_insights" on public.meta_daily_insights;
create policy "staff reads meta_daily_insights" on public.meta_daily_insights for select to authenticated
  using (public.can_access_client(client_id));
drop policy if exists "admin reads campaign_status" on public.campaign_status;
drop policy if exists "staff reads campaign_status" on public.campaign_status;
create policy "staff reads campaign_status" on public.campaign_status for select to authenticated
  using (public.can_access_client(client_id));
drop policy if exists hist_admin_read on public.meta_daily_insights_history;
create policy hist_admin_read on public.meta_daily_insights_history for select
  using (public.is_super_admin());

drop policy if exists "admin all client_users" on public.client_users;
drop policy if exists "staff reads client_users" on public.client_users;
create policy "staff reads client_users" on public.client_users for select to authenticated
  using (public.can_access_client(client_id));
drop policy if exists "admin insert client_users" on public.client_users;
drop policy if exists "staff inserts client_users" on public.client_users;
create policy "staff inserts client_users" on public.client_users for insert to authenticated
  with check (public.can_access_client(client_id));
drop policy if exists "admin delete client_users" on public.client_users;
drop policy if exists "staff deletes client_users" on public.client_users;
create policy "staff deletes client_users" on public.client_users for delete to authenticated
  using (public.can_access_client(client_id));

-- Refresh log and groups span every client: super admin writes; staff may read groups.
drop policy if exists "admin all portal_refresh_log" on public.portal_refresh_log;
drop policy if exists "super all portal_refresh_log" on public.portal_refresh_log;
create policy "super all portal_refresh_log" on public.portal_refresh_log for all to authenticated
  using (public.is_super_admin()) with check (public.is_super_admin());
drop policy if exists "admin all client_groups" on public.client_groups;
drop policy if exists "staff reads client_groups" on public.client_groups;
create policy "staff reads client_groups" on public.client_groups for select to authenticated
  using (public.is_staff());
drop policy if exists "super writes client_groups" on public.client_groups;
create policy "super writes client_groups" on public.client_groups for all to authenticated
  using (public.is_super_admin()) with check (public.is_super_admin());

-- 9. Function privileges ---------------------------------------------------------------------------------
revoke execute on function public.is_super_admin(), public.is_staff(), public.can_access_client(uuid),
  public.set_user_role(uuid, text, uuid) from public, anon;
grant execute on function public.is_super_admin(), public.is_staff(), public.can_access_client(uuid),
  public.set_user_role(uuid, text, uuid) to authenticated;
revoke execute on function public.admin_clients_guard(), public.log_staff_change(), public.protect_last_admin()
  from public, anon, authenticated;

commit;
