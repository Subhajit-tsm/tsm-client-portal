-- 0004_safe_daily_writes.sql
-- Prepared by Sam
-- Problem: the sync agent rewrote date windows with a hand-typed DELETE + INSERT. If it dropped or
-- duplicated a row while typing, data silently vanished or got merged (seen: Feb 2024 lost a row).
-- Fix:
--   1. Every changed or deleted daily row is copied to meta_daily_insights_history (recoverable).
--   2. Direct INSERT/UPDATE/DELETE on meta_daily_insights is blocked. The only write path is
--      public.sync_write_window(), which checks the payload BEFORE touching anything:
--        - no duplicate (date, campaign_id) rows (those used to merge)
--        - every row inside the window, real numeric campaign ids, no negative numbers
--        - row total spend = Meta's account-level spend for the window (catches dropped rows)
--        - optional exact row count and results total
--        - no existing row with spend or results may disappear unless p_allow_drop = true
--      then swaps the window in one atomic step. Any failed check changes nothing.
--   Override for Sam in the SQL editor: begin; set local tsm.client_admin = 'on'; ...; commit;

-- 1. History ---------------------------------------------------------------------------------------
create table if not exists public.meta_daily_insights_history (
  hist_id     bigserial primary key,
  op          text        not null,
  changed_at  timestamptz not null default now(),
  sync_run_id uuid,
  client_id   uuid,
  date        date,
  campaign_id text,
  row_data    jsonb       not null
);
create index if not exists meta_daily_hist_lookup
  on public.meta_daily_insights_history (client_id, date, changed_at);
alter table public.meta_daily_insights_history enable row level security;
drop policy if exists hist_admin_read on public.meta_daily_insights_history;
create policy hist_admin_read on public.meta_daily_insights_history
  for select using (public.is_admin());
revoke all on public.meta_daily_insights_history from anon, authenticated;
grant select on public.meta_daily_insights_history to authenticated;

create or replace function public.meta_daily_history()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  insert into public.meta_daily_insights_history (op, sync_run_id, client_id, date, campaign_id, row_data)
  values (tg_op,
          nullif(current_setting('tsm.sync_run_id', true), '')::uuid,
          old.client_id, old.date, old.campaign_id, to_jsonb(old));
  return null;
end;
$$;

drop trigger if exists meta_daily_history on public.meta_daily_insights;
create trigger meta_daily_history after update or delete on public.meta_daily_insights
  for each row execute function public.meta_daily_history();

-- 2. Block direct writes ----------------------------------------------------------------------------
create or replace function public.enforce_daily_write_path()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  if coalesce(current_setting('tsm.sync_write', true), '') = 'on'
     or coalesce(current_setting('tsm.client_admin', true), '') = 'on'
     or pg_trigger_depth() > 1 then           -- FK cascade from deleting a client
    return coalesce(new, old);
  end if;
  raise exception 'Direct writes to meta_daily_insights are blocked; write rejected. Use select public.sync_write_window(...)'
    using errcode = 'insufficient_privilege';
end;
$$;

drop trigger if exists guard_daily_write_path on public.meta_daily_insights;
create trigger guard_daily_write_path before insert or update or delete on public.meta_daily_insights
  for each row execute function public.enforce_daily_write_path();

