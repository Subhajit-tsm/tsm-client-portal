-- 0016: stored first/generated passwords, encrypted. NOT APPLIED to the live project. Review, then apply with approval.
-- New table only; no existing table or row is changed. The password is encrypted (AES-GCM) by the Edge Functions with a key
-- kept in the function secret CRED_KEY, never in the database. No policy exists, so the browser (anon and authenticated) can never read it:
-- only the Edge Functions (service role) read it, after checking the caller's role (super admin: anyone; admin: their own clients' logins).

create table if not exists public.login_credentials (
  user_id      uuid primary key references auth.users(id) on delete cascade,
  password_enc text not null,
  set_by       uuid references auth.users(id) on delete set null,
  set_at       timestamptz not null default now()
);

alter table public.login_credentials enable row level security;
revoke all on public.login_credentials from anon, authenticated;
