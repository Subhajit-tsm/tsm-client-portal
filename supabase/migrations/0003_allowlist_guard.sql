-- 0003_allowlist_guard.sql
-- Prepared by Sam
-- Guard rails so only allow-listed accounts (clients.portal_enabled = true) receive data and the
-- sync agent can never add clients or switch accounts on. NOTE: the agent's Supabase MCP runs as a
-- privileged role, so a determined agent could still drop these triggers; they stop mistakes, not
-- an adversary. Real boundary = give the agent a least-privilege DB role (see DEPLOY.md follow-up).

-- 1. Data tables: reject rows for accounts that are not switched on.
create or replace function public.enforce_portal_enabled()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  -- updates caused by FK cascades (e.g. deleting a client) must not be blocked
  if tg_op = 'UPDATE' and pg_trigger_depth() > 1 then
    return new;
  end if;
  if new.client_id is null then
    if tg_table_name = 'sync_runs' then
      return new;  -- run-level summary row, carries no account data
    end if;
    raise exception 'Row has no client_id; write rejected' using errcode = 'check_violation';
  end if;
  if not exists (select 1 from public.clients c where c.id = new.client_id and c.portal_enabled) then
    raise exception 'Account % is not allow-listed (clients.portal_enabled = false); write rejected', new.client_id
      using errcode = 'check_violation';
  end if;
  return new;
end;
$$;

do $$
declare t text;
begin
  foreach t in array array['meta_daily_insights','account_metrics','campaign_metrics','sync_runs'] loop
    execute format('drop trigger if exists guard_portal_enabled on public.%I', t);
    execute format('create trigger guard_portal_enabled before insert or update on public.%I
                    for each row execute function public.enforce_portal_enabled()', t);
  end loop;
end $$;

-- 2. clients: only a portal admin, or Sam in the SQL editor with an explicit override, may add,
--    delete, switch on/off or re-point a client. Renames / currency edits stay open.
--    SQL-editor override:  begin; set local tsm.client_admin = 'on'; <insert/update/delete>; commit;
drop trigger if exists guard_client_insert on public.clients;
drop function if exists public.enforce_client_insert();

create or replace function public.enforce_client_write()
returns trigger
language plpgsql
set search_path = public
as $$
declare
  allowed boolean := public.is_admin()
    or coalesce(current_setting('tsm.client_admin', true), '') = 'on';
begin
  if tg_op = 'INSERT' then
    if not allowed then
      raise exception 'Only TSM may add clients; insert of % rejected', new.meta_ad_account_id
        using errcode = 'insufficient_privilege';
    end if;
    return new;
  elsif tg_op = 'UPDATE' then
    if not allowed and (
         new.portal_enabled     is distinct from old.portal_enabled
      or new.meta_ad_account_id is distinct from old.meta_ad_account_id
      or new.id                 is distinct from old.id) then
      raise exception 'Only TSM may change portal_enabled / meta_ad_account_id on client %', old.id
        using errcode = 'insufficient_privilege';
    end if;
    return new;
  else
    if not allowed then
      raise exception 'Only TSM may delete client %', old.id using errcode = 'insufficient_privilege';
    end if;
    return old;
  end if;
end;
$$;

drop trigger if exists guard_client_write on public.clients;
create trigger guard_client_write before insert or update or delete on public.clients
  for each row execute function public.enforce_client_write();

-- 3. Which Meta action each campaign's results were counted from (matches Ads Manager "Results").
alter table public.meta_daily_insights add column if not exists result_action text;