-- 3. The one write path -----------------------------------------------------------------------------
create or replace function public.sync_write_window(
  p_client_id        uuid,
  p_start            date,
  p_stop             date,
  p_rows             jsonb,
  p_expected_spend   numeric,
  p_expected_rows    integer default null,
  p_expected_results numeric default null,
  p_sync_run_id      uuid    default null,
  p_allow_drop       boolean default false
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_n        integer;
  v_spend    numeric;
  v_results  numeric;
  v_bad      integer;
  v_dupes    text;
  v_dropped  text;
  v_old_n    integer;
  v_old_sp   numeric;
  v_tol      numeric;
  v_currency text;
  v_raw_n    integer;
begin
  if p_start is null or p_stop is null or p_stop < p_start then
    raise exception 'sync_write_window: bad window % .. %', p_start, p_stop;
  end if;
  if p_expected_spend is null then
    raise exception 'sync_write_window: p_expected_spend (Meta account-level spend for the window) is required';
  end if;
  if not exists (select 1 from public.clients c where c.id = p_client_id and c.portal_enabled) then
    raise exception 'Account % is not allow-listed (clients.portal_enabled = false); write rejected', p_client_id
      using errcode = 'check_violation';
  end if;
  if p_rows is null or jsonb_typeof(p_rows) <> 'array' then
    raise exception 'sync_write_window: p_rows must be a JSON array (use [] for a window with no activity)';
  end if;

  -- all-zero campaign-days carry no data: drop them before any check
  v_raw_n := jsonb_array_length(p_rows);
  p_rows := (select coalesce(jsonb_agg(e), '[]'::jsonb) from jsonb_array_elements(p_rows) e
             where coalesce((e->>'spend')::numeric, 0) <> 0 or coalesce((e->>'leads')::numeric, 0) <> 0
                or coalesce((e->>'impressions')::numeric, 0) <> 0 or coalesce((e->>'clicks')::numeric, 0) <> 0);
  if p_stop - p_start > 30 then raise exception 'sync_write_window: window % .. % is longer than 31 days; split it into windows of at most 31 days and at most 400 rows; nothing written', p_start, p_stop; end if;
  if jsonb_array_length(p_rows) > 400 then raise exception 'sync_write_window: % rows in one call; the limit is 400, split the window by date; nothing written', jsonb_array_length(p_rows); end if;

  select currency into v_currency from public.clients where id = p_client_id;

  -- payload checks
  select count(*),
         coalesce(sum(x.spend), 0),
         coalesce(sum(x.leads), 0),
         count(*) filter (where x.date is null or x.campaign_id is null or x.campaign_id !~ '^[0-9]+$'
                            or x.date < p_start or x.date > p_stop
                            or coalesce(x.spend, 0) < 0 or coalesce(x.leads, 0) < 0
                            or coalesce(x.clicks, 0) < 0 or coalesce(x.impressions, 0) < 0)
    into v_n, v_spend, v_results, v_bad
  from jsonb_to_recordset(p_rows) as x(date date, campaign_id text, spend numeric, leads numeric,
                                       clicks numeric, impressions numeric);

  if v_bad > 0 then
    raise exception 'sync_write_window: % row(s) invalid (missing/non-numeric campaign_id, date outside % .. %, or negative numbers); nothing written',
      v_bad, p_start, p_stop;
  end if;

  select string_agg(k, ', ') into v_dupes from (
    select x.date || '/' || x.campaign_id as k
    from jsonb_to_recordset(p_rows) as x(date date, campaign_id text)
    group by x.date, x.campaign_id having count(*) > 1 limit 10) d;
  if v_dupes is not null then
    raise exception 'sync_write_window: duplicate rows for the same day + campaign would merge: %; nothing written', v_dupes;
  end if;

  if p_expected_rows is not null and v_n <> p_expected_rows and v_raw_n <> p_expected_rows then
    raise exception 'sync_write_window: % rows sent but % expected; nothing written', v_n, p_expected_rows;
  end if;

  v_tol := greatest(1.00, abs(p_expected_spend) * 0.0001);
  if abs(v_spend - p_expected_spend) > v_tol then
    raise exception 'sync_write_window: rows add up to spend % but Meta says % for % .. % (diff %); a row is missing or wrong; nothing written',
      round(v_spend, 2), round(p_expected_spend, 2), p_start, p_stop, round(v_spend - p_expected_spend, 2);
  end if;

  if p_expected_results is not null and v_results <> p_expected_results then
    raise exception 'sync_write_window: rows add up to % results but % expected; nothing written', v_results, p_expected_results;
  end if;

  -- existing rows with activity that the payload would silently remove
  if not p_allow_drop then
    select string_agg(m.date || '/' || m.campaign_id, ', ') into v_dropped from (
      select m.date, m.campaign_id
      from public.meta_daily_insights m
      where m.client_id = p_client_id and m.date between p_start and p_stop
        and (coalesce(m.spend, 0) > 0 or coalesce(m.leads, 0) > 0)
        and not exists (
          select 1 from jsonb_to_recordset(p_rows) as x(date date, campaign_id text)
          where x.date = m.date and x.campaign_id = m.campaign_id)
      order by m.date, m.campaign_id limit 10) m;
    if v_dropped is not null then
      raise exception 'sync_write_window: these existing rows with spend/results are missing from the payload: % ... Re-fetch and include them, or pass p_allow_drop => true only if Meta really no longer reports them; nothing written',
        v_dropped;
    end if;
  end if;

  select count(*), coalesce(sum(spend), 0) into v_old_n, v_old_sp
  from public.meta_daily_insights where client_id = p_client_id and date between p_start and p_stop;

  -- swap the window atomically (the function is one statement: any error rolls all of it back)
  perform set_config('tsm.sync_write', 'on', true);
  perform set_config('tsm.sync_run_id', coalesce(p_sync_run_id::text, ''), true);

  delete from public.meta_daily_insights where client_id = p_client_id and date between p_start and p_stop;

  insert into public.meta_daily_insights
    (client_id, date, campaign_id, campaign_name, campaign_status, spend, leads, result_action,
     clicks, link_clicks, impressions, currency, synced_at)
  select p_client_id, x.date, x.campaign_id, x.campaign_name, coalesce(x.campaign_status, 'UNKNOWN'),
         coalesce(x.spend, 0), coalesce(x.leads, 0), x.result_action,
         coalesce(x.clicks, 0), coalesce(x.link_clicks, 0), coalesce(x.impressions, 0),
         coalesce(x.currency, v_currency), now()
  from jsonb_to_recordset(p_rows) as x(date date, campaign_id text, campaign_name text, campaign_status text,
                                       spend numeric, leads numeric, result_action text, clicks numeric,
                                       link_clicks numeric, impressions numeric, currency text);

  perform set_config('tsm.sync_write', '', true);
  perform set_config('tsm.sync_run_id', '', true);

  delete from public.meta_daily_insights_history where changed_at < now() - interval '120 days';

  return jsonb_build_object(
    'window', p_start || '..' || p_stop,
    'rows_written', v_n, 'spend_written', round(v_spend, 2), 'results_written', v_results,
    'rows_replaced', v_old_n, 'spend_replaced', round(v_old_sp, 2));
end;
$$;

revoke all on function public.sync_write_window(uuid, date, date, jsonb, numeric, integer, numeric, uuid, boolean)
  from public, anon, authenticated;
revoke all on function public.meta_daily_history() from public, anon, authenticated;
