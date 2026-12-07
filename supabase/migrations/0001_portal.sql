-- 0001_portal.sql
-- TSM Client Portal: ADDITIVE migration on top of the live Meta Ads schema.
-- Prepared by Sam
--
-- Live tables this file does NOT touch (created by the Managed Agent, do not alter):
--   clients, account_metrics, campaign_metrics, client_users, sync_runs
--   and the policies already on them ("client reads own client", "user reads own mappings",
--   "client reads own ... metrics", "rls_auto_enable").
--
-- Everything here is idempotent: "create ... if not exists", "create or replace",
-- "drop trigger/policy if exists" before "create". Safe to run more than once.
--
-- Access model:
--   tsm_admin : reads everything; may add clients, edit clients, grant/revoke client_users.
--   client    : reads only its own client row, its own metrics, its own client_users row.
--               No client writes anywhere.
--   service_role (trigger-sync, invite-user, Managed Agent) bypasses RLS.

-- ---------------------------------------------------------------------------
-- 1. profiles: one row per auth user. Role decides admin vs client.
-- ---------------------------------------------------------------------------

create table if not exists public.profiles (
  id          uuid primary key references auth.users(id) on delete cascade,
  email       text,
  full_name   text not null default '',
  role        text not null default 'client' check (role in ('tsm_admin', 'client')),
  created_at  timestamptz not null default now()
);

-- ---------------------------------------------------------------------------
-- 2. Admin check. SECURITY DEFINER so policies can read profiles without recursing
--    into profiles' own RLS. Fixed search_path prevents search_path hijacking.
-- ---------------------------------------------------------------------------

create or replace function public.is_admin()
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1
    from public.profiles p
    where p.id = auth.uid()
      and p.role = 'tsm_admin'
  );
$$;

-- ---------------------------------------------------------------------------
-- 3. New auth user -> profile row (role 'client'). Admins are promoted with seed/first_admin.sql.
-- ---------------------------------------------------------------------------

create or replace function public.handle_new_user()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  insert into public.profiles (id, email, full_name, role)
  values (
    new.id,
    new.email,
    coalesce(new.raw_user_meta_data ->> 'full_name', ''),
    'client'
  )
  on conflict (id) do nothing;
  return new;
end;
$$;

drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created
  after insert on auth.users
  for each row execute function public.handle_new_user();

-- ---------------------------------------------------------------------------
-- 4. portal_refresh_log: one row per "Refresh now" request. Admin-only.
--    Written by trigger-sync (service role). Marked 'done' by the agent after its run.
--    Deliberately separate from sync_runs, which the agent owns.
-- ---------------------------------------------------------------------------

create table if not exists public.portal_refresh_log (
  id                  uuid primary key default gen_random_uuid(),
  requested_by        uuid references public.profiles(id) on delete set null,
  requested_by_email  text,
  requested_at        timestamptz not null default now(),
  status              text not null default 'requested'
                        check (status in ('requested', 'done', 'failed')),
  anthropic_run_id    text,
  note                text
);

create index if not exists portal_refresh_log_requested_idx
  on public.portal_refresh_log (requested_at desc);

-- ---------------------------------------------------------------------------
-- 5. Row Level Security. Enabling is a no-op on tables that already have it.
-- ---------------------------------------------------------------------------

alter table public.profiles            enable row level security;
alter table public.portal_refresh_log  enable row level security;
alter table public.clients             enable row level security;
alter table public.account_metrics     enable row level security;
alter table public.campaign_metrics    enable row level security;
alter table public.client_users        enable row level security;
alter table public.sync_runs           enable row level security;

-- profiles: a user reads own row; admin reads and updates all rows.
-- No client update policy, so a client cannot promote itself to tsm_admin.
drop policy if exists "user reads own profile" on public.profiles;
create policy "user reads own profile" on public.profiles
  for select to authenticated
  using (id = (select auth.uid()));

drop policy if exists "admin reads profiles" on public.profiles;
create policy "admin reads profiles" on public.profiles
  for select to authenticated
  using (public.is_admin());

drop policy if exists "admin updates profiles" on public.profiles;
create policy "admin updates profiles" on public.profiles
  for update to authenticated
  using (public.is_admin())
  with check (public.is_admin());

