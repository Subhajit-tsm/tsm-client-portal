import type { AdAccount, Client, DailyRow, Me, Person, ResultType, Role, RoleSettings, SyncRun } from './types'
import { supabase, supabaseConfigured } from './supabase'
import * as demo from './demo'

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/
const ACCOUNT_ID = /^act_\d+$/

// Live schema (project cxxjvmazwbuiyluchqte). One client = one Meta ad account.
// Metrics are period-total snapshots per sync run, not daily rows.
const SNAPSHOT_PRESET = 'last_28d'
const MIN_WINDOW_DAYS = 14 // requests shorter than this (e.g. the 7-day run-rate) never get snapshot totals
const MIN_OVERLAP = 0.8 // share of the snapshot window a request must cover to receive it
const CLIENT_INDEX_TTL_MS = 60_000
const DAY_MS = 864e5

// Raw row shapes as PostgREST returns them (no generated DB types yet).
interface ProfileRow {
  id: string
  email: string | null
  full_name: string | null
  role: string
}

interface ClientRow {
  id: string
  name: string
  meta_ad_account_id: string | null
  currency: string | null
}

interface ClientIndex {
  clients: ClientRow[]
  byId: Map<string, ClientRow>
  accountToClient: Map<string, string>
}

interface SnapshotRow {
  client_id: string
  sync_run_id: string | null
  date_preset: string | null
  date_start?: string | null
  date_stop?: string | null
  synced_at: string | null
  currency: string | null
  available_funds: number | string | null
  funds_status: string | null
  ctr_pct: number | string | null
  cost_per_click: number | string | null
  click_to_lead_rate_pct: number | string | null
}

interface RunRow {
  id: string
  client_id: string | null
  synced_at: string | null
  date_start: string | null
  date_stop: string | null
  date_preset: string | null
  status: string | null
  flags: string[] | null
  notes: string | null
}

interface CampaignRow {
  campaign_id: string
  campaign_name: string | null
  spend: number | string | null
  leads: number | string | null
  clicks: number | string | null
  impressions: number | string | null
}

export interface SnapshotInfo {
  preset: string
  date_start: string | null
  date_stop: string | null
  synced_at: string | null
  ctr_pct: number | null
  cost_per_click: number | null
  click_to_lead_rate_pct: number | null
  available_funds: number | null
  funds_status: string | null
}

// ---------- helpers ----------

// Test site (staging build): every number comes from the API sync tables (api_*), never from the MCP agent's tables.
export const apiOnly = import.meta.env.MODE === 'staging' || import.meta.env.VITE_API_ONLY === 'true' // live can switch it on at build time
// api_daily_insights has no client_id column (rows are keyed by Meta ad account id only).
const DAILY_TABLE = apiOnly ? 'api_daily_insights' : 'meta_daily_insights'
const clientScope = (cid: string): Record<string, string> => (apiOnly ? {} : { client_id: cid })

export function isDemo(): boolean {
  // The staging (test server) build always uses real data: no demo fallback, no ?demo=1.
  if (import.meta.env.MODE === 'staging') return false
  if (!supabaseConfigured) return true
  try {
    return new URLSearchParams(window.location.search).get('demo') === '1'
  } catch {
    return false
  }
}

function db() {
  if (!supabase) {
    throw new Error('Supabase is not configured (VITE_SUPABASE_URL / VITE_SUPABASE_ANON_KEY are missing).')
  }
  return supabase
}

function fail(context: string, err: { message: string }): never {
  throw new Error(`${context}: ${err.message}`)
}

function num(v: unknown): number {
  const n = typeof v === 'number' ? v : Number(v ?? 0)
  return Number.isFinite(n) ? n : 0
}

function optNum(v: unknown): number | null {
  if (v === null || v === undefined || v === '') return null
  const n = Number(v)
  return Number.isFinite(n) ? n : null
}

function optStr(v: unknown): string | null {
  return typeof v === 'string' && v !== '' ? v : null
}

function asRole(v: unknown): Role {
  if (v === 'super_admin' || v === 'admin' || v === 'client') return v
  if (v === 'tsm_admin') return 'super_admin' // the role name before migration 0011
  throw new Error(`Unknown role "${String(v)}" on profile. Expected super_admin, admin or client.`)
}

function asStatus(v: unknown): 'active' | 'paused' {
  return v === 'paused' ? 'paused' : 'active'
}

function checkRange(from: string, to: string): void {
  if (!ISO_DATE.test(from) || !ISO_DATE.test(to)) {
    throw new Error(`Dates must be YYYY-MM-DD (got "${from}" to "${to}").`)
  }
  if (from > to) throw new Error(`Start date ${from} is after end date ${to}.`)
}

// Reads the readable message from a supabase-js functions error. For HTTP errors the
// function's JSON body ({ error } or { message }) is more useful than the generic text.
async function functionErrorMessage(error: unknown): Promise<string> {
  const ctx = (error as { context?: unknown } | null)?.context
  if (typeof Response !== 'undefined' && ctx instanceof Response) {
    try {
      const body = (await ctx.clone().json()) as { error?: unknown; message?: unknown }
      if (typeof body.error === 'string') return body.error
      if (typeof body.message === 'string') return body.message
    } catch {
      // Body was not JSON; fall through to the generic message.
    }
  }
  return error instanceof Error ? error.message : 'Request failed'
}

// Meta account id shown in the portal. Clients without one fall back to the client id.
function accountIdFor(c: ClientRow): string {
  return (c.meta_ad_account_id || '').trim() || c.id
}

// Whole-day index of a YYYY-MM-DD string, for counting days between dates.
function dayIndex(iso: string): number {
  const [y, m, d] = iso.split('-').map(Number)
  return Math.round(Date.UTC(y, m - 1, d) / DAY_MS)
}

// A run's outcome for the UI. 'partial' still counts as a usable sync.
function runOk(status: string | null | undefined): boolean | null {
  if (!status) return null
  const s = status.toLowerCase()
  if (s === 'ok' || s === 'success' || s === 'complete' || s === 'partial') return true
  if (s === 'running') return null
  return false
}

function runStatus(status: string | null | undefined): SyncRun['status'] {
  const s = (status ?? '').toLowerCase()
  if (s === 'ok' || s === 'success' || s === 'complete') return 'ok'
  if (s === 'failed' || s === 'error') return 'failed'
  return 'running'
}

// Snapshot window of a sync run: the run's own dates, falling back to the account row's dates.
// The agent may leave the dates empty; then derive them from the preset, ending the day before sync
// (Meta's last_Nd presets exclude today). Sync date is taken in IST, the accounts' timezone.
const PRESET_DAYS: Record<string, number> = { last_7d: 7, last_14d: 14, last_28d: 28, last_30d: 30, last_90d: 90 }
function windowOf(run: RunRow | null, row: SnapshotRow): { start: string | null; stop: string | null } {
  const start = optStr(run?.date_start) ?? optStr(row.date_start) ?? null
  const stop = optStr(run?.date_stop) ?? optStr(row.date_stop) ?? null
  if (start && stop) return { start, stop }
  const preset = optStr((row as { date_preset?: string | null }).date_preset) ?? ''
  const synced = optStr((row as { synced_at?: string | null }).synced_at) ?? optStr((run as { synced_at?: string | null } | null)?.synced_at)
  const days = PRESET_DAYS[preset]
  if (!days || !synced) return { start, stop }
  const ist = new Date(new Date(synced).getTime() + 330 * 60_000)
  const end = new Date(Date.UTC(ist.getUTCFullYear(), ist.getUTCMonth(), ist.getUTCDate() - 1))
  const begin = new Date(end.getTime() - (days - 1) * 86_400_000)
  const iso = (d: Date) => d.toISOString().slice(0, 10)
  return { start: iso(begin), stop: iso(end) }
}

// True when [from, to] is a period the snapshot can stand in for: long enough, and covering
// most of the snapshot window. The previous period and the 7-day run-rate window both fail this.
function requestMatchesSnapshot(from: string, to: string, start: string | null, stop: string | null): boolean {
  const reqDays = dayIndex(to) - dayIndex(from) + 1
  if (reqDays < MIN_WINDOW_DAYS) return false
  if (!start || !stop) return false
  const spanDays = dayIndex(stop) - dayIndex(start) + 1
  const overlapStart = Math.max(dayIndex(from), dayIndex(start))
  const overlapEnd = Math.min(dayIndex(to), dayIndex(stop))
  const overlapDays = overlapEnd - overlapStart + 1
  if (spanDays <= 0 || overlapDays <= 0) return false
  // Both directions: the snapshot covers most of the request (so Lifetime or long custom ranges never get
  // 28-day totals), and the request covers most of the snapshot window.
  return overlapDays / reqDays >= MIN_OVERLAP && overlapDays / spanDays >= MIN_OVERLAP
}

// ---------- client groups (display only) ----------
// A group ties several ad accounts to one client company. "All accounts" sums the members' rows on
// screen only; nothing is copied or stored. Groups come from the live tables client_groups and
// clients.group_id (migration 0009). 
const GROUP_PREFIX = 'group:'
const groupMembers = new Map<string, string[]>() // group id -> member portal account ids
const groupNames = new Map<string, string>()
let knownGroups = new Map<string, string>() // every group, even with fewer than 2 visible members
export const listKnownGroups = (): { id: string; name: string }[] => [...knownGroups].map(([id, name]) => ({ id, name }))
const isGroupAcct = (id: string): boolean => id.startsWith(GROUP_PREFIX)
function membersOf(accountId: string): string[] {
  const m = groupMembers.get(accountId.slice(GROUP_PREFIX.length))
  if (!m) throw new Error(`Unknown group "${accountId}".`)
  return m
}

// client id -> group id, from the database; empty when the tables are missing or have no groups.
async function dbGroups(): Promise<{ byClient: Map<string, string>; names: Map<string, string> }> {
  const byClient = new Map<string, string>()
  const names = new Map<string, string>()
  try {
    const [g, c] = await Promise.all([
      db().from('client_groups').select('id,name'),
      db().from('clients').select('id,group_id').not('group_id', 'is', null),
    ])
    if (g.error || c.error) return { byClient, names }
    for (const r of (g.data ?? []) as { id: string; name: string }[]) names.set(r.id, r.name)
    for (const r of (c.data ?? []) as { id: string; group_id: string }[]) if (names.has(r.group_id)) byClient.set(r.id, r.group_id)
  } catch {
    // Table absent: fall back below.
  }
  return { byClient, names }
}

// ---------- client index (cached) ----------

let indexCache: { at: number; idx: ClientIndex } | null = null

async function clientIndex(force = false): Promise<ClientIndex> {
  if (!force && indexCache && Date.now() - indexCache.at < CLIENT_INDEX_TTL_MS) return indexCache.idx
  const { data, error } = await db()
    .from('clients')
    .select('id,name,meta_ad_account_id,currency')
    .eq('portal_enabled', true) // allow-list: only accounts TSM switched on
    .order('name', { ascending: true })
  if (error) fail('Could not load clients', error)
  const clients = (data ?? []) as ClientRow[]
  const byId = new Map(clients.map((c) => [c.id, c]))
  const accountToClient = new Map<string, string>()
  for (const c of clients) accountToClient.set(accountIdFor(c), c.id)
  const idx: ClientIndex = { clients, byId, accountToClient }
  indexCache = { at: Date.now(), idx }
  return idx
}

