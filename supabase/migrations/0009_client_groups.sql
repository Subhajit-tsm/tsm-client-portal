-- 0009: client groups. ALREADY APPLIED to the live project on 2026-12-08 as
-- "client_groups_admin_guard" (20261208130254) but was never committed. This file records it.
-- Idempotent: safe to run again. Also adds the last-admin guard that shipped in the same live migration.

create table if not exists public.client_groups (
  id          uuid primary key default gen_random_uuid(),
  name        text not null check (length(btrim(name)) > 0),
  created_at  timestamptz not null default now()
);

create unique index if not exists client_groups_name_key
  on public.client_groups (lower(btrim(name)));

alter table public.clients
  add column if not exists group_id uuid references public.client_groups(id) on delete set null;

create index if not exists clients_group_idx on public.clients (group_id);

alter table public.client_groups enable row level security;

drop policy if exists "admin all client_groups" on public.client_groups;
create policy "admin all client_groups" on public.client_groups
  for all to authenticated
  using (public.is_admin())
  with check (public.is_admin());

revoke all on public.client_groups from anon;
grant select, insert, update, delete on public.client_groups to authenticated;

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

revoke execute on function public.protect_last_admin() from public, anon, authenticated;
