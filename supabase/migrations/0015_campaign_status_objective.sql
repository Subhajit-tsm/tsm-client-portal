-- 0015: campaign objective. ALREADY APPLIED to the live project (this file records it).
-- Adds a nullable campaign_status.objective and lets sync_campaign_status take an optional "objective" per row.
-- Existing rows are untouched; objective stays null until the agent sends one. Signature and security unchanged.

alter table public.campaign_status add column if not exists objective text;

create or replace function public.sync_campaign_status(p_client_id uuid, p_meta_ad_account_id text, p_rows jsonb)
 returns integer
 language plpgsql
 security definer
 set search_path to 'public'
as $function$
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

  insert into campaign_status (client_id, meta_ad_account_id, campaign_id, campaign_name, status, objective, checked_at)
  select p_client_id, p_meta_ad_account_id, r->>'campaign_id', r->>'campaign_name',
         upper(coalesce(nullif(r->>'status', ''), 'UNKNOWN')),
         nullif(upper(trim(r->>'objective')), ''), now()
  from jsonb_array_elements(p_rows) r
  where coalesce(r->>'campaign_id', '') <> ''
  on conflict (client_id, campaign_id) do update
    set campaign_name = excluded.campaign_name,
        status = excluded.status,
        objective = coalesce(excluded.objective, campaign_status.objective),
        meta_ad_account_id = excluded.meta_ad_account_id,
        checked_at = excluded.checked_at;
  get diagnostics n = row_count;
  return n;
end;
$function$;