// Maps a portal account id (Meta act_ id, or the client id as fallback) to its client id.
async function resolveClientId(accountId: string): Promise<string> {
  const find = (idx: ClientIndex) => idx.accountToClient.get(accountId) ?? (idx.byId.has(accountId) ? accountId : undefined)
  let cid = find(await clientIndex())
  if (!cid) cid = find(await clientIndex(true))
  if (!cid) throw new Error(`Unknown ad account "${accountId}".`)
  return cid
}

// Daily rows carry both client_id and meta_ad_account_id (migration 0007; a foreign key keeps the pair
// consistent with clients). Every daily read filters on BOTH, so a row can only ever show under the
// client whose Meta ad account it came from. A client with no account id can have no daily rows.
const NO_ACCOUNT = '__none__'
async function accountOf(cid: string): Promise<string> {
  const acct = ((await clientIndex()).byId.get(cid)?.meta_ad_account_id || '').trim()
  return acct || NO_ACCOUNT
}

// The latest snapshot row for a client (last_28d preferred) plus its sync run.
async function fetchSnapshot(clientId: string): Promise<{ row: SnapshotRow; run: RunRow | null } | null> {
  const sb = db()
  const { data, error } = await sb.from('v_latest_account').select('*').eq('client_id', clientId).limit(20)
  if (error) fail('Could not load the account snapshot', error)
  const rows = (data ?? []) as SnapshotRow[]
  const row = rows.find((r) => r.date_preset === SNAPSHOT_PRESET) ?? rows[0]
  if (!row) return null
  let run: RunRow | null = null
  if (row.sync_run_id) {
    const { data: runData, error: runErr } = await sb
      .from('sync_runs')
      .select('id,client_id,synced_at,date_start,date_stop,date_preset,status,flags,notes')
      .eq('id', row.sync_run_id)
      .maybeSingle()
    if (runErr) fail('Could not load the sync run', runErr)
    run = (runData ?? null) as RunRow | null
  }
  return { row, run }
}

// ---------- daily campaign rows (public.meta_daily_insights) ----------
// One row per campaign per day, written by the agent backfill. A client with no rows there
// keeps the snapshot behaviour above. The per-client check is cached so it costs one head
// query per client per window; a false result is re-checked after DAILY_RECHECK_MS so a
// finished backfill shows up without a page reload.
const DAILY_PAGE = 1000
const DAILY_RECHECK_MS = 5 * 60_000
const dailyFlag = new Map<string, { at: number; has: boolean }>()
const dailyFlagInflight = new Map<string, Promise<boolean>>()

// First/last day and result types of every account in one call (migration 0024). Null when the function is not there yet:
// callers then ask per account, as before.
interface AcctSummary { first: string; last: string; actions: string[] }
let summary: { at: number; p: Promise<Map<string, AcctSummary> | null> } | null = null
function dailySummary(): Promise<Map<string, AcctSummary> | null> {
  if (!apiOnly) return Promise.resolve(null)
  if (!summary || Date.now() - summary.at > 2 * 60_000) {
    summary = { at: Date.now(), p: (async () => {
      const { data, error } = await db().rpc('portal_daily_summary').limit(5000)
      if (error) return null
      return new Map(((data ?? []) as { meta_ad_account_id: string; first_date: string; last_date: string; actions: string[] }[])
        .map((r) => [r.meta_ad_account_id, { first: r.first_date, last: r.last_date, actions: r.actions }]))
    })() }
  }
  return summary.p
}

async function clientHasDaily(cid: string): Promise<boolean> {
  const all = await dailySummary()
  if (all) return all.has(await accountOf(cid))
  const hit = dailyFlag.get(cid)
  if (hit && (hit.has || Date.now() - hit.at < DAILY_RECHECK_MS)) return hit.has
  const running = dailyFlagInflight.get(cid)
  if (running) return running
  const p = (async () => {
    const acct = await accountOf(cid)
    const { count, error } = await db()
      .from(DAILY_TABLE)
      .select(apiOnly ? 'meta_ad_account_id' : 'client_id', { count: 'exact', head: true })
      .match(clientScope(cid))
      .eq('meta_ad_account_id', acct)
    if (error) throw new Error(`Could not check daily data: ${error.message}`)
    const has = (count ?? 0) > 0
    dailyFlag.set(cid, { at: Date.now(), has })
    return has
  })().finally(() => dailyFlagInflight.delete(cid))
  dailyFlagInflight.set(cid, p)
  return p
}

// 'has' / 'none' from the table. 'error' means the check failed, so the caller must not treat the
// account as snapshot-only: it keeps its previous state and shows an error.
export type DailyState = 'has' | 'none' | 'error'
export async function hasDailyData(accountId: string): Promise<DailyState> {
  if (isDemo()) return 'none'
  if (isGroupAcct(accountId)) {
    const all = await Promise.all(membersOf(accountId).map(hasDailyData))
    return all.includes('error') ? 'error' : all.includes('has') ? 'has' : 'none'
  }
  try {
    return (await clientHasDaily(await resolveClientId(accountId))) ? 'has' : 'none'
  } catch (err) {
    console.warn('Daily data check failed:', err)
    return 'error'
  }
}

// First and last date with daily rows for the account. Both null when there are none.
export async function getDataBounds(accountId: string): Promise<{ first: string | null; last: string | null }> {
  if (isDemo()) return { first: null, last: null }
  if (isGroupAcct(accountId)) {
    const b = await Promise.all(membersOf(accountId).map(getDataBounds))
    const firsts = b.map((x) => x.first).filter((x): x is string => !!x).sort()
    const lasts = b.map((x) => x.last).filter((x): x is string => !!x).sort()
    return { first: firsts[0] ?? null, last: lasts[lasts.length - 1] ?? null }
  }
  const cid = await resolveClientId(accountId)
  const acct = await accountOf(cid)
  const all = await dailySummary()
  if (all) return { first: all.get(acct)?.first ?? null, last: all.get(acct)?.last ?? null }
  const edge = (ascending: boolean) =>
    db().from(DAILY_TABLE).select('date').match(clientScope(cid)).eq('meta_ad_account_id', acct)
      .order('date', { ascending }).limit(1).maybeSingle()
  const [lo, hi] = await Promise.all([edge(true), edge(false)])
  if (lo.error) fail('Could not read the first data date', lo.error)
  if (hi.error) fail('Could not read the last data date', hi.error)
  return {
    first: optStr((lo.data as { date?: unknown } | null)?.date),
    last: optStr((hi.data as { date?: unknown } | null)?.date),
  }
}

// Every daily row of the client in [from, to], paged 1000 at a time. Ordered by (date, campaign_id),
// which is the table's primary key, so pages never overlap or skip rows.
async function fetchDailyRows(cid: string, from: string, to: string): Promise<DailyRow[]> {
  const out: DailyRow[] = []
  const acct = await accountOf(cid)
  // Advance by the rows actually returned, not the requested page size: if the API caps a page below
  // DAILY_PAGE, a fixed step would skip rows. Stops on the first empty page.
  for (let offset = 0; ; ) {
    const { data, error } = await db()
      .from(DAILY_TABLE)
      .select('date,campaign_id,campaign_name,campaign_status,spend,leads,clicks,impressions,result_action')
      .match(clientScope(cid))
      .eq('meta_ad_account_id', acct)
      .gte('date', from)
      .lte('date', to)
      .order('date', { ascending: true })
      .order('campaign_id', { ascending: true })
      .range(offset, offset + DAILY_PAGE - 1)
    if (error) fail('Could not load daily campaign data', error)
    const rows = (data ?? []) as (CampaignRow & { date: string; leads: number | string | null; result_action?: string | null; campaign_status?: string | null })[]
    if (rows.length === 0) break
    offset += rows.length
    for (const r of rows) {
      out.push({
        date: String(r.date),
        campaign_id: String(r.campaign_id),
        campaign_name: r.campaign_name ?? '',
        spend: num(r.spend),
        results: num(r.leads),
        result_action: r.result_action ?? null,
        clicks: num(r.clicks),
        impressions: num(r.impressions),
        campaign_status: r.campaign_status ?? null,
      })
    }
  }
  return out
}

// Staff home on the test site: every account's rows for a range in one set of pages, not one request per account.
export async function getDailyAll(from: string, to: string): Promise<Map<string, DailyRow[]>> {
  const page = async (off: number, count: boolean) => {
    const res = await db().from(DAILY_TABLE)
      .select('meta_ad_account_id,date,campaign_id,campaign_name,campaign_status,spend,leads,clicks,impressions,result_action', count ? { count: 'exact' } : {})
      .gte('date', from).lte('date', to)
      .order('meta_ad_account_id').order('date').order('campaign_id').range(off, off + DAILY_PAGE - 1)
    if (res.error) fail('Could not load daily campaign data', res.error)
    return res
  }
  const first = await page(0, true)
  const step = first.data?.length ?? 0 // the server may cap a page below DAILY_PAGE
  const offs: number[] = []
  if (step) for (let o = step; o < (first.count ?? 0); o += step) offs.push(o)
  const rows = [first, ...await Promise.all(offs.map((o) => page(o, false)))].flatMap((r) => (r.data ?? []) as Record<string, any>[])
  if (rows.length < (first.count ?? 0)) throw new Error('Some daily rows did not load. Try again.')
  const out = new Map<string, DailyRow[]>()
  for (const r of rows) {
    const id = String(r.meta_ad_account_id)
    if (!out.has(id)) out.set(id, [])
    out.get(id)!.push({
      date: String(r.date), campaign_id: String(r.campaign_id), campaign_name: r.campaign_name ?? '', spend: num(r.spend), results: num(r.leads),
      result_action: r.result_action ?? null, clicks: num(r.clicks), impressions: num(r.impressions), campaign_status: r.campaign_status ?? null,
    })
  }
  return out
}

// Current Meta status of every campaign the agent has checked (table campaign_status, prompt v17).
// Empty until the agent has run with v17; the portal then falls back to the status stored on daily rows.
export async function getCampaignStatuses(accountId: string): Promise<Map<string, string>> {
  const out = new Map<string, string>()
  if (isDemo()) return out
  if (isGroupAcct(accountId)) {
    for (const m of await Promise.all(membersOf(accountId).map(getCampaignStatuses))) m.forEach((v, k) => out.set(k, v))
    return out
  }
  const cid = await resolveClientId(accountId)
  const acct = await accountOf(cid)
  for (let offset = 0; ; ) {
    const { data, error } = await db()
      .from('campaign_status')
      .select('campaign_id,status')
      .eq('client_id', cid)
      .eq('meta_ad_account_id', acct)
      .order('campaign_id', { ascending: true })
      .range(offset, offset + DAILY_PAGE - 1)
    if (error) throw new Error(`Could not load campaign status: ${error.message}`)
    const rows = (data ?? []) as { campaign_id: string; status: string | null }[]
    if (rows.length === 0) break
    offset += rows.length
    for (const r of rows) out.set(String(r.campaign_id), (r.status || 'UNKNOWN').toUpperCase())
  }
  return out
}

