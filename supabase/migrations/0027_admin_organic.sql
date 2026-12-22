-- 0027: a super admin chooses which Facebook Pages and Instagram accounts each admin sees.
-- Before this, every admin saw every organic account. Deletes no data.
-- Existing admins start with everything ticked, so nothing changes until a super admin unticks something.
-- An admin made later starts with none, plus the pages linked to their clients.

create table public.admin_organic (
  admin_id    uuid not null references public.profiles(id) on delete cascade,
  platform    text not null check (platform in ('facebook', 'instagram')),
  object_id   text not null,
  assigned_by uuid default auth.uid() references public.profiles(id) on delete set null,
  created_at  timestamptz not null default now(),
  primary key (admin_id, platform, object_id)
);
alter table public.admin_organic enable row level security;
revoke all on public.admin_organic from anon;
grant select, insert, update, delete on public.admin_organic to authenticated;
create policy admin_organic_super on public.admin_organic for all to authenticated
  using ((select public.is_super_admin())) with check ((select public.is_super_admin()));
create policy admin_organic_own on public.admin_organic for select to authenticated
  using (admin_id = (select auth.uid()));

insert into public.admin_organic (admin_id, platform, object_id)
select p.id, a.platform, a.object_id
from public.profiles p cross join public.api_organic_accounts a
where p.role = 'admin';

-- Staff read rule: super admin all, admin only the chosen ones. Pages linked to an admin's clients
-- stay visible through the existing *_client_read policies.
drop policy api_organic_accounts_admin_read on public.api_organic_accounts;
create policy api_organic_accounts_admin_read on public.api_organic_accounts for select to authenticated
  using ((select public.is_super_admin()) or ((select public.is_admin()) and exists (
    select 1 from public.admin_organic ao where ao.admin_id = (select auth.uid())
      and ao.platform = api_organic_accounts.platform and ao.object_id = api_organic_accounts.object_id)));

drop policy api_organic_daily_admin_read on public.api_organic_daily;
create policy api_organic_daily_admin_read on public.api_organic_daily for select to authenticated
  using ((select public.is_super_admin()) or ((select public.is_admin()) and exists (
    select 1 from public.admin_organic ao where ao.admin_id = (select auth.uid())
      and ao.platform = api_organic_daily.platform and ao.object_id = api_organic_daily.object_id)));

drop policy api_organic_posts_admin_read on public.api_organic_posts;
create policy api_organic_posts_admin_read on public.api_organic_posts for select to authenticated
  using ((select public.is_super_admin()) or ((select public.is_admin()) and exists (
    select 1 from public.admin_organic ao where ao.admin_id = (select auth.uid())
      and ao.platform = api_organic_posts.platform and ao.object_id = api_organic_posts.object_id)));

-- The totals and post-count functions read through this one, so they follow the same rule.
create or replace function public.visible_organic(p_platform text)
returns table (object_id text)
language sql stable security definer set search_path = public as $$
  select a.object_id from public.api_organic_accounts a
  where a.platform = p_platform and (select public.is_super_admin())
  union
  select ao.object_id from public.admin_organic ao
  where ao.platform = p_platform and ao.admin_id = (select auth.uid()) and (select public.is_admin())
  union
  select l.object_id from public.organic_links l
  where l.platform = p_platform and public.can_see_client(l.client_id)
$$;

-- An admin links only pages chosen for them, and only to their own clients. Otherwise linking a hidden page
-- to one of their clients would show it to them.
drop policy organic_links_read on public.organic_links;
create policy organic_links_read on public.organic_links for select to authenticated
  using (public.can_see_client(client_id) or ((select public.is_admin()) and exists (
    select 1 from public.admin_organic ao where ao.admin_id = (select auth.uid())
      and ao.platform = organic_links.platform and ao.object_id = organic_links.object_id)));
drop policy organic_links_write on public.organic_links;
create policy organic_links_write on public.organic_links for all to authenticated
  using ((select public.is_super_admin()) or ((select public.is_admin()) and public.can_access_client(client_id)))
  with check ((select public.is_super_admin()) or ((select public.is_admin()) and public.can_access_client(client_id) and exists (
    select 1 from public.admin_organic ao where ao.admin_id = (select auth.uid())
      and ao.platform = organic_links.platform and ao.object_id = organic_links.object_id)));
