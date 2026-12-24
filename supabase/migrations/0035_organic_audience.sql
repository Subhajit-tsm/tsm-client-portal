-- 0035: who follows each Instagram account and Facebook Page: age, gender, city and country, as Meta counts them today.
-- Only adds one small table (at most four rows per account). Changes and deletes nothing.
-- parts = {"25-34": 1200, "18-24": 800}: totals only, never a person. sync/organic.mjs replaces them once a day.
create table public.api_organic_audience (
  platform  text not null check (platform in ('facebook', 'instagram')),
  object_id text not null,
  field     text not null check (field in ('age', 'gender', 'city', 'country')),
  parts     jsonb not null,
  synced_at timestamptz not null default now(),
  primary key (platform, object_id, field)
);
alter table public.api_organic_audience enable row level security;
revoke all on public.api_organic_audience from anon, authenticated;
grant select on public.api_organic_audience to authenticated;
-- Whoever may see the account may see this. The inner read follows the account's own rules: super admin all, admin the chosen ones, client the linked ones.
create policy api_organic_audience_read on public.api_organic_audience for select to authenticated
  using (exists (select 1 from public.api_organic_accounts a
                 where a.platform = api_organic_audience.platform and a.object_id = api_organic_audience.object_id));
