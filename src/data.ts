import type { AdAccount, Client, DailyRow, GAccount, Me, Person, ResultType, Role, RoleSettings, SyncRun } from './types'
import { supabase, supabaseConfigured } from './supabase'
import * as demo from './demo'
import { fillKinds } from './fill-kinds'
import { POST_KEYS, postNumbers, type Platform, type PostSum } from './social-rules'
import type { GConv, GReach, GRow } from './google-rules'
import { topIds, type Audience, type RangePost } from './ring-rules.ts'

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/
const ACCOUNT_ID = /^act_\d+$/

// Live schema (project cxxjvmazwbuiyluchqte). One client = one Meta ad account.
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

interface CampaignRow {
  campaign_id: string
  campaign_name: string | null
  spend: number | string | null
  leads: number | string | null
  clicks: number | string | null
  impressions: number | string | null
}

// ---------- helpers ----------

// Every number comes from the Meta API sync tables (api_*). The old MCP agent's tables are empty since migration 0026.
// Google Ads shows only on the test site (and on this computer), by owner decision. The live and read-only sites keep "Soon".
export const googleOn = ['staging', 'development'].includes(import.meta.env.MODE)
export const apiOnly = true
// Rows are keyed by Meta ad account id only.
const DAILY_TABLE = 'api_daily_insights'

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

function runStatus(status: string | null | undefined): SyncRun['status'] {
  const s = (status ?? '').toLowerCase()
  if (s === 'ok' || s === 'success' || s === 'complete') return 'ok'
  if (s === 'failed' || s === 'error') return 'failed'
  return 'running'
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

// ---------- daily campaign rows (public.api_daily_insights) ----------
// One row per campaign per day, written by the API sync. The per-client check is cached so it costs one head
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
      .select('meta_ad_account_id', { count: 'exact', head: true })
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
    db().from(DAILY_TABLE).select('date').eq('meta_ad_account_id', acct)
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
  // DAILY_PAGE, a fixed step would skip rows. The first page also brings the total, so no extra empty page is asked for.
  let total = Infinity
  for (let offset = 0; offset < total; ) {
    const { data, error, count } = await db()
      .from(DAILY_TABLE)
      .select('date,campaign_id,campaign_name,campaign_status,spend,leads,clicks,link_clicks,impressions,result_action', offset ? {} : { count: 'exact' })
      .eq('meta_ad_account_id', acct)
      .gte('date', from)
      .lte('date', to)
      .order('date', { ascending: true })
      .order('campaign_id', { ascending: true })
      .range(offset, offset + DAILY_PAGE - 1)
    if (error) fail('Could not load daily campaign data', error)
    if (!offset) total = count ?? Infinity
    const rows = (data ?? []) as (CampaignRow & { date: string; leads: number | string | null; link_clicks?: number | null; result_action?: string | null; campaign_status?: string | null })[]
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
        link_clicks: num(r.link_clicks),
        impressions: num(r.impressions),
        campaign_status: r.campaign_status ?? null,
      })
    }
  }
  return out
}

