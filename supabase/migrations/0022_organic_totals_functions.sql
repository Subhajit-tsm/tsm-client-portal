-- Sum organic metrics in the database instead of reading every daily row into the browser (a 1-year range was ~270k rows
-- and timed out). SECURITY INVOKER: the caller's row-level security still decides which rows are counted.
create or replace function public.api_organic_totals(p_platform text, p_from date, p_to date, p_metrics text[])
returns table (object_id text, metric text, total numeric)
language sql stable security invoker set search_path = public as $$
  select d.object_id, d.metric, sum(d.value)
  from public.api_organic_daily d
  where d.platform = p_platform and d.date between p_from and p_to and d.metric = any (p_metrics)
  group by d.object_id, d.metric
$$;

create or replace function public.api_organic_post_counts(p_platform text)
returns table (object_id text, n bigint)
language sql stable security invoker set search_path = public as $$
  select p.object_id, count(*) from public.api_organic_posts p where p.platform = p_platform group by p.object_id
$$;

revoke all on function public.api_organic_totals(text, date, date, text[]) from public, anon;
revoke all on function public.api_organic_post_counts(text) from public, anon;
grant execute on function public.api_organic_totals(text, date, date, text[]) to authenticated;
grant execute on function public.api_organic_post_counts(text) to authenticated;
