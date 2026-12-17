-- 0018_fetch_choice_and_organic.sql
-- NOT APPLIED. Additive only: new columns with defaults, new tables, new functions. Nothing existing is
-- dropped or rewritten. Apply only with Sam's approval (the database is shared with the live portal).
--
-- 1. Fetch choice per ad account: every account the Business Manager can see is synced, except ones an
--    admin set to 'skip'. An account Meta shows for the first time arrives as 'pending' and is NOT fetched
--    until an admin picks 'fetch' or 'skip' in the portal (new client onboarding).
-- 2. Organic data (Facebook Pages + Instagram accounts): catalog with the same fetch choice, daily metrics in
--    long form (platform, object, date, metric, value) so Meta renaming a metric never needs a schema change,
--    and one row per post with its latest lifetime metrics.

-- 1. Ad account fetch choice ---------------------------------------------------------------------------
alter table public.api_ad_accounts
  add column if not exists sync_choice text not null default 'pending'
    check (sync_choice in ('fetch', 'skip', 'pending')),
  add column if not exists first_seen_at timestamptz not null default now(),
  add column if not exists sync_choice_by uuid references auth.users(id) on delete set null,
  add column if not exists sync_choice_at timestamptz;

-- Every account already known when this runs is fetched (Sam, 17 Dec 2026: "every ad account I have access to").
update public.api_ad_accounts set sync_choice = 'fetch' where sync_choice = 'pending';

-- 2. Organic catalog -------------------------------------------------------------------------------------
create table if not exists public.api_organic_accounts (
  platform       text not null check (platform in ('facebook', 'instagram')),
  object_id      text not null,                  -- Page id or Instagram business account id
  name           text,                           -- Page name or @username
  page_id        text,                           -- for Instagram: the linked Facebook Page
  client_id      uuid references public.clients(id) on delete set null, -- set by an admin, never guessed
  followers      bigint,
  sync_choice    text not null default 'pending' check (sync_choice in ('fetch', 'skip', 'pending')),
  sync_choice_by uuid references auth.users(id) on delete set null,
  sync_choice_at timestamptz,
  first_seen_at  timestamptz not null default now(),
  synced_at      timestamptz not null default now(),
  last_error     text,                           -- e.g. token has no access to this Page's insights
  primary key (platform, object_id)
);

-- 3. Daily metrics, long form ----------------------------------------------------------------------------
create table if not exists public.api_organic_daily (
  platform   text    not null check (platform in ('facebook', 'instagram')),
  object_id  text    not null,
  date       date    not null,
  metric     text    not null,                   -- Meta's own metric name, unchanged
  value      numeric not null,
  synced_at  timestamptz not null default now(),
  primary key (platform, object_id, date, metric)
);
create index if not exists api_organic_daily_obj_date_idx on public.api_organic_daily (platform, object_id, date);

-- 4. Posts: one row per post, latest lifetime metrics -------------------------------------------------
create table if not exists public.api_organic_posts (
  platform     text not null check (platform in ('facebook', 'instagram')),
  post_id      text not null,
  object_id    text not null,                    -- owning Page / IG account
  created_at   timestamptz,
  media_type   text,                             -- IMAGE / VIDEO / CAROUSEL_ALBUM / REELS / STORY / status_type
  permalink    text,
  caption      text,
  metrics      jsonb not null default '{}',      -- {reach, views, likes, comments, shares, saved, ...}
  synced_at    timestamptz not null default now(),
  primary key (platform, post_id)
);
create index if not exists api_organic_posts_obj_idx on public.api_organic_posts (platform, object_id, created_at desc);

-- 5. RLS: admins read; only the service role (sync script) writes ---------------------------------------
alter table public.api_organic_accounts enable row level security;
alter table public.api_organic_daily    enable row level security;
alter table public.api_organic_posts    enable row level security;

drop policy if exists api_organic_accounts_admin_read on public.api_organic_accounts;
create policy api_organic_accounts_admin_read on public.api_organic_accounts for select using (public.is_admin());
drop policy if exists api_organic_daily_admin_read on public.api_organic_daily;
create policy api_organic_daily_admin_read on public.api_organic_daily for select using (public.is_admin());
drop policy if exists api_organic_posts_admin_read on public.api_organic_posts;
create policy api_organic_posts_admin_read on public.api_organic_posts for select using (public.is_admin());

revoke all on public.api_organic_accounts, public.api_organic_daily, public.api_organic_posts from anon, authenticated;
grant select on public.api_organic_accounts, public.api_organic_daily, public.api_organic_posts to authenticated;

-- 6. The one way the portal changes a fetch choice: admins only, logged -----------------------------------
create or replace function public.set_sync_choice(p_kind text, p_id text, p_choice text, p_platform text default null)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  if not public.is_admin() then raise exception 'set_sync_choice: admins only'; end if;
  if p_choice not in ('fetch', 'skip') then raise exception 'set_sync_choice: choice must be fetch or skip'; end if;
  if p_kind = 'ad_account' then
    update public.api_ad_accounts
       set sync_choice = p_choice, sync_choice_by = auth.uid(), sync_choice_at = now()
     where meta_ad_account_id = p_id;
  elsif p_kind = 'organic' then
    update public.api_organic_accounts
       set sync_choice = p_choice, sync_choice_by = auth.uid(), sync_choice_at = now()
     where platform = p_platform and object_id = p_id;
  else
    raise exception 'set_sync_choice: unknown kind %', p_kind;
  end if;
  if not found then raise exception 'set_sync_choice: % % not found', p_kind, p_id; end if;
end;
$$;
revoke all on function public.set_sync_choice(text, text, text, text) from public, anon;
grant execute on function public.set_sync_choice(text, text, text, text) to authenticated;
