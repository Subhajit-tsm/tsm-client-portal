-- The picture address of a post, saved by the organic sync. Meta's addresses stop working after some days; every sync renews
-- the ones it lists, and the portal shows the official embed when an address no longer works. No picture is stored here.
-- Reading is already limited per client by the row policies on this table. The portal and the sync work without this column.
alter table public.api_organic_posts add column if not exists picture text;