// Staff home on the test site: every account's rows for a range in one set of pages, not one request per account.
const withKinds = (rows: DailyRow[]) => fillKinds(rows, (a) => resultKind(a).isOutcome)
export async function getDailyAll(from: string, to: string): Promise<Map<string, DailyRow[]>> {
  const page = async (off: number, count: boolean) => {
    const res = await db().from(DAILY_TABLE)
      .select('meta_ad_account_id,date,campaign_id,campaign_name,campaign_status,spend,leads,clicks,link_clicks,impressions,result_action', count ? { count: 'exact' } : {})
      .gte('date', from).lte('date', to)
      .order('meta_ad_account_id').order('date').order('campaign_id').range(off, off + DAILY_PAGE - 1)
    if (res.error) fail('Could not load daily campaign data', res.error)
    return res
  }
  const first = await page(0, true)
  const step = first.data?.length ?? 0 // the server may cap a page below DAILY_PAGE
  const offs: number[] = []
  if (step) for (let o = step; o < (first.count ?? 0); o += step) offs.push(o)
  // Four pages at a time: 'Lifetime' is about 36 pages, and asking for all of them at once slows the database for everyone.
  const rest: Awaited<ReturnType<typeof page>>[] = []
  for (let i = 0; i < offs.length; i += 4) rest.push(...await Promise.all(offs.slice(i, i + 4).map((o) => page(o, false))))
  const rows = [first, ...rest].flatMap((r) => (r.data ?? []) as Record<string, any>[])
  if (rows.length < (first.count ?? 0)) throw new Error('Some daily rows did not load. Try again.')
  const out = new Map<string, DailyRow[]>()
  for (const r of rows) {
    const id = String(r.meta_ad_account_id)
    if (!out.has(id)) out.set(id, [])
    out.get(id)!.push({
      date: String(r.date), campaign_id: String(r.campaign_id), campaign_name: r.campaign_name ?? '', spend: num(r.spend), results: num(r.leads),
      result_action: r.result_action ?? null, clicks: num(r.clicks), link_clicks: num(r.link_clicks), impressions: num(r.impressions), campaign_status: r.campaign_status ?? null,
    })
  }
  for (const [id, list] of out) out.set(id, withKinds(list))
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
  // Supabase reports SIGNED_IN again every time the tab comes back into view. For the same person nothing has changed. A profile
  // that cannot be read (weak Wi-Fi) is not a sign-out either: only a missing session or profile is.
  let known: string | null = null
  db().auth.onAuthStateChange((_event, session) => {
    const id = session?.user.id ?? null
    if (id && id === known) return
    // Defer: calling Supabase from inside the auth callback can deadlock.
    setTimeout(() => {
      getMe().then((me) => { known = me?.id ?? null; cb(me) }, (err: unknown) => {
        console.error(err)
        if (!id || err instanceof NoProfileError) cb(null)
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
export type ResultKey = 'lead' | 'registration' | 'purchase' | 'custom' | 'conversation' | 'call' | 'profile_visit' | 'reach' | 'link_click' | 'video_view' | 'engagement' | 'page_view' | 'fb_visit' | 'other' | 'result'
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
  custom: { key: 'custom', label: 'Conversion', plural: 'conversions', isOutcome: true, nonAdditive: false },
  conversation: { key: 'conversation', label: 'Chat', plural: 'chats', isOutcome: true, nonAdditive: false },
  call: { key: 'call', label: 'Call', plural: 'calls', isOutcome: true, nonAdditive: false },
  profile_visit: { key: 'profile_visit', label: 'Profile visit', plural: 'profile visits', isOutcome: false, nonAdditive: false },
  reach: { key: 'reach', label: 'Reach', plural: 'people reached', isOutcome: false, nonAdditive: true },
  link_click: { key: 'link_click', label: 'Link click', plural: 'link clicks', isOutcome: false, nonAdditive: false },
  video_view: { key: 'video_view', label: 'Video view', plural: 'video views', isOutcome: false, nonAdditive: false },
  engagement: { key: 'engagement', label: 'Engagement', plural: 'engagements', isOutcome: false, nonAdditive: false },
  page_view: { key: 'page_view', label: 'Website visit', plural: 'website visits', isOutcome: false, nonAdditive: false },
  fb_visit: { key: 'fb_visit', label: 'Facebook Page visit', plural: 'Facebook Page visits', isOutcome: false, nonAdditive: false },
  other: { key: 'other', label: 'Result', plural: 'results', isOutcome: true, nonAdditive: false }, // a goal Meta counts that has no name of its own here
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
  if (a === 'omni_landing_page_view' || a === 'landing_page_view') return RESULT_KINDS.page_view
  if (a === 'page_visit_view') return RESULT_KINDS.fb_visit // campaigns with the goal Facebook Page, not a website
  // Meta's combined types end in '..._calls' or '..._meta_leads' whatever they count, so read how they start.
  if (a.startsWith('offsite_lead_add')) return RESULT_KINDS.lead
  if (a.startsWith('offsite_complete_registration_add')) return RESULT_KINDS.registration
  if (a.includes('messaging')) return RESULT_KINDS.conversation
  if (a.includes('call')) return RESULT_KINDS.call
  if (a.startsWith('offsite_conversion.custom.')) return RESULT_KINDS.custom
  if (a.includes('registration')) return RESULT_KINDS.registration
  if (a.includes('purchase')) return RESULT_KINDS.purchase
  if (a.includes('lead')) return RESULT_KINDS.lead
  if (a && a !== 'mixed') return RESULT_KINDS.other // Meta counts it as this campaign's result, so it is one
  return RESULT_KINDS.result // no type at all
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

const acctNames = new Map<string, string>() // portal account id -> client name, for the combined view
// "VISA *1234" -> "Visa card". The digits are left out on purpose. Anything that is not a card -> null.
const parseCard = (text?: string | null): string | null => {
  const m = /visa|mastercard|american express|amex|rupay|maestro|discover/i.exec(text ?? '')
  return m ? `${m[0][0].toUpperCase()}${m[0].slice(1).toLowerCase()} card` : null
}
// "Available balance (₹1,234.00)" -> 1234. Anything else (card, postpaid) -> null, never a guess.
export function parseFunds(text: string | null | undefined): number | null {
  const m = /available balance[^\d-]*([\d,]+(?:\.\d+)?)/i.exec(text ?? '')
  return m ? Number(m[1].replace(/,/g, '')) : null
}

// Clients whose ad account is not in the Business Manager (set by listAccounts).
export let goneClients: { id: string; name: string; account: string }[] = []
export async function listAccounts(): Promise<AdAccount[]> {
  if (isDemo()) {
    const list = await demo.listAccounts()
    groupMembers.clear()
    acctNames.clear()
    for (const a of list) acctNames.set(a.id, a.name)
    registerMine(list)
    return list
  }
  const sb = db()
  summary = null // a new sign-in must not reuse the last person's list
  const idx = await clientIndex(true)
  const [types, syncRes, dbg, fundsRes] = await Promise.all([
    Promise.all(idx.clients.map(async (c) => [c.id, await clientResultType(c.id)] as const)),
    sb.rpc('portal_sync_status').limit(5000), // migration 0026; an error only hides the last sync time
    dbGroups(),
    sb.rpc('account_funds').limit(5000),
  ])
  const typeByClient = new Map<string, ResultType>(types)
  const syncOf = new Map(((syncRes.data ?? []) as { meta_ad_account_id: string; synced_at: string; ok: boolean }[]).map((r) => [r.meta_ad_account_id, r]))

  const groupOf = new Map<string, string>(dbg.byClient)
  const gnames = new Map<string, string>(dbg.names)
  knownGroups = gnames

  const all = idx.clients
    .map((c): AdAccount => {
      const sync = syncOf.get(accountIdFor(c))
      return {
        id: accountIdFor(c),
        name: c.name,
        client_id: c.id,
        client_name: c.name,
        industry: null,
        result_type: typeByClient.get(c.id) ?? 'results',
        currency: c.currency || 'INR',
        status: 'active',
        balance: null,
        last_sync_at: sync?.synced_at ?? null,
        last_sync_ok: sync?.ok ?? null,
        group_id: groupOf.get(c.id) ?? null,
      }
    })
    .sort((a, b) => a.name.localeCompare(b.name))
  // An account the API sync has never seen is not in the Business Manager: it has no data, so it is listed apart.
  // Nothing is hidden when no account has a sync time (the sync status did not load).
  const seen = (a: AdAccount) => a.last_sync_at !== null || a.last_sync_ok !== null || isLost(a.client_id)
  const list = all.some((a) => a.last_sync_at) ? all.filter(seen) : all
  goneClients = all.filter((a) => !list.includes(a)).map((a) => ({ id: a.client_id, name: a.client_name, account: a.id }))

  // Prepaid balance as Meta words it (migration 0023). Card and postpaid accounts have none.
  if (fundsRes?.data) {
    const funds = new Map((fundsRes.data as { meta_ad_account_id: string; funding_text: string | null; account_status?: number | null }[]).map((x) => [x.meta_ad_account_id, x]))
    for (const a of list) {
      const f = funds.get(a.id)
      a.balance = parseFunds(f?.funding_text) ?? a.balance
      a.card = parseCard(f?.funding_text)
      a.meta_status = f?.account_status ?? null
    }
  }

  groupMembers.clear()
  groupNames.clear()
  for (const a of list) {
    if (!a.group_id) continue
    groupMembers.set(a.group_id, [...(groupMembers.get(a.group_id) ?? []), a.id])
    groupNames.set(a.group_id, gnames.get(a.group_id) ?? 'Group')
  }
  // Dollars and rupees cannot be added: a combined view holds only the accounts in its most common currency.
  for (const [gid, ids] of groupMembers) {
    const members = list.filter((a) => ids.includes(a.id))
    const cur = topCurrency(members)
    if (members.every((a) => a.currency === cur)) continue
    groupMembers.set(gid, members.filter((a) => a.currency === cur).map((a) => a.id))
    groupNames.set(gid, `${groupNames.get(gid)}, ${cur} accounts only`)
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
function topCurrency(list: AdAccount[]): string {
  const cnt = new Map<string, number>()
  for (const a of list) cnt.set(a.currency, (cnt.get(a.currency) ?? 0) + 1)
  return [...cnt].sort((x, y) => y[1] - x[1])[0][0]
}
export const setMineMode = (on: boolean) => { mineMode = on }
function registerMine(list: AdAccount[]) {
  if (!mineMode || list.length < 2) return
  const cur = topCurrency(list)
  const same = list.filter((a) => a.currency === cur)
  if (same.length < 2) return
  groupMembers.set('mine', same.map((a) => a.id))
  groupNames.set('mine', same.length < list.length ? `${cur} accounts only, other currencies are not added` : 'all your accounts')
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
      card: members.every((m) => m.card) ? (new Set(members.map((m) => m.card)).size === 1 ? members[0].card : 'Cards on file') : null,
      last_sync_at: syncs[0] ?? null,
      last_sync_ok: members.every((m) => m.last_sync_ok === true) ? true : members.some((m) => m.last_sync_ok === false) ? false : null,
      group_id: gid,
      is_group: true,
      parts: members.map((m) => ({ name: m.name, currency: m.currency, balance: m.balance, card: m.card })),
    })
  }
  return out
}

export async function getDaily(accountId: string, from: string, to: string): Promise<DailyRow[]> {
  checkRange(from, to)
  if (isGroupAcct(accountId)) {
    return (await Promise.all(membersOf(accountId).map(async (id) => (await getDaily(id, from, to)).map((r) => ({ ...r, account_name: acctNames.get(id) }))))).flat()
  }
  if (isDemo()) {
    if (!ACCOUNT_ID.test(accountId)) throw new Error(`Invalid ad account id "${accountId}".`)
    return demo.getDaily(accountId, from, to)
  }

  // Accounts with daily campaign rows: every range is a real sum over those rows.
  const cid = await resolveClientId(accountId)
  const daily = await hasDailyData(accountId)
  // A failed check must not look like an account without data: surface it so the UI keeps the chosen range.
  if (daily === 'error') throw new Error('Could not check which data this account has. Try again.')
  if (daily === 'has') return withKinds(await fetchDailyRows(cid, from, to))

  return []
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

// Refresh button presses. The scheduled runs are in listApiSyncToday.
export async function listSyncRuns(limit = 20): Promise<SyncRun[]> {
  const n = Math.min(Math.max(1, Math.floor(limit)), 200)
  if (isDemo()) return demo.listSyncRuns(n)
  const sb = db()
  // Manual refreshes are logged by the trigger-api-sync function in portal_refresh_log.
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

  return manual
    .sort((a, b) => Date.parse(b.started_at) - Date.parse(a.started_at))
    .slice(0, n)
}

export async function listPeople(): Promise<Person[]> {
  if (isDemo()) return demo.listPeople()
  const sb = db()
  const idx = await clientIndex(true)
  const [profilesRes, accessRes, assignRes, limitRes, orgRes] = await Promise.all([
    sb.from('profiles').select('id,email,full_name,role').order('full_name', { ascending: true }),
    sb.from('client_users').select('user_id,client_id'),
    sb.from('admin_clients').select('admin_id,client_id'), // migration 0011; missing before it, so errors are ignored
    sb.from('admin_limits').select('admin_id,max_clients'),
    sb.from('admin_organic').select('admin_id,platform,object_id').limit(20000), // migration 0027; missing before it
  ])
  const groupMgr = new Set<string>() // group managers were removed (migration 0013); the table no longer exists
  const assigned = new Map<string, string[]>()
  for (const a of (assignRes.error ? [] : (assignRes.data ?? [])) as { admin_id: string; client_id: string }[]) {
    assigned.set(a.admin_id, [...(assigned.get(a.admin_id) ?? []), a.client_id])
  }
  const limits = new Map<string, number>()
  for (const l of (limitRes.error ? [] : (limitRes.data ?? [])) as { admin_id: string; max_clients: number }[]) limits.set(l.admin_id, l.max_clients)
  const organic = new Map<string, string[]>()
  for (const o of (orgRes.data ?? []) as { admin_id: string; platform: string; object_id: string }[]) organic.set(o.admin_id, [...(organic.get(o.admin_id) ?? []), `${o.platform}:${o.object_id}`])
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
      organic_keys: orgRes.error ? null : organic.get(p.id) ?? [],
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

// Super admin: which Facebook Pages and Instagram accounts an admin sees (migration 0027).
export async function assignOrganic(adminId: string, platform: string, objectIds: string[], on: boolean): Promise<void> {
  if (isDemo()) throw demo.readOnlyError('Assigning organic accounts')
  if (!objectIds.length) return
  const q = on
    ? db().from('admin_organic').upsert(objectIds.map((object_id) => ({ admin_id: adminId, platform, object_id })), { onConflict: 'admin_id,platform,object_id', ignoreDuplicates: true })
    : db().from('admin_organic').delete().eq('admin_id', adminId).eq('platform', platform).in('object_id', objectIds)
  const { error } = await q
  if (error) fail('Could not save the organic accounts', error)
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

// Staff: set a new random password and email it with the portal link. The password comes back only so it can be shown when the email fails.
export async function resetPassword(userId: string): Promise<{ email?: string; password?: string; email_sent?: boolean; note?: string }> {
  if (isDemo()) throw demo.readOnlyError('Resetting a password')
  const { data, error } = await callFunction<{ ok?: boolean; message?: string; email?: string; password?: string; email_sent?: boolean; note?: string }>('reset-password', { body: { user_id: userId, mode: 'password', send: true, portal_url: location.origin } })
  if (error) {
    const status = (error as { context?: { status?: number } }).context?.status
    if (status === 404) throw new Error("This needs the reset-password function, which isn't live yet.")
    throw new Error(await functionErrorMessage(error))
  }
  if (data && data.ok === false) throw new Error(data.message ?? 'Reset failed')
  return { email: data?.email, password: data?.password, email_sent: data?.email_sent, note: data?.note }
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

// The posts published in [from, to], added up without ads (migration 0030): one line per account, or one per day of the account objectId.
export async function listPostTotals(platform: Platform, from: string, to: string, objectId?: string): Promise<PostSum[] | null> {
  if (isDemo()) return demoTotals(platform, from, to, !!objectId)
  const { data, error } = await db().rpc('api_organic_post_totals', { p_platform: platform, p_from: from, p_to: to, p_object: objectId ?? null })
  return error ? null : ((data ?? []) as PostSum[])
}
function demoTotals(platform: Platform, from: string, to: string, byDay: boolean): PostSum[] {
  const out = new Map<string | null, PostSum>()
  for (const p of demoPosts(platform, from, to)) {
    const day = byDay ? p.created_at.slice(0, 10) : null, v = postNumbers(platform, p.metrics)
    const t = out.get(day) ?? { object_id: platform === 'facebook' ? 'demo-fb' : 'demo-ig', day, posts: 0, unchecked: 0, views: null, reach: null, interactions: null, views_n: 0, reach_n: 0, interactions_n: 0 }
    t.posts++
    if (v.blank === 'unchecked') t.unchecked++
    for (const k of POST_KEYS) if (v[k] != null) { t[k] = (t[k] ?? 0) + v[k]!; t[`${k}_n`]++ }
    out.set(day, t)
  }
  return [...out.values()]
}
export interface TopPost extends AcctPost { object_id: string; score: number }
// The picture column comes with migration 0029. Until it is there, posts are read without it.
let pictureCol = ', picture'
const withPicture = async <T extends { error: { code?: string } | null }>(ask: (col: string) => PromiseLike<T>): Promise<T> => {
  const col = pictureCol, r = await ask(col) // kept: another request can find out first
  if (r.error?.code !== '42703' || !col) return r
  pictureCol = ''
  return ask('')
}
// The four most liked and shared posts published in [from, to]. Boosted Facebook posts are left out: their likes include ads. RLS limits a client to their own pages.
// `only`: page ids to look at. Used when staff show one client their own pages.
export async function listTopPosts(platforms: string[], from: string, to: string, only?: string[]): Promise<TopPost[] | null> {
  if (isDemo()) return platforms.flatMap((p) => demoPosts(p, from, to).filter((x) => !postNumbers(p, x.metrics).blank).slice(-4).map((x) => ({ ...x, object_id: '', score: x.metrics!.comments! }))).sort((a, b) => b.score - a.score).slice(0, 4)
  // The database sorts by the main reaction count first, so an old post with many likes is not missed.
  const found = await Promise.all(platforms.map((p) => withPicture((pic) => {
    let q = db().from('api_organic_posts').select(`platform,post_id,object_id,caption,permalink,created_at,media_type,metrics${pic}`)
      .eq('platform', p).gte('created_at', `${from}T00:00:00+05:30`).lte('created_at', `${to}T23:59:59+05:30`)
    if (only) q = q.in('object_id', only)
    if (p === 'facebook') q = q.eq('metrics->>post_media_view_ads', '0')
    return q.order(p === 'facebook' ? 'metrics->reactions' : 'metrics->likes', { ascending: false, nullsFirst: false }).limit(50)
  })))
  if (found.some((r) => r.error)) return null
  return (found.flatMap((r) => r.data ?? []) as unknown as Omit<TopPost, 'score'>[])
    .map((p) => ({ ...p, score: ['likes', 'reactions', 'comments', 'shares', 'saved'].reduce((s, k) => s + (Number(p.metrics?.[k]) || 0), 0) }))
    .sort((a, b) => b.score - a.score).slice(0, 4)
}
// One account's posts published in [from, to], newest first, 12 at a time (full rows of 2, 3 and 4). RLS limits a client to their own pages.
export interface AcctPost { platform: string; post_id: string; caption: string | null; permalink: string | null; created_at: string; media_type: string | null; metrics: Partial<Record<string, number>> | null; picture?: string | null }
export async function listAccountPosts(platform: string, objectId: string, from: string, to: string, offset: number): Promise<{ rows: AcctPost[]; total: number }> {
  if (isDemo()) { const all = demoPosts(platform, from, to); return { rows: all.slice(offset, offset + 12), total: all.length } }
  const { data, error, count } = await withPicture((pic) => db().from('api_organic_posts').select(`platform,post_id,caption,permalink,created_at,media_type,metrics${pic}`, { count: 'exact' })
    .eq('platform', platform).eq('object_id', objectId).gte('created_at', `${from}T00:00:00+05:30`).lte('created_at', `${to}T23:59:59+05:30`)
    .order('created_at', { ascending: false }).order('post_id').range(offset, offset + 11))
  if (error) fail('Could not load the posts', error)
  return { rows: (data ?? []) as unknown as AcctPost[], total: count ?? 0 }
}
// The same boxes for chosen posts, 12 at a time: used when the reader looks at one group of the ring pie.
export async function listPostsByIds(platform: string, ids: string[]): Promise<AcctPost[]> {
  if (isDemo()) return demoPosts(platform, '0000', '9999').filter((p) => ids.includes(p.post_id))
  const { data, error } = await withPicture((pic) => db().from('api_organic_posts').select(`platform,post_id,caption,permalink,created_at,media_type,metrics${pic}`)
    .eq('platform', platform).in('post_id', ids).order('created_at', { ascending: false }).order('post_id'))
  if (error) fail('Could not load the posts', error)
  return (data ?? []) as unknown as AcctPost[]
}
// Every post of one account published in [from, to], oldest first, for the ring pie. Captions are read only for the posts it names.
export async function listRangePosts(platform: Platform, objectId: string, from: string, to: string): Promise<RangePost[]> {
  if (isDemo()) return demoPosts(platform, from, to).reverse()
  const page = (o: number) => db().from('api_organic_posts').select('post_id,created_at,media_type,metrics', { count: 'exact' })
    .eq('platform', platform).eq('object_id', objectId).gte('created_at', `${from}T00:00:00+05:30`).lte('created_at', `${to}T23:59:59+05:30`)
    .order('created_at').order('post_id').range(o, o + 999)
  const first = await page(0)
  const more = await Promise.all(Array.from({ length: Math.max(0, Math.ceil((first.count ?? 0) / 1000) - 1) }, (_, i) => page((i + 1) * 1000)))
  const bad = [first, ...more].find((r) => r.error)
  if (bad?.error) fail('Could not load the posts', bad.error)
  const rows = [first, ...more].flatMap((r) => r.data ?? []) as unknown as RangePost[]
  const named = [...new Set(POST_KEYS.flatMap((k) => topIds(platform, k, rows)))]
  if (named.length) {
    const { data } = await db().from('api_organic_posts').select('post_id,caption').eq('platform', platform).in('post_id', named)
    const text = new Map(((data ?? []) as { post_id: string; caption: string | null }[]).map((r) => [r.post_id, r.caption]))
    for (const r of rows) if (text.has(r.post_id)) r.caption = text.get(r.post_id)
  }
  return rows
}
// Who follows one account (migration 0035). null = the table is not there yet, or it could not be read.
export async function getAudience(platform: string, objectId: string): Promise<Audience | null> {
  if (isDemo()) return platform === 'instagram' ? { age: { '18-24': 1180, '25-34': 2240, '35-44': 1160, '45-54': 540, '55-64': 210, '65+': 90 }, gender: { F: 3020, M: 2310, U: 90 }, city: { 'Demo City A': 1900, 'Demo City B': 820, 'Demo City C': 610, 'Demo City D': 330, 'Demo City E': 140 }, country: { IN: 4980, AE: 260, GB: 90 } }
    : { city: { 'Demo City A': 900, 'Demo City B': 410 }, country: { IN: 2480, AE: 40 } }
  const { data, error } = await db().from('api_organic_audience').select('field,parts').eq('platform', platform).eq('object_id', objectId)
  return error ? null : Object.fromEntries(((data ?? []) as { field: string; parts: Record<string, number> }[]).map((r) => [r.field, r.parts]))
}
// Made-up organic data for ?demo=1. One Facebook post was boosted, so its blanks can be seen.
const demoPosts = (platform: string, from: string, to: string): AcctPost[] => Array.from({ length: 27 }, (_, i) => {
  const reel = i % 3 === 0, n = 40 + i * 7
  return { platform, post_id: `d${i}`, caption: `DEMO post ${i + 1}`, permalink: null, created_at: `${new Date(Date.now() + 330 * 6e4 - (i + 1) * 864e5).toISOString().slice(0, 10)}T06:00:00Z`, media_type: reel ? 'REELS' : i % 3 === 1 ? 'CAROUSEL_ALBUM' : 'IMAGE',
    metrics: platform === 'facebook' ? { post_media_view: n * 12, post_media_view_ads: i === 4 ? n * 9 : 0, post_total_media_view_unique: n * 9, reactions: n, comments: i, shares: 2, react_like: n - 6, react_love: 5, react_wow: 1 } : { views: n * 12, reach: n * 9, likes: n, comments: i, shares: 3, saved: 1, total_interactions: n + i + 4 } }
}).filter((p) => p.created_at.slice(0, 10) >= from && p.created_at.slice(0, 10) <= to)
const demoAd = (id: string, name: string, bm_status: number, funding_text: string | null): ApiAcct => ({ id, name, bm_status, currency: 'INR', client_id: `demo-client-${name.slice(-2, -1).toLowerCase()}`, portal: true, balance: 1200, amount_spent: 54000, spend_cap: null, funding_text })
const DEMO_ADS = [demoAd('act_900000001', 'DEMO Account A1', 1, 'Available balance (₹4,200.00 INR)'), demoAd('act_900000003', 'DEMO Account B1', 1, 'Visa ending 0000'), demoAd('act_900000004', 'DEMO Account C1', 3, 'Visa ending 0000'), demoAd('act_900000005', 'DEMO Account D1', 2, null)]
const DEMO_ORG = [
  { platform: 'instagram', object_id: 'demo-ig', name: 'DEMO Instagram', followers: 5640, last_error: null, synced_at: '2026-12-21T00:00:00Z' },
  { platform: 'facebook', object_id: 'demo-fb', name: 'DEMO Facebook Page', followers: 2600, last_error: null, synced_at: '2026-12-21T00:00:00Z' },
] as unknown as OrganicAccount[]
// Newest finished sync over all accounts the caller sees: tells an open page that new numbers have arrived.
export async function latestSync(): Promise<string | null> {
  if (isDemo()) return null
  const { data, error } = await db().rpc('portal_sync_status').limit(5000)
  if (error) return null
  return ((data ?? []) as { synced_at: string | null }[]).map((r) => r.synced_at).filter((x): x is string => !!x).sort().pop() ?? null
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
// Admin: ask GitHub Actions to run the API sync now (the force fetch). Separate from the live Refresh button.
export async function triggerApiSync(mode: 'manual' | 'backfill', range?: string, scope?: 'ads' | 'organic'): Promise<{ ok: boolean; message: string }> {
  const { data, error } = await callFunction<{ ok?: boolean; message?: string }>('trigger-api-sync', { body: { mode, range, scope } })
  if (error) return { ok: false, message: await functionErrorMessage(error) }
  return { ok: data?.ok ?? true, message: data?.message ?? 'API sync requested.' }
}

// ---------- Google Ads (tables google_*, migration 0031). RLS: a super admin sees every account, others only linked ones. ----------
export async function listGoogle(): Promise<{ accounts: GAccount[]; first: string | null; last: string | null }> {
  if (isDemo()) { const r = demo.googleRows('0000', '9999').rows; return { accounts: demo.googleAccounts(), first: r[0]?.date ?? null, last: r[r.length - 1]?.date ?? null } }
  const edge = (up: boolean) => db().from('google_daily').select('date').order('date', { ascending: up }).limit(1)
  const [acc, links, runs, a, b] = await Promise.all([
    db().from('google_ad_accounts').select('customer_id, name, currency, status').order('name'),
    db().from('google_links').select('customer_id, client_id'),
    db().from('google_sync_runs').select('customer_id, finished_at, status').neq('status', 'running').order('started_at', { ascending: false }).limit(1000),
    edge(true), edge(false),
  ])
  for (const r of [acc, links, runs, a, b]) if (r.error) fail('Could not load the Google Ads accounts', r.error)
  const owner = new Map((links.data ?? []).map((l) => [l.customer_id, l.client_id]))
  return { first: a.data?.[0]?.date ?? null, last: b.data?.[0]?.date ?? null, accounts: (acc.data ?? []).map((x) => {
    const run = (runs.data ?? []).find((r) => r.customer_id === x.customer_id)
    return { id: x.customer_id, name: x.name || x.customer_id, currency: x.currency || 'INR', status: x.status ?? '', client_id: owner.get(x.customer_id) ?? null, at: run?.finished_at ?? null, ok: run ? run.status === 'success' : null }
  }) }
}
// Daily rows for a range: every account, or one account with its conversion types and reach as well.
export async function getGoogle(from: string, to: string, id?: string): Promise<{ rows: GRow[]; kinds: GConv[]; reach: GReach[] }> {
  if (isDemo()) return demo.googleRows(from, to, id)
  const all = async (table: string, cols: string, order: string[]): Promise<Record<string, any>[]> => {
    const out: Record<string, any>[] = []
    for (;;) {
      let q = db().from(table).select(cols, { count: 'exact' }).gte('date', from).lte('date', to)
      if (id) q = q.eq('customer_id', id)
      for (const o of order) q = q.order(o)
      const { data, error, count } = await q.range(out.length, out.length + DAILY_PAGE - 1)
      if (error) fail('Could not load the Google Ads numbers', error)
      out.push(...((data ?? []) as Record<string, any>[]))
      if (out.length >= (count ?? 0)) return out
      if (!data?.length) throw new Error('Some Google Ads rows did not load. Try again.')
    }
  }
  const key = ['customer_id', 'date', 'campaign_id']
  const [rows, kinds, reach] = await Promise.all([
    all('google_daily', 'customer_id,date,campaign_id,campaign_name,campaign_status,channel_type,spend,impressions,clicks,conversions,conversions_value,video_views', key),
    id ? all('google_conversions_daily', 'action_id,action_name,category,conversions,conversions_value', [...key, 'action_id']) : [],
    id ? db().from('google_reach').select('date_start,date_stop,unique_users,frequency').eq('customer_id', id) : { data: [], error: null },
  ])
  if (reach.error) fail('Could not load reach', reach.error)
  return { rows: rows as GRow[], kinds: kinds as GConv[], reach: (reach.data ?? []) as GReach[] }
}
export async function setGoogleLink(id: string, clientId: string | null): Promise<void> {
  if (isDemo()) throw demo.readOnlyError('Linking an account')
  const { data } = await db().auth.getSession()
  const { error } = clientId
    ? await db().from('google_links').upsert({ customer_id: id, client_id: clientId, linked_by: data.session?.user.id ?? null, linked_at: new Date().toISOString() }, { onConflict: 'customer_id' })
    : await db().from('google_links').delete().eq('customer_id', id)
  if (error) fail('Could not save the link', error)
}
