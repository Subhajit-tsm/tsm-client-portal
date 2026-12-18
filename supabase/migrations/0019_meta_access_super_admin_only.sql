-- meta_account_access was readable by any staff role (is_admin()). Only a super admin uses the Meta access tab.
drop policy if exists "admin reads meta_account_access" on public.meta_account_access;
create policy "super admin reads meta_account_access" on public.meta_account_access
  for select to authenticated using (public.is_super_admin());
