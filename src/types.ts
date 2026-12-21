// Shared data contract for the TSM client portal.
// Owned by the DATA agent. Other modules import these shapes; change them only together with every consumer.

// super_admin: everything. admin: staff who see only the clients assigned to them. client: their own client.
export type Role = 'super_admin' | 'admin' | 'client'
export const isStaffRole = (r: Role) => r !== 'client'

export interface RoleSettings {
  max_admins: number // how many admins may exist
  default_max_clients: number // clients one admin may hold unless they have their own limit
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
  // Meta's own ad account fields from api_ad_accounts (admin read only). meta_balance is Meta's `balance` (amount due), kept apart from `balance` (funds left) so it never feeds the low-funds alerts.
  meta_balance?: number | null
  amount_spent?: number | null
  spend_cap?: number | null
  funding_text?: string | null // prepaid accounts: Meta's own funding text (available balance), shown as is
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
