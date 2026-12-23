-- Owner decision, 23 Dec 2026: for privacy the portal shows only how many comments a post has, never what people wrote.
-- Deletes every saved comment (added by 0032). The number stays in metrics.
alter table public.api_organic_posts drop column if exists comment_list;
