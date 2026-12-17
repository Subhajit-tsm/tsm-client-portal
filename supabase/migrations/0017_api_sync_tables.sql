-- 0017_api_sync_tables.sql
-- Meta Marketing API sync: a SEPARATE set of tables, so API data can be compared with the MCP agent's
-- data (meta_daily_insights) before anyone switches over. Nothing here touches existing tables.
-- Writes: service role only (GitHub Actions script), through api_write_window(). Reads: TSM admins.
-- Applied to the live project 17 Dec 2026 (migration name api_sync_tables).

-- 1. Every ad account the Business Manager can see (not only the allow-list) -----------------------
create table if not exists public.api_ad_accounts (
  meta_ad_account_id text primary key,          -- digits only, no act_ prefix
  name               text,
  client_id          uuid references public.clients(id) on delete set null, -- matched by meta_ad_account_id
  account_status     integer,                   -- Meta code: 1 active, 2 disabled, 3 unsettled, ...
  disable_reason     integer,
  currency           text,
  timezone_name      text,
  balance            numeric,                   -- already converted from minor units to decimal
  amount_spent       numeric,
  spend_cap          numeric,
  first_spend_date   date,
  backfilled_to      date,                      -- earliest day written so far; backfill cursor
  synced_at          timestamptz not null default now()
);

-- 2. One row per run per account ----------------------------------------------------------------------
create table if not exists public.api_sync_runs (
  id                 uuid primary key default gen_random_uuid(),
  trigger            text not null check (trigger in ('schedule', 'manual', 'backfill')),
  meta_ad_account_id text,
  started_at         timestamptz not null default now(),
  finished_at        timestamptz,
  date_start         date,
  date_stop          date,
  status             text not null default 'running' check (status in ('running', 'success', 'partial', 'failed')),
  flags              text[] not null default '{}',
  notes              text
);
create index if not exists api_sync_runs_started_idx on public.api_sync_runs (started_at desc);

-- 3. Daily rows, same shape as meta_daily_insights plus the raw action list ---------------------------
create table if not exists public.api_daily_insights (
  meta_ad_account_id text    not null,
  date               date    not null,
  campaign_id        text    not null,
  campaign_name      text,
  campaign_status    text,
  spend              numeric not null,
  leads              integer not null,          -- Meta "Results" (see result_action)
  result_action      text,
  clicks             integer not null,
  link_clicks        integer not null,
  impressions        bigint  not null,
  currency           text,
  actions            jsonb,                     -- raw Meta actions, so result rules can change without refetching
  sync_run_id        uuid references public.api_sync_runs(id) on delete set null,
  synced_at          timestamptz not null default now(),
  primary key (meta_ad_account_id, date, campaign_id)
);
create index if not exists api_daily_insights_date_idx on public.api_daily_insights (meta_ad_account_id, date);

-- 4. Admin read, service-role write ---------------------------------------------------------------------
alter table public.api_ad_accounts    enable row level security;
alter table public.api_sync_runs      enable row level security;
alter table public.api_daily_insights enable row level security;

drop policy if exists api_ad_accounts_admin_read on public.api_ad_accounts;
create policy api_ad_accounts_admin_read on public.api_ad_accounts for select using (public.is_admin());
drop policy if exists api_sync_runs_admin_read on public.api_sync_runs;
create policy api_sync_runs_admin_read on public.api_sync_runs for select using (public.is_admin());
drop policy if exists api_daily_insights_admin_read on public.api_daily_insights;
create policy api_daily_insights_admin_read on public.api_daily_insights for select using (public.is_admin());

revoke all on public.api_ad_accounts, public.api_sync_runs, public.api_daily_insights from anon, authenticated;
grant select on public.api_ad_accounts, public.api_sync_runs, public.api_daily_insights to authenticated;

