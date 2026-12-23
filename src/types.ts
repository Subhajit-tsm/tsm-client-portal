import type { AcctPay } from './balance'
// Shared data contract for the TSM client portal.
// Owned by the DATA agent. Other modules import these shapes; change them only together with every consumer.

// super_admin: everything. admin: staff who see only the clients assigned to them. client: their own client.
export type Role = 'super_admin' | 'admin' | 'client'
export const isStaffRole = (r: Role) => r !== 'client'

export interface RoleSettings {
  max_admins: number // how many admins may exist
  meta_accounts: number // ad accounts in the Business Manager now: the automatic client limit of an admin
  meta_clients: string[] // clients behind those accounts
}
export type ResultType = 'leads' | 'calls' | 'messages' | 'results'

export interface Me {
  id: string
  email: string
  full_name: string
  role: Role
  must_change_password?: boolean // set on logins created by an admin until the person picks their own password
}

export interface AdAccount {
  id: string // portal account id: Meta act_ id, or the client id when none is set
  name: string
  client_id: string
  client_name: string
  industry: string | null
  result_type: ResultType
  currency: string
  status: 'active' | 'paused'
  balance: number | null
  card?: string | null // 'Visa card' when Meta charges a card (postpaid): there is no balance then
  parts?: AcctPay[] // "All accounts" only: how each account in it is paid
  meta_status?: number | null // Meta's account code: 1 active, 2 disabled, 3 payment due. Known to clients after migration 0028
  last_sync_at: string | null
  last_sync_ok: boolean | null
  group_id?: string | null // set when the account belongs to a client group
  is_group?: boolean // the combined "All accounts" view of a group (display only, never stored)
}

export interface DailyRow {
  date: string // YYYY-MM-DD
  campaign_id: string
  campaign_name: string
  spend: number
  results: number
  result_action: string | null // Meta action the results were counted from; null for old rows
  clicks: number
  impressions: number
  link_clicks?: number // clicks that opened the website, form or chat; undefined in demo data
  campaign_status?: string | null // Meta status when the row was last written (ACTIVE, PAUSED, ARCHIVED, DELETED)
  account_name?: string // set only on rows of a combined "All accounts" view: which account the campaign belongs to
}

export interface SyncRun {
  id: string
  trigger: 'scheduled' | 'manual'
  requested_by_email: string | null
  started_at: string
  finished_at: string | null
  status: 'running' | 'ok' | 'failed'
  note: string | null
}

export interface Person {
  user_id: string
  email: string
  full_name: string
  role: Role
  client_id: string | null
  account_ids: string[]
  client_ids?: string[] // every client this person is linked to (clients; first one is client_id)
  can_manage_groups?: boolean // admins only: allowed to create groups for their clients
  assigned_client_ids?: string[] // admins only: clients a super admin gave them
  organic_keys?: string[] | null // admins only: 'platform:id' of their Pages and Instagram accounts; null = migration 0027 not applied, every admin sees all
  max_clients?: number | null // admins only: their own client limit (null = the default)
}

export interface Client {
  id: string
  name: string
  industry: string | null
  status: 'active' | 'paused'
}

export interface Group {
  id: string
  name: string
  account_ids: string[] // member portal account ids
}

export interface GAccount { // a Google Ads account
  id: string
  name: string
  currency: string
  status: string // Google's word: ENABLED, SUSPENDED, CLOSED, ...
  client_id: string | null // null = not linked to a client yet: only a super admin sees it
  at: string | null // the last finished sync, and whether it worked
  ok: boolean | null
}
