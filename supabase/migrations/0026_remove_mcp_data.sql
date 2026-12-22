-- 0026: remove everything the old MCP agent wrote. PERMANENT.
-- Exported and checked on 22 Dec 2026 before this file was written.
-- Kept: clients, every api_* table, all organic tables, logins, links and logs.
-- Deploy the portal code of this branch to live and test BEFORE applying: older builds read these tables.

begin;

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

-- 2. Last sync per ad account from the API sync, only for clients the caller may see.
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

-- 3. Delete the MCP data. No CASCADE: if anything still depends on it, the whole migration stops.
drop view public.v_api_vs_mcp_monthly;
drop view public.v_latest_campaigns;
drop view public.v_latest_account;

drop table public.meta_daily_insights;
drop table public.meta_daily_insights_history;
drop table public.campaign_metrics;
drop table public.account_metrics;
drop table public.sync_runs;
drop table public.campaign_status;
drop table public.meta_account_access;

drop function public.sync_write_window(uuid, date, date, jsonb, numeric, integer, numeric, uuid, boolean, text);
drop function public.sync_campaign_status(uuid, text, jsonb);
drop function public.sync_meta_account_access(jsonb);
drop function public.enforce_daily_write_path();
drop function public.meta_daily_history();
drop function public.enforce_portal_enabled();

commit;
