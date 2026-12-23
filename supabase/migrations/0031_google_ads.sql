-- 0031_google_ads.sql   APPLIED to the live database 23 Dec 2026 (Sam approved).
-- Google Ads: its own tables beside the Meta ones. Only adds; changes no existing table or row.
-- Writes: the sync only (service role). Reads: super admin everything; an admin or a client only accounts linked to a client they may see.

-- 1. Accounts, and which client each belongs to (a client can have several Google accounts) -------------
create table public.google_ad_accounts (
  customer_id text primary key check (customer_id ~ '^[0-9]+$'), -- digits only, no hyphens
  name        text,
  currency    text,
  time_zone   text,
  status      text,                                              -- Google's word: ENABLED, SUSPENDED, CLOSED, ...
  synced_at   timestamptz not null default now()
);

create table public.google_links (
  customer_id text primary key references public.google_ad_accounts(customer_id) on delete cascade,
  client_id   uuid not null references public.clients(id) on delete cascade,
  linked_by   uuid references auth.users(id) on delete set null,
  linked_at   timestamptz not null default now()
);
create index google_links_client_idx on public.google_links (client_id);

-- 2. One row per sync per account ----------------------------------------------------------------------
create table public.google_sync_runs (
  id          uuid primary key default gen_random_uuid(),
  trigger     text not null check (trigger in ('schedule', 'manual', 'backfill')),
  customer_id text references public.google_ad_accounts(customer_id) on delete cascade,
  started_at  timestamptz not null default now(),
  finished_at timestamptz,
  date_start  date,
  date_stop   date,
  status      text not null default 'running' check (status in ('running', 'success', 'partial', 'failed')),
  notes       text
);
create index google_sync_runs_account_idx on public.google_sync_runs (customer_id, started_at desc);

-- 3. Numbers. Conversions are decimals on purpose: Google shares one conversion between several ads --------
create table public.google_daily (
  customer_id       text    not null references public.google_ad_accounts(customer_id) on delete cascade,
  date              date    not null,
  campaign_id       text    not null,
  campaign_name     text,
  campaign_status   text,
  channel_type      text,                                        -- SEARCH, PERFORMANCE_MAX, VIDEO, ...
  spend             numeric not null,
  impressions       bigint  not null,
  clicks            bigint  not null,
  conversions       numeric not null,
  conversions_value numeric not null,
  video_views       bigint  not null,
  synced_at         timestamptz not null default now(),
  primary key (customer_id, date, campaign_id)
);

create table public.google_conversions_daily (
  customer_id       text    not null references public.google_ad_accounts(customer_id) on delete cascade,
  date              date    not null,
  campaign_id       text    not null,
  action_id         text    not null,
  action_name       text,
  category          text,                                        -- PURCHASE, SUBMIT_LEAD_FORM, PHONE_CALL_LEAD, ...
  conversions       numeric not null,
  conversions_value numeric not null,
  primary key (customer_id, date, campaign_id, action_id)
);

-- Reach counts people, so days can never be added up: one saved number per fixed date range.
create table public.google_reach (
  customer_id  text not null references public.google_ad_accounts(customer_id) on delete cascade,
  preset       text not null check (preset in ('last_7', 'last_30', 'this_month', 'last_month')),
  date_start   date not null,
  date_stop    date not null,
  unique_users bigint,                                           -- null: Google gave no reach
  frequency    numeric,
  synced_at    timestamptz not null default now(),
  primary key (customer_id, preset)
);

-- 4. Who may read --------------------------------------------------------------------------------------
create function public.visible_google()
returns setof text
language sql stable security definer set search_path = public as $$
  select a.customer_id from public.google_ad_accounts a where (select public.is_super_admin())
  union
  select l.customer_id from public.google_links l where public.can_see_client(l.client_id)
$$;
revoke all on function public.visible_google() from public, anon;
grant execute on function public.visible_google() to authenticated;