// Campaign objectives from campaign_status.objective. That column may not exist yet: any error gives an empty map
// (and is remembered, so the query is not repeated), and the portal shows '-'.
let objectiveColumnMissing = false
export async function getCampaignObjectives(accountId: string): Promise<Map<string, string>> {
  const out = new Map<string, string>()
  if (isDemo() || objectiveColumnMissing) return out
  if (isGroupAcct(accountId)) {
    for (const m of await Promise.all(membersOf(accountId).map(getCampaignObjectives))) m.forEach((v, k) => out.set(k, v))
    return out
  }
  try {
    const cid = await resolveClientId(accountId)
    const acct = await accountOf(cid)
    for (let offset = 0; ; ) {
      const { data, error } = await db()
        .from('campaign_status')
        .select('campaign_id,objective')
        .eq('client_id', cid)
        .eq('meta_ad_account_id', acct)
        .order('campaign_id', { ascending: true })
        .range(offset, offset + DAILY_PAGE - 1)
      if (error) { objectiveColumnMissing = true; return new Map() }
      const rows = (data ?? []) as { campaign_id: string; objective: string | null }[]
      if (rows.length === 0) break
      offset += rows.length
      for (const r of rows) if (r.objective) out.set(String(r.campaign_id), String(r.objective))
    }
  } catch { /* no objective data: show '-' */ }
  return out
}

// Campaigns that had a daily row in the 7 days up to `lastDay`, with the status Meta reported when that
// row was last written. A campaign missing here has had no spend this week, so its stored status is old.
export async function getRecentCampaignStatus(accountId: string, lastDay: string): Promise<Map<string, string>> {
  const out = new Map<string, string>()
  if (isDemo() || !lastDay) return out
  if (isGroupAcct(accountId)) {
    for (const m of await Promise.all(membersOf(accountId).map((id) => getRecentCampaignStatus(id, lastDay)))) m.forEach((v, k) => out.set(k, v))
    return out
  }
  const cid = await resolveClientId(accountId)
  const acct = await accountOf(cid)
  const d = new Date(lastDay + 'T00:00:00Z')
  d.setUTCDate(d.getUTCDate() - 6)
  const from = d.toISOString().slice(0, 10)
  const seen = new Map<string, string>() // campaign id -> synced_at of the row whose status we kept
  for (let offset = 0; ; ) {
    const { data, error } = await db()
      .from(DAILY_TABLE)
      .select('campaign_id,campaign_status,synced_at')
      .match(clientScope(cid))
      .eq('meta_ad_account_id', acct)
      .gte('date', from)
      .lte('date', lastDay)
      .order('date', { ascending: true })
      .order('campaign_id', { ascending: true })
      .range(offset, offset + DAILY_PAGE - 1)
    if (error) fail('Could not load campaign status', error)
    const rows = (data ?? []) as { campaign_id: string; campaign_status: string | null; synced_at: string }[]
    if (rows.length === 0) break
    offset += rows.length
    for (const r of rows) {
      const id = String(r.campaign_id)
      if (!seen.has(id) || r.synced_at >= (seen.get(id) as string)) {
        seen.set(id, r.synced_at)
        out.set(id, (r.campaign_status || 'UNKNOWN').toUpperCase())
      }
    }
  }
  return out
}

// ---------- auth ----------

// Thrown when the user signed in but has no profile row, so the portal has no access for them.
export class NoProfileError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'NoProfileError'
  }
}

export async function getMe(): Promise<Me | null> {
  if (isDemo()) return demo.getDemoMe()
  const sb = db()

  const { data: sessionData, error: sessionErr } = await sb.auth.getSession()
  if (sessionErr) fail('Could not read your session', sessionErr)
  const user = sessionData.session?.user
  if (!user) return null

  const { data, error } = await sb
    .from('profiles')
    .select('id,email,full_name,role')
    .eq('id', user.id)
    .maybeSingle()
  if (error) fail('Could not load your profile', error)
  if (!data) {
    throw new NoProfileError(`No portal access for ${user.email ?? 'this account'}. Ask TSM to send you an invite.`)
  }

  const row = data as ProfileRow
  return {
    id: row.id,
    email: row.email ?? user.email ?? '',
    full_name: row.full_name ?? '',
    role: asRole(row.role),
    must_change_password: (user.user_metadata as { must_change_password?: unknown } | null)?.must_change_password === true,
  }
}

// First sign-in after an admin created the login: choose a new password and clear the flag.
export async function setNewPassword(password: string): Promise<void> {
  if (isDemo()) throw demo.readOnlyError('Changing the password')
  const { error } = await db().auth.updateUser({ password, data: { must_change_password: false } })
  if (error) fail('Could not set the new password', error)
  void db().functions.invoke('clear-password', { body: {} }).catch(() => {}) // drop the stored first password (best effort)
}

export async function signInWithPassword(email: string, password: string): Promise<void> {
  if (isDemo()) throw demo.readOnlyError('Sign-in')
  const { error } = await db().auth.signInWithPassword({ email: email.trim(), password })
  if (error) fail('Sign-in failed', error)
}

export async function signInWithGoogle(): Promise<void> {
  if (isDemo()) throw demo.readOnlyError('Google sign-in')
  const { error } = await db().auth.signInWithOAuth({
    provider: 'google',
    options: { redirectTo: window.location.origin },
  })
  if (error) fail('Google sign-in failed', error)
}

export async function signOut(): Promise<void> {
  if (isDemo()) return
  // This browser only. The default signs the person out everywhere, which left other open windows half signed in.
  const { error } = await db().auth.signOut({ scope: 'local' })
  if (error) fail('Sign-out failed', error)
}

// Calls an Edge Function. A 401 means the sign-in ended elsewhere: renew it and retry once, else sign out here with a clear message.
let signOutReason = ''
export const takeSignOutReason = (): string => { const r = signOutReason; signOutReason = ''; return r }
async function callFunction<T>(name: string, options: { body: Record<string, unknown> }) {
  const run = () => db().functions.invoke<T>(name, options)
  const res = await run()
  if ((res.error as { context?: { status?: number } } | null)?.context?.status !== 401) return res
  const { error } = await db().auth.refreshSession()
  if (!error) return run()
  if (!error.status || error.status >= 500) return res // the sign-in server could not be reached: keep the session
  signOutReason = 'Your sign-in ended. Sign in again, then repeat the last step.'
  await db().auth.signOut({ scope: 'local' })
  throw new Error(signOutReason)
}

export async function sendPasswordReset(email: string): Promise<void> {
  if (isDemo()) throw demo.readOnlyError('Password reset')
  const { error } = await db().auth.resetPasswordForEmail(email.trim(), {
    redirectTo: window.location.origin,
  })
  if (error) fail('Could not send the reset email', error)
}

export function onAuthChange(cb: (me: Me | null) => void): void {
  if (isDemo()) {
    cb(demo.getDemoMe())
    return
  }
  db().auth.onAuthStateChange(() => {
    // Defer: calling Supabase from inside the auth callback can deadlock.
    setTimeout(() => {
      getMe().then(cb, (err: unknown) => {
        console.error(err)
        cb(null)
      })
    }, 0)
  })
}

// ---------- reads ----------

export async function listClients(): Promise<Client[]> {
  if (isDemo()) return demo.listClients()
  const { data, error } = await db()
    .from('clients')
    .select('id,name')
    .eq('portal_enabled', true)
    .order('name', { ascending: true })
  if (error) fail('Could not load clients', error)
  return ((data ?? []) as { id: string; name: string }[]).map((c) => ({
    id: c.id,
    name: c.name,
    industry: null,
    status: 'active' as const,
  }))
}

// ---------- result kinds ----------
// The 'leads' column holds Meta "Results", counted from whatever action the campaign optimised for,
// recorded per row in result_action. Only some kinds are outcomes (leads, sales, conversations...).
// Reach, profile visits, link clicks and video views are not outcomes: they are shown on their own
// and never added into the headline total.
export type ResultKey = 'lead' | 'registration' | 'purchase' | 'custom' | 'conversation' | 'call' | 'profile_visit' | 'reach' | 'link_click' | 'video_view' | 'engagement' | 'page_view' | 'result'
export interface ResultKind {
  key: ResultKey
  label: string // singular, e.g. 'Registration'
  plural: string // lower case, e.g. 'registrations'
  isOutcome: boolean
  nonAdditive: boolean // reach: adding days over-counts the same people
}
const RESULT_KINDS: Record<ResultKey, ResultKind> = {
  lead: { key: 'lead', label: 'Lead', plural: 'leads', isOutcome: true, nonAdditive: false },
  registration: { key: 'registration', label: 'Registration', plural: 'registrations', isOutcome: true, nonAdditive: false },
  purchase: { key: 'purchase', label: 'Purchase', plural: 'purchases', isOutcome: true, nonAdditive: false },
  custom: { key: 'custom', label: 'Custom conversion', plural: 'custom conversions', isOutcome: true, nonAdditive: false },
  conversation: { key: 'conversation', label: 'Conversation', plural: 'conversations', isOutcome: true, nonAdditive: false },
  call: { key: 'call', label: 'Call', plural: 'calls', isOutcome: true, nonAdditive: false },
  profile_visit: { key: 'profile_visit', label: 'Profile visit', plural: 'profile visits', isOutcome: false, nonAdditive: false },
  reach: { key: 'reach', label: 'Reach', plural: 'people reached', isOutcome: false, nonAdditive: true },
  link_click: { key: 'link_click', label: 'Link click', plural: 'link clicks', isOutcome: false, nonAdditive: false },
  video_view: { key: 'video_view', label: 'Video view', plural: 'video views', isOutcome: false, nonAdditive: false },
  engagement: { key: 'engagement', label: 'Engagement', plural: 'engagements', isOutcome: false, nonAdditive: false },
  page_view: { key: 'page_view', label: 'Page view', plural: 'page views', isOutcome: false, nonAdditive: false },
  result: { key: 'result', label: 'Result', plural: 'results', isOutcome: false, nonAdditive: false },
}

// Maps a Meta result_action to its kind. Null, 'mixed' and anything unknown fall to the generic 'result'.
export function resultKind(action: string | null | undefined): ResultKind {
  const a = String(action ?? '').trim().toLowerCase()
  if (a === 'reach' || a === 'estimated_ad_recallers') return RESULT_KINDS.reach
  if (a === 'total_profile_visits' || a === 'profile_visit_view') return RESULT_KINDS.profile_visit
  if (a === 'link_click') return RESULT_KINDS.link_click
  if (a.startsWith('video_view') || a.startsWith('video_thruplay') || a.startsWith('video_p')) return RESULT_KINDS.video_view
  if (a === 'post_engagement' || a === 'post_interaction_gross' || a === 'like' || a === 'page_engagement') return RESULT_KINDS.engagement
  if (a === 'omni_landing_page_view' || a === 'landing_page_view' || a === 'page_visit_view') return RESULT_KINDS.page_view
  if (a.includes('messaging')) return RESULT_KINDS.conversation
  if (a.includes('call')) return RESULT_KINDS.call
  if (a.startsWith('offsite_conversion.custom.')) return RESULT_KINDS.custom
  if (a.includes('registration')) return RESULT_KINDS.registration
  if (a.includes('purchase')) return RESULT_KINDS.purchase
  if (a.includes('lead')) return RESULT_KINDS.lead
  return RESULT_KINDS.result
}

