import type { AdAccount, Client, DailyRow, GAccount, Me, Person, SyncRun } from './types'
import type { GConv, GReach, GRow } from './google-rules'

// DEMO data for the portal. Every client, account, person and number here is synthetic.
// Deterministic: no Math.random, so the same inputs always render the same numbers.
// Used only when isDemo() is true. Nothing in this file talks to a server.

const DEMO_END = new Date(Date.now() + 330 * 60_000 - 864e5).toISOString().slice(0, 10) // yesterday in IST
const DEMO_DAYS = 90

const ADMIN_ID = 'demo-admin'
const CLIENT_A_ID = 'demo-client-a'

const A1 = 'act_900000001'
const A2 = 'act_900000002'
const B1 = 'act_900000003'
const C1 = 'act_900000004'
const D1 = 'act_900000005'
const E1 = 'act_900000006'
const ALL_ACCOUNT_IDS = [A1, A2, B1, C1, D1, E1]

const CLIENTS: Client[] = [
  { id: 'demo-client-a', name: 'Demo Client A', industry: 'Demo · Real estate', status: 'active' },
  { id: 'demo-client-b', name: 'Demo Client B', industry: 'Demo · Education', status: 'active' },
  { id: 'demo-client-c', name: 'Demo Client C', industry: 'Demo · Healthcare', status: 'active' },
  { id: 'demo-client-d', name: 'Demo Client D', industry: 'Demo · Retail', status: 'paused' },
  { id: 'demo-client-e', name: 'Demo Client E', industry: 'Demo · Building materials', status: 'active' },
]

const SYNC_OK_AT = '2026-12-03T06:30:00.000Z'

// Five accounts. Demo Client A has two accounts with different result types (leads and messages).
const ACCOUNTS: AdAccount[] = [
  {
    id: A1, name: 'DEMO Account A1', client_id: 'demo-client-a', client_name: 'Demo Client A',
    industry: 'Demo · Real estate', result_type: 'leads', currency: 'INR', status: 'active',
    balance: 12500, last_sync_at: SYNC_OK_AT, last_sync_ok: true,
  },
  {
    id: A2, name: 'DEMO Account A2', client_id: 'demo-client-a', client_name: 'Demo Client A',
    industry: 'Demo · Real estate', result_type: 'messages', currency: 'INR', status: 'active',
    balance: null, card: 'Visa card', last_sync_at: SYNC_OK_AT, last_sync_ok: true,
  },
  {
    id: B1, name: 'DEMO Account B1', client_id: 'demo-client-b', client_name: 'Demo Client B',
    industry: 'Demo · Education', result_type: 'calls', currency: 'INR', status: 'active',
    balance: 3200, last_sync_at: SYNC_OK_AT, last_sync_ok: true,
  },
  {
    id: C1, name: 'DEMO Account C1', client_id: 'demo-client-c', client_name: 'Demo Client C',
    industry: 'Demo · Healthcare', result_type: 'leads', currency: 'INR', status: 'active',
    balance: 800, last_sync_at: SYNC_OK_AT, last_sync_ok: true,
  },
  {
    id: D1, name: 'DEMO Account D1', client_id: 'demo-client-d', client_name: 'Demo Client D',
    industry: 'Demo · Retail', result_type: 'messages', currency: 'INR', status: 'paused',
    balance: null, last_sync_at: '2026-11-28T18:30:00.000Z', last_sync_ok: false,
  },
  {
    id: E1, name: 'DEMO Account E1 (awareness)', client_id: 'demo-client-e', client_name: 'Demo Client E',
    industry: 'Demo · Building materials', result_type: 'results', currency: 'INR', status: 'active',
    balance: 9000, last_sync_at: SYNC_OK_AT, last_sync_ok: true,
  },
]

// Generator knobs per account. All values are invented for the demo.
const PROFILE: Record<string, { campaigns: number; baseSpend: number; costPerResult: number; cpm: number; ctr: number }> = {
  [A1]: { campaigns: 4, baseSpend: 900, costPerResult: 420, cpm: 110, ctr: 0.018 },
  [A2]: { campaigns: 3, baseSpend: 600, costPerResult: 95, cpm: 90, ctr: 0.012 },
  [B1]: { campaigns: 5, baseSpend: 700, costPerResult: 650, cpm: 130, ctr: 0.011 },
  [C1]: { campaigns: 3, baseSpend: 1200, costPerResult: 380, cpm: 150, ctr: 0.021 },
  [E1]: { campaigns: 2, baseSpend: 500, costPerResult: 0.05, cpm: 30, ctr: 0.004 }, // results = people reached per day
  [D1]: { campaigns: 4, baseSpend: 400, costPerResult: 140, cpm: 100, ctr: 0.009 },
}