-- 5. The one write path: checks spend against Meta's own account total, swaps the window atomically ---
create or replace function public.api_write_window(
  p_account        text,
  p_start          date,
  p_stop           date,
  p_rows           jsonb,
  p_expected_spend numeric,
  p_sync_run_id    uuid default null
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_n integer; v_spend numeric; v_bad integer; v_dupes text; v_tol numeric;
begin
  if p_start is null or p_stop is null or p_stop < p_start or p_stop - p_start > 30 then
    raise exception 'api_write_window: bad window % .. % (max 31 days)', p_start, p_stop;
  end if;
  if p_expected_spend is null then raise exception 'api_write_window: p_expected_spend required'; end if;
  if p_rows is null or jsonb_typeof(p_rows) <> 'array' then raise exception 'api_write_window: p_rows must be an array'; end if;
  if not exists (select 1 from public.api_ad_accounts a where a.meta_ad_account_id = p_account) then
    raise exception 'api_write_window: unknown account %', p_account;
  end if;

  select count(*), coalesce(sum(x.spend), 0),
         count(*) filter (where x.date is null or x.campaign_id !~ '^[0-9]+$' or x.date < p_start or x.date > p_stop
                            or coalesce(x.spend, 0) < 0)
    into v_n, v_spend, v_bad
  from jsonb_to_recordset(p_rows) as x(date date, campaign_id text, spend numeric);
  if v_bad > 0 then raise exception 'api_write_window: % invalid row(s); nothing written', v_bad; end if;

  select string_agg(k, ', ') into v_dupes from (
    select x.date || '/' || x.campaign_id k from jsonb_to_recordset(p_rows) as x(date date, campaign_id text)
    group by x.date, x.campaign_id having count(*) > 1 limit 10) d;
  if v_dupes is not null then raise exception 'api_write_window: duplicate rows: %; nothing written', v_dupes; end if;

  v_tol := greatest(1.00, abs(p_expected_spend) * 0.0001);
  if abs(v_spend - p_expected_spend) > v_tol then
    raise exception 'api_write_window: rows add up to % but Meta says % for % .. %; nothing written',
      round(v_spend, 2), round(p_expected_spend, 2), p_start, p_stop;
  end if;

  delete from public.api_daily_insights where meta_ad_account_id = p_account and date between p_start and p_stop;
  insert into public.api_daily_insights
    (meta_ad_account_id, date, campaign_id, campaign_name, campaign_status, spend, leads, result_action,
     clicks, link_clicks, impressions, currency, actions, sync_run_id, synced_at)
  select p_account, x.date, x.campaign_id, x.campaign_name, coalesce(x.campaign_status, 'UNKNOWN'),
         coalesce(x.spend, 0), coalesce(x.leads, 0), x.result_action, coalesce(x.clicks, 0),
         coalesce(x.link_clicks, 0), coalesce(x.impressions, 0), x.currency, x.actions, p_sync_run_id, now()
  from jsonb_to_recordset(p_rows) as x(date date, campaign_id text, campaign_name text, campaign_status text,
       spend numeric, leads numeric, result_action text, clicks numeric, link_clicks numeric,
       impressions numeric, currency text, actions jsonb);

  return jsonb_build_object('window', p_start || '..' || p_stop, 'rows_written', v_n, 'spend_written', round(v_spend, 2));
end;
$$;
revoke all on function public.api_write_window(text, date, date, jsonb, numeric, uuid) from public, anon, authenticated;

-- 6. Comparison: MCP data vs API data, per account per month. Admin only (RLS of the base tables applies). --
create or replace view public.v_api_vs_mcp_monthly with (security_invoker = true) as
with mcp as (
  select meta_ad_account_id, date_trunc('month', date)::date as month,
         sum(spend) as spend, sum(leads) as leads, sum(clicks) as clicks, sum(impressions) as impressions
  from public.meta_daily_insights group by 1, 2),
api as (
  select meta_ad_account_id, date_trunc('month', date)::date as month,
         sum(spend) as spend, sum(leads) as leads, sum(clicks) as clicks, sum(impressions) as impressions
  from public.api_daily_insights group by 1, 2)
select coalesce(m.meta_ad_account_id, a.meta_ad_account_id) as meta_ad_account_id,
       coalesce(m.month, a.month) as month,
       m.spend as mcp_spend,   a.spend as api_spend,   round(coalesce(a.spend, 0) - coalesce(m.spend, 0), 2) as spend_diff,
       m.leads as mcp_results, a.leads as api_results, coalesce(a.leads, 0) - coalesce(m.leads, 0) as results_diff,
       m.clicks as mcp_clicks, a.clicks as api_clicks,
       m.impressions as mcp_impressions, a.impressions as api_impressions
from mcp m full join api a on a.meta_ad_account_id = m.meta_ad_account_id and a.month = m.month;
grant select on public.v_api_vs_mcp_monthly to authenticated;