// ---------- result type per account ----------
// The 'leads' column holds Meta "Results", so its label follows the result_action the rows were synced
// with. Per account: the most recent row that carries a result_action decides the type (no lookback cap,
// so an account whose data stopped keeps its real type). No classified row at all -> neutral 'results'.
function resultTypeOf(action: string): ResultType {
  const a = action.toLowerCase()
  if (a.includes('lead') || a.includes('registration')) return 'leads'
  if (a.includes('messaging')) return 'messages'
  if (a.includes('call')) return 'calls'
  return 'results'
}

// Label = the result type of the account's most recent 28 days with classified rows (no fixed
// lookback, so an account whose data stopped keeps its real type). If those days mix outcome types
// (e.g. leads and conversations), the label stays the neutral 'results' rather than naming one of them.
const RESULT_TYPE_WINDOW_DAYS = 28
async function clientResultType(cid: string): Promise<ResultType> {
  const sb = db()
  const acct = await accountOf(cid)
  const all = await dailySummary()
  if (all) {
    const k = new Set((all.get(acct)?.actions ?? []).map(resultTypeOf).filter((x) => x !== 'results'))
    return k.size === 1 ? [...k][0] : 'results'
  }
  const { data: last, error: lastErr } = await sb
    .from(DAILY_TABLE)
    .select('date')
    .match(clientScope(cid))
    .eq('meta_ad_account_id', acct)
    .not('result_action', 'is', null)
    .order('date', { ascending: false })
    .limit(1)
  if (lastErr) fail('Could not read result types', lastErr)
  const lastDate = ((last ?? []) as { date: string }[])[0]?.date
  if (!lastDate) return 'results'
  const from = new Date(Date.parse(`${lastDate}T00:00:00Z`) - (RESULT_TYPE_WINDOW_DAYS - 1) * 86_400_000)
    .toISOString().slice(0, 10)
  const { data, error } = await sb
    .from(DAILY_TABLE)
    .select('result_action')
    .match(clientScope(cid))
    .eq('meta_ad_account_id', acct)
    .not('result_action', 'is', null)
    .gte('date', from)
    .lte('date', lastDate)
    .limit(DAILY_PAGE)
  if (error) fail('Could not read result types', error)
  const kinds = new Set(
    ((data ?? []) as { result_action: string }[]).map((r) => resultTypeOf(r.result_action)).filter((k) => k !== 'results'),
  )
  return kinds.size === 1 ? [...kinds][0] : 'results'
}

let snapClients: Set<string> | null = null // clients that have an agent snapshot, known after listAccounts
const acctNames = new Map<string, string>() // portal account id -> client name, for the combined view
// "Available balance (₹1,234.00)" -> 1234. Anything else (card, postpaid) -> null, never a guess.
export function parseFunds(text: string | null | undefined): number | null {
  const m = /available balance[^\d-]*([\d,]+(?:\.\d+)?)/i.exec(text ?? '')
  return m ? Number(m[1].replace(/,/g, '')) : null
}

export async function listAccounts(): Promise<AdAccount[]> {
  if (isDemo()) return demo.listAccounts()
  const sb = db()
  summary = null // a new sign-in must not reuse the last person's list
  const idx = await clientIndex(true)
  const [types, { data, error }, latestRun, dbg, fundsRes] = await Promise.all([
    Promise.all(idx.clients.map(async (c) => [c.id, await clientResultType(c.id)] as const)),
    sb.from('v_latest_account').select('*').limit(5000),
    latestRunByClient(),
    dbGroups(),
    apiOnly ? sb.rpc('account_funds').limit(5000) : null,
  ])
  const typeByClient = new Map<string, ResultType>(types)
  if (error) fail('Could not load ad accounts', error)
  const snapByClient = new Map<string, SnapshotRow>()
  for (const r of (data ?? []) as SnapshotRow[]) {
    const cur = snapByClient.get(r.client_id)
    if (!cur || (r.date_preset === SNAPSHOT_PRESET && cur.date_preset !== SNAPSHOT_PRESET)) {
      snapByClient.set(r.client_id, r)
    }
  }

  snapClients = new Set(snapByClient.keys())

  const groupOf = new Map<string, string>(dbg.byClient)
  const gnames = new Map<string, string>(dbg.names)
  knownGroups = gnames

  const list = idx.clients
    .map((c): AdAccount => {
      const snap = snapByClient.get(c.id)
      const run = latestRun.get(c.id)
      return {
        id: accountIdFor(c),
        name: c.name,
        client_id: c.id,
        client_name: c.name,
        industry: null,
        result_type: typeByClient.get(c.id) ?? 'results',
        currency: snap?.currency || c.currency || 'INR',
        status: 'active',
        balance: optNum(snap?.available_funds),
        last_sync_at: snap?.synced_at ?? null,
        last_sync_ok: runOk(run?.status),
        group_id: groupOf.get(c.id) ?? null,
      }
    })
    .sort((a, b) => a.name.localeCompare(b.name))

  // Prepaid balance as Meta words it (migration 0023). Card and postpaid accounts have none.
  if (fundsRes?.data) {
    const funds = new Map((fundsRes.data as { meta_ad_account_id: string; funding_text: string }[]).map((x) => [x.meta_ad_account_id, parseFunds(x.funding_text)]))
    for (const a of list) a.balance = funds.get(a.id) ?? a.balance
  }

  groupMembers.clear()
  groupNames.clear()
  for (const a of list) {
    if (!a.group_id) continue
    groupMembers.set(a.group_id, [...(groupMembers.get(a.group_id) ?? []), a.id])
    groupNames.set(a.group_id, gnames.get(a.group_id) ?? 'Group')
  }
  acctNames.clear()
  for (const a of list) acctNames.set(a.id, a.client_name)
  registerMine(list)
  return list
}

// One "All accounts" pseudo-account per group that has 2+ visible members. Display only.
// A client login with several clients gets one combined "All accounts" view of everything it can see.
// Only accounts in the most common currency are added together; the label says so when others exist.
let mineMode = false
export const setMineMode = (on: boolean) => { mineMode = on }
function registerMine(list: AdAccount[]) {
  if (!mineMode || new Set(list.map((a) => a.client_id)).size < 2) return
  const cnt = new Map<string, number>()
  for (const a of list) cnt.set(a.currency, (cnt.get(a.currency) ?? 0) + 1)
  const cur = [...cnt.entries()].sort((x, y) => y[1] - x[1])[0][0]
  const same = list.filter((a) => a.currency === cur)
  if (same.length < 2) return
  groupMembers.set('mine', same.map((a) => a.id))
  groupNames.set('mine', cnt.size > 1 ? `${cur} accounts only, other currencies are not added` : 'all your accounts')
}

export function listGroupAccounts(accounts: AdAccount[]): AdAccount[] {
  const out: AdAccount[] = []
  for (const [gid, ids] of groupMembers) {
    const members = ids.map((id) => accounts.find((a) => a.id === id)).filter((a): a is AdAccount => !!a)
    if (members.length < 2) continue
    const kinds = new Set(members.map((m) => m.result_type))
    const syncs = members.map((m) => m.last_sync_at).filter((x): x is string => !!x).sort()
    out.push({
      id: GROUP_PREFIX + gid,
      name: 'All accounts',
      client_id: members[0].client_id,
      client_name: groupNames.get(gid) ?? 'Group',
      industry: null,
      result_type: kinds.size === 1 ? members[0].result_type : 'results',
      currency: members.every((m) => m.currency === members[0].currency) ? members[0].currency : 'INR',
      status: 'active',
      // Only when every account is prepaid in one currency: a partial sum would look like the full balance.
      balance: members.every((m) => m.balance != null && m.currency === members[0].currency) ? members.reduce((s, m) => s + (m.balance ?? 0), 0) : null,
      last_sync_at: syncs[0] ?? null,
      last_sync_ok: members.every((m) => m.last_sync_ok === true) ? true : members.some((m) => m.last_sync_ok === false) ? false : null,
      group_id: gid,
      is_group: true,
    })
  }
  return out
}

// Latest sync run per client, from the newest runs first.
// Paged 1000 at a time like fetchDailyRows, so an old last run is never cut off by the server row cap.
const RUN_PAGE = 1000
async function latestRunByClient(): Promise<Map<string, RunRow>> {
  const out = new Map<string, RunRow>()
  for (let offset = 0; ; ) {
    const { data, error } = await db()
      .from('sync_runs')
      .select('id,client_id,synced_at,date_start,date_stop,date_preset,status,flags,notes')
      .order('synced_at', { ascending: false })
      .order('id', { ascending: true })
      .range(offset, offset + RUN_PAGE - 1)
    if (error) fail('Could not load sync runs', error)
    const rows = (data ?? []) as RunRow[]
    if (rows.length === 0) break
    offset += rows.length
    for (const r of rows) {
      // A sync still in progress says nothing about health yet: use the last FINISHED run.
      if ((r.status ?? '').toLowerCase() === 'running') continue
      if (r.client_id && !out.has(r.client_id)) out.set(r.client_id, r)
    }
  }
  return out
}

// Period totals for the account's latest snapshot. Null when nothing has synced yet.
export async function getSnapshotInfo(accountId: string): Promise<SnapshotInfo | null> {
  if (isDemo() || isGroupAcct(accountId)) return null
  const cid = await resolveClientId(accountId)
  const snap = await fetchSnapshot(cid)
  if (!snap) return null
  const { row, run } = snap
  const w = windowOf(run, row)
  return {
    preset: row.date_preset ?? SNAPSHOT_PRESET,
    date_start: w.start,
    date_stop: w.stop,
    synced_at: row.synced_at ?? run?.synced_at ?? null,
    ctr_pct: optNum(row.ctr_pct),
    cost_per_click: optNum(row.cost_per_click),
    click_to_lead_rate_pct: optNum(row.click_to_lead_rate_pct),
    available_funds: optNum(row.available_funds),
    funds_status: optStr(row.funds_status),
  }
}

export async function getDaily(accountId: string, from: string, to: string): Promise<DailyRow[]> {
  checkRange(from, to)
  if (!isDemo() && isGroupAcct(accountId)) {
    return (await Promise.all(membersOf(accountId).map(async (id) => (await getDaily(id, from, to)).map((r) => ({ ...r, account_name: acctNames.get(id) }))))).flat()
  }
  if (isDemo()) {
    if (!ACCOUNT_ID.test(accountId)) throw new Error(`Invalid ad account id "${accountId}".`)
    return demo.getDaily(accountId, from, to)
  }

  // Accounts with daily campaign rows: every range is a real sum over those rows.
  const cid = await resolveClientId(accountId)
  const daily = await hasDailyData(accountId)
  // A failed check must not silently fall back to the snapshot: surface it so the UI keeps the chosen range.
  if (daily === 'error') throw new Error('Could not check which data this account has. Try again.')
  if (daily === 'has') return fetchDailyRows(cid, from, to)

  // Otherwise the live data is a single period-total snapshot, not daily rows. The snapshot is returned
  // only for a request that covers its window; any other range (previous period, 7-day run-rate) gets
  // no rows, so the UI shows no change instead of a made-up comparison.
  if (snapClients && !snapClients.has(cid)) return []
  const snap = await fetchSnapshot(cid)
  if (!snap) return []
  const w = windowOf(snap.run, snap.row)
  if (!requestMatchesSnapshot(from, to, w.start, w.stop)) return []
  if (!w.stop) return []

  const preset = snap.row.date_preset ?? SNAPSHOT_PRESET
  const runId = snap.row.sync_run_id
  if (!runId) return []
  const { data, error } = await db()
    .from('v_latest_campaigns')
    .select('campaign_id,campaign_name,spend,leads,clicks,impressions')
    .eq('client_id', cid)
    .eq('date_preset', preset)
    .eq('sync_run_id', runId)
    .order('campaign_id', { ascending: true })
    .limit(1000)
  if (error) fail('Could not load campaign data', error)

  return ((data ?? []) as CampaignRow[]).map((r) => ({
    date: w.stop as string,
    campaign_id: String(r.campaign_id),
    campaign_name: r.campaign_name ?? '',
    spend: num(r.spend),
    results: num(r.leads),
    result_action: null, // the snapshot view does not carry the action
    clicks: num(r.clicks),
    impressions: num(r.impressions),
  }))
}

