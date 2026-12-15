-- 0014: lost-client marking. NOT APPLIED to the live project. Review, then apply with approval.
-- New table only; no existing table or row is changed. A client with no row here is active.
-- Super admin only, for both reading and writing: admins and clients never see this marking.

create table if not exists public.client_status (
  client_id uuid primary key references public.clients(id) on delete cascade,
  status    text not null default 'active' check (status in ('active','lost')),
  set_by    uuid references auth.users(id) on delete set null,
  set_at    timestamptz not null default now()
);

alter table public.client_status enable row level security;

drop policy if exists "super admin manages client_status" on public.client_status;
create policy "super admin manages client_status" on public.client_status
  for all to authenticated
  using (public.is_super_admin())
  with check (public.is_super_admin());

revoke all on public.client_status from anon, authenticated;
grant select, insert, update, delete on public.client_status to authenticated;
