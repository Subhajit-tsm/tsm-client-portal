-- 0009_client_groups_admin_guard.sql
-- NOT YET APPLIED to the live project. Show this file and get a yes before applying (CLAUDE.md).
--
-- 1. Client groups: a named bundle of clients (ad accounts). TSM admins create groups and put clients
--    in them. In the portal an admin can grant a person a whole group, which gives them every client
--    in it. Access itself still lives in client_users (one row per person per client), so the RLS
--    policies on the data tables do not change and a client still sees only clients linked to them.
-- 2. Last-admin guard: the portal now lets an admin promote or demote people. The database refuses
--    to demote the only remaining TSM admin, so nobody can lock TSM out.
--
-- Additive and idempotent: safe to run more than once. Nothing is dropped or rewritten.

-- ---------------------------------------------------------------------------
-- 1. client_groups
-- ---------------------------------------------------------------------------

create table if not exists public.client_groups (
  id          uuid primary key default gen_random_uuid(),
  name        text not null check (length(btrim(name)) > 0),
  created_at  timestamptz not null default now()
);

-- Group names are unique ignoring case, so "Manikaran" and "manikaran" cannot both exist.
create unique index if not exists client_groups_name_key
  on public.client_groups (lower(btrim(name)));

alter table public.clients
  add column if not exists group_id uuid references public.client_groups(id) on delete set null;

create index if not exists clients_group_idx on public.clients (group_id);

alter table public.client_groups enable row level security;

-- Admin only, all verbs. Clients never read groups: they only ever see their own clients.
drop policy if exists "admin all client_groups" on public.client_groups;
create policy "admin all client_groups" on public.client_groups
  for all to authenticated
  using (public.is_admin())
  with check (public.is_admin());

revoke all on public.client_groups from anon;
grant select, insert, update, delete on public.client_groups to authenticated;

-- Moving a client between groups is an update on clients.group_id. The existing "admin update clients"
-- policy and the guard_client_write trigger (0003) already limit client updates to admins for the
-- sensitive columns; group_id is admin-managed in the portal, and clients have no update policy.

-- ---------------------------------------------------------------------------
-- 2. Never demote the last TSM admin.
-- ---------------------------------------------------------------------------

create or replace function public.protect_last_admin()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  if old.role = 'tsm_admin' and new.role is distinct from 'tsm_admin' then
    if not exists (
      select 1 from public.profiles p
      where p.role = 'tsm_admin' and p.id <> old.id
    ) then
      raise exception 'Cannot remove the last TSM admin'
        using errcode = 'check_violation';
    end if;
  end if;
  return new;
end;
$$;

drop trigger if exists guard_last_admin on public.profiles;
create trigger guard_last_admin
  before update of role on public.profiles
  for each row execute function public.protect_last_admin();

-- Internal trigger function: not callable through the public API (same rule as 0005).
revoke execute on function public.protect_last_admin() from public, anon, authenticated;