// Auto sync box: runs of the API sync (api_sync_runs, one row per account per run) from the last 36 hours, and how many accounts are fetched (all but lost ones; only a super admin can read which are lost).
// Returns null before migration 0017 or on any read error, so the box falls back to the old agent log.
export interface ApiRunRow { trigger: string; started_at: string; status: string; meta_ad_account_id: string | null }
export async function listApiSyncToday(): Promise<{ runs: ApiRunRow[]; fetchTotal: number } | null> {
  if (isDemo()) return null
  const sb = db()
  const since = new Date(Date.now() - 36 * 3600 * 1000).toISOString()
  const [r, t] = await Promise.all([
    sb.from('api_sync_runs').select('trigger,started_at,status,meta_ad_account_id').gte('started_at', since).order('started_at', { ascending: false }).limit(1000),
    sb.from('api_ad_accounts').select('meta_ad_account_id', { count: 'exact', head: true }),
  ])
  if (r.error || t.error) return null
  return { runs: (r.data ?? []) as ApiRunRow[], fetchTotal: Math.max(0, (t.count ?? 0) - lostIds.size) }
}

export async function listSyncRuns(limit = 20): Promise<SyncRun[]> {
  const n = Math.min(Math.max(1, Math.floor(limit)), 200)
  if (isDemo()) return demo.listSyncRuns(n)
  const sb = db()
  const idx = await clientIndex()

  const { data, error } = await sb
    .from('sync_runs')
    .select('id,client_id,synced_at,status,flags,notes')
    .order('synced_at', { ascending: false })
    .limit(n)
  if (error) fail('Could not load the sync log', error)

  const scheduled: SyncRun[] = ((data ?? []) as RunRow[])
    .filter((r) => !r.client_id || idx.byId.has(r.client_id)) // hide runs for switched-off accounts
    .map((r) => {
    const clientName = r.client_id ? idx.byId.get(r.client_id)?.name : undefined
    const flags = (r.flags ?? []).filter(Boolean)
    const isPartial = (r.status ?? '').toLowerCase() === 'partial'
    const detail = isPartial ? `Partial: ${flags.join(', ') || 'no flags recorded'}` : optStr(r.notes)
    return {
      id: r.id,
      trigger: 'scheduled',
      requested_by_email: null,
      started_at: r.synced_at ?? new Date(0).toISOString(),
      finished_at: null,
      status: isPartial ? 'ok' : runStatus(r.status),
      note: [clientName, detail].filter(Boolean).join(' · ') || null,
    }
  })

  // Manual refreshes are logged by the trigger-sync function in portal_refresh_log.
  // A read failure there must not hide the scheduled runs, so it is logged and skipped.
  let manual: SyncRun[] = []
  const { data: logData, error: logErr } = await sb.from('portal_refresh_log').select('*').limit(n)
  if (logErr) {
    console.warn('Could not load manual refresh log:', logErr.message)
  } else {
    manual = ((logData ?? []) as Record<string, unknown>[])
      .map((r): SyncRun | null => {
        const started = optStr(r.requested_at) ?? optStr(r.started_at) ?? optStr(r.created_at)
        if (!started) return null
        return {
          id: String(r.id ?? `refresh-${started}`),
          trigger: 'manual',
          requested_by_email: optStr(r.requested_by_email) ?? optStr(r.email),
          started_at: started,
          finished_at: optStr(r.finished_at),
          status: runStatus(optStr(r.status)),
          note: optStr(r.note) ?? optStr(r.message),
        }
      })
      .filter((r): r is SyncRun => r !== null)
  }

  return [...scheduled, ...manual]
    .sort((a, b) => Date.parse(b.started_at) - Date.parse(a.started_at))
    .slice(0, n)
}

export async function listPeople(): Promise<Person[]> {
  if (isDemo()) return demo.listPeople()
  const sb = db()
  const idx = await clientIndex(true)
  const [profilesRes, accessRes, assignRes, limitRes] = await Promise.all([
    sb.from('profiles').select('id,email,full_name,role').order('full_name', { ascending: true }),
    sb.from('client_users').select('user_id,client_id'),
    sb.from('admin_clients').select('admin_id,client_id'), // migration 0011; missing before it, so errors are ignored
    sb.from('admin_limits').select('admin_id,max_clients'),
  ])
  const groupMgr = new Set<string>() // group managers were removed (migration 0013); the table no longer exists
  const assigned = new Map<string, string[]>()
  for (const a of (assignRes.error ? [] : (assignRes.data ?? [])) as { admin_id: string; client_id: string }[]) {
    assigned.set(a.admin_id, [...(assigned.get(a.admin_id) ?? []), a.client_id])
  }
  const limits = new Map<string, number>()
  for (const l of (limitRes.error ? [] : (limitRes.data ?? [])) as { admin_id: string; max_clients: number }[]) limits.set(l.admin_id, l.max_clients)
  if (profilesRes.error) fail('Could not load people', profilesRes.error)
  if (accessRes.error) fail('Could not load account access', accessRes.error)

  const clientsByUser = new Map<string, string[]>()
  for (const a of (accessRes.data ?? []) as { user_id: string; client_id: string }[]) {
    const list = clientsByUser.get(a.user_id) ?? []
    list.push(a.client_id)
    clientsByUser.set(a.user_id, list)
  }

  return ((profilesRes.data ?? []) as ProfileRow[]).map((p) => {
    const clientIds = clientsByUser.get(p.id) ?? []
    const accountIds = clientIds
      .map((cid) => idx.byId.get(cid))
      .filter((c): c is ClientRow => c !== undefined)
      .map(accountIdFor)
    return {
      user_id: p.id,
      email: p.email ?? '',
      full_name: p.full_name ?? '',
      role: asRole(p.role),
      client_id: clientIds[0] ?? null,
      client_ids: clientIds,
      can_manage_groups: groupMgr.has(p.id),
      account_ids: accountIds,
      assigned_client_ids: assigned.get(p.id) ?? [],
      max_clients: limits.get(p.id) ?? null,
    }
  })
}

// ---------- admin writes ----------

export async function triggerRefresh(): Promise<{ ok: boolean; message: string; run_id?: string }> {
  if (isDemo()) return demo.triggerRefresh()
  // Staging build: Refresh runs the Meta API sync (GitHub Actions). Live build: still the MCP agent.
  const { data, error } = await callFunction<{ ok?: boolean; message?: string; run_id?: string }>(
    'trigger-api-sync', // the API sync is the data source now; Refresh no longer starts the old MCP agent
    { body: { mode: 'manual' } },
  )
  if (error) return { ok: false, message: await functionErrorMessage(error) }
  return {
    ok: data?.ok ?? true,
    message: data?.message ?? 'Refresh requested.',
    run_id: data?.run_id,
  }
}

// Access is per client: one client = one Meta ad account, so the invite carries only the client.
export async function inviteUser(input: {
  email: string
  full_name: string
  client_id?: string
  client_ids?: string[] // several clients for one person, one invite and one email
  role?: Role
  portal_url?: string
}): Promise<{ user_id?: string; email?: string; password?: string; email_sent?: boolean; note?: string; existing?: boolean; message?: string }> {
  if (isDemo()) throw demo.readOnlyError('Inviting users')
  const email = input.email.trim()
  if (!email) throw new Error('Email is required.')
  const { data, error } = await callFunction<{ ok?: boolean; error?: string; user_id?: string; email?: string; password?: string; email_sent?: boolean; note?: string; existing?: boolean; message?: string }>('invite-user', {
    body: { email, full_name: input.full_name, client_id: input.client_id, client_ids: input.client_ids, role: input.role ?? 'client', portal_url: input.portal_url },
  })
  const OLD_FN = "Admin invites need the updated invite-user function, which isn't live yet. Invite as a client for now."
  if (error) {
    const msg = await functionErrorMessage(error)
    if (input.role !== 'client' && /client_id must be a UUID/i.test(msg)) throw new Error(OLD_FN)
    if (/already has a login/i.test(msg)) throw new Error(msg)
    throw new Error(`Invite failed: ${msg}`)
  }
  if (data && (data.ok === false || data.error)) {
    const msg = (data.error ?? (data as { message?: string }).message ?? 'unknown error')
    if (input.role !== 'client' && /client_id must be a UUID/i.test(msg)) throw new Error(OLD_FN)
    if (/already has a login/i.test(msg)) throw new Error(msg)
    throw new Error(`Invite failed: ${msg}`)
  }
  return { user_id: data?.user_id, email: data?.email, password: data?.password, email_sent: data?.email_sent, note: data?.note, existing: data?.existing, message: data?.message }
}

// Replaces a user's access with exactly one client (grants are per client). Adds the grant first, then
// removes any others, so a failed removal leaves extra access rather than cutting access.
export async function setAccess(userId: string, clientId: string): Promise<void> {
  if (isDemo()) throw demo.readOnlyError('Changing access')
  const sb = db()

  const wanted = new Set<string>([clientId])

  const { data, error } = await sb.from('client_users').select('client_id').eq('user_id', userId)
  if (error) fail('Could not load account access', error)
  const have = new Set(((data ?? []) as { client_id: string }[]).map((r) => r.client_id))

  const toAdd = [...wanted].filter((cid) => !have.has(cid))
  if (toAdd.length > 0) {
    const { error: addErr } = await sb
      .from('client_users')
      .insert(toAdd.map((client_id) => ({ user_id: userId, client_id })))
    if (addErr) fail('Could not grant account access', addErr)
  }

  const toRemove = [...have].filter((cid) => !wanted.has(cid))
  if (toRemove.length > 0) {
    const { error: delErr } = await sb.from('client_users').delete().eq('user_id', userId).in('client_id', toRemove)
    if (delErr) fail('Could not remove old account access', delErr)
  }
}

// Removes every access grant for a user, so they can no longer see any client data. Keeps the login.
export async function revokeUser(userId: string): Promise<void> {
  if (isDemo()) throw demo.readOnlyError('Revoking access')
  const { error } = await db().from('client_users').delete().eq('user_id', userId)
  if (error) fail('Could not revoke access', error)
}