do $$
declare t text;
begin
  foreach t in array array['google_ad_accounts', 'google_links', 'google_sync_runs', 'google_daily', 'google_conversions_daily', 'google_reach'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke all on public.%I from anon, authenticated', t);
    execute format('grant select on public.%I to authenticated', t);
    execute format('grant all on public.%I to service_role', t);
    execute format('create policy %I on public.%I for select to authenticated using (customer_id in (select public.visible_google()))', t || '_read', t);
  end loop;
end $$;

-- Linking shows an account to that client, so only a super admin may do it.
grant insert, update, delete on public.google_links to authenticated;
create policy google_links_write on public.google_links for all to authenticated
  using ((select public.is_super_admin())) with check ((select public.is_super_admin()));

-- 5. The one way in for daily numbers: replaces a window in one step, and refuses it when the campaigns do
--    not add up to the account's own spend. ---------------------------------------------------------------
create function public.google_write_window(
  p_customer text, p_start date, p_stop date, p_rows jsonb, p_conversions jsonb, p_expected_spend numeric)
returns integer
language plpgsql security definer set search_path = public as $$
declare v_n integer; v_spend numeric; v_bad integer;
begin
  if p_start is null or p_stop is null or p_stop < p_start or p_stop - p_start > 30 then
    raise exception 'google_write_window: bad window % .. % (max 31 days)', p_start, p_stop;
  end if;
  if p_expected_spend is null then raise exception 'google_write_window: p_expected_spend required'; end if;
  if jsonb_typeof(p_rows) is distinct from 'array' or jsonb_typeof(p_conversions) is distinct from 'array' then
    raise exception 'google_write_window: rows and conversions must be arrays';
  end if;

  select count(*), coalesce(sum(x.spend), 0), count(*) filter (where x.date is null or x.date not between p_start and p_stop or x.spend is null or x.spend < 0)
    into v_n, v_spend, v_bad from jsonb_to_recordset(p_rows) as x(date date, spend numeric);
  select v_bad + count(*) filter (where x.date is null or x.date not between p_start and p_stop)
    into v_bad from jsonb_to_recordset(p_conversions) as x(date date);
  if v_bad > 0 then raise exception 'google_write_window: % invalid row(s); nothing written', v_bad; end if;
  if abs(v_spend - p_expected_spend) > greatest(1.00, p_expected_spend * 0.0001) then
    raise exception 'google_write_window: rows add up to % but Google says % for % .. %; nothing written',
      round(v_spend, 2), round(p_expected_spend, 2), p_start, p_stop;
  end if;

  delete from public.google_daily where customer_id = p_customer and date between p_start and p_stop;
  delete from public.google_conversions_daily where customer_id = p_customer and date between p_start and p_stop;
  -- An unknown account or a duplicate row fails on the table keys, which undoes the deletes too.
  insert into public.google_daily (customer_id, date, campaign_id, campaign_name, campaign_status, channel_type, spend,
      impressions, clicks, conversions, conversions_value, video_views)
  select p_customer, x.date, x.campaign_id, x.campaign_name, x.campaign_status, x.channel_type, x.spend,
      coalesce(x.impressions, 0), coalesce(x.clicks, 0), coalesce(x.conversions, 0), coalesce(x.conversions_value, 0), coalesce(x.video_views, 0)
  from jsonb_to_recordset(p_rows) as x(date date, campaign_id text, campaign_name text, campaign_status text, channel_type text, spend numeric,
      impressions bigint, clicks bigint, conversions numeric, conversions_value numeric, video_views bigint);
  insert into public.google_conversions_daily (customer_id, date, campaign_id, action_id, action_name, category, conversions, conversions_value)
  select p_customer, x.date, x.campaign_id, x.action_id, x.action_name, x.category, coalesce(x.conversions, 0), coalesce(x.conversions_value, 0)
  from jsonb_to_recordset(p_conversions) as x(date date, campaign_id text, action_id text, action_name text, category text,
      conversions numeric, conversions_value numeric);
  return v_n;
end;
$$;
revoke all on function public.google_write_window(text, date, date, jsonb, jsonb, numeric) from public, anon, authenticated;
grant execute on function public.google_write_window(text, date, date, jsonb, jsonb, numeric) to service_role;
