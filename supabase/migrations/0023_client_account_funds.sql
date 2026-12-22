-- Applied to the live database 22 Dec 2026. Lets a signed-in person read the prepaid "Available balance" of the ad accounts they may see.
-- api_ad_accounts stays admin-only; this function returns only the id and Meta's funding text.
create or replace function public.account_funds()
returns table (meta_ad_account_id text, funding_text text)
language sql stable security definer set search_path = public as $$
  select a.meta_ad_account_id, a.funding_text
  from public.api_ad_accounts a
  join public.clients c on c.meta_ad_account_id = a.meta_ad_account_id
  where a.funding_text is not null and public.can_see_client(c.id);
$$;

revoke all on function public.account_funds() from public, anon;
grant execute on function public.account_funds() to authenticated;