// Removes access to the chosen clients only. The login, profile and email stay; a person with no clients left stays listed.
export async function removeClientAccess(userId: string, clientIds: string[]): Promise<void> {
  if (isDemo()) throw demo.readOnlyError('Removing access')
  if (!clientIds.length) return
  const { error } = await db().from('client_users').delete().eq('user_id', userId).in('client_id', clientIds)
  if (error) fail('Could not remove access', error)
}

// Super admin: allow or stop an admin from managing client groups (migration 0012).
export async function setGroupManager(adminId: string, on: boolean): Promise<void> {
  if (isDemo()) throw demo.readOnlyError('Changing permissions')
  const { error } = await db().from('admin_permissions').upsert({ admin_id: adminId, can_manage_groups: on, updated_at: new Date().toISOString() }, { onConflict: 'admin_id' })
  if (error) fail('Could not save the permission (is migration 0012 applied?)', error)
}

// Can the signed-in person create and edit groups? A super admin always can; an admin only with the permission.
export async function canManageGroups(): Promise<boolean> {
  if (isDemo()) return true
  const { data, error } = await db().rpc('can_manage_groups')
  return !error && data === true
}

// Admin activity log (table admin_actions, migration 0010). Returns null when the table is not there yet
// or unreadable, so the portal keeps working before the migration is applied.
export interface AdminAction { id: string; created_at: string; actor_email: string | null; action: string; target_email: string | null }
export async function listAdminActions(limit = 100): Promise<AdminAction[] | null> {
  if (isDemo()) return []
  const { data, error } = await db()
    .from('admin_actions')
    .select('id,created_at,actor_email,action,target_email')
    .order('created_at', { ascending: false })
    .limit(limit)
  if (error) return null
  return (data ?? []) as AdminAction[]
}

// Admin: put a client in the group called `name` (created if new), or take it out with null.
export async function deleteGroup(id: string): Promise<void> {
  if (isDemo()) throw demo.readOnlyError('Deleting a group')
  const { error } = await db().from('client_groups').delete().eq('id', id) // clients keep their accounts; group_id is set to null
  if (error) fail('Could not delete the group', error)
}

export async function setClientGroup(clientId: string, name: string | null): Promise<void> {
  if (isDemo()) throw demo.readOnlyError('Changing groups')
  const sb = db()
  let gid: string | null = null
  const label = (name ?? '').trim()
  if (label) {
    const { data, error } = await sb.from('client_groups').select('id,name')
    if (error) fail('Could not load groups (is migration 0009 applied?)', error)
    const hit = ((data ?? []) as { id: string; name: string }[]).find((g) => g.name.trim().toLowerCase() === label.toLowerCase())
    if (hit) gid = hit.id
    else {
      const ins = await sb.from('client_groups').insert({ name: label }).select('id').single()
      if (ins.error) fail('Could not create the group', ins.error)
      gid = (ins.data as { id: string }).id
    }
  }
  // Migration 0012's set_client_group() lets an admin with the group permission move clients they can access.
  // Before it exists, fall back to the direct update, which only a super admin is allowed.
  const rpc = await sb.rpc('set_client_group', { p_client: clientId, p_group: gid })
  if (rpc.error) {
    if (!/(could not find|does not exist|schema cache)/i.test(rpc.error.message)) fail('Could not change the client group', rpc.error)
    const { error: upErr } = await sb.from('clients').update({ group_id: gid }).eq('id', clientId)
    if (upErr) fail('Could not change the client group', upErr)
  }
  indexCache = null
}

// Admin: give a person access to several clients at once (a whole group). Adds only; never removes.
export async function grantClients(userId: string, clientIds: string[]): Promise<void> {
  if (isDemo()) throw demo.readOnlyError('Changing access')
  const sb = db()
  const { data, error } = await sb.from('client_users').select('client_id').eq('user_id', userId)
  if (error) fail('Could not load account access', error)
  const have = new Set(((data ?? []) as { client_id: string }[]).map((r) => r.client_id))
  const add = clientIds.filter((c) => !have.has(c)).map((client_id) => ({ user_id: userId, client_id }))
  if (add.length) {
    const { error: addErr } = await sb.from('client_users').insert(add)
    if (addErr) fail('Could not grant account access', addErr)
  }
}

// Super admin: change a person's role (clientId = the client they keep when they become a client).
// Runs the set_user_role database function, which checks the caller is a super admin, never removes the last
// super admin, respects the admin limit, clears an admin's client list on demotion, and logs the change.
export async function setRole(userId: string, role: Role, clientId?: string): Promise<void> {
  if (isDemo()) throw demo.readOnlyError('Changing roles')
  const { error } = await db().rpc('set_user_role', { p_user: userId, p_role: role, p_keep_client: clientId ?? null })
  if (error) {
    if (/set_user_role/.test(error.message) && /(not find|does not exist)/i.test(error.message)) throw new Error("Changing roles needs database migration 0011, which isn't applied yet.")
    throw new Error(`Role change failed: ${error.message}`)
  }
}

// ---------- super admin: admin limits and client assignment (tables from migration 0011) ----------

export async function getRoleSettings(): Promise<RoleSettings | null> {
  if (isDemo()) return demo.getRoleSettings()
  const sb = db()
  const [{ data, error }, accts, cl] = await Promise.all([
    sb.from('app_settings').select('max_admins').maybeSingle(),
    sb.from('api_ad_accounts').select('meta_ad_account_id,synced_at').limit(5000),
    sb.from('clients').select('id,meta_ad_account_id').limit(5000),
  ])
  if (error || !data) return null
  const countErr = accts.error ?? cl.error
  if (countErr) fail('Could not count the Meta accounts', countErr)
  const rows = (accts.data ?? []) as { meta_ad_account_id: string; synced_at: string }[]
  // Every sync stamps each account it sees; one not seen for two days has left the Business Manager.
  const newest = Math.max(...rows.map((r) => Date.parse(r.synced_at)))
  const live = new Set(rows.filter((r) => Date.parse(r.synced_at) > newest - 2 * 86_400_000).map((r) => r.meta_ad_account_id))
  const meta_clients = ((cl.data ?? []) as { id: string; meta_ad_account_id: string | null }[]).filter((c) => live.has(String(c.meta_ad_account_id ?? '').replace(/^act_/, ''))).map((c) => c.id)
  return { max_admins: (data as { max_admins: number }).max_admins, meta_accounts: live.size, meta_clients }
}

export async function setRoleSettings(patch: Pick<RoleSettings, 'max_admins'>): Promise<void> {
  if (isDemo()) throw demo.readOnlyError('Changing limits')
  const { error } = await db().from('app_settings').update({ ...patch, updated_at: new Date().toISOString() }).eq('id', true)
  if (error) fail('Could not save the limit', error)
}

// max = null removes the admin's own limit, so the automatic one applies.
export async function setAdminLimit(adminId: string, max: number | null): Promise<void> {
  if (isDemo()) throw demo.readOnlyError('Changing limits')
  const q = max === null
    ? db().from('admin_limits').delete().eq('admin_id', adminId)
    : db().from('admin_limits').upsert({ admin_id: adminId, max_clients: max, updated_at: new Date().toISOString() }, { onConflict: 'admin_id' })
  const { error } = await q
  if (error) fail('Could not save the limit', error)
}

export async function assignClient(adminId: string, clientId: string, on: boolean): Promise<void> {
  if (isDemo()) throw demo.readOnlyError('Assigning clients')
  const q = on
    ? db().from('admin_clients').insert({ admin_id: adminId, client_id: clientId })
    : db().from('admin_clients').delete().eq('admin_id', adminId).eq('client_id', clientId)
  const { error } = await q
  if (error) throw new Error(error.message) // the database says why, e.g. "This admin is limited to 3 clients"
}

// Super admin: give or take away several clients for an admin in one go. Same database rules as assignClient
// (the limit trigger still applies); the caller decides which ids.
export async function assignClients(adminId: string, clientIds: string[], on: boolean): Promise<void> {
  if (isDemo()) throw demo.readOnlyError('Assigning clients')
  if (!clientIds.length) return
  const q = on
    ? db().from('admin_clients').insert(clientIds.map((id) => ({ admin_id: adminId, client_id: id })))
    : db().from('admin_clients').delete().eq('admin_id', adminId).in('client_id', clientIds)
  const { error } = await q
  if (error) throw new Error(error.message)
}

// Admin: delete a person's login so the email can be invited again (delete-user Edge Function).
// Removes their client links, profile and sign-in only; never touches ad data.
export async function deleteLogin(userId: string): Promise<void> {
  if (isDemo()) throw demo.readOnlyError('Deleting a login')
  const { data, error } = await callFunction<{ ok?: boolean; message?: string }>('delete-user', { body: { user_id: userId } })
  if (error) {
    const status = (error as { context?: { status?: number } }).context?.status
    if (status === 404) throw new Error("Deleting a login needs the delete-user function, which isn't live yet.")
    throw new Error(await functionErrorMessage(error))
  }
  if (data && data.ok === false) throw new Error(data.message ?? 'Delete failed')
}

// Staff: set a new random password for a person, or make a recovery link. Shown once; nothing is stored.
export async function resetPassword(userId: string, mode: 'password' | 'link', send = false): Promise<{ email?: string; password?: string; link?: string; email_sent?: boolean; note?: string }> {
  if (isDemo()) throw demo.readOnlyError('Resetting a password')
  const { data, error } = await callFunction<{ ok?: boolean; message?: string; email?: string; password?: string; link?: string; email_sent?: boolean; note?: string }>('reset-password', { body: { user_id: userId, mode, send, portal_url: location.origin } })
  if (error) {
    const status = (error as { context?: { status?: number } }).context?.status
    if (status === 404) throw new Error("This needs the reset-password function, which isn't live yet.")
    throw new Error(await functionErrorMessage(error))
  }
  if (data && data.ok === false) throw new Error(data.message ?? 'Reset failed')
  return { email: data?.email, password: data?.password, link: data?.link, email_sent: data?.email_sent, note: data?.note }
}

// Staff: the FIRST generated password that was sent to a login (stored encrypted, migration 0016). Gone once the person changes their own password.
export async function viewPassword(userId: string): Promise<{ email: string; password: string; created_at: string }> {
  if (isDemo()) throw demo.readOnlyError('Viewing a password')
  const { data, error } = await callFunction<{ ok?: boolean; message?: string; email?: string; password?: string; created_at?: string }>('reveal-password', { body: { user_id: userId } })
  if (error) {
    const status = (error as { context?: { status?: number } }).context?.status
    if (status === 404) { const m = await functionErrorMessage(error); throw new Error(m && m !== 'Not Found' ? m : "This needs the reveal-password function, which isn't live yet.") }
    throw new Error(await functionErrorMessage(error))
  }
  if (!data || data.ok === false || !data.password) throw new Error(data?.message ?? 'Could not load the password')
  return { email: data.email ?? '', password: data.password, created_at: data.created_at ?? '' }
}

