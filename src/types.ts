// Shared data contract for the TSM client portal.
// Owned by the DATA agent. Other modules import these shapes; change them only together with every consumer.

export type Role = 'tsm_admin' | 'client'
export type ResultType = 'leads' | 'calls' | 'messages' | 'results'

export interface Me {
  id: string
  email: string
  full_name: string
  role: Role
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
  last_sync_at: string | null
  last_sync_ok: boolean | null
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
  client_id: string | null // first grant, kept for older callers
  client_ids: string[] // every client this person is linked to (a person can have many)
  account_ids: string[]
}

export interface Client {
  id: string
  name: string
  industry: string | null
  status: 'active' | 'paused'
  group_id?: string | null // client_groups.id; null or missing when the client is in no group
}

// A named bundle of clients. Admin-only; granting a person a group grants every client in it.
export interface ClientGroup {
  id: string
  name: string
}