const CAMPAIGN_NAMES = [
  'Prospecting broad',
  'Retargeting 30d',
  'Lookalike 1%',
  'Seasonal offer',
  'Brand reach',
]
// One real-life name without spaces, so the screen tests notice when it pushes a page off the side.
const LONG_NAME = 'LeadGen_Plywood_Dealers_WestBengal_Nov2026_V2'
// Account A1 also runs campaigns that are not for leads: website visits, profile visits, Page visits and awareness.
const MIXED: [string, string, number][] = [
  ['Website visitors', 'omni_landing_page_view', 6],
  ['Instagram profile', 'profile_visit_view', 4],
  ['Facebook Page', 'page_visit_view', 5],
  ['Awareness film', 'reach', 0.05],
]
const CAMPAIGN_WEIGHT = [1.0, 0.7, 1.3, 0.5, 0.9]

const PEOPLE: Person[] = [
  {
    user_id: ADMIN_ID, email: 'demo.admin@example.com', full_name: 'Demo Admin',
    role: 'super_admin', client_id: null, account_ids: [],
  },
  {
    user_id: 'demo-admin-2', email: 'demo.admin2@example.com', full_name: 'Demo Admin Two',
    role: 'admin', client_id: null, account_ids: [], assigned_client_ids: ['demo-client-a', 'demo-client-b'], max_clients: null, organic_keys: ['instagram:demo-ig'],
  },
  {
    user_id: CLIENT_A_ID, email: 'demo.client.a@example.com', full_name: 'Demo Contact A',
    role: 'client', client_id: 'demo-client-a', account_ids: [A1, A2],
  },
  {
    user_id: 'demo-client-b', email: 'demo.client.b@example.com', full_name: 'Demo Contact B',
    role: 'client', client_id: 'demo-client-b', account_ids: [B1],
  },
  {
    user_id: 'demo-client-c', email: 'demo.client.c@example.com', full_name: 'Demo Contact C',
    role: 'client', client_id: 'demo-client-c', account_ids: [C1],
  },
]

const SYNC_RUNS: SyncRun[] = [
  { id: 'demo-run-5', trigger: 'manual', requested_by_email: 'demo.admin@example.com', started_at: '2026-12-03T10:05:00.000Z', finished_at: '2026-12-03T10:11:00.000Z', status: 'ok', note: 'DEMO run' },
  { id: 'demo-run-4', trigger: 'scheduled', requested_by_email: null, started_at: '2026-12-03T06:30:00.000Z', finished_at: '2026-12-03T06:37:00.000Z', status: 'ok', note: 'DEMO run' },
  { id: 'demo-run-3', trigger: 'scheduled', requested_by_email: null, started_at: '2026-12-02T18:30:00.000Z', finished_at: '2026-12-02T18:36:00.000Z', status: 'ok', note: 'DEMO run' },
  { id: 'demo-run-2', trigger: 'manual', requested_by_email: 'demo.admin@example.com', started_at: '2026-11-28T18:30:00.000Z', finished_at: '2026-11-28T18:31:00.000Z', status: 'failed', note: 'DEMO: synthetic failure (Demo Account D1)' },
  { id: 'demo-run-1', trigger: 'scheduled', requested_by_email: null, started_at: '2026-11-28T06:30:00.000Z', finished_at: '2026-11-28T06:35:00.000Z', status: 'ok', note: 'DEMO run' },
]

// Access map: which accounts each demo user may see (mirrors RLS for clients).
const GRANTS: Record<string, string[]> = {
  [CLIENT_A_ID]: [A1, A2],
  'demo-client-b': [B1],
  'demo-client-c': [C1],
}

// ---------- helpers ----------

// FNV-1a 32-bit hash of a string, used to seed the generator.
function hash(seed: string): number {
  let h = 0x811c9dc5
  for (let i = 0; i < seed.length; i++) {
    h ^= seed.charCodeAt(i)
    h = Math.imul(h, 0x01000193)
  }
  return h >>> 0
}

