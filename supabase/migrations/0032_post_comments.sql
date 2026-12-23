-- What people wrote under a post: the newest 50 comments, as [{"text", "by", "at"}], saved by the organic sync.
-- null = not read yet. Reading is already limited per client by the row policies on this table.
-- The portal and the sync work without this column.
alter table public.api_organic_posts add column if not exists comment_list jsonb;
