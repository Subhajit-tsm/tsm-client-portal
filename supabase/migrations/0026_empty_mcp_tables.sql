-- 0026: delete every row the old MCP agent wrote. The tables, views and functions stay. PERMANENT.
-- Exported and checked on 22 Dec 2026 before this file was written.
-- Not touched: clients, every api_* table, all organic tables, logins, links and logs.

-- 1. Stop if the data changed since the export (every daily edit adds a history row).
do $$
begin
  if (select count(*) from public.meta_daily_insights) <> 27527
     or (select count(*) from public.meta_daily_insights_history) <> 5884
     or (select count(*) from public.account_metrics) <> 203
     or (select count(*) from public.campaign_metrics) <> 938
     or (select count(*) from public.sync_runs) <> 348
     or (select count(*) from public.campaign_status) <> 1798
     or (select count(*) from public.meta_account_access) <> 46 then
    raise exception 'MCP data changed since the export. Export again before deleting.';
  end if;
end $$;

-- 2. Empty the seven tables. No CASCADE: if another table depends on them, the migration stops.
truncate table
  public.meta_daily_insights,
  public.meta_daily_insights_history,
  public.campaign_metrics,
  public.account_metrics,
  public.sync_runs,
  public.campaign_status,
  public.meta_account_access;

-- 3. Last sync per ad account from the API sync, only for clients the caller may see.
create or replace function public.portal_sync_status()
returns table (meta_ad_account_id text, synced_at timestamptz, ok boolean)
language sql stable security definer set search_path = public as $$
  select r.meta_ad_account_id,
         max(r.finished_at) filter (where r.status <> 'failed'),
         (array_agg(r.status order by r.finished_at desc))[1] <> 'failed'
  from public.api_sync_runs r
  join public.clients c on c.meta_ad_account_id = r.meta_ad_account_id
  where r.finished_at is not null and r.status <> 'running' and public.can_see_client(c.id)
  group by r.meta_ad_account_id;
$$;
revoke all on function public.portal_sync_status() from public, anon;
grant execute on function public.portal_sync_status() to authenticated;
