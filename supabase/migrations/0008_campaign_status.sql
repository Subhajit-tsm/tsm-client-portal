-- 0008: keep every campaign's CURRENT Meta status in one small table.
--
-- Why: the portal shows Active / Paused / Closed next to each campaign. Until now the status lived only
-- on daily rows (meta_daily_insights.campaign_status) and was written when a row was written. Campaigns
-- with no recent spend are never re-written, so their stored status goes stale (569 Manikaran campaigns
-- were stored ACTIVE although 560 had no spend for over 7 days).
--
-- What this does:
--   1. Adds campaign_status(client_id, campaign_id, ...) with the status Meta reports today.
--   2. Adds sync_campaign_status(): the only way the agent writes it. It rejects a client that is not
--      portal_enabled or an ad account that does not match the client, and caps one call at 2000 rows.
--   3. RLS: admins read everything, a client reads only their own client's campaigns. No direct writes.
-- Nothing in meta_daily_insights, spend or results changes.

begin;

create table if not exists public.campaign_status (
  client_id         uuid        not null,
  meta_ad_account_id text       not null,
  campaign_id       text        not null,
  campaign_name     text,
  status            text        not null,   -- Meta effective_status, upper case
  checked_at        timestamptz not null default now(),
  primary key (client_id, campaign_id),
  foreign key (client_id, meta_ad_account_id) references public.clients (id, meta_ad_account_id)
);

alter table public.campaign_status enable row level security;

drop policy if exists "admin reads campaign_status" on public.campaign_status;
create policy "admin reads campaign_status" on public.campaign_status
  for select using (public.is_admin());

drop policy if exists "client reads own campaign_status" on public.campaign_status;
create policy "client reads own campaign_status" on public.campaign_status
  for select using (exists (
    select 1 from public.client_users cu
    where cu.client_id = campaign_status.client_id and cu.user_id = (select auth.uid())
  ));

revoke all on public.campaign_status from anon, authenticated;
grant select on public.campaign_status to authenticated;

create or replace function public.sync_campaign_status(
  p_client_id uuid,
  p_meta_ad_account_id text,
  p_rows jsonb
) returns integer
language plpgsql
security definer
set search_path = public
as $$
declare
  n integer;
begin
  if not exists (
    select 1 from clients
    where id = p_client_id and meta_ad_account_id = p_meta_ad_account_id and portal_enabled
  ) then
    raise exception 'write rejected: client % is not allow-listed for ad account %', p_client_id, p_meta_ad_account_id;
  end if;
  if jsonb_typeof(p_rows) <> 'array' then
    raise exception 'write rejected: p_rows must be a JSON array';
  end if;
  if jsonb_array_length(p_rows) > 2000 then
    raise exception 'write rejected: at most 2000 campaigns per call';
  end if;

  insert into campaign_status (client_id, meta_ad_account_id, campaign_id, campaign_name, status, checked_at)
  select p_client_id, p_meta_ad_account_id, r->>'campaign_id', r->>'campaign_name',
         upper(coalesce(nullif(r->>'status', ''), 'UNKNOWN')), now()
  from jsonb_array_elements(p_rows) r
  where coalesce(r->>'campaign_id', '') <> ''
  on conflict (client_id, campaign_id) do update
    set campaign_name = excluded.campaign_name,
        status = excluded.status,
        meta_ad_account_id = excluded.meta_ad_account_id,
        checked_at = excluded.checked_at;
  get diagnostics n = row_count;
  return n;
end;
$$;

revoke execute on function public.sync_campaign_status(uuid, text, jsonb) from public, anon, authenticated;

commit;
