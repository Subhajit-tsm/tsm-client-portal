-- 0028_rollout_safety.sql   NOT APPLIED. Show it to the owner and get a yes first. The portal works with or without it.
-- 1. An admin reads ad data only for the clients assigned to them (super admins: everything, as before).
-- 2. A client login gets "pays by card" without the card's digits, and whether Meta has stopped the account.
-- 3. The last sync counts as failed when it was only partly saved, or when nothing was saved for 26 hours.
-- 4. How many days of a social metric are saved in a range, so a partial total is never shown as a full one.
-- Changes no rows.

drop policy if exists api_daily_insights_admin_read on public.api_daily_insights;
create policy api_daily_insights_admin_read on public.api_daily_insights for select using ((select public.is_super_admin()));
-- Admins and clients: which accounts they may see is worked out once per query, not once per row.
drop policy if exists api_daily_insights_client_read on public.api_daily_insights;
create policy api_daily_insights_client_read on public.api_daily_insights for select using (
  meta_ad_account_id in (select c.meta_ad_account_id from public.clients c where c.meta_ad_account_id is not null and public.can_see_client(c.id)));

drop policy if exists api_ad_accounts_admin_read on public.api_ad_accounts;
create policy api_ad_accounts_admin_read on public.api_ad_accounts for select using (
  (select public.is_super_admin()) or ((select public.is_staff()) and exists (
    select 1 from public.clients c where c.meta_ad_account_id = api_ad_accounts.meta_ad_account_id and public.can_access_client(c.id))));

drop policy if exists api_sync_runs_admin_read on public.api_sync_runs;
create policy api_sync_runs_admin_read on public.api_sync_runs for select using (
  (select public.is_super_admin()) or ((select public.is_staff()) and exists (
    select 1 from public.clients c where c.meta_ad_account_id = api_sync_runs.meta_ad_account_id and public.can_access_client(c.id))));

drop function if exists public.account_funds();
create function public.account_funds()
returns table (meta_ad_account_id text, funding_text text, account_status integer)
language sql stable security definer set search_path = public as $$
  select a.meta_ad_account_id,
         case when a.funding_text ~* 'visa|mastercard|american express|amex|rupay|maestro|discover'
              then regexp_replace(a.funding_text, '[0-9]', '', 'g') else a.funding_text end,
         a.account_status
  from public.api_ad_accounts a
  join public.clients c on c.meta_ad_account_id = a.meta_ad_account_id
  where public.can_see_client(c.id)
$$;
revoke all on function public.account_funds() from public, anon;
grant execute on function public.account_funds() to authenticated;

create or replace function public.portal_sync_status()
returns table (meta_ad_account_id text, synced_at timestamptz, ok boolean)
language sql stable security definer set search_path = public as $$
  select r.meta_ad_account_id,
         max(r.finished_at) filter (where r.status = 'success'),
         -- a client marked lost is not fetched on purpose, so its old sync is not a fault
         exists (select 1 from public.client_status s where s.client_id = c.id and s.status = 'lost')
           or ((array_agg(r.status order by r.finished_at desc))[1] = 'success'
               and coalesce(max(r.finished_at) filter (where r.status = 'success') > now() - interval '26 hours', false))
  from public.api_sync_runs r
  join public.clients c on c.meta_ad_account_id = r.meta_ad_account_id
  where r.finished_at is not null and r.status <> 'running' and public.can_see_client(c.id)
  group by r.meta_ad_account_id, c.id
$$;

create or replace function public.api_organic_saved_days(p_platform text, p_from date, p_to date, p_metric text)
returns integer
language sql stable security definer set search_path = public as $$
  select count(distinct d.date)::integer
  from public.api_organic_daily d
  where d.platform = p_platform and d.metric = p_metric and d.date between p_from and p_to
    and d.object_id in (select v.object_id from public.visible_organic(p_platform) v)
$$;
revoke all on function public.api_organic_saved_days(text, date, date, text) from public, anon;
grant execute on function public.api_organic_saved_days(text, date, date, text) to authenticated;
