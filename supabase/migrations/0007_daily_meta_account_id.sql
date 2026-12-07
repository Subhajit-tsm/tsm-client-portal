-- 0007: carry the Meta ad account ID on every daily row, and make the write path prove it.
--
-- Why: meta_daily_insights was keyed by client_id only, and sync_write_window() never checked which
-- Meta ad account the rows came from. A wrong p_client_id would file one account's campaigns under
-- another client with nothing to stop it.
--
-- What this does:
--   1. Adds meta_daily_insights.meta_ad_account_id, filled from clients for every existing row.
--   2. Adds a foreign key on (client_id, meta_ad_account_id) -> clients(id, meta_ad_account_id), so a
--      row can never hold a client and an ad account that do not belong together. ON UPDATE is left
--      as NO ACTION: a client's ad account ID cannot be changed while daily rows exist for it.
--   3. Replaces sync_write_window() with the same checks plus an optional last parameter
--      p_meta_ad_account_id. When the agent passes it (prompt v16), the whole window is rejected if it
--      differs from the client's account. When it is omitted (prompt v15), behaviour is unchanged.
--      The function always fills the new column from clients.
--
-- Backfill note: the guard triggers would reject the backfill (direct writes blocked, and the hidden
-- account's 133 rows are not allow-listed) and the history trigger would copy ~19k unchanged rows.
-- They are disabled for the backfill only, inside this transaction, and re-enabled right after.
-- No spend, results or dates change; only the new column is written.

begin;

-- 1. column + backfill --------------------------------------------------------------------------
alter table public.meta_daily_insights add column if not exists meta_ad_account_id text;

alter table public.meta_daily_insights disable trigger user;

update public.meta_daily_insights m
   set meta_ad_account_id = c.meta_ad_account_id
  from public.clients c
 where c.id = m.client_id
   and m.meta_ad_account_id is distinct from c.meta_ad_account_id;

alter table public.meta_daily_insights enable trigger user;

do $$
declare v_missing bigint;
begin
  select count(*) into v_missing from public.meta_daily_insights where meta_ad_account_id is null;
  if v_missing > 0 then
    raise exception '0007: % daily row(s) belong to a client with no meta_ad_account_id; nothing changed', v_missing;
  end if;
end $$;

alter table public.meta_daily_insights alter column meta_ad_account_id set not null;

-- 2. pair constraint -----------------------------------------------------------------------------
-- (id is already unique; this composite key exists only so the foreign key below can reference it)
do $$ begin
  if not exists (select 1 from pg_constraint where conname = 'clients_id_meta_ad_account_id_key') then
    alter table public.clients
      add constraint clients_id_meta_ad_account_id_key unique (id, meta_ad_account_id);
  end if;
  if not exists (select 1 from pg_constraint where conname = 'meta_daily_insights_client_account_fkey') then
    alter table public.meta_daily_insights
      add constraint meta_daily_insights_client_account_fkey
      foreign key (client_id, meta_ad_account_id)
      references public.clients (id, meta_ad_account_id)
      on delete cascade;
  end if;
end $$;

create index if not exists meta_daily_insights_account_date_idx
  on public.meta_daily_insights (meta_ad_account_id, date);

-- 3. write path ---------------------------------------------------------------------------------
-- Drop the old signature first: keeping both would make named-argument calls ambiguous.
drop function if exists public.sync_write_window(uuid, date, date, jsonb, numeric, integer, numeric, uuid, boolean);

create function public.sync_write_window(
  p_client_id uuid, p_start date, p_stop date, p_rows jsonb, p_expected_spend numeric,
  p_expected_rows integer default null, p_expected_results numeric default null,
  p_sync_run_id uuid default null, p_allow_drop boolean default false,
  p_meta_ad_account_id text default null)
 returns jsonb
 language plpgsql
 security definer
 set search_path to 'public'
as $function$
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
  v_acct     text;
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

  select currency, nullif(trim(meta_ad_account_id), '') into v_currency, v_acct
  from public.clients where id = p_client_id;
  if v_acct is null then
    raise exception 'sync_write_window: client % has no meta_ad_account_id; nothing written', p_client_id
      using errcode = 'check_violation';
  end if;
  if p_meta_ad_account_id is not null
     and regexp_replace(trim(p_meta_ad_account_id), '^act_', '') <> v_acct then
    raise exception 'sync_write_window: rows were fetched from ad account % but client % is ad account %; wrong client, nothing written',
      p_meta_ad_account_id, p_client_id, v_acct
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

  perform set_config('tsm.sync_write', 'on', true);
  perform set_config('tsm.sync_run_id', coalesce(p_sync_run_id::text, ''), true);

  delete from public.meta_daily_insights where client_id = p_client_id and date between p_start and p_stop;

  insert into public.meta_daily_insights
    (client_id, meta_ad_account_id, date, campaign_id, campaign_name, campaign_status, spend, leads, result_action,
     clicks, link_clicks, impressions, currency, synced_at)
  select p_client_id, v_acct, x.date, x.campaign_id, x.campaign_name, coalesce(x.campaign_status, 'UNKNOWN'),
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
    'meta_ad_account_id', v_acct,
    'rows_written', v_n, 'spend_written', round(v_spend, 2), 'results_written', v_results,
    'rows_replaced', v_old_n, 'spend_replaced', round(v_old_sp, 2));
end;
$function$;

-- Same grants as before: only the service role (and the owner) may call it.
revoke all on function public.sync_write_window(uuid, date, date, jsonb, numeric, integer, numeric, uuid, boolean, text)
  from public, anon, authenticated;
grant execute on function public.sync_write_window(uuid, date, date, jsonb, numeric, integer, numeric, uuid, boolean, text)
  to service_role;

commit;
