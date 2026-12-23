-- rls_test.sql
-- Run in the Supabase SQL editor AFTER migrations/0001_portal.sql.
-- Prepared by Sam
--
-- Runs as postgres. Creates three fake users:
--   A  = client, granted client 1 only
--   B  = client, granted client 2 only
--   C  = super_admin
-- Then checks that A and B cannot read or change each other's data, that a client cannot
-- promote itself, that anon gets nothing, and that the admin sees both clients.
-- The whole script runs in one transaction that ends in ROLLBACK, so no test data persists.
-- If every check passes, it finishes with the notice "RLS TESTS PASSED".
-- If a check fails, it raises an exception that names the failed check.
--
-- Note: the auth.users insert below has the minimum columns. If your project rejects it,
-- add the NOT NULL columns it reports (for example instance_id) and re-run.

begin;

-- ---------------------------------------------------------------------------
-- Fixtures
-- ---------------------------------------------------------------------------

insert into auth.users (id, aud, role, email, raw_user_meta_data, created_at, updated_at)
values
  ('00000000-0000-0000-0000-0000000000a1', 'authenticated', 'authenticated',
   'rls-test-a@example.test', '{"full_name":"RLS Test A"}', now(), now()),
  ('00000000-0000-0000-0000-0000000000b1', 'authenticated', 'authenticated',
   'rls-test-b@example.test', '{"full_name":"RLS Test B"}', now(), now()),
  ('00000000-0000-0000-0000-0000000000d1', 'authenticated', 'authenticated',
   'rls-test-c@example.test', '{"full_name":"RLS Test Admin"}', now(), now());

-- handle_new_user has created a 'client' profile for A, B and C.
update public.profiles set role = 'super_admin'
where id = '00000000-0000-0000-0000-0000000000d1';

insert into public.clients (id, name, meta_ad_account_id, currency) values
  ('00000000-0000-0000-0000-0000000000c1', 'RLS Test Client 1', 'act_rls_test_1', 'XXX'),
  ('00000000-0000-0000-0000-0000000000c2', 'RLS Test Client 2', 'act_rls_test_2', 'XXX');

insert into public.client_users (user_id, client_id) values
  ('00000000-0000-0000-0000-0000000000a1', '00000000-0000-0000-0000-0000000000c1'),
  ('00000000-0000-0000-0000-0000000000b1', '00000000-0000-0000-0000-0000000000c2');

-- ---------------------------------------------------------------------------
-- Checks
-- ---------------------------------------------------------------------------

do $$
declare
  uid_a constant uuid := '00000000-0000-0000-0000-0000000000a1';
  uid_b constant uuid := '00000000-0000-0000-0000-0000000000b1';
  uid_c constant uuid := '00000000-0000-0000-0000-0000000000d1';
  c1    constant uuid := '00000000-0000-0000-0000-0000000000c1';
  c2    constant uuid := '00000000-0000-0000-0000-0000000000c2';
  n int;
begin
  -- =====================================================================
  -- Client A
  -- =====================================================================
  perform set_config('request.jwt.claims', json_build_object('sub', uid_a, 'role', 'authenticated')::text, true);
  set local role authenticated;

  select count(*) into n from public.clients;
  if n <> 1 then raise exception 'FAIL [A] clients visible=% (expected 1)', n; end if;

  select count(*) into n from public.clients where id = c2;
  if n <> 0 then raise exception 'FAIL [A] can see client 2'; end if;

  select count(*) into n from public.client_users where user_id = uid_b;
  if n <> 0 then raise exception 'FAIL [A] can see B''s client_users row'; end if;

  select count(*) into n from public.profiles where id = uid_b;
  if n <> 0 then raise exception 'FAIL [A] can see B''s profile'; end if;

  select count(*) into n from public.portal_refresh_log;
  if n <> 0 then raise exception 'FAIL [A] can read portal_refresh_log'; end if;

  -- Writes by A must affect nothing (no client write policies exist).
  update public.clients set name = 'pwned' where id = c2;
  get diagnostics n = row_count;
  if n <> 0 then raise exception 'FAIL [A] updated client 2 (% rows)', n; end if;

  -- Self-promotion must affect nothing.
  update public.profiles set role = 'super_admin' where id = uid_a;
  get diagnostics n = row_count;
  if n <> 0 then raise exception 'FAIL [A] promoted own profile to super_admin'; end if;

  -- Granting self access to client 2 must be denied.
  begin
    insert into public.client_users (user_id, client_id) values (uid_a, c2);
    raise exception 'FAIL [A] inserted a client_users grant';
  exception when insufficient_privilege then
    null; -- expected: RLS or grant denial (SQLSTATE 42501)
  end;

  -- Adding a client must be denied.
  begin
    insert into public.clients (name, meta_ad_account_id, currency)
    values ('rls hack', 'act_rls_hack', 'XXX');
    raise exception 'FAIL [A] inserted a client';
  exception when insufficient_privilege then
    null;
  end;

  reset role;

  -- =====================================================================
  -- Client B (mirror check: B must not see A)
  -- =====================================================================
  perform set_config('request.jwt.claims', json_build_object('sub', uid_b, 'role', 'authenticated')::text, true);
  set local role authenticated;

  select count(*) into n from public.clients;
  if n <> 1 then raise exception 'FAIL [B] clients visible=% (expected 1)', n; end if;

  select count(*) into n from public.clients where id = c1;
  if n <> 0 then raise exception 'FAIL [B] can see client 1'; end if;

  reset role;

  -- =====================================================================
  -- Admin C: sees both clients.
  -- =====================================================================
  perform set_config('request.jwt.claims', json_build_object('sub', uid_c, 'role', 'authenticated')::text, true);
  set local role authenticated;

  select count(*) into n from public.clients;
  if n < 2 then raise exception 'FAIL [C] admin clients visible=% (expected at least 2)', n; end if;

  select count(*) into n from public.profiles;
  if n < 3 then raise exception 'FAIL [C] admin profiles visible=% (expected at least 3)', n; end if;

  reset role;

  -- =====================================================================
  -- Anonymous caller: no access to any portal table.
  -- =====================================================================
  perform set_config('request.jwt.claims', json_build_object('role', 'anon')::text, true);
  set local role anon;
  begin
    select count(*) into n from public.clients;
    if n <> 0 then raise exception 'FAIL [anon] could read clients (% rows)', n; end if;
  exception when insufficient_privilege then
    null; -- expected: grant denial
  end;
  begin
    select count(*) into n from public.profiles;
    if n <> 0 then raise exception 'FAIL [anon] could read profiles (% rows)', n; end if;
  exception when insufficient_privilege then
    null;
  end;
  reset role;

  raise notice 'RLS TESTS PASSED (client A/B isolation, client write denial, self-promotion denial, admin visibility, anon denial)';
end
$$;

-- Discard all fake data.
rollback;
