-- 0006: record meta_daily_insights in the repo.
-- The table, its primary key and its RLS policies already exist on the live project (created by hand
-- before migrations covered it). This file is idempotent: on the live project it changes nothing.
-- On a fresh project, run it after 0001 and before 0003/0004.
-- Not captured here: the guard trigger and sync_write_window() (0003, 0004) and the foreign key
-- on client_id, if any. Check the live definition before relying on a rebuild.

create table if not exists public.meta_daily_insights (
  client_id       uuid        not null,
  date            date        not null,
  campaign_id     text        not null,
  campaign_name   text,
  campaign_status text,
  spend           numeric     not null,
  leads           integer     not null,
  clicks          integer     not null,
  link_clicks     integer     not null,
  impressions     bigint      not null,
  currency        text,
  synced_at       timestamptz not null,
  result_action   text,
  primary key (client_id, date, campaign_id)
);

alter table public.meta_daily_insights enable row level security;

drop policy if exists "admin all meta_daily_insights" on public.meta_daily_insights;
create policy "admin all meta_daily_insights" on public.meta_daily_insights
  for select using (is_admin());

drop policy if exists "client reads own daily insights" on public.meta_daily_insights;
create policy "client reads own daily insights" on public.meta_daily_insights
  for select using (exists (
    select 1 from public.client_users cu
    where cu.client_id = meta_daily_insights.client_id and cu.user_id = (select auth.uid())
  ));
