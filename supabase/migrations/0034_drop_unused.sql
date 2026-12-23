-- Removes what neither the portal nor the sync uses any more (checked 23 Dec 2026 against main, dev and the three sites).
-- No "cascade": if something unexpected still depends on one of these, the whole step fails and nothing is removed.

-- 1. Saved first passwords. invite-user and reset-password skip saving when the table is missing.
drop table public.initial_credentials;

-- 2. Unused columns. set_sync_choice was the only writer.
drop function public.set_sync_choice(text, text, text, text);
alter table public.api_ad_accounts
  drop column sync_choice, drop column sync_choice_by, drop column sync_choice_at, drop column first_seen_at, drop column first_spend_date;
alter table public.api_organic_accounts
  drop column sync_choice, drop column sync_choice_by, drop column sync_choice_at, drop column first_seen_at, drop column client_id;

-- 3. The old agent's empty tables, with the views and functions that only served them.
do $$ begin
  if exists (select 1 from public.sync_runs) or exists (select 1 from public.account_metrics) or exists (select 1 from public.campaign_metrics)
     or exists (select 1 from public.campaign_status) or exists (select 1 from public.meta_daily_insights)
     or exists (select 1 from public.meta_daily_insights_history) or exists (select 1 from public.meta_account_access) then
    raise exception 'One of the old tables is not empty; nothing was removed';
  end if;
end $$;
drop view public.v_api_vs_mcp_monthly, public.v_latest_account, public.v_latest_campaigns;
drop function public.sync_write_window(uuid, date, date, jsonb, numeric, integer, numeric, uuid, boolean, text);
drop function public.sync_campaign_status(uuid, text, jsonb);
drop function public.sync_meta_account_access(jsonb);
drop table public.account_metrics, public.campaign_metrics, public.sync_runs, public.campaign_status,
  public.meta_daily_insights, public.meta_daily_insights_history, public.meta_account_access;
drop function public.enforce_portal_enabled();
drop function public.enforce_daily_write_path();
drop function public.meta_daily_history();