// xorshift32 seeded from a string. Returns values in [0, 1).
function rng(seed: string): () => number {
  let s = hash(seed) | 0
  if (s === 0) s = 1
  return () => {
    s ^= s << 13
    s ^= s >>> 17
    s ^= s << 5
    return (s >>> 0) / 4294967296
  }
}

function addDays(iso: string, delta: number): string {
  const t = Date.parse(`${iso}T00:00:00Z`) + delta * 86400000
  return new Date(t).toISOString().slice(0, 10)
}

function round2(n: number): number {
  return Math.round(n * 100) / 100
}

// ?demo=1 is the super admin; &as=admin and &as=client show the other two logins.
function currentPerson(): Person {
  const as = typeof window !== 'undefined' ? new URLSearchParams(window.location.search).get('as') : null
  return as === 'client' ? PEOPLE[2] : as === 'admin' ? PEOPLE[1] : PEOPLE[0]
}

function isAdminView(): boolean {
  return currentPerson().role === 'super_admin'
}

// An admin sees only the clients assigned to them.
const assigned = (): string[] => currentPerson().assigned_client_ids ?? []

function visibleAccountIds(): string[] {
  if (isAdminView()) return ALL_ACCOUNT_IDS
  if (currentPerson().role === 'admin') return ACCOUNTS.filter((a) => assigned().includes(a.client_id)).map((a) => a.id)
  return GRANTS[currentPerson().user_id] ?? []
}

// Meta result_action each demo account's rows carry, so the demo exercises the same kind logic as live data.
const DEMO_ACTION: Record<string, string> = {
  leads: 'lead',
  messages: 'onsite_conversion.messaging_conversation_started_7d',
  calls: 'click_to_call_native_call_placed',
  results: 'reach',
}

let dailyCache: DailyRow[] | null = null

function allDailyRows(): DailyRow[] {
  if (dailyCache) return dailyCache
  const out: DailyRow[] = []
  for (const acct of ACCOUNTS) {
    const p = PROFILE[acct.id]
    const mixed = acct.id === A1 ? MIXED : []
    for (let c = 0; c < p.campaigns + mixed.length; c++) {
      const other = mixed[c - p.campaigns] // undefined for the account's own kind of campaign
      const campaignId = `${acct.id}-camp-${c + 1}`
      const campaignName = acct.id === A1 && c === 1 ? LONG_NAME : `DEMO · ${other?.[0] ?? CAMPAIGN_NAMES[c]}`
      const weight = other ? 0.4 : CAMPAIGN_WEIGHT[c % CAMPAIGN_WEIGHT.length]
      for (let d = 0; d < DEMO_DAYS; d++) {
        const date = addDays(DEMO_END, d - (DEMO_DAYS - 1))
        const dow = new Date(`${date}T00:00:00Z`).getUTCDay()
        const weekend = dow === 0 || dow === 6 ? 0.85 : 1
        const rand = rng(`${acct.id}|${campaignId}|${date}`)
        const spend = round2(p.baseSpend * weight * weekend * (0.7 + rand() * 0.6))
        const costPerResult = (other?.[2] ?? p.costPerResult) * (0.85 + rand() * 0.3)
        const results = Math.round(spend / costPerResult)
        const impressions = Math.round((spend / p.cpm) * 1000 * (0.9 + rand() * 0.2))
        const clicks = Math.round(impressions * p.ctr * (0.85 + rand() * 0.3))
        out.push({ date, campaign_id: campaignId, campaign_name: campaignName, spend, results, result_action: other?.[1] ?? DEMO_ACTION[acct.result_type] ?? 'lead', clicks, link_clicks: Math.round(clicks * 0.6), impressions })
      }
    }
  }
  dailyCache = out
  return out
}

// ---------- exports used by data.ts ----------

export function readOnlyError(action: string): Error {
  return new Error(`${action} is disabled in DEMO mode (read-only). Use the live portal.`)
}

export function getDemoMe(): Me {
  const p = currentPerson()
  return { id: p.user_id, email: p.email, full_name: p.full_name, role: p.role }
}

export function listClients(): Client[] {
  if (isAdminView()) return CLIENTS.slice()
  if (currentPerson().role === 'admin') return CLIENTS.filter((c) => assigned().includes(c.id))
  return CLIENTS.filter((c) => c.id === currentPerson().client_id)
}

