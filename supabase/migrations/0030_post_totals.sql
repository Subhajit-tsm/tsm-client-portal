-- Organic numbers are the sum of the posts published in the chosen dates, without ads. Only adds one read function; changes no rows.
-- Without p_object: one line per account. With p_object: one line per day of that account, for its graph.
-- Facebook: the ad part of a post's views (metrics.post_media_view_ads, saved by sync/organic.mjs) is taken out. Meta gives no ad part
-- for reach and interactions, so those count only posts that never ran as an ad. A post whose ad part is unknown adds nothing:
-- *_n says how many posts stand behind each sum. Instagram's own post numbers never include ads.
-- Returns one JSON list, because the API cuts tables off at 1,000 rows. visible_organic() keeps everyone to their own pages.
create or replace function public.api_organic_post_totals(p_platform text, p_from date, p_to date, p_object text default null)
returns jsonb
language sql stable security definer set search_path = public as $$
  with p as (
    select a.object_id,
           case when p_object is not null then (a.created_at at time zone 'Asia/Kolkata')::date end as day,
           a.metrics as m, (a.metrics->>'post_media_view_ads')::numeric as ads
    from public.api_organic_posts a
    join public.visible_organic(p_platform) v on v.object_id = a.object_id
    where a.platform = p_platform and (p_object is null or a.object_id = p_object)
      and a.created_at >= p_from::timestamp at time zone 'Asia/Kolkata'
      and a.created_at < (p_to + 1)::timestamp at time zone 'Asia/Kolkata'
  ), n as (
    select object_id, day, (p_platform = 'facebook' and ads is null) as unchecked,
      case when p_platform = 'instagram' then (m->>'views')::numeric
           when ads is not null then (m->>'post_media_view')::numeric - ads end as views,
      case when p_platform = 'instagram' then (m->>'reach')::numeric
           when ads = 0 then (m->>'post_total_media_view_unique')::numeric end as reach,
      case when p_platform = 'instagram' then (m->>'total_interactions')::numeric
           when ads = 0 then coalesce((m->>'reactions')::numeric, 0) + coalesce((m->>'comments')::numeric, 0) + coalesce((m->>'shares')::numeric, 0) end as interactions
    from p
  ), g as (
    select object_id, day, count(*) as posts, count(*) filter (where unchecked) as unchecked,
      sum(views) as views, count(views) as views_n, sum(reach) as reach, count(reach) as reach_n,
      sum(interactions) as interactions, count(interactions) as interactions_n
    from n group by object_id, day
  )
  select coalesce(jsonb_agg(to_jsonb(g) order by object_id, day), '[]'::jsonb) from g
$$;
revoke all on function public.api_organic_post_totals(text, date, date, text) from public, anon;
grant execute on function public.api_organic_post_totals(text, date, date, text) to authenticated;
