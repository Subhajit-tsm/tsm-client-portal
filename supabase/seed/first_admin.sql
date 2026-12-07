-- first_admin.sql
-- Promote one existing user to TSM admin.
-- Prepared by Sam
--
-- Steps:
--   1. Create the admin's auth user first: Dashboard > Authentication > Users > Invite user.
--      The handle_new_user trigger then creates their profile with role 'client'.
--   2. Replace REPLACE_WITH_EMAIL below with that email and run this file in the SQL editor.

update public.profiles set role='tsm_admin' where email = lower('REPLACE_WITH_EMAIL');

-- Check: should list exactly the admins you expect.
select id, email, full_name, role
from public.profiles
where role = 'tsm_admin'
order by email;
