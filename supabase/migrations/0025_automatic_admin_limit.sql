-- APPLIED 22 Dec 2026. An admin's client limit is automatic: no limit is enforced unless a super admin sets a smaller one for that admin.
-- (Before: without an own limit the default was 10, so the number had to be typed again whenever accounts were added.)
create or replace function public.admin_clients_guard()
returns trigger language plpgsql security definer set search_path = public as $$
declare cap integer; have integer;
begin
  if not exists (select 1 from public.profiles where id = new.admin_id and role = 'admin') then
    raise exception 'Clients can only be assigned to an admin' using errcode = 'check_violation';
  end if;
  select max_clients into cap from public.admin_limits where admin_id = new.admin_id;
  if cap is not null then
    select count(*) into have from public.admin_clients where admin_id = new.admin_id;
    if have >= cap then
      raise exception 'This admin is limited to % clients', cap using errcode = 'check_violation';
    end if;
  end if;
  new.assigned_by := coalesce(new.assigned_by, auth.uid());
  return new;
end $$;

-- Typed limits that already cover every Meta account (the 111) become automatic.
delete from public.admin_limits where max_clients >= (select count(*) from public.api_ad_accounts);

-- Deleting a person who once linked a Page or marked one lost failed on these two links. Keep the row, forget who set it.
alter table public.organic_links drop constraint organic_links_linked_by_fkey,
  add constraint organic_links_linked_by_fkey foreign key (linked_by) references auth.users(id) on delete set null;
alter table public.organic_status drop constraint organic_status_set_by_fkey,
  add constraint organic_status_set_by_fkey foreign key (set_by) references auth.users(id) on delete set null;