-- clients: admin reads all; admin may insert and update (to add and edit clients).
drop policy if exists "admin all clients" on public.clients;
create policy "admin all clients" on public.clients
  for select to authenticated
  using (public.is_admin());

drop policy if exists "admin insert clients" on public.clients;
create policy "admin insert clients" on public.clients
  for insert to authenticated
  with check (public.is_admin());

drop policy if exists "admin update clients" on public.clients;
create policy "admin update clients" on public.clients
  for update to authenticated
  using (public.is_admin())
  with check (public.is_admin());

-- account_metrics: admin reads all (clients already read their own via existing policy).
drop policy if exists "admin all account_metrics" on public.account_metrics;
create policy "admin all account_metrics" on public.account_metrics
  for select to authenticated
  using (public.is_admin());

-- campaign_metrics: admin reads all.
drop policy if exists "admin all campaign_metrics" on public.campaign_metrics;
create policy "admin all campaign_metrics" on public.campaign_metrics
  for select to authenticated
  using (public.is_admin());

-- client_users: admin reads all, inserts and deletes (grant/revoke client access).
drop policy if exists "admin all client_users" on public.client_users;
create policy "admin all client_users" on public.client_users
  for select to authenticated
  using (public.is_admin());

drop policy if exists "admin insert client_users" on public.client_users;
create policy "admin insert client_users" on public.client_users
  for insert to authenticated
  with check (public.is_admin());

drop policy if exists "admin delete client_users" on public.client_users;
create policy "admin delete client_users" on public.client_users
  for delete to authenticated
  using (public.is_admin());

-- sync_runs: admin reads all. Clients never see the sync log.
drop policy if exists "admin all sync_runs" on public.sync_runs;
create policy "admin all sync_runs" on public.sync_runs
  for select to authenticated
  using (public.is_admin());

-- portal_refresh_log: admin only, all verbs.
drop policy if exists "admin all portal_refresh_log" on public.portal_refresh_log;
create policy "admin all portal_refresh_log" on public.portal_refresh_log
  for all to authenticated
  using (public.is_admin())
  with check (public.is_admin());

-- ---------------------------------------------------------------------------
-- 6. Views for the frontend. security_invoker = true, so the caller's RLS applies
--    to the underlying tables.
-- ---------------------------------------------------------------------------

-- Latest account snapshot per (client, date preset). The agent writes one snapshot row
-- per run per preset, so "latest" = newest synced_at.
create or replace view public.v_latest_account
with (security_invoker = true) as
select distinct on (am.client_id, am.date_preset)
  am.*,
  c.name                as client_name,
  c.meta_ad_account_id  as meta_ad_account_id
from public.account_metrics am
join public.clients c on c.id = am.client_id
order by am.client_id, am.date_preset, am.synced_at desc, am.id;

-- Campaign rows that belong to the latest sync run per (client, date preset).
create or replace view public.v_latest_campaigns
with (security_invoker = true) as
with latest_run as (
  select distinct on (cm.client_id, cm.date_preset)
    cm.client_id,
    cm.date_preset,
    cm.sync_run_id
  from public.campaign_metrics cm
  order by cm.client_id, cm.date_preset, cm.synced_at desc
)
select cm.*
from public.campaign_metrics cm
join latest_run lr
  on  lr.client_id    = cm.client_id
  and lr.date_preset  = cm.date_preset
  and lr.sync_run_id  = cm.sync_run_id;

-- ---------------------------------------------------------------------------
-- 7. Grants. RLS does the row filtering; grants only decide which verbs are possible.
--    Additive: nothing is revoked from authenticated. anon gets nothing on the new tables.
-- ---------------------------------------------------------------------------

revoke all on public.profiles, public.portal_refresh_log from anon;

grant select on public.profiles to authenticated;
grant update (full_name, role) on public.profiles to authenticated;

grant select on public.portal_refresh_log to authenticated;

-- Needed so the views and admin policies above can run for authenticated users.
grant select on public.clients, public.account_metrics, public.campaign_metrics,
                public.client_users, public.sync_runs to authenticated;
grant insert, update on public.clients to authenticated;
grant insert, delete on public.client_users to authenticated;

grant select on public.v_latest_account, public.v_latest_campaigns to authenticated;
