-- 0016: the FIRST generated password of a login, stored encrypted so staff can show it again. NOT APPLIED to the live project.
-- New table only; no existing table or row is changed. The password is encrypted (AES-GCM) by the Edge Functions with a key kept in
-- the function secret CRED_ENC_KEY, never in the database or git. RLS is on with NO policies and all browser access is revoked, so only
-- the Edge Functions (service role) can read it, after checking the caller's role: a super admin may view any login's value; an admin only
-- a client login whose clients are all assigned to them; never another staff login for an admin.
-- The row is replaced when a new password is generated and deleted when the person changes their own password.

create table if not exists public.initial_credentials (
  user_id        uuid primary key references auth.users(id) on delete cascade,
  ciphertext     text not null,
  created_by     uuid references auth.users(id) on delete set null,
  created_at     timestamptz not null default now(),
  last_viewed_at timestamptz,
  viewed_count   integer not null default 0
);

alter table public.initial_credentials enable row level security;
revoke all on public.initial_credentials from anon, authenticated;
