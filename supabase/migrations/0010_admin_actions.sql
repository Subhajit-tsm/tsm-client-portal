-- 0010: admin action log. NOT APPLIED to the live project. Review, then apply with approval.
-- One row per admin action (invite, revoke, grant, group change). Admins read it; the Edge Functions
-- (service role) write it. Nobody can edit or delete rows through the API.

create table if not exists public.admin_actions (
  id           uuid primary key default gen_random_uuid(),
  created_at   timestamptz not null default now(),
  actor_id     uuid references auth.users(id) on delete set null,
  actor_email  text,
  action       text not null check (action in ('invite','revoke','grant','group_create','group_assign','group_remove','promote','demote')),
  target_email text,
  client_id    uuid references public.clients(id) on delete set null,
  detail       jsonb not null default '{}'::jsonb
);

create index if not exists admin_actions_created_idx on public.admin_actions (created_at desc);

alter table public.admin_actions enable row level security;

drop policy if exists "admin reads admin_actions" on public.admin_actions;
create policy "admin reads admin_actions" on public.admin_actions
  for select to authenticated
  using (public.is_admin());

revoke all on public.admin_actions from anon, authenticated;
grant select on public.admin_actions to authenticated;