export function listAccounts(): AdAccount[] {
  const visible = new Set(visibleAccountIds())
  return ACCOUNTS.filter((a) => visible.has(a.id)).map((a) => ({ ...a }))
}

export function getDaily(accountId: string, from: string, to: string): DailyRow[] {
  if (!visibleAccountIds().includes(accountId)) return []
  const rows = allDailyRows().filter(
    (r) => r.campaign_id.startsWith(`${accountId}-camp-`) && r.date >= from && r.date <= to,
  )
  return rows
    .slice()
    .sort((a, b) => (a.date === b.date ? a.campaign_id.localeCompare(b.campaign_id) : a.date.localeCompare(b.date)))
    .map((r) => ({ ...r }))
}

export function listSyncRuns(limit: number): SyncRun[] {
  // Sync log is admin-only in the live portal, so clients see nothing here.
  if (!isAdminView()) return []
  return SYNC_RUNS.slice(0, limit).map((r) => ({ ...r }))
}

export function triggerRefresh(): { ok: boolean; message: string; run_id?: string } {
  return { ok: false, message: 'DEMO mode: refresh is disabled. Open the live portal to request a sync.' }
}

export function getRoleSettings(): { max_admins: number; meta_accounts: number; meta_clients: string[] } {
  const ids = listClients().map((c) => c.id)
  return { max_admins: 5, meta_accounts: ids.length, meta_clients: ids }
}

export function listPeople(): Person[] {
  if (!isAdminView()) return []
  return PEOPLE.map((p) => ({ ...p, account_ids: p.account_ids.slice() }))
}


// ---------- Google Ads (synthetic) ----------
const GOOGLE: GAccount[] = [
  { id: '9000000001', name: 'DEMO Google A', currency: 'INR', status: 'ENABLED', client_id: 'demo-client-a', at: SYNC_OK_AT, ok: true },
  { id: '9000000002', name: 'DEMO Google B', currency: 'INR', status: 'ENABLED', client_id: 'demo-client-b', at: SYNC_OK_AT, ok: false },
  { id: '9000000003', name: 'DEMO Google, not linked', currency: 'USD', status: 'ENABLED', client_id: null, at: null, ok: null },
]
const GCAMPS: [string, string, string, number][] = [['DEMO · Search, plywood dealers', 'SEARCH', 'ENABLED', 900], ['DEMO · Performance Max, all products', 'PERFORMANCE_MAX', 'ENABLED', 700], ['DEMO · YouTube, brand film', 'VIDEO', 'PAUSED', 300]]
export function googleAccounts(): GAccount[] {
  return isAdminView() ? GOOGLE : GOOGLE.filter((g) => g.client_id && listClients().some((c) => c.id === g.client_id))
}
export function googleRows(from: string, to: string, id?: string): { rows: GRow[]; kinds: GConv[]; reach: GReach[] } {
  const rows: GRow[] = [], kinds: GConv[] = []
  for (const a of googleAccounts().filter((g) => (!id || g.id === id) && g.at)) GCAMPS.forEach(([name, channel, status, base], c) => {
    for (let d = DEMO_DAYS - 1; d >= 0; d--) {
      const date = addDays(DEMO_END, -d)
      if (date < from || date > to) continue
      const rand = rng(`${a.id}|${c}|${date}`), spend = round2(base * (0.7 + rand() * 0.6)), video = channel === 'VIDEO'
      const impressions = Math.round(spend * (video ? 12 : 3)), conversions = video ? 0 : Math.round(spend / 150) / 2
      rows.push({ customer_id: a.id, date, campaign_id: String(c + 1), campaign_name: name, campaign_status: status, channel_type: channel, spend, impressions, clicks: Math.round(impressions * 0.04), conversions, conversions_value: conversions * 1000, video_views: video ? Math.round(impressions * 0.3) : 0 })
      if (conversions) kinds.push({ action_id: String(c), action_name: 'DEMO', category: c ? 'PHONE_CALL_LEAD' : 'SUBMIT_LEAD_FORM', conversions, conversions_value: conversions * 1000 })
    }
  })
  const days = (Date.parse(to) - Date.parse(from)) / 864e5 + 1
  return { rows, kinds, reach: to === DEMO_END && (days === 7 || days === 30) ? [{ date_start: from, date_stop: to, unique_users: days * 640, frequency: 2.4 }] : [] }
}
