-- Applied to the live database 22 Dec 2026. Makes the portal load fast. Replaces 0022 (never applied). Adds 2 indexes and 4 read-only functions, drops 1 duplicate index; changes no data.
-- The functions check once which accounts the caller may see, instead of once per row, and return the same rows RLS would allow.

create index if not exists api_organic_daily_sum_idx on public.api_organic_daily (platform, metric, date) include (object_id, value);
-- Same leading columns as the primary key (platform, object_id, date, metric), so it only takes space.
drop index if exists public.api_organic_daily_obj_date_idx;
create index if not exists api_organic_posts_date_idx on public.api_organic_posts (platform, created_at);

-- Pages / Instagram accounts the caller may see: staff all, a client only the ones linked to them (same rule as RLS).
-- Internal: not callable from the API.
create or replace function public.visible_organic(p_platform text)
returns table (object_id text)
language sql stable security definer set search_path = public as $$
  select a.object_id from public.api_organic_accounts a
  where a.platform = p_platform and (select public.is_admin())
  union
  select l.object_id from public.organic_links l
  where l.platform = p_platform and public.can_see_client(l.client_id)
$$;

create or replace function public.api_organic_totals(p_platform text, p_from date, p_to date, p_metrics text[])
returns table (object_id text, metric text, total numeric)
language sql stable security definer set search_path = public as $$
  with s as (
    select d.object_id, d.metric, sum(d.value) as total
    from public.api_organic_daily d
    where d.platform = p_platform and d.metric = any (p_metrics) and d.date between p_from and p_to
    group by d.object_id, d.metric
  )
  select s.object_id, s.metric, s.total from s join public.visible_organic(p_platform) v on v.object_id = s.object_id
$$;

create or replace function public.api_organic_post_counts(p_platform text)
returns table (object_id text, n bigint)
language sql stable security definer set search_path = public as $$
  select p.object_id, count(*)
  from public.api_organic_posts p join public.visible_organic(p_platform) v on v.object_id = p.object_id
  where p.platform = p_platform group by p.object_id
$$;

-- One row per ad account the caller may see: first and last day with data, and the result types of its latest 28 classified days.
create or replace function public.portal_daily_summary()
returns table (meta_ad_account_id text, first_date date, last_date date, actions text[])
language sql stable security definer set search_path = public as $$
  with mine as materialized (
    select c.meta_ad_account_id as id from public.clients c
    where c.meta_ad_account_id is not null and public.can_see_client(c.id)
  )
  select m.id, b.f, b.l, coalesce(k.actions, '{}')
  from mine m
  cross join lateral (select min(d.date) f, max(d.date) l from public.api_daily_insights d where d.meta_ad_account_id = m.id) b
  left join lateral (select max(d.date) x from public.api_daily_insights d where d.meta_ad_account_id = m.id and d.result_action is not null) lc on true
  left join lateral (select array_agg(distinct d.result_action) actions from public.api_daily_insights d
    where d.meta_ad_account_id = m.id and d.result_action is not null and d.date between lc.x - 27 and lc.x) k on true
  where b.f is not null
$$;

revoke all on function public.visible_organic(text) from public, anon, authenticated;
revoke all on function public.api_organic_totals(text, date, date, text[]) from public, anon;
revoke all on function public.api_organic_post_counts(text) from public, anon;
revoke all on function public.portal_daily_summary() from public, anon;
grant execute on function public.api_organic_totals(text, date, date, text[]) to authenticated;
grant execute on function public.api_organic_post_counts(text) to authenticated;
grant execute on function public.portal_daily_summary() to authenticated;