// ---------- lost clients (super admin only; table client_status, migration 0014) ----------
// Every account is active unless a row says 'lost'. A missing table, or any read error, means none are lost.
// Build-time switch, on by default. Set VITE_ENABLE_LOST_CLIENT=false to hide the lost-client UI, queries and badges.
export const lostEnabled = import.meta.env.VITE_ENABLE_LOST_CLIENT !== 'false'
let lostIds = new Set<string>()
export const isLost = (clientId: string | null | undefined): boolean => lostEnabled && !!clientId && lostIds.has(clientId)
export async function loadLost(): Promise<void> {
  lostIds = new Set()
  if (isDemo() || !lostEnabled) return
  const { data, error } = await db().from('client_status').select('client_id').eq('status', 'lost')
  if (!error) lostIds = new Set(((data ?? []) as { client_id: string }[]).map((r) => r.client_id))
}
export async function setClientsLost(clientIds: string[], lost: boolean): Promise<void> {
  if (isDemo()) throw demo.readOnlyError('Marking a lost client')
  if (!clientIds.length) return
  const sb = db()
  const { data: s } = await sb.auth.getSession()
  const by = s.session?.user.id ?? null
  const { error } = await sb.from('client_status').upsert(
    clientIds.map((client_id) => ({ client_id, status: lost ? 'lost' : 'active', set_by: by, set_at: new Date().toISOString() })),
    { onConflict: 'client_id' },
  )
  if (error) {
    if (/client_status|does not exist|schema cache/i.test(error.message)) throw new Error('Lost-client marking needs database migration 0014, which has not been applied yet.')
    fail('Could not save', error)
  }
  for (const id of clientIds) lost ? lostIds.add(id) : lostIds.delete(id)
}

// ---------- Meta access (which ad accounts the Meta login can read) ----------
export type MetaAccessState = 'accessible' | 'mcp_blocked' | 'unsettled' | 'disabled' | 'unqueryable' | 'unknown'
export interface MetaAccessRow {
  meta_ad_account_id: string
  name: string | null
  access_state: MetaAccessState
  state_note: string | null
  currency: string | null
  timezone: string | null
  spend_90d: number | null
  checked_at: string | null
  client_id: string | null // set when the account is already a client
  portal_enabled: boolean
}
// Admin only. Returns null when the table is missing or not readable.
export async function listMetaAccess(): Promise<MetaAccessRow[] | null> {
  if (isDemo()) return []
  const sb = db()
  const [a, c] = await Promise.all([
    sb.from('meta_account_access').select('meta_ad_account_id,name,access_state,state_note,currency,timezone,spend_90d,checked_at').order('name', { ascending: true }),
    sb.from('clients').select('id,meta_ad_account_id,portal_enabled'),
  ])
  if (a.error || c.error) return null
  const byAcct = new Map(((c.data ?? []) as { id: string; meta_ad_account_id: string; portal_enabled: boolean }[]).map((x) => [String(x.meta_ad_account_id), x]))
  return ((a.data ?? []) as any[]).map((r) => {
    const cl = byAcct.get(String(r.meta_ad_account_id))
    return { ...r, spend_90d: r.spend_90d == null ? null : Number(r.spend_90d), client_id: cl?.id ?? null, portal_enabled: !!cl?.portal_enabled } as MetaAccessRow
  })
}
// Admin: make an accessible Meta account a portal client. The database guard may refuse; its message is shown.
export async function addToPortal(row: { meta_ad_account_id: string; name: string | null; currency: string | null }): Promise<void> {
  if (isDemo()) throw demo.readOnlyError('Adding an account')
  const sb = db()
  const acct = String(row.meta_ad_account_id)
  const { data: existing, error: e1 } = await sb.from('clients').select('id').eq('meta_ad_account_id', acct).maybeSingle()
  if (e1) fail('Could not check clients', e1)
  const res = existing
    ? await sb.from('clients').update({ portal_enabled: true }).eq('id', (existing as { id: string }).id)
    : await sb.from('clients').insert({ name: row.name || acct, meta_ad_account_id: acct, currency: row.currency, portal_enabled: true })
  if (res.error) throw new Error(`Could not add the account: ${res.error.message}. The database may only allow this from the owner's SQL editor.`)
  indexCache = null
}

// ---- Meta API test track (migration 0017). Shown only on the staging build; live keeps using the MCP data. ----
export const apiCompareEnabled = import.meta.env.MODE === 'staging' || import.meta.env.VITE_ENABLE_API_COMPARE === 'true'
export interface ApiCompare {
  from: string
  to: string
  // One row per ad account for [from, to]: MCP totals, API totals, and the difference (API minus MCP).
  // in_db: known to the portal (clients or the MCP access list). bm_status: Meta account_status from the Business Manager
  // (null until the API sync has seen the account). mcp_state: what the MCP access check said (null = never checked).
  rows: { in_db: boolean; bm_status: number | null; mcp_state: string | null; meta_ad_account_id: string; mcp_spend: number; api_spend: number; spend_diff: number; mcp_results: number; api_results: number; results_diff: number }[]
  accounts: { meta_ad_account_id: string; name: string | null; account_status: number | null; disable_reason: number | null; balance: number | null; synced_at: string }[]
  runs: { id: string; trigger: string; meta_ad_account_id: string | null; started_at: string; status: string; flags: string[]; notes: string | null }[]
  names: Record<string, string> // ad account id -> client name, so the tab never shows an ID
  organic: OrganicAccount[] | null // null = migration 0018 not applied
}
// Test site (staging build): everything comes from the API sync tables, no MCP wording or comparison.
// Per Page / Instagram account sums of the headline metrics over [from, to], paged 1000 rows at a time.
const ORG_METRICS: Record<'facebook' | 'instagram', string[]> = {
  facebook: ['page_media_view', 'page_post_engagements', 'page_video_views', 'page_daily_follows_unique'],
  instagram: ['reach', 'views', 'total_interactions', 'follower_count'],
}
// follower_count is new followers per day. Meta keeps only about 30 days of it, and the sync has stored it from this day.
export const IG_NEW_FOLLOWERS_FROM = '2026-12-08'
export interface TopPost { platform: string; post_id: string; object_id: string; caption: string | null; permalink: string | null; created_at: string; score: number }
// The three most liked and shared posts published in [from, to]. RLS limits a client to their own pages.
export async function listTopPosts(platforms: string[], from: string, to: string): Promise<TopPost[] | null> {
  if (isDemo()) return DEMO_POSTS.filter((p) => platforms.includes(p.platform))
  // The database sorts by the main reaction count first, so an old post with many likes is not missed.
  const found = await Promise.all(platforms.map((p) => db().from('api_organic_posts').select('platform,post_id,object_id,caption,permalink,created_at,metrics')
    .eq('platform', p).gte('created_at', `${from}T00:00:00+05:30`).lte('created_at', `${to}T23:59:59+05:30`)
    .order(p === 'facebook' ? 'metrics->reactions' : 'metrics->likes', { ascending: false, nullsFirst: false }).limit(50)))
  if (found.some((r) => r.error)) return null
  const data = found.flatMap((r) => r.data ?? [])
  return (data as (Omit<TopPost, 'score'> & { metrics: Record<string, unknown> | null })[])
    .map((p) => ({ ...p, score: ['likes', 'reactions', 'comments', 'shares', 'saved'].reduce((s, k) => s + (Number(p.metrics?.[k]) || 0), 0) }))
    .sort((a, b) => b.score - a.score).slice(0, 3)
}
// One account's posts published in [from, to], newest first, 20 at a time. RLS limits a client to their own pages.
export interface AcctPost { platform: string; post_id: string; caption: string | null; permalink: string | null; created_at: string; media_type: string | null; metrics: Partial<Record<string, number>> | null }
export async function listAccountPosts(platform: string, objectId: string, from: string, to: string, offset: number): Promise<{ rows: AcctPost[]; total: number }> {
  if (isDemo()) return { rows: DEMO_ACCT_POSTS(platform).slice(offset, offset + 20), total: DEMO_ACCT_POSTS(platform).length }
  const { data, error, count } = await db().from('api_organic_posts').select('platform,post_id,caption,permalink,created_at,media_type,metrics', { count: 'exact' })
    .eq('platform', platform).eq('object_id', objectId).gte('created_at', `${from}T00:00:00+05:30`).lte('created_at', `${to}T23:59:59+05:30`)
    .order('created_at', { ascending: false }).order('post_id').range(offset, offset + 19)
  if (error) fail('Could not load the posts', error)
  return { rows: (data ?? []) as AcctPost[], total: count ?? 0 }
}
// Made-up organic data for ?demo=1.
const DEMO_ACCT_POSTS = (platform: string): AcctPost[] => Array.from({ length: 27 }, (_, i) => {
  const reel = i % 3 === 0, n = 40 + i * 7
  return { platform, post_id: `d${i}`, caption: `DEMO post ${i + 1}`, permalink: null, created_at: new Date(Date.UTC(2026, 11, 20 - i, 6)).toISOString(), media_type: reel ? 'REELS' : 'IMAGE',
    metrics: platform === 'facebook' ? { post_media_view: n * 12, post_total_media_view_unique: n * 9, reactions: n, comments: i, shares: 2 } : { views: n * 12, reach: n * 9, total_interactions: n + i, ...(reel ? {} : { follows: i }) } }
})
const demoAd = (id: string, name: string, bm_status: number, funding_text: string | null): ApiAcct => ({ id, name, bm_status, currency: 'INR', client_id: null, portal: false, balance: 1200, amount_spent: 54000, spend_cap: null, funding_text })
const DEMO_ADS = [demoAd('d1', 'DEMO Account A1', 1, 'Available balance (₹4,200.00 INR)'), demoAd('d2', 'DEMO Account B1', 1, 'Visa ending 0000'), demoAd('d3', 'DEMO Account C1', 3, 'Visa ending 0000'), demoAd('d4', 'DEMO Account D1', 2, null)]
const DEMO_ORG = [
  { platform: 'instagram', object_id: 'demo-ig', name: 'DEMO Instagram', followers: 5640, last_error: null, synced_at: '2026-12-21T00:00:00Z' },
  { platform: 'facebook', object_id: 'demo-fb', name: 'DEMO Facebook Page', followers: 2600, last_error: null, synced_at: '2026-12-21T00:00:00Z' },
] as unknown as OrganicAccount[]
const DEMO_POSTS: TopPost[] = [
  { platform: 'instagram', post_id: '1', object_id: 'demo-ig', caption: 'DEMO: before and after', permalink: null, created_at: '2026-12-15T06:00:00Z', score: 1204 },
  { platform: 'facebook', post_id: '2', object_id: 'demo-fb', caption: 'DEMO: meet the team', permalink: null, created_at: '2026-12-11T06:00:00Z', score: 880 },
]

