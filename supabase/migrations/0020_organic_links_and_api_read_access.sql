-- 0020: APPLIED to the live project 18 Dec 2026 (owner approved). Link Pages and Instagram accounts to clients, lost marking for them, client read access to api_* tables.
-- 1. Link a Facebook Page / Instagram account to a client (so it follows that client's access).
-- 2. Mark a Page / Instagram account as lost (same idea as client_status, super admin only).
-- 3. Let a client (and an admin assigned to the client) read the API tables for their own accounts.
-- Nothing existing is changed or deleted. Admin read policies on the api_* tables stay as they are.

create table if not exists public.organic_links (
  platform   text not null check (platform in ('facebook', 'instagram')),
  object_id  text not null,
  client_id  uuid not null references public.clients(id) on delete cascade,
  linked_by  uuid references auth.users(id),
  linked_at  timestamptz not null default now(),
  primary key (platform, object_id)
);
create index if not exists organic_links_client_idx on public.organic_links (client_id);

create table if not exists public.organic_status (
  platform   text not null check (platform in ('facebook', 'instagram')),
  object_id  text not null,
  status     text not null default 'lost' check (status = 'lost'), -- a row means lost; no row means active
  set_by     uuid references auth.users(id),
  set_at     timestamptz not null default now(),
  primary key (platform, object_id)
);

alter table public.organic_links  enable row level security;
alter table public.organic_status enable row level security;
revoke all on public.organic_links, public.organic_status from anon;

-- Who may see a client's data: the client's own login, a super admin, or an admin assigned to that client.
create or replace function public.can_see_client(p_client uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select public.can_access_client(p_client)
      or exists (select 1 from public.client_users cu where cu.user_id = auth.uid() and cu.client_id = p_client);
$$;
revoke all on function public.can_see_client(uuid) from public, anon;
grant execute on function public.can_see_client(uuid) to authenticated;

-- Links: staff read all, a client reads its own, super admin and admins write.
create policy organic_links_read  on public.organic_links for select to authenticated using (public.is_admin() or public.can_see_client(client_id));
create policy organic_links_write on public.organic_links for all    to authenticated using (public.is_admin()) with check (public.is_admin());

-- Lost marking: same as client_status.
create policy organic_status_read  on public.organic_status for select to authenticated using (public.is_admin());
create policy organic_status_write on public.organic_status for all    to authenticated using (public.is_super_admin()) with check (public.is_super_admin());

-- Client read access to the API tables, only for accounts that belong to a client they may see.
create policy api_daily_insights_client_read on public.api_daily_insights for select to authenticated
  using (exists (select 1 from public.clients c where c.meta_ad_account_id = api_daily_insights.meta_ad_account_id and public.can_see_client(c.id)));
create policy api_organic_accounts_client_read on public.api_organic_accounts for select to authenticated
  using (exists (select 1 from public.organic_links l where l.platform = api_organic_accounts.platform and l.object_id = api_organic_accounts.object_id and public.can_see_client(l.client_id)));
create policy api_organic_daily_client_read on public.api_organic_daily for select to authenticated
  using (exists (select 1 from public.organic_links l where l.platform = api_organic_daily.platform and l.object_id = api_organic_daily.object_id and public.can_see_client(l.client_id)));
create policy api_organic_posts_client_read on public.api_organic_posts for select to authenticated
  using (exists (select 1 from public.organic_links l where l.platform = api_organic_posts.platform and l.object_id = api_organic_posts.object_id and public.can_see_client(l.client_id)));