export async function listOrganicTotals(platform: 'facebook' | 'instagram', from: string, to: string): Promise<{ metrics: string[]; byObject: Record<string, Record<string, number>>; posts: Record<string, number> | null } | null> {
  if (isDemo()) {
    const fb = platform === 'facebook'
    const [a, b, c, f] = ORG_METRICS[platform]
    const id = fb ? 'demo-fb' : 'demo-ig'
    return { metrics: ORG_METRICS[platform], byObject: { [id]: { [a]: fb ? 13400 : 19800, [b]: fb ? 960 : 28400, [c]: fb ? 4100 : 2000, [f]: fb ? 35 : 120 } }, posts: { [id]: fb ? 9 : 13 } }
  }
  const sb = db()
  const metrics = ORG_METRICS[platform]
  const byObject: Record<string, Record<string, number>> = {}
  const sums = await sb.rpc('api_organic_totals', { p_platform: platform, p_from: from, p_to: to, p_metrics: metrics })
  if (!sums.error) {
    for (const x of (sums.data ?? []) as { object_id: string; metric: string; total: number | string }[]) (byObject[x.object_id] ??= {})[x.metric] = Number(x.total)
    return { metrics, byObject, posts: null }
  }
  // If the function fails: add the daily rows up here, pages in parallel.
  const page = (off: number, count: boolean) => sb.from('api_organic_daily').select('object_id,metric,value', count ? { count: 'exact' } : {}).eq('platform', platform).in('metric', metrics)
    .gte('date', from).lte('date', to).order('object_id').order('metric').order('date').range(off, off + 999)
  const first = await page(0, true)
  const offs: number[] = []
  for (let o = 1000; o < (first.count ?? 0); o += 1000) offs.push(o)
  const pages = [first, ...await Promise.all(offs.map((o) => page(o, false)))]
  if (pages.some((r) => r.error)) return null
  for (const r of pages) for (const x of r.data ?? []) { const o = (byObject[x.object_id] ??= {}); o[x.metric] = (o[x.metric] ?? 0) + Number(x.value) }
  return { metrics, byObject, posts: null }
}
// Posts saved per account. Loaded on its own: counting every post can be slow, and the page must not wait for it.
export async function listOrganicPostCounts(platform: 'facebook' | 'instagram'): Promise<Record<string, number> | null> {
  if (isDemo()) return null
  const { data, error } = await db().rpc('api_organic_post_counts', { p_platform: platform })
  return error ? null : Object.fromEntries(((data ?? []) as { object_id: string; n: number | string }[]).map((x) => [x.object_id, Number(x.n)]))
}
// Test site: every ad account the API sync knows plus every portal client, without totals (the dashboards hold the numbers).
// balance, amount_spent and spend_cap are Meta's own ad account fields, already in major units (null = Meta gave none).
export interface ApiAcct { id: string; name: string; bm_status: number | null; currency: string | null; client_id: string | null; portal: boolean; balance: number | null; amount_spent: number | null; spend_cap: number | null; funding_text: string | null }
export async function listApiAccounts(): Promise<{ accounts: ApiAcct[]; organic: OrganicAccount[] | null } | null> {
  if (isDemo()) return { accounts: DEMO_ADS, organic: DEMO_ORG }
  const sb = db()
  const [a, c, o] = await Promise.all([
    sb.from('api_ad_accounts').select('meta_ad_account_id,name,account_status,currency,balance,amount_spent,spend_cap,funding_text').limit(2000),
    sb.from('clients').select('id,name,meta_ad_account_id,portal_enabled').limit(2000),
    sb.from('api_organic_accounts').select('platform,object_id,name,followers,last_error,synced_at').order('name').limit(2000),
  ])
  if (a.error || c.error) return null
  const bare = (id: unknown) => String(id ?? '').replace(/^act_/, '')
  const byId = new Map<string, ApiAcct>()
  for (const x of (a.data ?? []) as { meta_ad_account_id: string; name: string | null; account_status: number | null; currency: string | null; balance: number | string | null; amount_spent: number | string | null; spend_cap: number | string | null; funding_text?: string | null }[])
    byId.set(bare(x.meta_ad_account_id), { id: bare(x.meta_ad_account_id), name: x.name || '', bm_status: x.account_status, currency: x.currency, client_id: null, portal: false, balance: optNum(x.balance), amount_spent: optNum(x.amount_spent), spend_cap: optNum(x.spend_cap), funding_text: x.funding_text ?? null })
  for (const x of (c.data ?? []) as { id: string; name: string | null; meta_ad_account_id: string | null; portal_enabled: boolean }[]) {
    const id = bare(x.meta_ad_account_id)
    if (!id) continue
    const r = byId.get(id) ?? { id, name: '', bm_status: null, currency: null, client_id: null, portal: false, balance: null, amount_spent: null, spend_cap: null, funding_text: null }
    r.client_id = x.id; r.portal = !!x.portal_enabled; if (x.name) r.name = x.name
    byId.set(id, r)
  }
  const accounts = [...byId.values()].map((r) => ({ ...r, name: r.name || 'Unnamed account' })).sort((x, y) => x.name.localeCompare(y.name))
  return { accounts, organic: o.error ? null : ((o.data ?? []) as OrganicAccount[]) }
}
// Test site: which client owns a Page / Instagram account (organic_links) and which ones are marked lost (organic_status).
export async function listOrganicLinks(): Promise<Map<string, string>> {
  if (isDemo()) return new Map()
  const { data, error } = await db().from('organic_links').select('platform,object_id,client_id').limit(5000)
  if (error) fail('Could not load the Page links', error)
  return new Map(((data ?? []) as { platform: string; object_id: string; client_id: string }[]).map((r) => [`${r.platform}:${r.object_id}`, r.client_id]))
}
export async function listOrganicLost(): Promise<Set<string>> {
  if (isDemo()) return new Set()
  const { data, error } = await db().from('organic_status').select('platform,object_id').limit(5000)
  if (error) fail('Could not load lost accounts', error)
  return new Set(((data ?? []) as { platform: string; object_id: string }[]).map((r) => `${r.platform}:${r.object_id}`))
}
export async function setOrganicLinks(items: { platform: string; object_id: string; client_id: string | null }[]): Promise<void> {
  if (isDemo()) throw demo.readOnlyError('Linking an account')
  const sb = db()
  const set = items.filter((i) => i.client_id).map((i) => ({ platform: i.platform, object_id: i.object_id, client_id: i.client_id }))
  if (set.length) { const { error } = await sb.from('organic_links').upsert(set, { onConflict: 'platform,object_id' }); if (error) fail('Could not save the link', error) }
  for (const i of items.filter((x) => !x.client_id)) {
    const { error } = await sb.from('organic_links').delete().eq('platform', i.platform).eq('object_id', i.object_id)
    if (error) fail('Could not remove the link', error)
  }
}
export async function setOrganicLost(items: { platform: string; object_id: string }[], lost: boolean): Promise<void> {
  if (isDemo()) throw demo.readOnlyError('Marking an account lost')
  const sb = db()
  if (lost) {
    const { error } = await sb.from('organic_status').upsert(items.map((i) => ({ ...i, status: 'lost' })), { onConflict: 'platform,object_id' })
    if (error) fail('Could not mark lost', error)
  } else for (const i of items) {
    const { error } = await sb.from('organic_status').delete().eq('platform', i.platform).eq('object_id', i.object_id)
    if (error) fail('Could not mark active', error)
  }
}
export interface OrganicAccount { platform: 'facebook' | 'instagram'; object_id: string; name: string | null; followers: number | null; last_error: string | null; synced_at: string }
// Admin only. Returns null when migration 0017 is not applied or not readable.
export async function listApiCompare(from: string, to: string): Promise<ApiCompare | null> {
  if (isDemo()) return null
  const sb = db()
  // Sum spend and results per ad account for the range. Paged 1000 rows at a time (PostgREST cap),
  // ordered by a unique key so pages never overlap.
  const totals = async (table: string) => {
    const out = new Map<string, { spend: number; results: number }>()
    for (let off = 0; ; off += 1000) {
      const { data, error } = await sb.from(table).select('meta_ad_account_id,spend,leads')
        .gte('date', from).lte('date', to).order('date').order('meta_ad_account_id').order('campaign_id').range(off, off + 999)
      if (error) return null
      for (const x of data ?? []) {
        const t = out.get(x.meta_ad_account_id) ?? { spend: 0, results: 0 }
        t.spend += Number(x.spend); t.results += Number(x.leads); out.set(x.meta_ad_account_id, t)
      }
      if (!data || data.length < 1000) return out
    }
  }
  const [mcp, api] = await Promise.all([totals('meta_daily_insights'), totals('api_daily_insights')])
  const [a, r, cl, ma, org] = await Promise.all([
    sb.from('api_ad_accounts').select('meta_ad_account_id,name,account_status,disable_reason,balance,synced_at').order('name'),
    sb.from('api_sync_runs').select('id,trigger,meta_ad_account_id,started_at,status,flags,notes').order('started_at', { ascending: false }).limit(20),
    sb.from('clients').select('meta_ad_account_id,name'),
    sb.from('meta_account_access').select('meta_ad_account_id,name,access_state'),
    sb.from('api_organic_accounts').select('platform,object_id,name,followers,last_error,synced_at').order('platform').order('name'),
  ])
  if (!mcp || !api || a.error || r.error) return null
  const bare = (id: unknown) => String(id).replace(/^act_/, '')
  const names: Record<string, string> = {}
  const inDb = new Set<string>()
  const mcpState = new Map<string, string>()
  for (const c of (cl.data ?? []) as { meta_ad_account_id: string; name: string | null }[]) { inDb.add(bare(c.meta_ad_account_id)); if (c.name) names[bare(c.meta_ad_account_id)] = c.name }
  for (const x of (ma.data ?? []) as { meta_ad_account_id: string; name: string | null; access_state: string }[]) { inDb.add(bare(x.meta_ad_account_id)); mcpState.set(bare(x.meta_ad_account_id), x.access_state); if (x.name && !names[bare(x.meta_ad_account_id)]) names[bare(x.meta_ad_account_id)] = x.name }
  const bm = new Map<string, number | null>()
  for (const x of (a.data ?? []) as { meta_ad_account_id: string; name: string | null; account_status: number | null }[]) { bm.set(x.meta_ad_account_id, x.account_status); if (x.name && !names[x.meta_ad_account_id]) names[x.meta_ad_account_id] = x.name }
  // Every account we know from any source: the portal database, the MCP access list, and the Business Manager.
  const ids = new Set<string>([...inDb, ...bm.keys(), ...mcp.keys(), ...api.keys()])
  const rows: ApiCompare['rows'] = [...ids].map((id) => {
    const m = mcp.get(id) ?? { spend: 0, results: 0 }, p = api.get(id) ?? { spend: 0, results: 0 }
    return { in_db: inDb.has(id), bm_status: bm.get(id) ?? null, mcp_state: mcpState.get(id) ?? null, meta_ad_account_id: id, mcp_spend: m.spend, api_spend: p.spend, spend_diff: Math.round((p.spend - m.spend) * 100) / 100, mcp_results: m.results, api_results: p.results, results_diff: p.results - m.results }
  })
  rows.sort((x, y) => (names[x.meta_ad_account_id] ?? '~').localeCompare(names[y.meta_ad_account_id] ?? '~'))
  return { from, to, rows, accounts: (a.data ?? []) as ApiCompare['accounts'], runs: (r.data ?? []) as ApiCompare['runs'], names,
    organic: org.error ? null : (org.data ?? []) as OrganicAccount[] }
}
// Admin: ask GitHub Actions to run the API sync now (the force fetch). Separate from the live Refresh button.
export async function triggerApiSync(mode: 'manual' | 'backfill', range?: string, scope?: 'ads' | 'organic'): Promise<{ ok: boolean; message: string }> {
  const { data, error } = await callFunction<{ ok?: boolean; message?: string }>('trigger-api-sync', { body: { mode, range, scope } })
  if (error) return { ok: false, message: await functionErrorMessage(error) }
  return { ok: data?.ok ?? true, message: data?.message ?? 'API sync requested.' }
}
