// @ts-nocheck
/* TSM Client Portal: UI layer. Port of design/mockup-v2.html (markup and CSS unchanged).
   Every number comes from ./data. Nothing here is hardcoded sample data. */
import {
  isDemo, getMe, NoProfileError, signInWithPassword, signInWithGoogle, signOut, sendPasswordReset, onAuthChange, takeSignOutReason,
  listClients, setRole, setNewPassword, deleteLogin, assignClients, resetPassword, setMineMode, listAccounts, listGroupAccounts, listAdminActions, removeClientAccess, addToPortal, isLost, lostEnabled, loadLost, setClientsLost, listKnownGroups, setClientGroup, grantClients, getDaily, listSyncRuns, triggerRefresh, listPeople, inviteUser, revokeUser, getRoleSettings, setRoleSettings, setAdminLimit, assignClient, assignOrganic, goneClients,
  apiOnly, listRangePosts, listPostsByIds, getAudience, listPostTotals, latestSync, getDailyAll, listTopPosts, listAccountPosts, listApiAccounts, type ApiAcct, deleteGroup, listOrganicLinks, listOrganicLost, setOrganicLinks, setOrganicLost, listApiSyncToday, triggerApiSync,
  hasDailyData, getDataBounds, getRecentCampaignStatus, resultKind,
} from './data';
import { FIELD, biggest, canFilter, fieldsFor, filtered, followerParts, moves, percents, postParts, type Filters, type Metric } from './ring-rules.ts';
import { drawRings, type Ring } from './ring-pie';
import { googleOn, listGoogle, getGoogle, setGoogleLink } from './data';
import { addUpG, googleCampaigns, googleDays, googleKinds, plain, reachFor } from './google-rules';
import { parseFunds } from './data';
import type { Me, AdAccount, Client, GAccount, DailyRow, SyncRun, Person, Role, RoleSettings } from './types';

import { emailScope, mainKind, monthRows, monthStart, monthToDate, stagesOf, summaryText, viewsOnly } from './report-rules';
import { fromResetLink, googleSignIn, linkExpired } from './supabase';
import { paySummary } from './balance';
import { mountPictures, pictureSrc, previewSrc } from './post-preview';
import { addUp, beforeOf, postNumbers, syncRange, type PostKey, type PostTotal } from './social-rules';

/* ---------- assets & icons ---------- */
// Every icon in src/icons by file name, bundled with the app so none of them waits for another website.
const SVGS = import.meta.glob('./icons/*.svg', { eager: true, query: '?url', import: 'default' }) as Record<string, string>;
const SVG = (k: string) => SVGS[`./icons/${k}.svg`];
const ASSET = {
  tsmFull: '/assets/tsm-logo-on-dark.png',
  tsmFullLight: '/assets/tsm-logo-on-light.png', // new UI: the sidebar and top bar are light
  tsmMark: '/assets/tsm-mark-square.png',
  meta: SVG('brand-meta'),
  googleAds: SVG('brand-googleAds'),
  googleG: SVG('brand-googleG'),
  seo: SVG('brand-seo'),
};

/* ---------- constants ---------- */
const PRESETS: Record<string, { label: string; days?: number }> = {
  '7d': { label: 'Last 7 days', days: 7 },
  '14d': { label: 'Last 14 days', days: 14 },
  '28d': { label: 'Last 28 days', days: 28 },
  '30d': { label: 'Last 30 days', days: 30 },
  tm: { label: 'This month' },
  lm: { label: 'Last month' },
  life: { label: 'Lifetime' }, // daily mode only: first to last date with data
};
// With no daily rows at all, only this range is offered.
const LIVE_PRESET = '28d';
// Daily mode: the account has rows in api_daily_insights, so every range is real.
// state.daily / state.bounds are filled by loadDailyFlags() before the picker is drawn.
const dailyMode = (): boolean => {
  if (isDemo()) return false;
  if (state.view === 'google') return true;
  if (state.view === 'client') { const a = currentAccount(); return !!a && !!state.daily[a.id]; }
  return state.accounts.some((a: AdAccount) => state.daily[a.id]);
};
// Data span for the current view: the account's own span on a client page, else the union over daily accounts.
function boundsForView(): { first: string; last: string } | null {
  if (state.view === 'google') return state.gAccts?.first ? { first: state.gAccts.first, last: state.gAccts.last } : null;
  if (isDemo() || !dailyMode()) return null;
  const ids = state.view === 'client' ? [currentAccount()?.id].filter(Boolean) : state.accounts.filter((a: AdAccount) => state.daily[a.id]).map((a: AdAccount) => a.id);
  const spans = ids.map((id: string) => state.bounds[id]).filter((b: any) => b && b.first && b.last);
  if (!spans.length) return null;
  return { first: spans.map((b: any) => b.first).sort()[0], last: spans.map((b: any) => b.last).sort().pop() };
}
const presetOptions = (): Record<string, { label: string; days?: number }> => {
  if (isDemo()) return Object.fromEntries(Object.entries(PRESETS).filter(([k]) => k !== LIVE_PRESET && k !== 'life'));
  return { ...PRESETS };
};
const VS_WORD: Record<string, string> = { '7d': 'previous 7 days', '14d': 'previous 14 days', '28d': 'previous 28 days', '30d': 'previous 30 days', tm: 'same days last month', lm: 'the month before', life: 'the period before', custom: 'previous period' };
const NOUN: Record<string, { s: string; p: string; P: string; icon: string }> = {
  leads: { s: 'lead', p: 'leads', P: 'Leads', icon: 'lead' },
  calls: { s: 'call', p: 'calls', P: 'Calls', icon: 'call' },
  messages: { s: 'chat', p: 'chats', P: 'Chats', icon: 'message' },
  results: { s: 'result', p: 'results', P: 'Results', icon: 'chart' },
};
const COOLDOWN_MS = 10 * 60 * 1000; // matches the server-side cooldown in trigger-api-sync
const ROW_TTL_MS = 2 * 60 * 1000;
const DAY_MS = 864e5;
const LOW_FUNDS_DAYS = 5;

/* ---------- helpers ---------- */
const esc = (s: unknown) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]!));
const i3d = (k: string, s = 28) => (SVG(k) ? `<span class="ic-chip" style="width:${s}px;height:${s}px"><img src="${SVG(k)}" alt=""></span>` : '');
const ph = (n: string, cls = '') => `<i class="ph ph-${n} ${cls}" aria-hidden="true"></i>`;
// Facebook and Instagram logos side by side (sidebar entry of the test site).
const FBIG_ICON = '<span class="brand-ic"><svg width="26" height="24" viewBox="0 0 26 24" aria-hidden="true"><circle cx="8" cy="12" r="7.5" fill="#1877F2"/><path fill="#fff" d="M9.1 19.5v-6.2h2.1l.3-2.4H9.1V9.4c0-.7.2-1.2 1.2-1.2h1.3V6.1c-.2 0-1-.1-1.9-.1-1.9 0-3.1 1.100-3.1 3.200v1.700H4.600v2.400h2v6.200z"/><defs><linearGradient id="ig" x1="0" y1="1" x2="1" y2="0"><stop offset="0" stop-color="#FEDA75"/><stop offset=".35" stop-color="#FA7E1E"/><stop offset=".6" stop-color="#D62976"/><stop offset="1" stop-color="#4F5BD5"/></linearGradient></defs><rect x="14" y="8" width="11" height="11" rx="3.200" fill="url(#ig)"/><circle cx="19.500" cy="13.500" r="2.500" fill="none" stroke="#fff" stroke-width="1.100"/><circle cx="22.200" cy="10.700" r=".7" fill="#fff"/></svg></span>';
const brand = (k: keyof typeof ASSET, crop?: boolean) => `<span class="brand-ic ${crop ? 'crop' : ''}"><img src="${ASSET[k]}" alt="" height="24"></span>`;
const errMsg = (e: unknown) => (e && (e as Error).message) || String(e) || 'Something went wrong.';
const pad = (n: number) => String(n).padStart(2, '0');
const isoOf = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const parseISO = (s: string) => { const [y, m, d] = s.split('-').map(Number); return new Date(y, m - 1, d); };
const addDays = (d: Date, n: number) => { const x = new Date(d); x.setDate(x.getDate() + n); return x; };
// Today's date in IST (the ad accounts' timezone), so ranges match Meta whatever timezone the browser is in.
const IST_OFFSET_MS = 330 * 60_000;
const todayDate = () => { const t = new Date(Date.now() + IST_OFFSET_MS); return new Date(t.getUTCFullYear(), t.getUTCMonth(), t.getUTCDate()); };
// IST wall-clock helpers: the hour and calendar day in Asia/Kolkata, whatever the browser's timezone is.
const istHour = (d: Date) => new Date(d.getTime() + IST_OFFSET_MS).getUTCHours();
const istDayKey = (d: Date) => { const t = new Date(d.getTime() + IST_OFFSET_MS); return `${t.getUTCFullYear()}-${t.getUTCMonth()}-${t.getUTCDate()}`; };
const sameISTDay = (a: Date, b: Date) => istDayKey(a) === istDayKey(b);
const fmtDY = (d: Date) => d.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' });
const daysBetween = (a: Date, b: Date) => Math.round((b.getTime() - a.getTime()) / DAY_MS);
const sameDay = (a: Date, b: Date) => a.getFullYear() === b.getFullYear() && a.getMonth() === b.getMonth() && a.getDate() === b.getDate();
const fmtD = (d: Date) => d.toLocaleDateString('en-GB', { day: 'numeric', month: 'short' });
// Exact range for labels: "6 Nov – 3 Dec 2026", or "6 Nov 2025 – 3 Jan 2026" across a year end.
const fmtRange = (from: Date, to: Date) => from.getFullYear() === to.getFullYear()
  ? `${fmtD(from)} – ${fmtD(to)} ${to.getFullYear()}`
  : `${fmtD(from)} ${from.getFullYear()} – ${fmtD(to)} ${to.getFullYear()}`;
const fmtDT = (iso?: string | null) => (iso ? new Date(iso).toLocaleString('en-IN', { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit', timeZone: 'Asia/Kolkata' }) : 'not yet');
const money = (n: number | null, cur = 'INR', dec = 0) => (n == null || isNaN(n) ? '—' : new Intl.NumberFormat('en-IN', { style: 'currency', currency: cur || 'INR', minimumFractionDigits: dec, maximumFractionDigits: dec }).format(n));
const inr = (n: number | null, cur = 'INR') => money(n, cur, 0);
const inr2 = (n: number | null, cur = 'INR') => money(n, cur, 2);
const num = (n: number | null) => (n == null || isNaN(n) ? '—' : Math.round(n).toLocaleString('en-IN'));
const cnt = (n: number) => n.toLocaleString('en-IN', { maximumFractionDigits: 1 }); // Google shares one conversion between ads, so 2.5 is a real count
const pct = (n: number | null) => (n == null || isNaN(n) ? '—' : (n * 100).toFixed(2) + '%');
// Indian units for large money values only (Cr, L); smaller values are written in full, so K never sits beside L or Cr.
const compact = (n: number) => (n >= 1e7 ? (n / 1e7).toFixed(2) + ' Cr' : n >= 1e5 ? (n / 1e5).toFixed(2) + ' L' : Math.round(n).toLocaleString('en-IN'));
// Singular or plural by count: "1 lead", "2 leads".
const pl = (n: number, one: string, many: string) => (n === 1 ? one : many);
// Word for a result kind after a count. Reach counts people, so one reach is one person reached.
const kindWord = (k: any, n: number) => (n === 1 ? (k.key === 'reach' ? 'person reached' : k.key === 'fb_visit' ? k.label : k.label.toLowerCase()) : k.plural);
const initials = (s: string) => String(s || '?').replace(/^Dr\.\s*/, '').split(/\s+/).map((w) => w[0]).slice(0, 2).join('').toUpperCase();
const firstName = (s: string) => String(s || '').trim().split(/\s+/)[0] || 'there';
const shortName = (a: AdAccount) => (a.name.split('· ')[1] || a.name).trim();
// One name for an account everywhere: menu, picker and warnings.
const acctLabel = (a: AdAccount) => (a.is_group ? (/only/.test(a.client_name) ? `All accounts (${a.client_name.replace(/^.*, (?=\w+ accounts only)/, '')})` : 'All accounts') : shortName(a));
const runway = (dl: number) => (dl < 1.5 ? 'about a day' : dl < 14 ? `about ${Math.round(dl)} days` : dl < 60 ? `about ${Math.round(dl / 7)} weeks` : '2 months or more');
const greeting = () => { const h = istHour(new Date()); return h < 12 ? 'Good morning' : h < 17 ? 'Good afternoon' : 'Good evening'; };
const dlt = (a: number | null, b: number | null) => (a != null && b != null && b !== 0 ? (a - b) / b : null);
const isAdmin = () => state.role === 'admin'; // staff: super admin or admin
const isSuper = () => state.me?.role === 'super_admin';
const canGroups = () => isAdmin(); // super admins and admins can add, edit and delete groups
const ROLE_LABEL: Record<Role, string> = { super_admin: 'Super admin', admin: 'Admin', client: 'Client' };

/* ---------- state ---------- */
const state: any = {
  screen: 'boot', // boot | login | app
  me: null as Me | null,
  role: 'client' as 'admin' | 'client',
  accounts: [] as AdAccount[],
  groupAccts: [] as AdAccount[], // combined "All accounts" views, one per client group (display only)
  clients: [] as Client[],
  people: null as Person[] | null,
  syncRuns: [] as SyncRun[],
  apiSync: null as Awaited<ReturnType<typeof listApiSyncToday>>,
  view: 'home',
  clientId: null as string | null,
  accountId: null as string | null,
  preset: '30d',
  custom: null as { from: string; to: string } | null,
  daily: {} as Record<string, boolean>, // account id -> has daily campaign rows (live)
  bounds: {} as Record<string, { first: string | null; last: string | null }>, // account id -> first/last data date
  boundsAt: {} as Record<string, number>,
  recent: {} as Record<string, Map<string, string>>, // account id -> campaign id -> status, for campaigns with spend in the last 7 data days
  boundsErr: {} as Record<string, string>,
  metric: 'leads',
  q: '',
  filter: 'all',
  goal: '', // result card picked on a client page: the graph and the campaign list follow it. Ignored when the account has none of it
  campFilter: 'all', // campaign status filter on a client page: all | active | paused | notactive | archived | deleted
  projOpen: true,
  metaOpen: true,
  dateOpen: null as string | null,
  sideOpen: false,
  collapsed: false,
  refreshing: false,
  cooldownUntil: 0,
  accessTab: 'people',
  canGroups: false, // an admin allowed to manage groups (a super admin always can)
  roleSettings: undefined as RoleSettings | null | undefined, // undefined = not loaded, null = migration 0011 not applied
  admKind: 'meta', admQ: '', admOnly: false, admOpen: '', // Admins tab: account type, search, only chosen, open admin
  apiQ: '', socQ: '', fetchRange: 'last_7',
  gAccts: undefined as any, gSel: null as string | null, gData: {} as Record<string, any>, // Google Ads: accounts (undefined = loading, null = failed), the open one, rows by account and range
  orgTotals: {} as Record<string, any>,
  cliKind: 'meta' as 'meta' | 'facebook' | 'instagram' | 'google', orgLinks: undefined as Map<string, string> | undefined | null, orgLost: undefined as Set<string> | undefined | null,
  apiAccts: undefined as any, // test site: undefined = loading, null = unavailable
  orgDays: {} as Record<string, any>, orgMetric: 'views' as Metric, socMode: 'all' as 'all' | 'facebook' | 'instagram', socSel: null as string | null, orgPosts: {} as Record<string, any>,
  menu: null as 'bell' | 'mail' | null, more: false,
  present: false, // staff look at one client's page exactly as the client sees it: no menu, no other client's name
  monthsErr: {} as Record<string, boolean>, orgLinksErr: false, updating: false, pwCancel: false,
  apiPay: 'all', apiStatus: 'all', // dropdown filters on the Meta Ads list: payment type and Business Manager status
  // The ring pie of one account: its posts by account and range, who follows it, the rings picked (four places, so a ring keeps its colour), and what the reader pressed.
  orgRange: {} as Record<string, any>, orgAud: {} as Record<string, any>, ringSel: {} as Record<string, (string | null)[]>, ringFlt: { key: '', f: {} as Filters }, ringCmp: false, ringPick: false, ringNew: false,
  socShow: 50, acctPosts: {} as Record<string, any>, // Organic: accounts listed so far, and one account's posts by account and range
  apiFilter: 'all', apiFrom: '', apiTo: '',
  apiBusy: false,
  actions: undefined as any, // undefined = not loaded, null = log table missing, array = rows
  modal: null as { kind: string; arg?: string } | null,
  draft: null as any,
  removeArmed: false,
  authError: '',
  authBusy: false,
  loginEmail: '',
  dataError: null as string | null,
  bootError: null as string | null,
  bootRetrying: false,
  notif: { fail: true, funds: true, weekly: false },
};
const store = {
  get(k: string) { try { return localStorage.getItem(k); } catch (e) { return null; } },
  set(k: string, v: string) { try { localStorage.setItem(k, v); } catch (e) { /* private mode: ignore */ } },
};
state.collapsed = store.get('tsm.side') === '1';
// Light or dark, chosen by a super admin in Settings and kept on this device.
const applyTheme = (t: string | null) => { document.documentElement.dataset.theme = t === 'dark' ? 'dark' : 'light'; };
applyTheme(store.get('tsm.theme'));
const logoSrc = () => (document.documentElement.dataset.theme === 'dark' ? ASSET.tsmFull : ASSET.tsmFullLight);
{
  const dp = store.get('tsm.defaultRange');
  if (dp && PRESETS[dp]) state.preset = dp;
  // Live: ensureData() drops to the last 28 days if the account has no daily rows.
  try { const n = JSON.parse(store.get('tsm.notif') || 'null'); if (n) state.notif = { ...state.notif, ...n }; } catch (e) { /* ignore */ }
}

const mqPhone = matchMedia('(max-width:720px), (max-height:480px)'); // a phone held sideways is still a phone
const mqTablet = matchMedia('(min-width:721px) and (max-width:1180px) and (min-height:481px)');
const isPhone = () => mqPhone.matches;
const rail = () => !isPhone() && (state.collapsed || mqTablet.matches);

/* ---------- accounts & clients ---------- */
const clientAccounts = (cid: string) => state.accounts.filter((a: AdAccount) => a.client_id === cid);
const allAccts = (): AdAccount[] => [...state.accounts, ...state.groupAccts];
// Accounts the dropdown offers for a client: its group's combined view first, then every member account.
// A client outside any group just sees its own accounts.
const dropdownAccounts = (cid: string): AdAccount[] => {
  if (!isAdmin()) return [...state.groupAccts.filter((g: AdAccount) => g.group_id === 'mine'), ...state.accounts];
  const own = clientAccounts(cid);
  const gid = own.find((a) => a.group_id)?.group_id;
  if (!gid) return own;
  const combined = state.groupAccts.filter((g: AdAccount) => g.group_id === gid);
  return [...combined, ...state.accounts.filter((a: AdAccount) => a.group_id === gid)];
};
const currentAccount = (): AdAccount | null =>
  allAccts().find((a: AdAccount) => a.id === state.accountId) || clientAccounts(state.clientId || '')[0] || (isAdmin() && state.accountId ? null : state.accounts[0]) || null; // staff never land on another client by accident
const clientInfo = (id: string | null): Client => {
  const c = state.clients.find((x: Client) => x.id === id);
  if (c) return c;
  const a = state.accounts.find((x: AdAccount) => x.client_id === id);
  return { id: id || '', name: a?.client_name || 'Client', industry: a?.industry ?? null, status: 'active' };
};
const clientList = (): Client[] => {
  if (state.clients.length) return goneClients.length ? state.clients.filter((c: Client) => !goneClients.some((g) => g.id === c.id)) : state.clients;
  const seen = new Map<string, Client>();
  state.accounts.forEach((a: AdAccount) => { if (!seen.has(a.client_id)) seen.set(a.client_id, clientInfo(a.client_id)); });
  return [...seen.values()];
};
const setAccount = (id: string) => {
  const a = allAccts().find((x: AdAccount) => x.id === id);
  state.accountId = id;
  if (a) state.clientId = a.client_id;
};

/* ---------- date ranges ---------- */
function rangeInfo() {
  const t = todayDate();
  const p = state.preset;
  let from: Date, to: Date;
  const span = p === 'life' ? boundsForView() : null;
  if (p === 'custom' && state.custom) { from = parseISO(state.custom.from); to = parseISO(state.custom.to); }
  else if (p === 'life') { from = span ? parseISO(span.first) : t; to = span ? parseISO(span.last) : t; }
  else if (p === 'tm') ({ from, to } = monthToDate(t));
  else if (p === 'lm') { from = new Date(t.getFullYear(), t.getMonth() - 1, 1); to = new Date(t.getFullYear(), t.getMonth(), 0); }
  else { const n = PRESETS[p]?.days ?? 30; to = addDays(t, -1); from = addDays(to, -(n - 1)); } // ends yesterday, as in Meta Ads Manager
  const days = daysBetween(from, to) + 1;
  let pFrom: Date, pTo: Date;
  if (p === 'tm') {
    ({ pFrom, pTo } = monthToDate(t));
  } else if (p === 'lm') {
    pFrom = new Date(t.getFullYear(), t.getMonth() - 2, 1);
    pTo = new Date(t.getFullYear(), t.getMonth() - 1, 0);
  } else {
    pTo = addDays(from, -1);
    pFrom = addDays(pTo, -(days - 1));
  }
  const label = fmtRange(from, to);
  const periodLabel = p === 'custom' ? 'Custom range' : PRESETS[p]?.label || 'Last 30 days';
  return {
    label, periodLabel, days,
    fromS: isoOf(from), toS: isoOf(to), pFromS: isoOf(pFrom), pToS: isoOf(pTo),
    W: { from: isoOf(addDays(t, -7)), to: isoOf(addDays(t, -1)) }, // 7 complete IST days ending yesterday, for funds run-rate
  };
}
const vsWord = () => VS_WORD[state.preset] || 'previous period';

/* ---------- data cache (rows come from getDaily, never from sample data) ---------- */
const rowCache = new Map<string, { at: number; rows: DailyRow[] }>();
const inflight = new Map<string, Promise<DailyRow[]>>();
const rowKey = (acc: string, from: string, to: string) => `${acc}|${from}|${to}`;
function cachedRows(acc: string, from: string, to: string): DailyRow[] | undefined {
  return rowCache.get(rowKey(acc, from, to))?.rows;
}
function loadRows(acc: string, from: string, to: string, force = false): Promise<DailyRow[]> {
  const k = rowKey(acc, from, to);
  const hit = rowCache.get(k);
  if (hit && !force && Date.now() - hit.at < ROW_TTL_MS) return Promise.resolve(hit.rows);
  const running = inflight.get(k);
  if (running) return running;
  const p = getDaily(acc, from, to)
    .then((rows: DailyRow[]) => { rowCache.set(k, { at: Date.now(), rows: rows || [] }); inflight.delete(k); return rows || []; })
    .catch((err: unknown) => { inflight.delete(k); throw err; });
  inflight.set(k, p);
  return p;
}
function dataFor(accId: string) {
  const R = rangeInfo();
  return {
    cur: cachedRows(accId, R.fromS, R.toS),
    prev: cachedRows(accId, R.pFromS, R.pToS),
    week: cachedRows(accId, R.W.from, R.W.to),
  };
}
function neededLoads(): [string, string, string][] {
  const R = rangeInfo();
  let accs: AdAccount[] = [];
  if (isAdmin() && ['home', 'meta', 'apimeta'].includes(state.view)) accs = state.accounts;
  else if (state.view === 'client') { const a = currentAccount(); if (a) accs = [a]; }
  const plan: [string, string, string][] = [];
  accs.forEach((a) => plan.push([a.id, R.fromS, R.toS], [a.id, R.pFromS, R.pToS], [a.id, R.W.from, R.W.to]));
  state.accounts.filter((a: AdAccount) => a.balance != null && !accs.includes(a)).forEach((a: AdAccount) => plan.push([a.id, R.W.from, R.W.to]));
  return plan;
}
// Staff: when many accounts need the same dates, one read fills the cache for all of them. Returns what it has loaded.
async function loadAllRows(plan: [string, string, string][], force: boolean): Promise<Set<string>> {
  const ranges = new Map<string, [string, string, string][]>(), done = new Set<string>();
  for (const p of plan) {
    const hit = rowCache.get(rowKey(...p));
    if (state.daily[p[0]] && (force || !hit || Date.now() - hit.at >= ROW_TTL_MS)) ranges.set(`${p[1]}|${p[2]}`, [...(ranges.get(`${p[1]}|${p[2]}`) || []), p]);
  }
  await Promise.all([...ranges.values()].filter((list) => list.length > 6).map(async (list) => {
    const all = await getDailyAll(list[0][1], list[0][2]);
    for (const p of list) { rowCache.set(rowKey(...p), { at: Date.now(), rows: all.get(p[0]) || [] }); done.add(rowKey(...p)); }
  }));
  return done;
}
// Which accounts have daily rows, and their first/last dates. Bounds are re-read after 2 minutes.
const BOUNDS_TTL_MS = 2 * 60 * 1000;
// Returns false when any account's daily check failed. A failed account keeps its previous flag.
async function loadDailyFlags(force = false): Promise<boolean> {
  if (isDemo() || !state.accounts.length) return true;
  const results = await Promise.all(allAccts().map(async (a: AdAccount) => {
    const s = await hasDailyData(a.id);
    if (s === 'error') return false;
    state.daily[a.id] = s === 'has';
    return true;
  }));
  const allOk = results.every(Boolean);
  const now = Date.now();
  // Campaign statuses are only shown on an account's page, so the test site's home does not load them for every account.
  const open = state.view === 'client' ? currentAccount()?.id : null;
  const wantStatus = (a: AdAccount) => !apiOnly || a.id === open;
  await Promise.all(allAccts()
    .filter((a: AdAccount) => state.daily[a.id] && (force || !state.boundsAt[a.id] || now - state.boundsAt[a.id] > BOUNDS_TTL_MS || (wantStatus(a) && !state.recent[a.id])))
    .map(async (a: AdAccount) => {
      try {
        state.bounds[a.id] = await getDataBounds(a.id);
        state.boundsAt[a.id] = now;
        const lastDay = state.bounds[a.id]?.last;
        if (wantStatus(a)) {
          // Counted back from yesterday, not from the account's last day: a campaign that stopped in October is not "Active".
          state.recent[a.id] = lastDay ? await getRecentCampaignStatus(a.id, isoOf(addDays(todayDate(), -1))) : new Map();
        }
        delete state.boundsErr[a.id];
      } catch (e) {
        console.warn('Could not read the data span:', e);
        state.boundsErr[a.id] = errMsg(e) || 'Could not check the data range.';
      }
    }));
  return allOk;
}
async function ensureData(force = false) {
  try {
    const dailyOk = await loadDailyFlags(force);
    const plan = neededLoads();
    const done = isAdmin() && !isDemo() ? await loadAllRows(plan, force) : new Set<string>();
    await Promise.all(plan.map((p) => loadRows(...p, force && !done.has(rowKey(...p)))));
    state.dataError = dailyOk ? null : 'Could not check which accounts have daily data. Showing the last known view.';
  } catch (e) {
    state.dataError = errMsg(e);
  }
  render();
}

/* ---------- metrics ---------- */
// Headline rows: outcome kinds only (leads, registrations, conversations...). A range with no outcome rows at all
// counts its unclassified 'result' rows instead. Reach, profile visits, link clicks and video views never count here.
function headlineSet(rows: DailyRow[] = []): (r: DailyRow) => boolean {
  const hasOutcome = rows.some((r) => resultKind(r.result_action).isOutcome);
  return hasOutcome ? (r) => resultKind(r.result_action).isOutcome : (r) => resultKind(r.result_action).key === 'result';
}
function agg(rows: DailyRow[] = []) {
  const isHead = headlineSet(rows);
  let spend = 0, results = 0, spendR = 0, heads = 0, clicks = 0, impr = 0;
  for (const r of rows) {
    const s = Number(r.spend) || 0;
    spend += s;
    clicks += Number(r.clicks) || 0;
    impr += Number(r.impressions) || 0;
    if (isHead(r)) { results += Number(r.results) || 0; spendR += s; heads++; }
  }
  return {
    spend, results, heads, clicks, impr,
    cpr: results > 0 ? spendR / results : null,
    ctr: impr > 0 ? clicks / impr : null,
    cpc: clicks > 0 ? spend / clicks : null,
    c2r: clicks > 0 && heads > 0 ? results / clicks : null,
  };
}
// Run-rate from the 7 complete IST days ending yesterday (calc). Null when the account has no balance or no spend.
function daysLeft(a: AdAccount, week?: DailyRow[]): number | null {
  if (a.balance == null || !week) return null;
  const avg = agg(week).spend / 7;
  return avg > 0 ? a.balance / avg : null;
}
// Per-kind totals. Each kind keeps its own spend, so its cost is spend ÷ its own results.
function kindsOf(rows: DailyRow[] = [], keep: (r: DailyRow) => boolean = () => true) {
  const m = new Map<string, any>();
  for (const r of rows) {
    if (!keep(r)) continue;
    const k = resultKind(r.result_action);
    let x = m.get(k.key);
    if (!x) { x = { ...k, results: 0, spend: 0, impr: 0, rows: 0 }; m.set(k.key, x); }
    x.results += Number(r.results) || 0;
    x.spend += Number(r.spend) || 0;
    x.impr += Number(r.impressions) || 0;
    x.rows++;
  }
  // A type with no results and no spend in the range (idle campaigns) is noise, not a "0 conversations" line.
  return [...m.values()].filter((k) => k.results > 0 || k.spend > 0)
    .sort((a, b) => (Number(b.isOutcome) - Number(a.isOutcome)) || b.results - a.results);
}
// The headline for a range: only the headline kinds, added together.
function headlineOf(rows: DailyRow[] = []) {
  const kinds = kindsOf(rows, headlineSet(rows));
  const results = kinds.reduce((s, k) => s + k.results, 0);
  const spend = kinds.reduce((s, k) => s + k.spend, 0);
  return { heads: kinds.reduce((s, k) => s + k.rows, 0), results, spend, cpr: results > 0 ? spend / results : null, kinds };
}
// Adds several kind lists together (per account -> per client, per client -> admin totals).
function mergeKinds(lists: any[][]) {
  const m = new Map<string, any>();
  for (const list of lists) for (const k of list) {
    let x = m.get(k.key);
    if (!x) { x = { ...k, results: 0, spend: 0 }; m.set(k.key, x); }
    x.results += k.results;
    x.spend += k.spend;
  }
  return [...m.values()].sort((a, b) => b.results - a.results);
}
const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);
const KIND_ICON: Record<string, string> = { lead: 'lead', registration: 'lead', conversation: 'message', call: 'call', reach: 'reach', video_view: 'eye', engagement: 'heart', page_view: 'house', link_click: 'cpc', profile_visit: 'people', fb_visit: 'post' };
const kindName = (k: any) => (k.key === 'result' ? 'Other ads' : cap(k.plural));
// Wording for a headline: the one kind when it is the only one, else generic outcome wording.
function nounFor(kinds: any[]) {
  if (kinds.length === 1) {
    const k = kinds[0];
    return { s: kindWord(k, 1), p: k.plural, P: cap(k.plural), icon: KIND_ICON[k.key] || 'chart' };
  }
  return { s: 'result', p: 'results', P: 'Results', icon: 'chart' };
}
// One line for an account: "6,287 registrations · ₹627.00 each", or a plain note when nothing counts.
function headlineLine(t: any, H: any, cur: string) {
  if (!t.heads) return 'No outcome results in this range';
  const kinds = H.kinds || [];
  if (kinds.length > 1) {
    // Never add unlike results: lead with the kind the money went to, mention the rest.
    const main = [...kinds].sort((a: any, b: any) => b.spend - a.spend)[0];
    const each = main.results > 0 ? ' · ' + inr2(main.spend / main.results, cur) + ' each' : '';
    const more = kinds.length - 1;
    return `${num(main.results)} ${kindWord(main, main.results)}${each} · +${more} other type${more > 1 ? 's' : ''}`;
  }
  const word = kinds.length === 1 ? kindWord(kinds[0], t.results) : (t.results === 1 ? 'result' : 'results');
  return `${num(t.results)} ${word}${t.cpr != null ? ' · ' + inr2(t.cpr, cur) + ' each' : ''}`;
}
function dayAgg(rows: DailyRow[] = []) {
  const isHead = headlineSet(rows);
  const m = new Map<string, any>();
  for (const r of rows) {
    let x = m.get(r.date);
    if (!x) { x = { date: r.date, d: parseISO(r.date), spend: 0, results: 0, spendR: 0, clicks: 0, impr: 0 }; m.set(r.date, x); }
    const s = Number(r.spend) || 0;
    x.spend += s;
    if (isHead(r)) { x.results += Number(r.results) || 0; x.spendR += s; }
    x.clicks += Number(r.clicks) || 0;
    x.impr += Number(r.impressions) || 0;
  }
  return [...m.values()]
    .sort((a, b) => (a.date < b.date ? -1 : 1))
    .map((x) => ({ ...x, cpr: x.results > 0 ? x.spendR / x.results : null }));
}
// Campaign state shown next to each campaign. Meta's status is stored on each daily row when it is written,
// so it is only current for campaigns with spend in the last 7 data days (state.recent). A campaign that
// is stored as ACTIVE but has had no recent spend is shown as "No recent spend", never as Active.
function campaignState(accId: string, c: any): { label: string; cls: string; icon: string; tip: string } | null {
  if (isDemo() || !c.status) return null;
  const fresh = state.recent[accId]?.get(c.id);
  const st = (fresh || c.status || '').toUpperCase();
  if (['ARCHIVED', 'DELETED'].includes(st)) return { label: 'Closed', cls: 'bad', icon: 'arrow-down', tip: 'Archived or deleted in Meta' };
  if (st.includes('PAUSED')) return { label: 'Paused', cls: 'care', icon: 'pause', tip: 'Paused in Meta' };
  if (st === 'ACTIVE') {
    return fresh
      ? { label: 'Active', cls: 'good', icon: 'arrow-up', tip: 'Running in Meta, with spend in the last 7 days' }
      : { label: 'No recent spend', cls: 'n', icon: 'minus', tip: 'Last stored as active, but no spend in the last 7 days. Meta status is only refreshed for campaigns that spend.' };
  }
  return null;
}
// Filter bucket of a campaign, from the same status source as campaignState.
// 'active' means running with a fresh status. A campaign stored as active but with no recent spend, or with an
// unknown status, is neither active nor paused: it only appears under "Not active".
type CampBucket = 'active' | 'paused' | 'archived' | 'deleted' | 'other';
function campaignBucket(accId: string, c: any): CampBucket {
  const fresh = state.recent[accId]?.get(c.id);
  const st = (fresh || c.status || '').toUpperCase();
  if (st === 'ARCHIVED') return 'archived';
  if (st === 'DELETED') return 'deleted';
  if (st.includes('PAUSED')) return 'paused';
  if (st === 'ACTIVE' && fresh) return 'active';
  return 'other';
}
const CAMP_FILTERS: [string, string][] = [['all', 'All'], ['active', 'Active'], ['paused', 'Paused'], ['notactive', 'Not active'], ['archived', 'Archived'], ['deleted', 'Deleted']];
const campMatches = (f: string, b: CampBucket) => f === 'all' || (f === 'notactive' ? b !== 'active' : f === b);
const stateBadge = (accId: string, c: any) => { const s = campaignState(accId, c); return s ? ` <span class="badge ${s.cls}" title="${esc(s.tip)}">${ph(s.icon)}${s.label}</span>` : ''; };

// One row per campaign. Its kind is its outcome kind with the most results, else its largest kind,
// so every campaign count is labelled with what Meta counted.
// In the combined view, say which account a campaign belongs to (campaign names can repeat across accounts).
const acctTag = (a: AdAccount, x: any) => (a.is_group && x.account ? `<span class="acct-tag">${esc(x.account)}</span>` : '');
function campaignsOf(rows: DailyRow[] = []) {
  const m = new Map<string, any>();
  for (const r of rows) {
    let x = m.get(r.campaign_id);
    if (!x) { x = { id: r.campaign_id, name: r.campaign_name, account: r.account_name || '', status: '', spend: 0, clicks: 0, lclicks: null, impr: 0, kinds: new Map<string, any>() }; m.set(r.campaign_id, x); }
    x.name = r.campaign_name || x.name;
    if (r.campaign_status) x.status = String(r.campaign_status).toUpperCase();
    const s = Number(r.spend) || 0;
    x.spend += s;
    x.clicks += Number(r.clicks) || 0;
    if (r.link_clicks != null) x.lclicks = (x.lclicks || 0) + Number(r.link_clicks);
    x.impr += Number(r.impressions) || 0;
    const k = resultKind(r.result_action);
    let kk = x.kinds.get(k.key);
    if (!kk) { kk = { ...k, results: 0, spend: 0 }; x.kinds.set(k.key, kk); }
    kk.results += Number(r.results) || 0;
    kk.spend += s;
  }
  return [...m.values()]
    .map((x) => {
      const kinds = [...x.kinds.values()].sort((a: any, b: any) => b.results - a.results);
      const main: any = mainKind(kinds) || kinds[0];
      return { id: x.id, name: x.name, account: x.account, goals: kinds.filter((k: any) => k.results > 0 || k.spend > 0).map((k: any) => k.key), status: x.status, spend: x.spend, clicks: x.clicks, lclicks: x.lclicks, impr: x.impr, main, results: main.results, cost: main.results > 0 ? main.spend / main.results : null,
        more: kinds.filter((k: any) => k !== main && k.isOutcome && k.results > 0).map((k: any) => `${num(k.results)} ${kindWord(k, k.results)}`).join(', ') };
    })
    .sort((a, b) => b.spend - a.spend);
}
// Reach costs a fraction of a paisa per person, so its price is shown per 1,000 views, as Meta does.
const costLabel = (x: any, cur: string) => (x.main.key === 'reach' ? (x.impr > 0 ? `${inr2(x.spend / x.impr * 1000, cur)} per 1,000 views` : '—') : x.cost != null ? inr2(x.cost, cur) : '—');
const resultLabel = (x: any) => x.main.key === 'result' ? '—' : `${x.main.nonAdditive ? '≈ ' : ''}${num(x.results)} ${kindWord(x.main, x.results)}${x.more ? `<span class="acct-tag">and ${x.more}</span>` : ''}`;
const syncedToday = (a: AdAccount) => !!a.last_sync_at && sameISTDay(new Date(a.last_sync_at), new Date()) && a.last_sync_ok === true;
const syncedAfterNoon = (a: AdAccount) => { if (!a.last_sync_at) return false; const d = new Date(a.last_sync_at); return sameISTDay(d, new Date()) && istHour(d) >= 12 && a.last_sync_ok === true; };
// One slot row's status: 'Not run yet' before its time, otherwise how many accounts this run's window updated.
function slotLine(accs: AdAccount[], lo: number, hi: number, passed: boolean) {
  if (!passed) return 'Not run yet';
  const now = new Date();
  const n = accs.filter((a) => {
    if (a.last_sync_ok !== true || !a.last_sync_at) return false;
    const d = new Date(a.last_sync_at);
    const h = istHour(d);
    return sameISTDay(d, now) && h >= lo && h < hi;
  }).length;
  return `${n} of ${accs.length} ${pl(accs.length, 'account', 'accounts')} updated`;
}

/* ---------- sync slots (sidebar + home) ---------- */
function slotState(s: any) {
  const r = s.run;
  if (r) {
    if (r.status === 'ok') return { ...s, ic: 'done', txt: 'Done', cls: 'done', badge: 'good' };
    if (r.status === 'running') return { ...s, ic: 'pending', txt: 'Running', cls: '', badge: 'n' };
    return { ...s, ic: 'sync', txt: 'Failed', cls: 'missed', badge: 'care' };
  }
  if (s.passed) return { ...s, ic: 'sync', txt: 'No run', cls: 'missed', badge: 'care' };
  return { ...s, ic: 'pending', txt: 'Pending', cls: '', badge: 'n' };
}
function todaySlots() {
  if (isAdmin()) {
    const now = new Date();
    // API sync rows are one per account: fold each scheduled run (same hour, same half of the day) into one entry.
    const slotKey = (t: string) => t.slice(0, 13) + (istHour(new Date(t)) < 12 ? 'am' : 'pm');
    const api = (state.apiSync?.runs ?? []).filter((r) => r.trigger === 'schedule' && sameISTDay(new Date(r.started_at), now));
    const apiRuns: SyncRun[] = [...new Set(api.map((r) => slotKey(r.started_at)))].map((k) => {
      const rows = api.filter((r) => slotKey(r.started_at) === k);
      const status = rows.some((r) => r.status === 'running') ? 'running' : rows.some((r) => r.status === 'success') ? 'ok' : 'failed';
      return { id: k, trigger: 'scheduled', requested_by_email: null, started_at: rows[rows.length - 1].started_at, finished_at: null, status, note: null } as SyncRun;
    });
    const todays = apiRuns.filter((r: SyncRun) => r.trigger === 'scheduled' && r.started_at && sameISTDay(new Date(r.started_at), now));
    const pick = (lo: number, hi: number) => todays
      .filter((r: SyncRun) => { const h = istHour(new Date(r.started_at)); return h >= lo && h < hi; })
      .sort((a: SyncRun, b: SyncRun) => (a.started_at < b.started_at ? 1 : -1))[0];
    return [
      slotState({ label: '12:00 AM', run: pick(0, 12), passed: true }),
      slotState({ label: '12:00 PM', run: pick(12, 24), passed: istHour(now) >= 12 }),
    ];
  }
  const accs = clientAccounts(state.clientId || '');
  const all = accs.length > 0 && accs.every(syncedToday);
  const anyFail = accs.some((a) => a.last_sync_ok === false);
  const pmPassed = istHour(new Date()) >= 12;
  return [
    { label: '12:00 AM', ic: all ? 'done' : 'sync', txt: all ? 'Done' : anyFail ? 'Missed' : 'Not yet', cls: all ? 'done' : 'missed', badge: all ? 'good' : 'care' },
    pmPassed
      ? { label: '12:00 PM', ic: accs.length && accs.every(syncedAfterNoon) ? 'done' : 'pending', txt: accs.length && accs.every(syncedAfterNoon) ? 'Done' : 'Waiting', cls: '', badge: 'n' }
      : { label: '12:00 PM', ic: 'pending', txt: 'Pending', cls: '', badge: 'n' },
  ];
}

/* ---------- small components ---------- */
function vsLine() { return vsWord(); }
function deltaHTML(d: number | null, mode = 'up', was?: string) {
  if (d == null) return '';
  const flat = Math.abs(d) < 0.05, up = d >= 0;
  const tone = flat || mode === 'neutral' ? 'n' : ((mode === 'up') === up ? 'good' : 'care');
  const chip = flat ? 'About the same' : `${ph(up ? 'arrow-up-right' : 'arrow-down-right')} ${Math.abs(d * 100).toFixed(Math.abs(d) < 0.1 ? 1 : 0)}%<span class="sr"> ${up ? 'higher' : 'lower'}</span>`;
  return `<span class="delta" title="Compared with ${esc(vsLine())}"><span class="tone ${tone}">${chip}</span>${was ? `was ${was}<span class="sr"> in ${esc(vsLine())}</span>` : `vs ${vsLine()}`}</span>`;
}
function kpi({ label, hint, formula, icon, value, delta, was, mode = 'up', hero, tone = '', extra = '', attrs = '' }: any) {
  const tag = attrs ? 'button' : 'article'; // attrs: a card that can be pressed
  // Formula: a hover tooltip on desktop, and a 44px disclosure on phone (where it is shown visibly).
  return `<${tag} class="kpi ${hero ? 'hero' : tone}" ${attrs}><div class="kpi-top">${i3d(icon, 40)}<div class="kpi-label"><span>${esc(label)}</span>${hint ? `<small ${formula ? `title="${esc(formula)}"` : ''}>${esc(hint)}</small>` : ''}${formula ? `<details class="kpi-how"><summary>How it's worked out</summary><p>${esc(formula)}</p></details>` : ''}</div></div>
 <div class="kpi-val ${value === '—' ? 'none' : ''} ${String(value).includes('<') ? '' : String(value).length > 12 ? 'xlong' : String(value).length > 9 ? 'long' : ''}">${value}</div>${delta === undefined ? '' : deltaHTML(delta, mode, was)}${extra}</${tag}>`;
}
// How an account that Meta charges to a card (postpaid) is named on the client's page.
const CARD_TERM = 'Deferred Settlement';
const cardVal = `<span class="term">${CARD_TERM}</span>`;
function balanceCard(a: AdAccount, dl: number | null) {
  const base = { tone: 't3', icon: 'funds' };
  if (!a.parts) return kpi(a.card
    ? { ...base, label: 'Payment', hint: `Meta charges your ${a.card}. You do not need to add money`, value: cardVal }
    : { ...base, label: 'Money left for ads', hint: a.balance == null ? 'Meta does not share this for this account' : dl == null ? 'In the ad account now' : `Lasts ${runway(dl)} at the current pace`, value: a.balance == null ? '—' : inr(a.balance, a.currency || 'INR') });
  const s = paySummary(a.parts);
  const others = [s.postpaid ? `${s.postpaid} postpaid` : '', s.unknown ? `${s.unknown} not shared by Meta` : ''].filter(Boolean).join(', ');
  return kpi({ ...base, label: s.prepaid || !s.postpaid ? 'Money left for ads' : 'Payment',
    hint: s.prepaid ? `In ${s.prepaid} ${pl(s.prepaid, 'account', 'accounts')}${s.postpaid ? `. ${s.postpaid} ${pl(s.postpaid, 'pays', 'pay')} by card` : ''}` : s.postpaid ? 'Meta charges your card. You do not need to add money' : 'Meta does not share this for these accounts',
    value: s.totals.length ? s.totals.map(([c, v]) => inr(v, c)).join('<br>') : s.postpaid ? cardVal : '—',
    extra: `<details class="how pays-d"><summary>See each account ${ph('caret-down')}</summary><ul class="pays">${a.parts.map((p) => `<li><span title="${esc(p.name)}">${esc(p.name)}</span><b>${p.balance != null ? inr(p.balance, p.currency) : p.card ? CARD_TERM : '<small>Not shared</small>'}</b></li>`).join('')}</ul></details>` });
}
function demoPill() { return isDemo() ? `<span class="sample">${ph('flask')} DEMO DATA</span>` : ''; }
function splash() { return `<div class="login"><div class="login-form"><div class="boot"><img src="${ASSET.tsmFullLight}" alt="tsm." height="26"><p class="sub" role="status">Loading your numbers…</p></div></div></div>`; }

// Test site: the sync log lists the API runs (one line per run, all accounts of that run folded together).
function apiLogRows(): string {
  const groups = new Map<string, { at: string; trigger: string; ok: number; bad: number; running: number }>();
  for (const r of state.apiSync.runs as { trigger: string; started_at: string; status: string }[]) {
    const k = `${r.trigger}|${r.started_at.slice(0, 15)}`; // 10-minute bucket
    const g = groups.get(k) ?? { at: r.started_at, trigger: r.trigger, ok: 0, bad: 0, running: 0 };
    if (r.started_at < g.at) g.at = r.started_at;
    if (r.status === 'failed') g.bad++; else if (r.status === 'running') g.running++; else g.ok++;
    groups.set(k, g);
  }
  const rows = [...groups.values()].sort((a, b) => b.at.localeCompare(a.at)).slice(0, 6);
  if (!rows.length) return '<p class="muted">No API runs in the last 36 hours.</p>';
  const nm: Record<string, string> = { schedule: 'Scheduled', manual: 'Manual', backfill: 'Backfill' };
  return rows.map((g) => `<div class="r"><div class="t"><b>${fmtDT(g.at)} · ${nm[g.trigger] || g.trigger}</b><span>${g.ok + g.bad + g.running} accounts · ${g.ok} updated${g.bad ? ` · ${g.bad} failed` : ''}</span></div><span class="badge ${g.bad ? 'care' : g.running ? 'n' : 'good'}">${g.bad ? 'Partly failed' : g.running ? 'Running' : 'Done'}</span></div>`).join('');
}
function datePop(where: string) {
  const open = state.dateOpen === where;
  const R = rangeInfo();
  const s = state.custom?.from || R.fromS;
  const e = state.custom?.to || R.toS;
  const span = boundsForView();
  const canCustom = isDemo() || !!span || dailyMode();
  const minD = span ? span.first : '';
  const yest = isoOf(addDays(todayDate(), -1)); // numbers are complete only up to yesterday, so today can never be picked
  const maxD = span && span.last < yest ? span.last : yest;
  return `<div class="pop ${open ? 'open' : ''}" role="dialog" aria-label="Choose dates" id="pop-${where}">
   <div class="pop-title">Numbers are complete up to yesterday, ${fmtD(addDays(todayDate(), -1))}</div>
   <div role="radiogroup" aria-label="Preset ranges">${Object.entries(presetOptions()).map(([k, p]) => `<button class="opt" role="radio" aria-checked="${state.preset === k && !state.custom}" data-preset="${k}" data-where="${where}">${p.label}${state.preset === k && !state.custom ? ph('check') : ''}</button>`).join('')}</div>
   ${canCustom ? `<hr><div class="pop-title" style="padding-top:0">Custom range</div><div class="custom"><label>From<input type="date" data-cfrom value="${s}"${minD ? ` min="${minD}"` : ''} max="${maxD}"></label><label>To<input type="date" data-cto value="${e}"${minD ? ` min="${minD}"` : ''} max="${maxD}"></label></div>
   <p class="form-error" id="dateErr" role="alert"></p><button class="apply press" data-apply-custom data-where="${where}" type="button">Show these dates</button>` : ''}
   ${span ? `<p class="note" style="margin:10px 4px 4px">Data available ${esc(fmtRange(parseISO(span.first), parseISO(span.last)))}</p>` : ''}</div>`;
}

// Dropdown filter that opens like the date button. `attr` is the data attribute the click handler reads.
function filterPop(id: string, label: string, attr: string, cur: string, opts: [string, string, number][]) {
  const open = state.dateOpen === id;
  const now = opts.find((o) => o[0] === cur) || opts[0];
  return `<div class="pop-anchor fpop"><button class="btn-sel press" data-date="${id}" aria-haspopup="dialog" aria-expanded="${open}" aria-controls="pop-${id}"><span>${label}</span><b>${esc(now[1])}</b>${ph('caret-down')}</button>
   <div class="pop ${open ? 'open' : ''}" role="dialog" aria-label="${label}" id="pop-${id}"><div role="radiogroup" aria-label="${label}">${opts.map(([v, l, n]) => `<button class="opt" role="radio" aria-checked="${v === now[0]}" ${attr}="${esc(v)}"><span>${esc(l)} <span class="muted">(${n})</span></span>${v === now[0] ? ph('check') : ''}</button>`).join('')}</div></div></div>`;
}

/* ---------- sidebar ---------- */
function syncCard() {
  if (!isAdmin()) return '';
  const slots = todaySlots();
  let summary = '';
  if (isAdmin()) {
    const a = state.apiSync;
    const ok = a ? new Set(a.runs.filter((r) => r.status === 'success' && r.meta_ad_account_id && sameISTDay(new Date(r.started_at), new Date())).map((r) => r.meta_ad_account_id)).size : state.accounts.filter(syncedToday).length;
    const total = a ? a.fetchTotal : state.accounts.length;
    summary = `<p>${ok} of ${total} ${pl(total, 'account', 'accounts')} updated today</p>`;
  }
  const label = slots.map((s) => `${s.label} ${s.txt}`).join(', ');
  return `<div class="sync-card" role="group" aria-label="Auto sync today: ${esc(label)}" title="Auto sync today">
  <h4>Auto sync <span>Today · IST</span></h4>
  ${slots.map((s) => `<div class="sync-row">${i3d(s.ic, 24)}<b>${s.label}</b><span class="st ${s.cls}">${s.txt}</span></div>`).join('')}
  ${summary}</div>`;
}
function sidebar() {
  const phone = isPhone();
  const r = rail();
  const top = `<div class="side-top"><img class="logo-full" src="${logoSrc()}" alt="tsm."><img class="logo-mark" src="${ASSET.tsmMark}" alt="tsm.">
    <button class="collapse-btn press" data-collapse aria-label="${state.collapsed ? 'Expand' : 'Collapse'} sidebar" title="${state.collapsed ? 'Expand' : 'Collapse'} sidebar">${ph(state.collapsed ? 'caret-double-right' : 'caret-double-left')}</button>
    <button class="side-close press" data-side="close" aria-label="Close menu">${ph('x')}</button></div>`;
  const attrs = `id="side" class="side ${state.sideOpen ? 'open' : ''}" aria-label="Sidebar" ${phone && !state.sideOpen ? 'inert' : ''}`;
  if (isAdmin()) {
    const projOpen = state.projOpen || r;
    return `<aside ${attrs}>${top}
    <nav class="nav" aria-label="Main">
      <button class="nav-item press ${state.view === 'home' ? 'active' : ''}" data-go="home" title="Home">${i3d('house', 24)}<span class="lbl">Home</span></button>
      <button class="nav-item nav-group press" data-toggle="proj" aria-expanded="${projOpen}" aria-controls="subnav-proj" title="Projects">${i3d('folder', 24)}<span class="lbl">Projects</span>${ph('caret-down', 'caret')}</button>
      <div class="subnav" id="subnav-proj" ${projOpen ? '' : 'hidden'}>
        <button class="nav-item press ${(apiOnly ? ['apimeta', 'client'] : ['meta', 'client']).includes(state.view) ? 'active' : ''}" data-go="${apiOnly ? 'apimeta' : 'meta'}" title="Meta Ads">${brand('meta')}<span class="lbl">Meta Ads</span><span class="count">${apiOnly ? (state.apiAccts?.accounts.filter((m: ApiAcct) => m.bm_status !== null).length ?? '') : clientList().length}</span></button>
        ${apiOnly ? `<button class="nav-item press ${state.view === 'social' ? 'active' : ''}" data-go="social" title="Facebook and Instagram">${FBIG_ICON}<span class="lbl">Social</span><span class="count">${state.apiAccts?.organic?.length ?? ''}</span></button>` : ''}
        ${googleNav()}
        <span class="nav-item is-soon" title="SEO, coming soon">${brand('seo', true)}<span class="lbl">SEO</span><span class="soon" aria-hidden="true">Soon</span><span class="sr">, coming soon</span></span>
      </div>
      <div class="nav-label">Admin</div><div class="nav-sep"></div>
      <button class="nav-item press ${state.view === 'access' ? 'active' : ''}" data-go="access" title="Clients & access">${i3d('people', 24)}<span class="lbl">Clients &amp; access</span></button>
      <button class="nav-item press ${state.view === 'settings' ? 'active' : ''}" data-go="settings" title="Settings">${i3d('gear', 24)}<span class="lbl">Settings</span></button>
      <button class="nav-item press" data-signout title="Sign out">${i3d('door', 24)}<span class="lbl">Sign out</span></button>
    </nav>${syncCard()}</aside>`;
  }
  const accs = dropdownAccounts('');
  const projOpen = state.projOpen || r;
  const metaOpen = state.metaOpen || r;
  return `<aside ${attrs}>${top}
    <nav class="nav" aria-label="Main">
      <button class="nav-item press ${state.view === 'client' ? 'active' : ''}" data-go="client" title="Dashboard">${i3d('chart', 24)}<span class="lbl">Dashboard</span></button>
      <button class="nav-item nav-group press" data-toggle="proj" aria-expanded="${projOpen}" aria-controls="subnav-proj" title="Projects">${i3d('folder', 24)}<span class="lbl">Projects</span>${ph('caret-down', 'caret')}</button>
      <div class="subnav" id="subnav-proj" ${projOpen ? '' : 'hidden'}>
        ${r ? '' : `<button class="nav-item press" data-toggle="meta" aria-expanded="${metaOpen}" aria-controls="subnav-meta">${brand('meta')}<span class="lbl">Meta Ads</span><span class="count">${accs.filter((x) => !x.is_group).length}</span>${ph('caret-down', 'caret')}</button>
        <div class="subnav" id="subnav-meta" ${metaOpen ? '' : 'hidden'}>
          ${accs.map((x) => `<button class="nav-item press" data-acct="${esc(x.id)}" title="${esc(x.is_group ? 'All accounts' : x.name)}" aria-current="${x.id === currentAccount()?.id && state.view === 'client'}"><span class="lbl">${esc(acctLabel(x))}</span></button>`).join('')}
        </div>`}
        ${apiOnly ? `<button class="nav-item press ${state.view === 'social' ? 'active' : ''}" data-go="social" title="Facebook and Instagram">${FBIG_ICON}<span class="lbl">Social</span></button>` : ''}
        ${googleNav()}
        <span class="nav-item is-soon" title="SEO, coming soon">${brand('seo', true)}<span class="lbl">SEO</span><span class="soon" aria-hidden="true">Soon</span><span class="sr">, coming soon</span></span>
      </div>
      <div class="nav-label">Account</div><div class="nav-sep"></div>
      <button class="nav-item press ${state.view === 'settings' ? 'active' : ''}" data-go="settings" title="Settings">${i3d('gear', 24)}<span class="lbl">Settings</span></button>
      <button class="nav-item press" data-signout title="Sign out">${i3d('door', 24)}<span class="lbl">Sign out</span></button>
    </nav>${syncCard()}</aside>`;
}
// Things that need action, for the bell and the home page.
function lookItems() {
  const accs: AdAccount[] = state.accounts;
  const look: any[] = [];
  accs.forEach((a) => {
    const dl = daysLeft(a, dataFor(a.id).week);
    if (META_STOP[a.meta_status as number] && !isAdmin()) look.push({ ic: 'sync', t: `${shortName(a)}: ads need attention`, s: META_STOP[a.meta_status as number], id: a.client_id, acc: a.id, b: 'Open' });
    if (a.balance != null && dl != null && dl < LOW_FUNDS_DAYS) look.push({ ic: 'funds', t: `${isAdmin() ? a.client_name : shortName(a)}: money running low`, s: a.balance <= 0 ? 'Nothing left in the ad account' : `${inr(a.balance, a.currency)} left, ${runway(dl)} of ads`, id: a.client_id, acc: a.id, b: isAdmin() ? 'Top-up' : 'Open' });
  });
  [...new Set(accs.filter((a) => a.last_sync_ok === false).map((a) => a.client_id))].forEach((cid) => {
    const failing = clientAccounts(cid).filter((a) => a.last_sync_ok === false);
    look.push({ ic: 'sync', t: `${clientInfo(cid).name}: couldn't update`, s: `The latest sync couldn't read ${failing.map(shortName).join(', ')}. Figures may be out of date.`, id: cid, acc: failing[0]?.id, b: 'Sync' });
  });
  return look;
}
const lookButtons = (look: any[]) => (look.length ? look.map((x) => `<button class="look-item press" data-open="${esc(x.id)}" data-acc="${esc(x.acc)}">${i3d(x.ic, 32)}<span class="t"><b>${esc(x.t)}</b><span>${esc(x.s)}</span></span><span class="badge care">${x.b}</span></button>`).join('')
  : state.accounts.some((a: AdAccount) => a.balance != null && !dataFor(a.id).week) ? '<p class="muted">Checking your accounts…</p>'
  : `<div class="calm-empty">${i3d('done', 28)} Nothing needs attention right now.</div>`);
// A ready-to-send email with the numbers on screen. The person picks who it goes to in their own mail app.
async function loadMail() {
  const R = rangeInfo();
  const plan = emailScope(state.accounts, currentAccount(), mailFor()).map((a: AdAccount): [string, string, string] => [a.id, R.fromS, R.toS]);
  try { if (isAdmin() && !isDemo()) await loadAllRows(plan, false); await Promise.all(plan.map((p) => loadRows(...p))); } catch { /* the box keeps saying that the numbers are loading */ }
  if (state.menu === 'mail') render();
}
function mailLink() {
  const R = rangeInfo();
  const all: string[] = emailScope(state.accounts, currentAccount(), mailFor()).map((a: AdAccount) => {
    const d = dataFor(a.id);
    if (!d.cur) return '';
    const t = agg(d.cur), ks = kindsOf(d.cur).filter((k: any) => k.isOutcome && k.results > 0);
    const name = a.is_group ? 'All accounts' : `${a.client_name}${clientAccounts(a.client_id).length > 1 ? ` (${shortName(a)})` : ''}`;
    return `${name}: spent ${inr(t.spend, a.currency)}${ks.map((k: any) => `, ${num(k.results)} ${kindWord(k, k.results)} at ${inr2(k.spend / k.results, a.currency)} each`).join('')}${viewsOnly(kindsOf(d.cur)) ? `, ads shown ${num(t.impr)} times` : ''}`;
  }).filter(Boolean);
  if (!all.length) return '';
  const lines = all.length > 20 ? [...all.slice(0, 20), `and ${all.length - 20} more accounts`] : all;
  return `mailto:?subject=${encodeURIComponent('Ad report, ' + R.label)}&body=${encodeURIComponent(`Ad results, ${R.label}\n\n${lines.join('\n')}`)}`;
}
const mailFor = () => ({ staff: isAdmin(), onClientPage: state.view === 'client' });
function topMenus() {
  const look = state.present ? [] : lookItems();
  const menu = (k: 'bell' | 'mail', icon: string, label: string, body: () => string, dot = false) => `<div class="pop-anchor"><button class="tb-btn tb-icon press" data-menu="${k}" aria-haspopup="dialog" aria-expanded="${state.menu === k}" aria-label="${label}">${i3d(icon, 26)}${dot ? '<span class="tb-dot"></span>' : ''}</button>${state.menu === k ? `<div class="menu-pop" role="dialog" aria-label="${label}">${body()}</div>` : ''}</div>`;
  return menu('mail', 'invite', 'Email a report', () => `<h3 tabindex="-1">Email a report</h3><p>Opens your mail app with the numbers for ${esc(rangeInfo().label)} filled in.${isAdmin() && state.view !== 'client' ? ' It lists every client, so keep it inside TSM.' : ''}</p>${mailLink() ? `<a class="btn btn-dark press" href="${esc(mailLink())}">Write email</a>` : '<p role="status">Loading the numbers…</p>'}`)
    + menu('bell', 'bell', look.length ? `Notifications, ${look.length} new` : 'Notifications', () => `<h3 tabindex="-1">Needs attention</h3>${lookButtons(look)}`, look.length > 0);
}
function topbar() {
  const showDate = ['home', 'meta', 'apimeta', 'client', 'social', 'google'].includes(state.view);
  const R = rangeInfo();
  const dateBtn = `<div class="pop-anchor"><button class="tb-btn press" data-date="top" aria-haspopup="dialog" aria-expanded="${state.dateOpen === 'top'}" aria-controls="pop-top" aria-label="Dates: ${R.periodLabel}, ${R.label}">${ph('calendar-blank')}<span class="lbl">${R.label}</span><span class="lbl-s">${R.periodLabel.replace(/^Last (\d)/, '$1')}</span>${ph('caret-down')}</button>${datePop('top')}</div>`;
  if (state.present) return `<header class="topbar present-bar"><img class="mob-logo" src="${logoSrc()}" alt="tsm."><div class="seg" role="group" aria-label="Page">${[['client', 'Ads'], ['social', 'Social'], ...(googleScope().length ? [['google', 'Google Ads']] : [])].map(([k, l]) => `<button class="press" data-go="${k}" aria-pressed="${state.view === k}">${l}</button>`).join('')}</div><div class="spacer"></div>${dateBtn}<button class="tb-btn press" data-present>${ph('x')}<span>Exit</span></button></header>`;
  const me = state.me || { full_name: '', email: '' };
  const who = isAdmin() ? (me.full_name || 'Admin') : (me.full_name || me.email);
  const sub = isAdmin() ? `${isSuper() ? 'Super admin' : 'Admin'} · TSM` : clientInfo(state.clientId).name;
  return `<header class="topbar">
    <button class="tb-btn tb-icon menu-btn press" data-side="open" aria-label="Open menu" aria-expanded="${state.sideOpen}" aria-controls="side">${ph('list')}</button>
    <img class="mob-logo" src="${logoSrc()}" alt="tsm.">
    <div class="spacer"></div>
    ${showDate ? dateBtn : ''}
    ${topMenus()}
    <div class="user"><span class="avatar" aria-hidden="true">${esc(initials(who))}</span><div><b>${esc(who)}</b><span>${esc(sub)}</span></div></div>
  </header>`;
}
function notice(msg: string, retryAttr = 'data-retry') {
  return `<p class="notice" role="alert">${ph('warning')} <span>${esc(msg)}</span><button class="btn btn-ghost btn-sm press" ${retryAttr}>Retry</button></p>`;
}
// Shown when the account list failed to load. Kept apart from emptyAccounts(), which means "loaded, zero rows".
function bootErrorView() {
  return `<div class="view"><div class="head"><div><h1 id="pageTitle" tabindex="-1">Couldn't load your ad accounts</h1><p class="sub">Nothing is shown until the connection works again.</p></div></div>${state.bootRetrying ? '<p class="sub" role="status">Trying again…</p>' : notice(state.bootError || 'Could not load your ad accounts.', 'data-retry-boot')}</div>`;
}
function loadingCard(title = 'Loading numbers…') {
  return `<section class="card"><p class="empty-note" role="status">${esc(title)}</p></section>`;
}
function emptyAccounts() {
  return `<div class="view"><div class="head"><div><h1 id="pageTitle" tabindex="-1">No ad accounts yet</h1><p class="sub">Your TSM account manager grants access to ad accounts. Nothing is shown until they do.</p></div></div></div>`;
}

/* ---------- views ---------- */
function refreshInner(label: string) {
  const left = Math.max(0, state.cooldownUntil - Date.now());
  const mins = Math.ceil(left / 60000);
  return state.refreshing
    ? `<span class="spin">${ph('arrows-clockwise')}</span> Starting…`
    : left > 0 ? `${ph('clock-counter-clockwise')} Available in ${mins} min` : `${ph('arrows-clockwise')} ${label}`;
}
function refreshButton(label = 'Update data') {
  if (!isAdmin()) return ''; // staff (admin and super admin) can start a sync (the trigger-api-sync function checks too)
  const left = Math.max(0, state.cooldownUntil - Date.now());
  const busy = state.refreshing || left > 0;
  return `<button class="btn btn-dark press" data-refresh data-label="${esc(label)}" ${busy ? 'disabled' : ''}>${refreshInner(label)}</button>`;
}
// While the cooldown runs, refresh the 'Available in N min' label every 30 s. Stops when the cooldown ends;
// the render scheduled at the end of the cooldown re-enables the button.
let cooldownTimer: number | undefined;
function tickCooldown() {
  if (Date.now() >= state.cooldownUntil) { clearInterval(cooldownTimer); cooldownTimer = undefined; return; }
  if (state.refreshing) return;
  document.querySelectorAll<HTMLElement>('[data-refresh]').forEach((b) => { b.innerHTML = refreshInner(b.dataset.label || 'Update data'); });
}
function startCooldownTicker() {
  if (cooldownTimer === undefined && Date.now() < state.cooldownUntil) cooldownTimer = window.setInterval(tickCooldown, 30_000);
}

// Small chart helpers. Values are always written next to the shape, so colour is never the only clue.
function vbars(items: [string, number][], fmt: (n: number) => string = num) {
  const max = Math.max(1, ...items.map((i) => i[1]));
  return `<div class="vbars">${items.map(([l, v]) => `<div class="vbar ${v === max && v > 0 ? 'on' : ''}" title="${esc(l)}: ${fmt(v)}"><b>${items.length <= 10 ? fmt(v) : ''}</b><i style="height:${(v / max) * 75}%"></i><span>${items.length <= 10 ? esc(l) : ''}</span></div>`).join('')}</div>`;
}
function donut(parts: [string, number, string][], label: string) {
  const total = parts.reduce((s, p) => s + (p[1] || 0), 0);
  if (!(total > 0)) return '<p class="muted">Nothing to show in this range.</p>';
  let at = 0;
  const stops = parts.map((p, i) => { const from = at; at += ((p[1] || 0) / total) * 100; const gap = Math.max(from, at - 0.8); return `var(--s${i + 1}) ${from}% ${gap}%,transparent ${gap}% ${at}%`; }).join(',');
  return `<div class="donut"><div class="ring" role="img" aria-label="${esc(label)}" style="background:conic-gradient(${stops})"></div><div class="legend">${parts.map((p, i) => `<div><i style="background:var(--s${i + 1})"></i><span>${esc(p[0])}</span><b>${esc(p[2])} · ${Math.round(((p[1] || 0) / total) * 100)}%</b></div>`).join('')}</div></div>`;
}
const panelCard = (icon: string, title: string, sub: string, body: string, cls = '') => `<section class="card ${cls}"><div class="card-h"><div class="ttl">${i3d(icon, 32)}<div><h2>${title}</h2><p>${sub}</p></div></div></div>${body}</section>`;
function prow({ title, sub, right = '', bar, care = false, attrs = '', lead = '' }: { title: string; sub: string; right?: string; bar?: number; care?: boolean; attrs?: string; lead?: string }) {
  const tag = attrs ? 'button' : 'div';
  return `<${tag} class="prow ${attrs ? 'press' : ''}" ${attrs}>${lead}<span class="t"><b>${title}</b><span>${sub}</span>${bar == null ? '' : `<span class="meter ${care ? 'care' : ''}"><i style="width:${Math.max(2, Math.min(100, bar))}%"></i></span>`}</span>${right}</${tag}>`;
}
const monoAv = (s: string) => `<span class="mono-av" aria-hidden="true">${esc(initials(s))}</span>`;
function syncDeepCard() {
  const last = (apiOnly && state.apiSync ? state.apiSync.runs : state.syncRuns)[0];
  return `<section class="card deep"><h2>Meta sync</h2><div class="big">${last ? fmtDT(last.started_at) : 'No runs yet'}</div><p>Last run · ${todaySlots().map((s) => `${s.label}: ${s.txt}`).join(' · ')}</p>${refreshButton()}</section>`;
}
function teamCard(rows: any[]) {
  const admins = (state.people || []).filter((p: Person) => p.role === 'admin');
  const body = !state.people ? '<p class="muted">Loading…</p>' : admins.length ? `<div class="plist">${admins.map((p: any) => {
    const mine = rows.filter((r) => (p.assigned_client_ids || []).includes(r.c.id));
    const low = mine.filter((r) => r.low.length).length;
    return prow({ title: esc(p.full_name || p.email), sub: `${mine.length} ${pl(mine.length, 'client', 'clients')}`, lead: monoAv(p.full_name || p.email), right: low ? `<span class="badge care">${low} low balance</span>` : '<span class="badge good">On track</span>' });
  }).join('')}</div>` : '<p class="muted">No admins yet. Invite one from Clients &amp; access.</p>';
  return panelCard('people', 'Your team', 'Clients handled by each admin', body);
}
let peopleAsked = false;

function viewHome() {
  const accs = state.accounts;
  if (!accs.length) return emptyAccounts();
  const boss = isSuper();
  if (boss && !state.people && !peopleAsked) { peopleAsked = true; queueMicrotask(() => { void ensurePeople().finally(() => { peopleAsked = false; }); }); }
  const R = rangeInfo();
  const ready = accs.every((a) => { const d = dataFor(a.id); return d.cur && d.prev && d.week; });
  const head = (statusHTML: string, icon = ready ? 'calm' : 'pending') => `<div class="head"><div><h1 id="pageTitle" tabindex="-1">${greeting()}, ${esc(firstName(state.me?.full_name))}</h1>
    <div class="status-line">${i3d(icon, 28)}<span>${statusHTML}</span></div></div>
    <div class="head-actions">${refreshButton()}</div></div>`;
  if (!ready) {
    const failed = !!state.dataError;
    return `<div class="view">${demoPill()}${failed ? head("Couldn't load the latest numbers", 'sync') : head('Loading the latest numbers…')}${state.dataError ? notice(state.dataError) : skeletonPage()}</div>`;
  }
  const rows = accs.map((a) => { const d = dataFor(a.id); return { a, t: agg(d.cur), p: agg(d.prev), dl: daysLeft(a, d.week), H: headlineOf(d.cur || []) }; });
  const sp = rows.reduce((s, r) => s + (r.t.spend || 0), 0), psp = rows.reduce((s, r) => s + (r.p.spend || 0), 0);
  const merged = mergeKinds(rows.map((r) => r.H.kinds));
  // Previous period per result type. Unlike types are never added into one total.
  const prevKinds = mergeKinds(accs.map((a) => headlineOf(dataFor(a.id).prev || []).kinds));
  const N = nounFor(merged);
  // Only currencies with spend count: an account with no spend must not add an "AED 0" line.
  const curs = [...new Set(rows.filter((r) => r.t.spend || r.p.spend).map((r) => r.a.currency || 'INR'))];
  const mixed = curs.length > 1;
  // Accounts without daily rows only hold the synced 28-day window, so they drop out of any other range.
  const covered = (a: AdAccount) => isDemo() || !!state.daily[a.id] || (state.preset === LIVE_PRESET && !state.custom);
  const excluded = accs.filter((a) => !covered(a));
  const coverage = excluded.length && !apiOnly
    ? `<p class="note" style="margin:0">Totals include ${accs.length - excluded.length} of ${accs.length} accounts for this range. Not included: ${excluded.map((a) => esc(a.client_name)).join(', ')}.</p>`
    : '';
  const soleKind: any = merged.length === 1 ? merged[0] : null;
  const soleDelta = soleKind ? dlt(soleKind.results, prevKinds.find((k: any) => k.key === soleKind.key)?.results ?? null) : undefined;
  const cur = curs[0] || accs[0].currency || 'INR';
  const spendByCur = new Map<string, number>(); // each currency on its own, never added into one number
  rows.forEach((r) => spendByCur.set(r.a.currency || 'INR', (spendByCur.get(r.a.currency || 'INR') || 0) + (r.t.spend || 0)));
  const spendVal = !mixed ? inr(sp, cur) : `<div class="mix">${[...spendByCur].filter(([, v]) => v > 0).sort((a, b) => b[1] - a[1]).map(([c, v]) => `<div class="mix-row"><b>${inr(v, c)}</b><span>${esc(c)}</span></div>`).join('')}</div>`;
  const look = lookItems();
  const clients = clientRows().map((r) => {
    const dls = r.accs.map((a) => daysLeft(a, dataFor(a.id).week)).filter((x): x is number => x != null);
    return { ...r, minDl: dls.length ? Math.min(...dls) : null };
  });
  const lost = clientList().filter((c) => isLost(c.id)).length, active = clientList().length - lost;
  const lowN = clients.filter((r) => r.low.length).length;
  const knownLast = accs.map((a) => state.bounds[a.id]?.last).filter(Boolean).sort().pop();
  const dataThrough = knownLast ? ` Numbers up to ${fmtDY(parseISO(knownLast))}.` : '';
  const statusTxt = look.length
    ? `<b>${look.length} ${look.length === 1 ? 'thing needs' : 'things need'} a look.</b> ${dataThrough}`
    : `<b>All clear.</b> ${dataThrough}`;
  const running = clients.filter((r) => r.t.spend > 0).length;
  // Results sit in one slim row under the cards, so a long list of types never stretches the cards.
  const kinds = merged.filter((k: any) => k.results > 0);
  const strip = kinds.length > 1 ? `<section class="rstrip" aria-label="Results by type">${kinds.map((k: any) => `<div><b>${num(k.results)}</b><span>${esc(k.plural)}</span>${mixed ? '' : `<small>${inr2(k.spend / k.results, cur)} each</small>${(() => { const q = prevKinds.find((x: any) => x.key === k.key); return q?.results > 0 ? deltaHTML(dlt(k.results, q.results), 'up', num(q.results)) : ''; })()}`}</div>`).join('')}</section>` : '';
  const kpis = `<section class="kpis ${strip ? '' : 'four'} short" aria-label="Key numbers">
    ${kpi({ hero: 1, label: 'Ad spend', hint: mixed ? 'Each currency on its own' : 'All clients together', icon: 'spend', value: spendVal, delta: mixed ? undefined : dlt(sp, psp), was: mixed ? undefined : inr(psp, cur), mode: 'neutral' })}
    ${kpi({ tone: 't1', label: boss ? 'Clients' : 'My clients', hint: `${num(running)} ran ads in these dates${boss && lost ? `, ${lost} lost` : ''}`, icon: 'people', value: num(active) })}
    ${strip ? '' : kpi({ tone: 't2', label: kinds.length ? 'Total ' + kinds[0].plural : 'Results', hint: kinds.length && !mixed ? `${inr2(kinds[0].spend / kinds[0].results, cur)} each` : 'Meta results in this range', icon: 'chart', value: kinds.length ? num(kinds[0].results) : '—', delta: soleDelta })}
    ${kpi({ tone: 't3', label: 'Clients low on money', hint: lowN ? `Under ${LOW_FUNDS_DAYS} days of ads left` : 'Nobody is running out', icon: 'funds', value: num(lowN) })}
  </section>${strip}`;
  const needs = panelCard(look.length ? 'bell' : 'done', 'Needs a look', look.length ? 'Only what needs action.' : 'All clear.', `<div class="look">${lookButtons(look)}</div>
    <details class="how"><summary class="press">${ph('info')} How is this list decided?</summary><ul>
      <li><b>Funds running low</b>: prepaid balance covers less than ${LOW_FUNDS_DAYS} days at the average spend over the last 7 complete days (calc).</li>
      <li><b>Couldn't update</b>: the latest sync failed for that ad account.</li></ul></details>`);
  const logRows = apiOnly && state.apiSync ? apiLogRows() : state.syncRuns.slice(0, 5).map((r: SyncRun) => `<div class="r"><div class="t"><b>${fmtDT(r.started_at)} · ${r.trigger === 'manual' ? 'Manual' : 'Scheduled'}</b><span>${esc(r.requested_by_email || 'Scheduled run')}${r.note ? ' · ' + esc(r.note) : ''}</span></div><span class="badge ${r.status === 'ok' ? 'good' : r.status === 'failed' ? 'care' : 'n'}">${r.status === 'ok' ? 'Done' : r.status === 'failed' ? 'Failed' : 'Running'}</span></div>`).join('') || '<p class="muted">No runs recorded yet.</p>';
  const top = [...clients].sort((a, b) => b.t.spend - a.t.spend).slice(0, 6);
  const topMax = Math.max(1, ...top.map((r) => r.t.spend));
  const clientLine = (r: any) => r.res.map((x: any) => `${num(x.n)} ${x.n === 1 ? x.one : x.p}`).join(' · ') || (r.t.impr > 0 && r.t.spend > 0 ? `${num(r.t.impr)} views` : 'No ads in these dates');
  const where = panelCard('bars', 'Where the spend goes', `Top clients · ${esc(R.label)}`, `<div class="plist">${top.map((r) => prow({ title: esc(r.c.name), sub: esc(clientLine(r)), bar: mixed ? undefined : (r.t.spend / topMax) * 100, lead: monoAv(r.c.name), right: `<b class="num">${r.spendTxt}</b>`, attrs: `data-open="${esc(r.c.id)}"` })).join('')}</div>`);
  const byNeed = [...clients].sort((a, b) => (a.minDl ?? Infinity) - (b.minDl ?? Infinity));
  const mine = panelCard('people', 'My clients', 'Who needs you first is on top. The bar shows balance left, full at 30 days.', `<div class="plist">${byNeed.map((r) => prow({ title: esc(r.c.name), sub: esc(clientLine(r)) + ' · spent ' + r.spendTxt, bar: r.minDl == null ? undefined : (r.minDl / 30) * 100, care: r.minDl != null && r.minDl < LOW_FUNDS_DAYS, lead: monoAv(r.c.name), attrs: `data-open="${esc(r.c.id)}"`, right: r.minDl == null ? '<span class="badge n">No balance info</span>' : `<span class="badge ${r.minDl < LOW_FUNDS_DAYS ? 'care' : 'good'}">${runway(r.minDl)} left</span>` })).join('')}</div>`);
  const weekday = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'].map((l): [string, number] => [l, 0]);
  if (merged.length === 1) accs.forEach((a) => dayAgg(dataFor(a.id).cur || []).forEach((x: any) => { weekday[(x.d.getDay() + 6) % 7][1] += x.results; }));
  const byDay = merged.length === 1 ? panelCard('calendar', `${N.P} by day of week`, 'The strongest bar is the best day', vbars(weekday)) : '';
  return `<div class="view home">
  ${demoPill()}
  ${head(statusTxt)}
  ${state.dataError ? notice(state.dataError) : ''}
  ${coverage}
  ${kpis}
  <section class="grid-main">
    <div class="stack">${look.length ? needs : ''}${boss ? where : mine}${look.length ? '' : needs}</div>
    <div class="stack">${syncDeepCard()}${byDay}${boss ? teamCard(clients) + panelCard('sync', 'Sync log', 'Latest runs, newest first', `<div class="rows">${logRows}</div>`, 'sync-log') : ''}</div>
  </section></div>`;
}

function clientRows() {
  return clientList().map((c) => {
    const accs = clientAccounts(c.id);
    const per = accs.map((a) => { const d = dataFor(a.id); return { a, t: agg(d.cur || []), dl: daysLeft(a, d.week), ready: !!(d.cur && d.week) }; });
    const t = agg(per.flatMap((x) => dataFor(x.a.id).cur || []));
    const low = per.filter((x) => x.dl != null && x.dl < LOW_FUNDS_DAYS);
    // Money is never added across currencies: one currency gives one total, mixed currencies give a line each.
    const curs = [...new Set(accs.map((a) => a.currency || 'INR'))];
    const cur = curs[0] || 'INR';
    const mixed = curs.length > 1;
    const perCur = (f: (a: AdAccount) => number | null) => {
      const m = new Map<string, number>();
      for (const a of accs) { const v = f(a); if (v != null) m.set(a.currency || 'INR', (m.get(a.currency || 'INR') || 0) + v); }
      return [...m].map(([c, v]) => inr(v, c));
    };
    const spendTxt = mixed ? perCur((a) => agg(dataFor(a.id).cur || []).spend).join('<br>') : inr(t.spend, cur);
    const withBal = accs.filter((a) => a.balance != null);
    const balTxt = !withBal.length ? null
      : mixed ? perCur((a) => a.balance).join('<br>')
      : inr(withBal.reduce((s, a) => s + (a.balance || 0), 0), cur);
    const types = [...new Set(accs.map((a) => a.result_type))];
    // Cost per result is spend ÷ results, so it is left blank when the currencies differ.
    const res = mergeKinds(per.map((x) => headlineOf(dataFor(x.a.id).cur || []).kinds)).map((k: any) => ({ n: k.results, cpr: !mixed && k.results > 0 ? k.spend / k.results : null, s: k.label.toLowerCase(), p: k.plural, one: kindWord(k, 1) }));
    const failed = accs.some((a) => a.last_sync_ok === false);
    const latest = accs.map((a) => a.last_sync_at).filter(Boolean).sort().pop() || null;
    return { c, accs, t, low, cur, spendTxt, balTxt, types, res, failed, latest, ready: per.every((x) => x.ready) };
  });
}
// Count of clients shown in the Meta list. Announced through its own status line, not the list itself.
let metaShown = 0;
const metaCountText = () => `${metaShown} ${pl(metaShown, 'client', 'clients')} shown`;
function refreshMetaList() {
  const box = document.getElementById('metaResults');
  if (box) box.innerHTML = metaList();
  const c = document.getElementById('metaCount');
  if (c) c.textContent = metaCountText();
}
// Funds are shown only when some account has a balance (Meta's sync never provides one for most).
function anyFunds() { return state.accounts.some((a: AdAccount) => a.balance != null); }
function metaList() {
  const q = state.q.trim().toLowerCase();
  let list = clientRows();
  if (q) list = list.filter((r) => r.c.name.toLowerCase().includes(q) || (r.c.industry || '').toLowerCase().includes(q) || r.accs.some((a) => a.id.toLowerCase().includes(q) || a.name.toLowerCase().includes(q)));
  const showFunds = anyFunds();
  if (!showFunds && state.filter === 'low') state.filter = 'all'; // the Low funds chip is hidden, so its filter can't stay on
  if (state.filter === 'low' && showFunds) list = list.filter((r) => r.low.length);
  if (state.filter === 'failed') list = list.filter((r) => r.failed);
  metaShown = list.length;
  const lostCount = isSuper() ? list.filter((r) => isLost(r.c.id)).length : 0;
  if (lostCount) list = [...list.filter((r) => !isLost(r.c.id)), ...list.filter((r) => isLost(r.c.id))];
  const lostBadge = (r: any) => (isSuper() && isLost(r.c.id) ? ' <span class="badge bad">Lost client</span>' : '');
  const sepRow = (r: any, i: number) => (lostCount && isLost(r.c.id) && i === list.length - lostCount ? `<tr><td colspan="${showFunds ? 8 : 7}" class="sub"><b>Lost clients (${lostCount})</b></td></tr>` : '');
  const resCell = (r: any) => r.res.map((x: any) => `${num(x.n)} ${x.n === 1 ? x.one : x.p}`).join('<br>') || '—';
  const cplCell = (r: any) => r.res.map((x: any) => `${inr2(x.cpr, r.cur)} / ${x.s}`).join('<br>') || '—';
  const fundsCell = (r: any) => r.balTxt == null ? '<span class="muted">Balance not available</span>'
    : r.low.length ? `${r.balTxt} <span class="badge care" title="${esc(r.low.map((x: any) => `${x.a.name}: ${inr(x.a.balance, x.a.currency)}`).join(', '))}">${r.low.length === r.accs.length ? 'Low' : `${r.low.length} of ${r.accs.length} low`}</span>`
    : r.balTxt;
  const syncCell = (r: any) => r.failed ? `<span class="badge care">${ph('clock-counter-clockwise')} Couldn't update</span>` : `<span class="muted">${fmtDT(r.latest)}</span>`;
  const empty = `<div class="empty">No clients match “${esc(state.q)}”.</div>`;
  const pending = !list.every((r) => r.ready);
  const loading = pending && state.dataError ? '<p class="empty-note" style="padding:0 0 12px" role="status">Couldn\'t load the latest numbers. Retry above.</p>'
    : pending ? '<p class="note" style="margin:0 0 12px">Loading numbers…</p>' : '';
  const split = lostCount ? `<p class="sub" style="margin:0 0 12px"><b>${list.length - lostCount}</b> active · <b>${lostCount}</b> lost</p>` : '';
  return `${loading}${split}<div class="tbl-wrap desk-only"><table class="clients-tbl"><thead><tr><th>Client</th><th class="col-acc">Ad accounts</th><th>Spend</th><th>Results</th><th>Cost per result</th>${showFunds ? '<th>Funds</th>' : ''}<th>Last update</th><th><span class="sr">Open</span></th></tr></thead>
    <tbody>${list.length ? list.map((r, i) => `${sepRow(r, i)}<tr class="row-link" data-open="${esc(r.c.id)}"><td><div class="client-cell"><span class="mono-av" aria-hidden="true">${esc(initials(r.c.name))}</span><div><button class="row-main" data-open="${esc(r.c.id)}" aria-label="Open ${esc(r.c.name)} dashboard"><b>${esc(r.c.name)}</b>${lostBadge(r)}</button><span>${r.c.industry ? esc(r.c.industry) + ' · ' : ''}${r.types.map((t: string) => NOUN[t]?.P || t).join(' · ')}</span></div></div></td>
      <td class="col-acc">${r.accs.length}</td><td>${r.spendTxt}</td><td>${resCell(r)}</td><td>${cplCell(r)}</td>${showFunds ? `<td>${fundsCell(r)}</td>` : ''}<td>${syncCell(r)}</td><td class="muted">${ph('caret-right')}</td></tr>`).join('')
      : `<tr><td colspan="${showFunds ? 8 : 7}">${empty}</td></tr>`}</tbody></table></div>
    <div class="mcards">${list.length ? list.map((r) => `<button class="mcard row-link press" data-open="${esc(r.c.id)}"><span class="mh"><span class="client-cell"><span class="mono-av" aria-hidden="true">${esc(initials(r.c.name))}</span><span class="cc-text"><b>${esc(r.c.name)}</b><span>${r.c.industry ? esc(r.c.industry) + ' · ' : ''}${r.accs.length} ${pl(r.accs.length, 'account', 'accounts')}${lostBadge(r)}</span></span></span>${ph('caret-right')}</span>
      <span class="mgrid"><span><span>Spend</span><b>${r.spendTxt}</b></span><span><span>Results</span><b>${resCell(r)}</b></span><span><span>Cost per result</span><b>${cplCell(r)}</b></span>${showFunds ? `<span><span>Funds</span><b>${r.balTxt == null ? 'Balance not available' : r.balTxt}</b></span>` : ''}</span>
      ${r.low.length || r.failed ? `<span class="mrow">${r.low.length && showFunds ? '<span class="badge care">Low funds</span>' : ''}${r.failed ? '<span class="badge care">Couldn\'t update</span>' : ''}</span>` : ''}</button>`).join('') : empty}</div>`;
}
function viewMeta() {
  const showFunds = anyFunds();
  const R = rangeInfo();
  const accs = state.accounts;
  const list = clientList();
  return `<div class="view">
  ${demoPill()}
  <div class="head"><div><div class="crumbs"><button class="press" data-go="home">Home</button>${ph('caret-right')}<span>Projects</span>${ph('caret-right')}<span>Meta Ads</span></div>
    <h1 style="display:flex;align-items:center;gap:12px"><img src="${ASSET.meta}" alt="" height="28"> Meta Ads clients</h1><p class="sub">${list.length} active ${pl(list.length, 'client', 'clients')} · ${accs.length} ${pl(accs.length, 'ad account', 'ad accounts')} · ${esc(R.label)}</p></div>
    <div class="head-actions">${refreshButton()}</div></div>
  ${state.dataError ? notice(state.dataError) : ''}
  <div class="searchbar"><label class="big-search">${ph('magnifying-glass')}<input data-msearch placeholder="Search client, industry or ad account ID" value="${esc(state.q)}" aria-label="Search Meta clients"></label>
    <div class="chips" role="group" aria-label="Filter">${[['all', 'All'], ...(showFunds ? [['low', 'Low funds']] : []), ['failed', 'Couldn\'t update']].map(([k, l]) => `<button class="press" data-filter="${k}" aria-pressed="${state.filter === k}">${l}</button>`).join('')}</div></div>
  <section class="card" id="metaResults">${metaList()}</section><p class="sr" id="metaCount" role="status">${metaCountText()}</p></div>`;
}

// The date line under a title. Numbers always end yesterday, and the page says so.
const yesterdayS = () => isoOf(addDays(todayDate(), -1));
const datesLine = (R = rangeInfo()) => `${esc(R.label)}${R.toS === yesterdayS() ? ' · complete up to yesterday' : ''}`;
const vsThe = () => { const w = vsWord(); return /^the /.test(w) ? w : `the ${w}`; };
// Accounts of this login or client that have little money left. Needs each account's last 7 days (see neededLoads).
const lowAccounts = (list: AdAccount[]) => list.filter((x) => !x.is_group).map((x) => ({ x, dl: daysLeft(x, dataFor(x.id).week) })).filter((o) => o.dl != null && o.dl < LOW_FUNDS_DAYS);
// Meta's own account states a client should know about. The code reaches clients only after migration 0028.
const META_STOP: Record<number, string> = {
  2: 'Meta has switched this ad account off, so its ads are not running.',
  3: 'Meta is waiting for a payment on this ad account, so its ads may have stopped.',
  9: 'Meta is waiting for a payment on this ad account. Ads keep running for a short time only.',
};
// The one message a client may need to act on: stopped ads first, then old numbers, then low money.
function clientBanner(a: AdAccount, own: AdAccount[]): { icon: string; html: string } | null {
  const stopped = own.filter((x) => META_STOP[x.meta_status as number]);
  if (stopped.length) return { icon: 'sync', html: `<b>${stopped.length > 1 || a.is_group ? `${esc(stopped.map(shortName).join(', '))}: ` : ''}Your ads need attention.</b> ${META_STOP[stopped[0].meta_status as number]} Please contact TSM.` };
  if (own.some((x) => x.last_sync_ok === false)) return { icon: 'sync', html: "<b>Showing the last numbers we have.</b> The latest update did not come through, so they may be out of date. TSM is looking into it." };
  const low = lowAccounts(own);
  if (low.length) return { icon: 'funds', html: `<b>Your ad money is running low.</b> ${low.map(({ x, dl }) => `${a.is_group ? `${esc(shortName(x))}: ` : ''}${inr(x.balance, x.currency)} left, ${runway(dl!)} of ads`).join('. ')}. Add money to keep the ads running.` };
  return null;
}
const monthName = (m: string) => new Date(`${m}-01T00:00:00`).toLocaleDateString('en-GB', { month: 'short', year: 'numeric' });
const MONTHS_BACK = 5;
function monthRange(): [string, string] { const y = yesterdayS(); return [monthStart(y, MONTHS_BACK), y]; }
// Six months side by side, for the monthly review. Loaded after the page, so it never slows the first numbers.
function monthCard(a: AdAccount, main: any, cur: string) {
  const [from, to] = monthRange();
  const rows = cachedRows(a.id, from, to);
  if (!rows) {
    if (!state.monthsErr[a.id]) loadRows(a.id, from, to).then(() => render()).catch(() => { state.monthsErr[a.id] = true; render(); });
    return `<section class="card"><div class="card-h"><div class="ttl"><div><h2>Month by month</h2><p>${state.monthsErr[a.id] ? 'Could not load the months. Reload the page to try again.' : 'Loading the last 6 months…'}</p></div></div></div>${state.monthsErr[a.id] ? '' : '<div class="skel" style="height:180px"></div>'}</section>`;
  }
  const mk = main || mainKind(kindsOf(rows));
  const list = monthRows(rows.map((r) => ({ date: r.date, spend: Number(r.spend) || 0, results: Number(r.results) || 0, key: resultKind(r.result_action).key })), mk?.key ?? null);
  if (list.length < 2) return '';
  const now = to.slice(0, 7);
  return `<section class="card"><div class="card-h"><div class="ttl"><div><h2>Month by month</h2><p>Money spent${mk ? ` and ${esc(mk.plural)}` : ''}, newest first</p></div></div></div>
    <table class="mtable"><thead><tr><th>Month</th><th>Spent</th>${mk ? `<th>${esc(cap(mk.plural))}</th><th>Cost per ${esc(mk.label.toLowerCase())}</th>` : ''}</tr></thead><tbody>${list.map((m) => `<tr><td>${monthName(m.month)}${m.month === now ? '<small>so far</small>' : ''}</td><td>${inr(m.spend, cur)}</td>${mk ? `<td><b>${num(m.results)}</b></td><td>${m.cost == null ? '—' : inr2(m.cost, cur)}</td>` : ''}</tr>`).join('')}</tbody></table></section>`;
}
const skeletonPage = () => `<div aria-hidden="true"><section class="kpis four">${'<div class="kpi"><div class="skel" style="height:16px;width:60%"></div><div class="skel" style="height:32px;width:80%"></div><div class="skel" style="height:14px;width:50%"></div></div>'.repeat(4)}</section><section class="card" style="margin-top:16px"><div class="skel" style="height:240px"></div></section></div>`;

function viewClient() {
  const a = currentAccount();
  if (!a) return emptyAccounts();
  const c = clientInfo(a.client_id);
  const R = rangeInfo();
  const d = dataFor(a.id);
  const cur = a.currency || 'INR';
  const opts = dropdownAccounts(a.client_id);
  const multi = opts.length > 1;
  const show = state.present; // staff showing the client's own view in a meeting
  const admin = isAdmin() && !show;
  const own = a.is_group ? opts.filter((x) => !x.is_group) : [a];
  const who = a.is_group && isAdmin() ? a.client_name : c.name;
  const head = (status: { icon: string; html: string } | null) => `<div class="head"><div>
    ${admin ? `<div class="crumbs no-print"><button class="press" data-go="home">Home</button>${ph('caret-right')}<button class="press" data-go="meta">Meta Ads</button>${ph('caret-right')}<span>${esc(c.name)}</span></div>` : ''}
    <h1 id="pageTitle" tabindex="-1">${isAdmin() ? esc(who) : `${greeting()}, ${esc(firstName(state.me?.full_name))}`}</h1>
    <p class="sub">${datesLine(R)}</p></div>
  <div class="head-actions no-print">
    ${multi ? `<label class="acct-select"><span class="sr">Ad account</span><select data-acctsel>${opts.map((x) => `<option value="${esc(x.id)}" ${x.id === a.id ? 'selected' : ''}>${esc(acctLabel(x))}</option>`).join('')}</select>${ph('caret-down')}</label>` : ''}
    ${admin ? `<button class="btn btn-ghost press" data-present>${ph('presentation-chart')} Client view</button>` : ''}
    <button class="btn btn-ghost press wide-only" data-print>${ph('printer')} Print or PDF</button>
  </div></div>
  ${status ? `<div class="status-line">${i3d(status.icon, 28)}<span>${status.html}</span></div>` : ''}`;
  if (!d.cur || !d.prev || !d.week) {
    const failed = !!state.dataError;
    return `<div class="view tight" ${failed ? '' : 'data-loading aria-busy="true"'}>${demoPill()}${head(null)}${failed ? notice(state.dataError) : `<p class="sr" role="status">Loading numbers</p>${skeletonPage()}`}</div>`;
  }
  const empty = d.cur.length === 0;
  const t = agg(d.cur), pv = agg(d.prev);
  const kindRows = kindsOf(d.cur), prevKinds = kindsOf(d.prev);
  const views = viewsOnly(kindRows); // awareness, reach or traffic only: lead with how often the ads were shown
  const main: any = mainKind(kindRows);
  const was: any = main && prevKinds.find((k: any) => k.key === main.key);
  const costOf = (k: any) => (k && k.results > 0 ? k.spend / k.results : null);
  const n = nounOf(d.cur);
  const outs = kindRows.filter((k: any) => k.isOutcome && k.results > 0).sort((x: any, y: any) => (y === main ? 1 : 0) - (x === main ? 1 : 0) || y.spend - x.spend);
  const others = outs.filter((k: any) => k !== main);
  const change = main && was?.results > 0 ? dlt(main.results, was.results) : null;
  const story = empty ? '' : summaryText({
    who: isAdmin() && !show ? 'This client' : 'You', spent: inr(t.spend, cur), got: outs.map((k: any) => `${num(k.results)} ${kindWord(k, k.results)}`), views: views ? num(t.impr) : undefined,
    main: main && main.results > 0 ? { plural: main.plural, one: main.label.toLowerCase(), change, costChange: dlt(costOf(main), costOf(was)) } : null, vs: vsThe(),
  });
  const knownLast = state.bounds[a.id]?.last;
  const status = clientBanner(a, own) || (admin ? { icon: 'done', html: a.last_sync_at ? `<b>Updated ${fmtDT(a.last_sync_at)}.</b>${knownLast ? ` Last day with ads: ${fmtDY(parseISO(knownLast))}.` : ''}` : '<b>No update recorded yet</b> for this account.' } : null);

  const allCamps = campaignsOf(d.cur);
  const goal = kindRows.length > 1 ? kindRows.find((k: any) => k.key === state.goal) : undefined;
  const goalCamps = goal ? allCamps.filter((x: any) => x.goals.includes(goal.key)) : allCamps;
  const bucketCount: Record<string, number> = { all: goalCamps.length, active: 0, paused: 0, archived: 0, deleted: 0, notactive: 0 };
  for (const x of goalCamps) { const b = campaignBucket(a.id, x); bucketCount[b === 'other' ? 'notactive' : b]++; if (b !== 'active' && b !== 'other') bucketCount.notactive++; }
  const CAMP_TONE: Record<string, string> = { active: 'good', paused: 'care', archived: 'bad', deleted: 'bad' };
  const chips = CAMP_FILTERS.filter(([k]) => k === 'all' || k === state.campFilter || (bucketCount[k] && bucketCount[k] < goalCamps.length) || (k !== 'notactive' && bucketCount[k]));
  const campSel = chips.length > 1 ? `<div class="st-chips no-print" role="group" aria-label="Filter campaigns by status">${chips.map(([k, l]) => `<button class="press ${CAMP_TONE[k] || ''}" data-campfilter="${k}" aria-pressed="${state.campFilter === k}">${k === 'all' ? '' : '<i aria-hidden="true"></i>'}${l}<b>${bucketCount[k]}</b></button>`).join('')}</div>` : '';
  const campCount = (key: string) => allCamps.filter((x: any) => x.goals.includes(key)).length;
  const camps = goalCamps.filter((x: any) => campMatches(state.campFilter, campaignBucket(a.id, x)));
  const campRows = state.more ? camps : camps.slice(0, 5); // short page first, the rest on request
  // One card per result type, in the order people meet the ads. Different results are never added together, and each campaign
  // counts only for its own goal. Radio buttons, so the cards also work by keyboard and stay on paper.
  const goalCard = (key: string, icon: string, stage: string, name: string, value: string, extra: string, foot: string) =>
    `<label class="rcard"><input class="sr" type="radio" name="goal" value="${key}" ${key === (goal?.key ?? '') ? 'checked' : ''}>${i3d(icon, 36)}<span class="rname"><small>${stage}</small>${esc(name)}</span><b>${value}</b>${extra}<span class="rfoot">${foot}</span></label>`;
  const campText = (c: number) => `${c} ${pl(c, 'campaign', 'campaigns')}`;
  const kindCard = (stage: string) => (k: any) => {
    const p = prevKinds.find((q: any) => q.key === k.key);
    const each = k.nonAdditive ? (k.impr > 0 ? `<br>${inr2(k.spend / k.impr * 1000, cur)} per 1,000 views` : '') : k.results > 0 ? `<br>${inr2(k.spend / k.results, cur)} each` : '';
    return goalCard(k.key, KIND_ICON[k.key] || 'chart', stage, kindName(k), `${k.nonAdditive ? '≈ ' : ''}${num(k.results)}`, p?.results > 0 ? deltaHTML(dlt(k.results, p.results), 'up', num(p.results)) : '', `${inr(k.spend, cur)} · ${campText(campCount(k.key))}${each}`);
  };
  const untyped = kindRows.find((k: any) => k.key === 'result');
  const typeCard = kindRows.length > 1 || (views && kindRows.length) ? `<section class="results" aria-label="What your ads brought in"><div class="rhead"><h2>What your ads brought in</h2>${kindRows.length > 1 ? '<p class="no-print">Pick one to see its graph and its ads</p>' : ''}</div><div class="rcards" role="radiogroup" aria-label="Pick a result">
    ${kindRows.length > 1 ? goalCard('', 'sparkles', 'Everything', 'All ads', inr(t.spend, cur), '', `spent · ${campText(allCamps.length)}`) : ''}${stagesOf(kindRows).map((s) => s.kinds.map(kindCard(s.title)).join('')).join('')}${untyped ? goalCard('result', 'pending', 'No result saved yet', 'Other ads', '—', '', `${inr(untyped.spend, cur)} · ${campText(campCount('result'))}`) : ''}</div>${kindRows.some((k: any) => k.nonAdditive) ? '<p class="note">≈ People reached is added up day by day, so the same person can count more than once.</p>' : ''}</section>` : '';
  const lc = (x: any) => x.lclicks; // never all clicks under the name "link clicks": unknown shows as a dash
  const ctr = (x: any) => pct(x.impr > 0 && x.lclicks != null ? x.lclicks / x.impr : null);
  const campSection = `<section class="card"><div class="card-h"><div class="ttl">${i3d('folder', 32)}<div><h2>Your ads, one by one${goal ? `: ${esc(kindName(goal))}` : ''}</h2><p>${camps.length} ${pl(camps.length, 'campaign', 'campaigns')}${camps.length < allCamps.length ? ` of ${allCamps.length}` : ''}, most money first${goal ? ` <button class="link-btn press no-print" data-goalall>Show all ads</button>` : ''}</p></div></div>${campSel}</div>
    ${camps.length ? `<div class="tbl-wrap camp-tbl"><table><thead><tr><th>Campaign</th><th>Spent</th><th>Result</th><th>Cost of each</th><th class="wide">Link clicks</th>${admin ? '<th class="wide"><abbr title="Times the ads were shown on a screen">Impressions</abbr></th><th class="wide"><abbr title="Link clicks out of every 100 times shown">Link CTR</abbr></th>' : ''}</tr></thead>
    <tbody>${campRows.map((x: any) => `<tr><td><b style="font-weight:500">${esc(x.name)}</b>${stateBadge(a.id, x)}${acctTag(a, x)}</td><td>${inr(x.spend, cur)}</td><td>${resultLabel(x)}</td><td>${costLabel(x, cur)}</td><td class="wide">${num(lc(x))}</td>${admin ? `<td class="wide">${num(x.impr)}</td><td class="wide">${ctr(x)}</td>` : ''}</tr>`).join('')}</tbody></table></div>
    <div class="camp-cards">${campRows.map((x: any) => `<div class="mcard"><div class="mh"><b>${esc(x.name)}${acctTag(a, x)}</b>${stateBadge(a.id, x)}</div><div class="mgrid three">
      <div><span>Spent</span><b>${inr(x.spend, cur)}</b></div><div><span>Result</span><b>${resultLabel(x)}</b></div><div><span>Cost of each</span><b>${costLabel(x, cur)}</b></div></div></div>`).join('')}</div>
    ${camps.length > 5 ? `<button class="btn btn-ghost btn-sm press more-btn no-print" data-more aria-expanded="${state.more}">${state.more ? 'Show top 5' : `Show all ${camps.length} campaigns`}</button>` : ''}` : allCamps.length ? `<p class="empty-note">No ${esc((CAMP_FILTERS.find(([k]) => k === state.campFilter) || ['', ''])[1].toLowerCase())} campaigns in this range. <button class="link-btn press" data-campfilter="all">Show all</button></p>` : '<p class="empty-note">No campaigns in this range yet.</p>'}
  </section>`;
  const sorted = [...allCamps].filter((x: any) => x.spend > 0).sort((x: any, y: any) => y.spend - x.spend);
  const partName = (x: any) => (a.is_group && x.account ? `${x.name} (${x.account})` : x.name);
  const parts: [string, number, string][] = sorted.slice(0, 3).map((x: any) => [partName(x), x.spend, inr(x.spend, cur)]);
  const rest = sorted.slice(3).reduce((s: number, x: any) => s + x.spend, 0);
  if (rest > 0) parts.push([`${sorted.length - 3} other ${pl(sorted.length - 3, 'campaign', 'campaigns')}`, rest, inr(rest, cur)]);
  const data = daysFor(d.cur);
  const series = trendOf(data);
  const late = data.length && data[0].date > R.fromS ? `Data starts ${fmtD(data[0].d)}` : esc(R.label);
  const trend = `<section class="card"><div class="card-h"><div class="ttl"><div><h2>${series.weekly ? 'Week by week' : 'Day by day'}<span class="print-in">: ${esc(state.metric === 'spend' ? 'money spent' : state.metric === 'cpl' ? `cost per ${n.s}` : n.p)}</span></h2><p>${goal && goal.key !== 'result' ? `${esc(kindName(goal))} only, ` : ''}${late}${series.weekly && graphKindOf(kindRows)?.nonAdditive ? '. Reach is added up day by day' : ''}<span class="touch-only">. Tap the graph to read a day</span></p></div></div>
      <div class="seg no-print" role="group" aria-label="What the graph shows">${[['leads', n.P], ['spend', 'Spent'], ['cpl', 'Cost per ' + n.s]].map(([k, l]) => `<button class="press" data-metric="${k}" aria-pressed="${state.metric === k}">${l}</button>`).join('')}</div></div>
      ${!isDemo() && !dailyMode() && data.length <= 1 ? '<p class="empty-note">The graph appears once daily data is synced</p>' : series.rows.length ? `<div class="trend">${trendSVG(series, cur, n)}</div>` : `<p class="empty-note">No ${esc(n.p)} on these days yet, so there is no cost to show.</p>`}</section>`;
  const got = views
    ? kpi({ hero: 1, label: 'Times your ads were shown', hint: 'No campaign was bought for leads', icon: 'chart', value: num(t.impr), delta: dlt(t.impr, pv.impr), was: num(pv.impr) })
    : main ? kpi({ hero: 1, label: cap(main.plural), hint: others.length ? `Also ${others.map((k: any) => `${num(k.results)} ${kindWord(k, k.results)}`).join(', ')}` : 'What your ads brought in', icon: KIND_ICON[main.key] || 'chart', value: num(main.results), delta: change, was: was ? num(was.results) : undefined })
      : kpi({ hero: 1, label: 'Results', hint: 'No leads or chats in these dates', icon: 'c2l', value: empty ? '—' : '0' });
  const cost = views
    ? kpi({ tone: 't2', label: 'Cost per 1,000 views', hint: 'Lower is better', icon: 'cpl', value: perMille(t) == null ? '—' : inr2(perMille(t), cur), delta: dlt(perMille(t), perMille(pv)), was: inr2(perMille(pv), cur), mode: 'down' })
    : kpi({ tone: 't2', label: `Cost per ${main ? main.label.toLowerCase() : 'result'}`, hint: 'Lower is better', icon: 'cpl', value: costOf(main) == null ? '—' : inr2(costOf(main), cur), delta: dlt(costOf(main), costOf(was)), was: inr2(costOf(was), cur), mode: 'down' });
  return `<div class="view tight">
  <div class="print-only print-head"><img src="${ASSET.tsmFullLight}" alt="tsm."><p>${esc(isAdmin() ? who : c.name)}<br>Meta Ads report${multi ? `, ${esc(acctLabel(a))}` : ''} · ${esc(R.label)}</p></div>
  ${demoPill()}
  ${head(status)}
  ${state.dataError ? notice(state.dataError) : ''}
  ${story ? `<p class="summary">${esc(story)}</p>` : ''}
  <h2 class="sr">Key numbers</h2>
  <section class="kpis four" aria-label="Key numbers">
    ${got}
    ${kpi({ tone: 't1', label: 'Money spent on ads', hint: 'What Meta charged', icon: 'spend', value: empty ? '—' : inr(t.spend, cur), delta: empty ? undefined : dlt(t.spend, pv.spend), was: inr(pv.spend, cur), mode: 'neutral' })}
    ${cost}
    ${balanceCard(a, daysLeft(a, d.week))}
  </section>
  ${empty ? emptyRangeCard(a.id) : `${typeCard}
  <section class="duo">${trend}
  <section class="card"><div class="card-h"><div class="ttl"><div><h2>Where the money went</h2><p>${inr(t.spend, cur)} by campaign</p></div></div></div>${donut(parts, 'Share of spend by campaign')}</section></section>
  ${campSection}`}
  ${monthCard(a, main, cur)}
  <button class="btn btn-ghost press phone-only no-print" data-print>${ph('printer')} Print or save as PDF</button></div>`;
}

/* ---------- trend chart (ported from mockup) ---------- */
// Monotone cubic (Fritsch–Carlson): smooth, but never overshoots between two real points, so the
// line can't dip below zero or peak above a value that was never recorded.
function smooth(p: number[][]) {
  const n = p.length;
  if (n < 3) return p.map((q, i) => `${i ? 'L' : 'M'}${q[0].toFixed(1)},${q[1].toFixed(1)}`).join(' ');
  const dx: number[] = [], m: number[] = [];
  for (let i = 0; i < n - 1; i++) { dx[i] = p[i + 1][0] - p[i][0]; m[i] = dx[i] ? (p[i + 1][1] - p[i][1]) / dx[i] : 0; }
  const t: number[] = [m[0]];
  for (let i = 1; i < n - 1; i++) t[i] = m[i - 1] * m[i] <= 0 ? 0 : (3 * (dx[i - 1] + dx[i])) / ((2 * dx[i] + dx[i - 1]) / m[i - 1] + (dx[i] + 2 * dx[i - 1]) / m[i]);
  t[n - 1] = m[n - 2];
  let d = `M${p[0][0].toFixed(1)},${p[0][1].toFixed(1)}`;
  for (let i = 0; i < n - 1; i++) {
    const h = dx[i] / 3;
    d += ` C${(p[i][0] + h).toFixed(1)},${(p[i][1] + t[i] * h).toFixed(1)} ${(p[i + 1][0] - h).toFixed(1)},${(p[i + 1][1] - t[i + 1] * h).toFixed(1)} ${p[i + 1][0].toFixed(1)},${p[i + 1][1].toFixed(1)}`;
  }
  return d;
}
// Drawn at the card's real width in pixels, so text and line keep their size on any screen.
const TG = { H: 200, L: 56, R: 14, T: 22, B: 26 };
let trendW = 640;
const perMille = (t: any) => (t.impr > 0 ? t.spend / t.impr * 1000 : null);
// What the client page counts: leads, chats and so on, or views when no campaign was bought for those.
const nounOf = (rows: DailyRow[]) => { const ks = kindsOf(rows), m = graphKindOf(ks); return !m && viewsOnly(ks) ? { s: '1,000 views', p: 'views', P: 'Views', icon: 'chart' } : { ...nounFor(m ? [m] : []), ...(m?.nonAdditive ? { s: '1,000 views' } : {}) }; };
// The result on the graph: the one picked on the cards, else the main one.
const graphKindOf = (ks: any[]) => ks.find((k) => k.key === state.goal && k.key !== 'result') ?? mainKind(ks);
function daysFor(rows: DailyRow[]) {
  const days = dayAgg(rows), ks = kindsOf(rows), m = graphKindOf(ks);
  if (m) {
    const own = new Map<string, any>(); // summed here, because dayAgg leaves out visits, reach and views
    for (const r of rows) {
      if (resultKind(r.result_action).key !== m.key) continue;
      const y = own.get(r.date) ?? { results: 0, spend: 0, impr: 0 };
      y.results += Number(r.results) || 0; y.spend += Number(r.spend) || 0; y.impr += Number(r.impressions) || 0;
      own.set(r.date, y);
    }
    const all = m.key !== state.goal; // "All ads": the main result with all money spent, as on the cards
    return days.map((x) => {
      const y = own.get(x.date) ?? { results: 0, spend: 0, impr: 0 };
      // One person reached costs a few paise, so reach shows the cost per 1,000 views, as everywhere else on the page.
      const spendR = m.nonAdditive ? y.spend * 1000 : y.spend, per = m.nonAdditive ? y.impr : y.results;
      return { ...x, spend: all ? x.spend : y.spend, results: y.results, spendR, per, cpr: per > 0 ? spendR / per : null };
    });
  }
  return viewsOnly(ks) ? days.map((x) => ({ ...x, results: x.impr, spendR: x.spend * 1000, cpr: x.impr > 0 ? x.spend * 1000 / x.impr : null })) : days;
}
// Points for the chosen metric. Over 62 days they are full weeks counted back from the last day, else a small graph is only noise.
function trendOf(data: any[]) {
  const last = data[data.length - 1]?.d;
  const weekly = data.length > 0 && daysBetween(data[0].d, last) >= 62;
  let rows = data;
  if (weekly) {
    const m = new Map<number, any>();
    for (const x of data) {
      const k = Math.floor(daysBetween(x.d, last) / 7);
      const w = m.get(k) || { d: addDays(last, -7 * k), spend: 0, results: 0, spendR: 0, per: 0 };
      w.spend += x.spend; w.results += x.results; w.spendR += x.spendR; w.per += x.per ?? x.results; m.set(k, w);
    }
    const full = Math.floor((daysBetween(data[0].d, last) + 1) / 7);
    rows = [...m.entries()].filter(([k]) => k < full).sort((a, b) => b[0] - a[0]).map(([, w]) => ({ ...w, cpr: w.per > 0 ? w.spendR / w.per : null }));
  }
  return { weekly, rows: state.metric === 'cpl' ? rows.filter((x) => x.cpr != null) : rows };
}
// Round axis top: 1, 2, 2.5 or 5 times a power of ten, split in two.
function niceTop(v: number, whole: boolean) {
  const half = Math.max(v / 2, whole ? 1 : 0.01), p = 10 ** Math.floor(Math.log10(half));
  const unit = [1, 2, 2.5, 5, 10].map((k) => k * p).find((u) => u >= half && (!whole || Number.isInteger(u)))!;
  return unit * 2;
}
function trendGeo(rows: any[]) {
  const { H, L, R, T, B } = TG, W = trendW;
  const vals = trendVals(rows, state.metric);
  const top = niceTop(Math.max(...vals), state.metric === 'leads');
  const days = daysBetween(rows[0].d, rows[rows.length - 1].d);
  // Placed by date, so a gap in the data stays a gap. A single day sits in the middle.
  const pts = rows.map((x, i) => [days ? L + (W - L - R) * daysBetween(rows[0].d, x.d) / days : (L + W - R) / 2, T + (H - T - B) * (1 - vals[i] / top)]);
  return { W, vals, top, pts };
}
const trendVals = (data: any[], m: string) => data.map((x) => (m === 'spend' ? x.spend : m === 'cpl' ? x.cpr : x.results));
const axisLabel = (v: number, m: string, cur: string) => (m === 'leads' ? (v >= 10000 ? compact(v) : num(v)) : (cur === 'INR' ? '₹' : cur + ' ') + (v < 10 ? +v.toFixed(3) : compact(v)));
// One point's value as the tooltip and the text table show it.
const trendValue = (v: number, m: string, cur: string, n: any) => (m === 'leads' ? (n.dec ? cnt(v) : num(v)) + ' ' + n.p : m === 'cpl' ? inr2(v, cur) : inr(v, cur));
function trendSVG({ rows, weekly }: { rows: any[]; weekly: boolean }, cur: string, n: any) {
  const { H, L, R, T, B } = TG, { W, vals, top, pts } = trendGeo(rows);
  const m = state.metric, few = rows.length <= 7;
  const line = few ? pts.map((q, i) => `${i ? 'L' : 'M'}${q[0].toFixed(1)},${q[1].toFixed(1)}`).join(' ') : smooth(pts);
  const grid = [0, 0.5, 1].map((k) => { const y = T + (H - T - B) * (1 - k); return `<line x1="${L}" x2="${W - R}" y1="${y}" y2="${y}" class="trend-grid"/><text class="axis" x="${L - 8}" y="${y + 4}" text-anchor="end">${axisLabel(top * k, m, cur)}</text>`; }).join('');
  // Dates that fit: at least 70px apart, first and last always shown.
  let lastX = -99, xl = '';
  const endX = pts[pts.length - 1][0];
  pts.forEach(([x], i) => {
    const end = i === pts.length - 1;
    if (!end && (x - lastX < 70 || endX - x < 70)) return;
    lastX = x;
    xl += `<text class="axis" x="${x}" y="${H - 6}" text-anchor="${pts.length === 1 ? 'middle' : end ? 'end' : i ? 'middle' : 'start'}">${fmtD(rows[i].d)}</text>`;
  });
  // Few points: each one carries its value, no hovering needed. Left out when they would touch (phone).
  const roomy = pts.every((q, i) => !i || q[0] - pts[i - 1][0] >= 70);
  const marks = few ? pts.map(([x, y], i) => `<circle class="trend-dot" cx="${x}" cy="${y}" r="4"/>${roomy ? `<text class="trend-val" x="${x}" y="${y - 10}" text-anchor="${pts.length === 1 ? 'middle' : i === pts.length - 1 ? 'end' : i ? 'middle' : 'start'}">${axisLabel(vals[i], m, cur)}</text>` : ''}`).join('') : '';
  const label = m === 'cpl' ? 'cost per ' + n.s : m === 'leads' ? n.p : 'spend';
  const every = weekly ? 'Weekly' : 'Daily';
  // Visually hidden table of the same points, so the chart's values are readable without pointer or hover.
  const srRows = rows.map((x: any, i: number) => `<tr><td>${weekly ? 'Week to ' : ''}${fmtDY(x.d)}</td><td>${esc(trendValue(vals[i], m, cur, n))}</td></tr>`).join('');
  const srTable = `<div class="sr"><table><caption>${every} ${esc(label)} for ${esc(rangeInfo().label)}</caption><thead><tr><th scope="col">Date</th><th scope="col">${esc(label)}</th></tr></thead><tbody>${srRows}</tbody></table></div>`;
  return `<svg width="${W}" height="${H}" viewBox="0 0 ${W} ${H}" role="img" aria-label="${every} ${esc(label)} for ${esc(rangeInfo().label)}"><defs><linearGradient id="tg" x1="0" y1="0" x2="0" y2="1"><stop class="tg-s0" offset="0"/><stop class="tg-s1" offset="1"/></linearGradient></defs>
   ${grid}${xl}<path class="trend-area" d="${line} L${endX},${H - B} L${pts[0][0]},${H - B} Z"/><path class="trend-line" d="${line}"/>${marks}
   <line id="guide" class="trend-guide" x1="0" x2="0" y1="${T}" y2="${H - B}" opacity="0"/><circle id="gdot" class="trend-dot" r="5" opacity="0"/>
   <rect x="0" y="0" width="${W}" height="${H}" fill="transparent" id="hit"/></svg><div class="tip" aria-hidden="true"></div>${srTable}`;
}
function trendSource() {
  if (state.view === 'google') return googleTrend();
  const a = currentAccount(), d = a && dataFor(a.id);
  return d?.cur ? { series: trendOf(daysFor(d.cur)), n: nounOf(d.cur), cur: a.currency || 'INR' } : null;
}
function bindTrend() {
  const wrap = document.querySelector('.trend') as HTMLElement | null;
  const src = trendSource();
  if (!wrap || !src?.series.rows.length) return;
  const { series, n, cur } = src;
  const draw = () => {
    const w = Math.round(wrap.clientWidth);
    if (!w) return;
    const h = Math.max(200, Math.min(360, Math.round(wrap.clientHeight))); // as tall as the card beside it leaves room for
    if (w !== trendW || h !== TG.H) { trendW = w; TG.H = h; wrap.innerHTML = trendSVG(series, cur, n); }
    const { vals, pts } = trendGeo(series.rows);
    const tip = wrap.querySelector('.tip') as HTMLElement;
    const hit = wrap.querySelector('#hit') as SVGRectElement;
    const g = wrap.querySelector('#guide') as SVGLineElement;
    const dot = wrap.querySelector('#gdot') as SVGCircleElement;
    const show = (e: PointerEvent) => {
      const x = e.clientX - wrap.getBoundingClientRect().left;
      let i = 0;
      pts.forEach((q, k) => { if (Math.abs(q[0] - x) < Math.abs(pts[i][0] - x)) i = k; });
      const [px, py] = pts[i];
      g.setAttribute('x1', String(px)); g.setAttribute('x2', String(px)); g.setAttribute('opacity', '1');
      dot.setAttribute('cx', String(px)); dot.setAttribute('cy', String(py)); dot.setAttribute('opacity', '1');
      tip.innerHTML = `<b>${esc(trendValue(vals[i], state.metric, cur, n))}</b>${series.weekly ? 'Week to ' : ''}${fmtD(series.rows[i].d)}`;
      tip.style.left = Math.max(60, Math.min(w - 60, px)) + 'px';
      tip.style.top = (py - 12) + 'px';
      tip.classList.add('show');
    };
    const hide = () => { tip.classList.remove('show'); g.setAttribute('opacity', '0'); dot.setAttribute('opacity', '0'); };
    hit.onpointermove = show; hit.onpointerdown = show;
    hit.onpointerleave = (e) => { if (e.pointerType === 'mouse') hide(); }; // after a tap the number stays until the next tap
  };
  draw();
  new ResizeObserver(() => { draw(); }).observe(wrap);
}

/* ---------- clients & access ---------- */
function viewAccess() {
  // A client login with no client link has had its access removed: it is hidden here (the account itself is kept).
  const sup = isSuper();
  // A super admin sees everyone, including logins with no access left. A plain admin only sees client logins on their clients.
  const people = state.people ? state.people.filter((p: Person) => (sup ? true : p.role === 'client' && p.client_id)) : state.people;
  const clients = clientList();
  const accName = (id: string) => { const a = state.accounts.find((x: AdAccount) => x.id === id); return a ? shortName(a) : id; };
  const isAdminPerson = (p: Person) => p.role !== 'client';
  const roleBadge = (p: Person) => `<span class="badge ${p.role === 'super_admin' ? 'lime' : p.role === 'admin' ? 'good' : 'n'}">${ROLE_LABEL[p.role]}</span>`;
  const clientName = (p: Person) => (p.client_id ? clientInfo(p.client_id).name : isAdminPerson(p) ? 'TSM' : 'No access');
  const accChips = (p: Person) => p.role === 'super_admin'
    ? '<span class="badge lime">All accounts</span>'
    : p.role === 'admin'
    ? (p.assigned_client_ids || []).map((id) => `<span class="badge n">${esc(clientInfo(id).name)}</span>`).join('') || '<span class="muted">No clients assigned</span>'
    : (p.account_ids || []).map((id) => `<span class="badge n">${esc(accName(id))}</span>`).join('') || '<span class="muted">None</span>';
  const actions = (p: Person) => `<button class="btn btn-ghost btn-sm press" data-modal="edit:${esc(p.user_id)}">Edit</button>`;
  const peopleTab = people === null
    ? loadingCard('Loading people…')
    : `<section class="card">
    <div class="tbl-wrap desk-only"><table><thead><tr><th>Person</th><th class="l">Role</th><th class="l">Client</th><th>Can see</th><th><span class="sr">Actions</span></th></tr></thead>
    <tbody>${people.map((p) => `<tr><td><div class="client-cell"><span class="mono-av" aria-hidden="true">${esc(initials(p.full_name || p.email))}</span><div><b>${esc(p.full_name || '—')}</b><span>${esc(p.email)}</span></div></div></td>
      <td class="l">${roleBadge(p)}</td><td class="l">${esc(clientName(p))}</td><td><div class="access-chips">${accChips(p)}</div></td><td>${actions(p)}</td></tr>`).join('') || '<tr><td colspan="5"><div class="empty">No people yet.</div></td></tr>'}</tbody></table></div>
    <div class="mcards">${people.map((p) => `<div class="mcard"><div class="mh"><div class="client-cell"><span class="mono-av" aria-hidden="true">${esc(initials(p.full_name || p.email))}</span><div><b>${esc(p.full_name || '—')}</b><span>${ROLE_LABEL[p.role]} · ${esc(clientName(p))}</span></div></div></div>
      <div class="access-chips" style="justify-content:flex-start">${accChips(p)}</div><div class="mrow">${actions(p)}</div></div>`).join('')}</div></section>`;
  const groupsHtml = `<section class="card" style="margin-bottom:12px"><div class="card-h"><div class="ttl"><div><h2>Groups</h2><p>Ad accounts that belong to one client company</p></div></div><button class="btn btn-ghost btn-sm press" data-modal="group">${ph('plus')} New group</button></div>
    <div class="rows">${listKnownGroups().map((g) => { const m = state.accounts.filter((a: AdAccount) => a.group_id === g.id); return `<div class="r" style="flex-wrap:wrap"><div style="flex:1;min-width:220px"><b>${esc(g.name)}</b><span class="sub" style="display:block">${m.length ? m.map((a: AdAccount) => esc(a.client_name)).join(', ') : 'No accounts yet'}</span></div><span class="badge n">${m.length} ${m.length === 1 ? 'account' : 'accounts'}</span><button class="btn btn-ghost btn-sm press" data-modal="group:${esc(g.id)}">Edit</button></div>`; }).join('') || '<p class="empty-note">No groups yet.</p>'}</div></section>`;
  const clientsTab = apiOnly && state.cliKind === 'google' && sup ? googleAdminTab(clients) : apiOnly && ['facebook', 'instagram'].includes(state.cliKind) ? orgAdminTab(clients) : (apiOnly ? cliKindSeg() : '') + (canGroups() ? groupsHtml : '') + `<section class="card"><div class="rows">${clients.map((c) => {
    const accs = clientAccounts(c.id);
    const ppl = (people || []).filter((p) => p.client_id === c.id);
    return `<div class="r" style="flex-wrap:wrap">
    <div class="client-cell" style="flex:1;min-width:220px"><span class="mono-av" aria-hidden="true">${esc(initials(c.name))}</span><div><b>${esc(c.name)}</b><span>${accs.length} Meta ad account${accs.length === 1 ? '' : 's'}${accs.length ? ' · ' + accs.map((a) => esc(a.id)).join(', ') : ''}</span></div></div>
    ${accs[0] ? `<span class="badge ${accs[0].last_sync_ok === false ? 'bad' : accs[0].last_sync_ok ? 'good' : 'n'}" title="Last sync">${accs[0].last_sync_ok === false ? 'Sync failed' : accs[0].last_sync_ok ? 'Synced' : 'No sync yet'}${accs[0].last_sync_at ? ' · ' + esc(new Date(accs[0].last_sync_at).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata', day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' })) : ''}</span>` : ''}
    ${sup && lostEnabled ? `${isLost(c.id) ? '<span class="badge bad">Lost client</span>' : ''}<button class="btn btn-ghost btn-sm press" data-lostone="${esc(c.id)}|${isLost(c.id) ? '0' : '1'}">${isLost(c.id) ? 'Mark active' : 'Mark lost'}</button>` : ''}
    ${canGroups() ? `<label class="acct-select"><span class="sr">Group for ${esc(c.name)}</span><select data-clientgroup="${esc(c.id)}"><option value="">No group</option>${listKnownGroups().map((g) => `<option value="${esc(g.id)}" ${accs[0]?.group_id === g.id ? 'selected' : ''}>${esc(g.name)}</option>`).join('')}<option value="__new">New group…</option></select>${ph('caret-down')}</label>` : ''}
    <span class="badge n">${ppl.length} ${ppl.length === 1 ? 'person' : 'people'}</span><button class="btn btn-ghost btn-sm press" data-modal="invite:${esc(c.id)}">${ph('plus')} Invite</button></div>`;
  }).join('') || '<p class="empty-note">No clients yet.</p>'}${apiOnly ? apiOnlyRows() : ''}</div>${goneClients.length ? `<details class="how"><summary>${goneClients.length} old ${goneClients.length === 1 ? 'client is' : 'clients are'} not in your Business Manager and not counted ${ph('caret-down')}</summary><ul>${goneClients.map((g) => `<li>${esc(g.name)} · ${esc(g.account)}</li>`).join('')}</ul></details>` : ''}</section>`;
  return `<div class="view">
  ${demoPill()}
  <div class="head"><div><h1 id="pageTitle" tabindex="-1">Clients &amp; access</h1><p class="sub">Who can sign in, and which ad accounts each person can see. Clients only ever see the accounts you tick for them.</p></div>
    <div class="head-actions"><button class="btn btn-dark press" data-modal="invite">${ph('user-plus')} Invite person</button></div></div>
  ${state.dataError ? notice(state.dataError) : ''}
  <div class="seg" role="group" aria-label="Show"><button class="press" data-tab="people" aria-pressed="${state.accessTab === 'people'}">People (${people ? people.length : '…'})</button><button class="press" data-tab="clients" aria-pressed="${state.accessTab === 'clients'}">Clients (${clients.length})</button>${sup ? `<button class="press" data-tab="admins" aria-pressed="${state.accessTab === 'admins'}">Admins</button><button class="press" data-tab="activity" aria-pressed="${state.accessTab === 'activity'}">Activity</button>` : ''}</div>
  ${state.accessTab === 'admins' && sup ? adminsTab() : state.accessTab === 'activity' && sup ? activityTab() : state.accessTab === 'clients' ? clientsTab : peopleTab}</div>`;
}

// Test site: Clients tab sub-views. Meta Ads = the clients list; Facebook / Instagram = Pages linked to clients.
// Meta ad accounts the API sync fetches that are not portal clients yet: listed here so the tab shows all of them.
function apiOnlyRows() {
  const rest = (state.apiAccts?.accounts || []).filter((a: ApiAcct) => a.bm_status !== null && !(a.client_id && a.portal));
  return rest.map((a: ApiAcct) => `<div class="r" style="flex-wrap:wrap"><div class="client-cell" style="flex:1;min-width:220px"><span class="mono-av" aria-hidden="true">${esc(initials(a.name))}</span><div><b>${esc(a.name)}</b><span>1 Meta ad account · ${esc(a.id)}</span></div></div><span class="badge n">Not a client yet</span><button class="btn btn-ghost btn-sm press" data-addapi="${esc(a.id)}">${ph('plus')} Add as client</button></div>`).join('');
}
function cliKindSeg() {
  loadOrgAdmin();
  const n = (p: string) => state.apiAccts?.organic?.filter((o: any) => o.platform === p).length;
  const b = (k: string, label: string, c?: number) => `<button class="press" data-clikind="${k}" aria-pressed="${state.cliKind === k}">${label}${c != null ? ` (${c})` : ''}</button>`;
  return `<div class="seg" role="group" aria-label="Account type" style="margin-bottom:12px">${b('meta', 'Meta Ads', state.apiAccts?.accounts.filter((a: ApiAcct) => a.bm_status !== null).length)}${b('facebook', 'Facebook', n('facebook'))}${b('instagram', 'Instagram', n('instagram'))}${isSuper() && googleOn ? b('google', 'Google Ads', state.gAccts?.accounts.length) : ''}</div>`;
}
const normName = (s: string) => String(s || '').toLowerCase().replace(/^@/, '').replace(/\b(ads?|ad account|account|pvt|ltd|llp|private|limited)\b/g, '').replace(/[^a-z0-9]/g, '');
// Best guess for which client owns a Page: the client whose name equals or sits inside the Page name (or the other way round).
function suggestClient(orgName: string, clients: { id: string; name: string }[]): string | null {
  const o = normName(orgName);
  if (o.length < 4) return null;
  let best: { id: string; len: number } | null = null;
  for (const c of clients) {
    const n = normName(c.name);
    if (n.length < 4) continue;
    if (o === n || o.includes(n) || n.includes(o)) { const len = Math.min(n.length, o.length) + (o === n ? 100 : 0); if (!best || len > best.len) best = { id: c.id, len }; }
  }
  return best ? best.id : null;
}
function loadOrgAdmin() {
  if (state.apiAccts === undefined) listApiAccounts().then((r) => { state.apiAccts = r; render(); refreshModal(); }).catch(() => { state.apiAccts = null; render(); });
  if (state.orgLinks === undefined) { state.orgLinks = null; listOrganicLinks().then((r) => { state.orgLinks = r; if (state.present && state.view === 'social') loadSocial(); render(); refreshModal(); }).catch(() => { if (state.present) state.orgLinksErr = true; state.orgLinks = new Map(); render(); }); }
  if (state.orgLost === undefined) { state.orgLost = null; listOrganicLost().then((r) => { state.orgLost = r; render(); }).catch(() => { state.orgLost = new Set(); render(); }); }
}
// Which client each Google Ads account belongs to. Only a super admin may link: the database checks it too.
function googleAdminTab(clients: { id: string; name: string }[]) {
  const G = state.gAccts;
  if (G === undefined) return cliKindSeg() + loadingCard('Loading…');
  if (G === null) return cliKindSeg() + notice("Couldn't load the Google Ads accounts.", 'data-gretry');
  const linked = G.accounts.filter((a: GAccount) => a.client_id).length;
  return `${cliKindSeg()}<section class="card"><p class="sub" style="margin:0 0 12px"><b>${G.accounts.length}</b> Google Ads ${pl(G.accounts.length, 'account', 'accounts')} · <b>${linked}</b> linked to a client. A client sees only the accounts linked to them.</p>
  <div class="rows">${G.accounts.map((a: GAccount) => `<div class="r" style="flex-wrap:wrap"><div class="client-cell" style="flex:1;min-width:220px">${monoAv(a.name)}<div><b>${esc(a.name)}</b><span>${esc(a.id)} · ${esc(a.currency)}${a.status !== 'ENABLED' ? ` · ${esc(plain(a.status))}` : ''}</span></div></div>
    <label class="acct-select"><span class="sr">Client for ${esc(a.name)}</span><select data-glink="${esc(a.id)}"><option value="">Not linked</option>${a.client_id && !clients.some((c) => c.id === a.client_id) ? `<option value="${esc(a.client_id)}" selected>${esc(clientInfo(a.client_id).name)} (old client)</option>` : ''}${clients.map((c) => `<option value="${esc(c.id)}" ${c.id === a.client_id ? 'selected' : ''}>${esc(c.name)}</option>`).join('')}</select></label></div>`).join('') || '<p class="empty-note">No Google Ads account has been read yet. They appear here after the first Google sync.</p>'}</div></section>`;
}
function orgAdminTab(clients: { id: string; name: string }[]) {
  const kind = state.cliKind as 'facebook' | 'instagram';
  const label = kind === 'facebook' ? 'Facebook Pages' : 'Instagram accounts';
  loadOrgAdmin();
  const d = state.apiAccts, links = state.orgLinks, lost = state.orgLost;
  if (!d?.organic || !links || !lost) return cliKindSeg() + loadingCard('Loading…');
  const rows = d.organic.filter((o: any) => o.platform === kind).sort((a: any, b: any) => String(a.name || '').localeCompare(String(b.name || '')));
  const key = (o: any) => `${kind}:${o.object_id}`;
  const sugg = new Map<string, string>();
  for (const o of rows) if (!links.has(key(o))) { const c = suggestClient(o.name, clients); if (c) sugg.set(o.object_id, c); }
  const nameOf = (id: string) => clients.find((c) => c.id === id)?.name || '';
  const unlinked = rows.filter((o: any) => !links.has(key(o))).length;
  const sup = isSuper();
  return `${cliKindSeg()}<section class="card">
  <p class="sub" style="margin:0 0 12px"><b>${rows.length}</b> ${label} · <b>${rows.length - unlinked}</b> linked to a client · <b>${unlinked}</b> not linked. A client sees only the accounts linked to them.</p>
  ${sugg.size ? `<button class="btn btn-ghost btn-sm press" data-orgapply="${kind}" style="margin-bottom:12px">Link ${sugg.size} suggested ${sugg.size === 1 ? 'match' : 'matches'} by name</button>` : ''}
  <div class="rows">${rows.map((o: any) => {
    const cur = links.get(key(o)) || '';
    const isL = lost.has(key(o));
    const sg = !cur ? sugg.get(o.object_id) : '';
    return `<div class="r" style="flex-wrap:wrap"><div class="client-cell" style="flex:1;min-width:220px"><span class="mono-av" aria-hidden="true">${esc(initials(o.name || '?'))}</span><div><b>${esc(o.name || 'Unnamed')}</b><span>${o.followers != null ? o.followers.toLocaleString('en-IN') + ' followers' : ''}${sg ? ` · suggested: ${esc(nameOf(sg))}` : ''}</span></div></div>
    ${isL ? '<span class="badge bad">Lost</span>' : ''}${sup ? `<button class="btn btn-ghost btn-sm press" data-orglost="${kind}|${esc(o.object_id)}|${isL ? '0' : '1'}">${isL ? 'Mark active' : 'Mark lost'}</button>` : ''}
    <label class="acct-select"><span class="sr">Client for ${esc(o.name || '')}</span><select data-orglink="${kind}|${esc(o.object_id)}"><option value="">Not linked</option>${cur && !nameOf(cur) ? `<option value="${esc(cur)}" selected>${esc(clientInfo(cur).name)} (old client)</option>` : ''}${clients.map((c) => `<option value="${esc(c.id)}" ${c.id === cur ? 'selected' : ''}>${esc(c.name)}</option>`).join('')}</select></label></div>`;
  }).join('') || '<p class="empty-note">No accounts yet.</p>'}</div></section>`;
}

// An admin's client limit: automatic (every Meta account, so it moves with the count) unless a smaller number was typed.
const ownCap = (p: Person, rs: RoleSettings) => (p.max_clients != null && p.max_clients < rs.meta_accounts ? p.max_clients : null);
function adminsTab() {
  const num0 = (v: number) => v.toLocaleString('en-IN');
  const rs = state.roleSettings;
  if (rs === undefined || state.people === null) return loadingCard('Loading admins…');
  if (rs === null) return '<p class="sub">Roles are not available yet. Ask the developer.</p>';
  const admins = (state.people || []).filter((p: Person) => p.role === 'admin');
  const clients = clientList();
  const num = (k: string, v: number | '', extra = '') => `<input class="num-in" type="number" min="0" step="1" inputmode="numeric" value="${v}" data-${k} ${extra}>`;
  loadOrgAdmin();
  const org: any[] | null = state.apiAccts?.organic && state.orgLinks && state.orgLost ? state.apiAccts.organic.filter((o: any) => !state.orgLost.has(`${o.platform}:${o.object_id}`)) : null;
  const open = admins.some((p: Person) => p.user_id === state.admOpen) ? state.admOpen : admins[0]?.user_id;
  const cards = admins.map((p: Person) => {
    const uid = esc(p.user_id), isOpen = p.user_id === open;
    const own = ownCap(p, rs), cap = own ?? rs.meta_accounts;
    const ids: string[] = p.assigned_client_ids || [];
    // Automatic counts Meta accounts only; clients whose account left the Business Manager are named apart.
    const old = own == null ? ids.filter((c) => !rs.meta_clients.includes(c)).length : 0;
    const used = ids.length - old;
    // via = the page belongs to a client this admin has, so it comes with the client and cannot be unticked here.
    const orgItems = (pf: string) => (org || []).filter((o) => o.platform === pf).map((o) => {
      const k = `${pf}:${o.object_id}`, via = ids.includes(state.orgLinks.get(k) || ''), all = p.organic_keys === null;
      return { name: o.name || 'Unnamed', sub: via ? 'Comes with the client' : o.followers != null ? `${num0(o.followers)} followers` : '', on: all || via || !!p.organic_keys?.includes(k), lock: all || via, attr: `data-assignorg="${uid}|${pf}|${esc(o.object_id)}"` };
    }).sort((a, b) => a.name.localeCompare(b.name));
    const sets: Record<string, any[]> = {
      meta: clients.map((c) => ({ name: c.name, sub: '', on: ids.includes(c.id), lock: false, attr: `data-assign="${uid}|${esc(c.id)}"` })),
      facebook: orgItems('facebook'), instagram: orgItems('instagram'),
    };
    const KINDS: [string, string, string][] = [['meta', 'Meta Ads', 'meta-logo'], ['facebook', 'Facebook', 'facebook-logo'], ['instagram', 'Instagram', 'instagram-logo']];
    const meters = KINDS.map(([k, l, ic]) => {
      const n = sets[k].filter((x) => x.on).length, tot = sets[k].length, wait = k !== 'meta' && !org;
      return `<button class="kcard press" data-admkind="${uid}|${k}" aria-pressed="${isOpen && state.admKind === k}"><span class="m-top">${ph(ic)}<span>${l}</span></span><b>${wait ? '…' : n}<small> of ${wait ? '…' : tot}</small></b><span class="m-bar" aria-hidden="true"><i style="width:${tot ? Math.round((n / tot) * 100) : 0}%"></i></span></button>`;
    }).join('');
    const kind = state.admKind, items = sets[kind], q = state.admQ.trim().toLowerCase();
    const shown = items.filter((x) => (!state.admOnly || x.on) && (!q || x.name.toLowerCase().includes(q)));
    const free = items.some((x) => !x.lock);
    const tile = (x: any) => `<label class="tile ${x.lock ? 'lock' : ''}"><input type="checkbox" ${x.attr} ${x.on ? 'checked' : ''} ${x.lock ? 'disabled' : ''}><span class="t-av" aria-hidden="true">${esc(initials(x.name))}</span><span class="t-nm"><b>${esc(x.name)}</b>${x.sub ? `<small>${esc(x.sub)}</small>` : ''}</span><span class="t-ck" aria-hidden="true">${ph('check')}</span></label>`;
    const picker = !isOpen ? '' : `${kind !== 'meta' && p.organic_keys === null ? '<p class="note" style="margin:14px 0 0">Every admin sees all Organic accounts today. Choosing them per admin starts after the database update (migration 0027).</p>' : ''}
      <div class="pick-bar"><label class="pick-q">${ph('magnifying-glass')}<span class="sr">Search ${esc(kind)} accounts</span><input type="search" data-admq placeholder="Search accounts" value="${esc(state.admQ)}"></label>
        <button class="btn btn-ghost btn-sm press" data-admonly aria-pressed="${state.admOnly}">${state.admOnly ? 'Show all' : 'Only chosen'}</button>
        ${free && !q ? `<button class="btn btn-ghost btn-sm press" ${kind === 'meta' ? `data-assignall="${uid}|1"` : `data-orgall="${uid}|${kind}|1"`}>Select all</button><button class="btn btn-ghost btn-sm press" ${kind === 'meta' ? `data-assignall="${uid}|0"` : `data-orgall="${uid}|${kind}|0"`}>Clear all</button>` : ''}</div>
      <div class="tiles" data-keepscroll="${uid}|${kind}">${kind !== 'meta' && !org ? '<p class="empty-note">Loading…</p>' : shown.map(tile).join('') || '<p class="empty-note">No accounts match.</p>'}</div>
      ${kind === 'meta' ? `<label class="field-inline">Client limit for this admin ${num('adminlimit', own ?? '', `placeholder="${cap}" data-admin="${uid}" aria-label="Client limit for ${esc(p.full_name || p.email)}"`)}<span class="hint">${own == null ? `Automatic: always the number of Meta accounts, ${cap} now. Type a smaller number to give fewer.${old ? ` ${old} ticked ${old === 1 ? 'client is' : 'clients are'} no longer in the Business Manager and not counted.` : ''}` : `<button class="link-btn press" data-resetlimit="${uid}">Make automatic (${rs.meta_accounts})</button>`}</span></label>` : ''}`;
    return `<section class="card adm"><div class="card-h"><div class="client-cell"><span class="mono-av" aria-hidden="true">${esc(initials(p.full_name || p.email))}</span><div><b>${esc(p.full_name || '—')}</b><span>${esc(p.email)}</span></div></div>
      <span class="badge ${used > cap ? 'bad' : 'n'}">${used} of ${cap} clients${old ? ` · ${old} old` : ''}</span></div><div class="kcards" role="group" aria-label="Account type">${meters}</div>${picker}</section>`;
  }).join('');
  return `<section class="card"><div class="card-h"><div class="ttl"><div><h2>Limits</h2><p>${admins.length} of ${rs.max_admins} admins</p></div></div></div>
    <label class="field-inline">Most admins allowed ${num('maxadmins', rs.max_admins, 'aria-label="Most admins allowed"')}</label>
    <p class="field-inline">Clients per admin <b>Automatic, ${rs.meta_accounts} now</b></p>
    <p class="hint">An admin sees only the clients and pages chosen for them, and can update the data, but cannot add clients or change roles. Make an admin from People, then choose their accounts here.</p></section>
    ${cards || '<p class="empty-note" style="margin-top:12px">No admins yet. Open a person in People and change their role to Admin.</p>'}`;
}

// Test site only. Date range control, placed at the right of a page header.
function rangeBox(attr: string) {
  loadRangeDefaults();
  return `<div class="range-box" style="margin-left:auto;display:flex;gap:8px;align-items:center;flex-wrap:wrap"><label class="sub">From <input type="date" ${attr}="from" value="${esc(state.apiFrom)}" max="${esc(state.apiTo)}"></label><label class="sub">To <input type="date" ${attr}="to" value="${esc(state.apiTo)}" min="${esc(state.apiFrom)}"></label></div>`;
}
function loadRangeDefaults() {
  const ist = (ms: number) => new Date(ms).toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' });
  if (!state.apiTo) state.apiTo = ist(Date.now() - 864e5);
  if (!state.apiFrom) state.apiFrom = ist(Date.now() - 7 * 864e5);
}
const BM_STATUS: Record<number, string> = { 1: 'Active', 2: 'Disabled', 3: 'Payment due', 7: 'Risk review', 9: 'Grace period', 100: 'Pending closure', 101: 'Closed', 201: 'Active', 202: 'Closed' };
// Prepaid or postpaid, read from Meta's funding text (prepaid accounts show "Available balance"); null when Meta gives no text.
function payType(m: ApiAcct): 'prepaid' | 'postpaid' | null {
  if (!m.funding_text) return null;
  return /available balance|prepaid|funds/i.test(m.funding_text) ? 'prepaid' : 'postpaid';
}
// Test site only: Meta Ads = every account the API sync knows. Spend, results and campaigns are on each account's dashboard.
function viewApiMeta() {
  const d = state.apiAccts;
  if (d === undefined) return `<div class="view" data-loading><h1 id="pageTitle" tabindex="-1">Meta Ads</h1><section class="card"><div class="skel" style="height:320px"></div></section></div>`;
  if (d === null) return `<div class="view"><h1 id="pageTitle" tabindex="-1">Meta Ads</h1>${notice("Couldn't load the account list.", 'data-socretry')}</div>`;
  const FILTERS: [string, string, (m: ApiAcct) => boolean][] = [
    ['all', 'All accounts', () => true],
    ['active', 'Not lost', (m) => !isLost(m.client_id)],
    ['lost', 'Lost, not fetched', (m) => isLost(m.client_id)],
  ];
  const fl = FILTERS.find((f) => f[0] === state.apiFilter) || FILTERS[0];
  const q = String(state.q || '').trim().toLowerCase();
  const q2 = String(state.apiQ || '').trim().toLowerCase();
  const accts: ApiAcct[] = d.accounts.filter((m: ApiAcct) => m.bm_status !== null); // not in the Business Manager = no access, not listed
  const PAYS: [string, string][] = [['all', 'All'], ['prepaid', 'Prepaid'], ['postpaid', 'Postpaid']];
  const payOf = isAdmin() ? state.apiPay : 'all'; // balances and payment type are for admins and super admins only
  const statusOf = (m: ApiAcct) => BM_STATUS[m.bm_status as number] || 'Status ' + m.bm_status;
  const byPay = (m: ApiAcct) => payOf === 'all' || payType(m) === payOf;
  const byStatus = (m: ApiAcct) => state.apiStatus === 'all' || statusOf(m) === state.apiStatus;
  // Active, Unsettled and Disabled are always offered; any other status only when an account has it.
  const statuses = [...new Set(['Active', 'Payment due', 'Disabled', ...accts.map(statusOf)])];
  // Each count is what the list would show with the other filters kept.
  const forStatus = accts.filter(fl[2]).filter(byPay), forPay = accts.filter(fl[2]).filter(byStatus), forKind = accts.filter(byPay).filter(byStatus);
  const shown = forStatus.filter(byStatus).filter((m: ApiAcct) => (!q || `${m.name} ${m.id}`.toLowerCase().includes(q)) && (!q2 || `${m.name} ${m.id}`.toLowerCase().includes(q2)));
  const bm = (m: ApiAcct) => (m.bm_status !== null ? `<span class="badge ${m.bm_status === 1 || m.bm_status === 201 ? 'good' : 'care'}">${esc(statusOf(m))}</span>` : '<span class="badge n">Not in Business Manager</span>');
  const range = [['last_7', 'Last 7 days'], ['last_14', 'Last 14 days'], ['last_28', 'Last 28 days'], ['last_30', 'Last 30 days'], ['this_month', 'This month'], ['last_month', 'Last month'], ['last_90', 'Last 90 days'], ['last_180', 'Last 6 months'], ['last_365', 'Last 1 year'], ['lifetime', 'Lifetime']];
  // Numbers of the chosen dates beside each account, biggest spender first.
  const R = rangeInfo();
  const list = shown.map((m) => {
    const w = dataFor(m.id), cur = m.currency || 'INR';
    const ks = w?.cur ? kindsOf(w.cur) : [], main: any = mainKind(ks), was: any = main && w?.prev ? kindsOf(w.prev).find((k: any) => k.key === main.key) : null;
    return { m, cur, ready: !!w?.cur || !state.accounts.some((a: AdAccount) => a.id === m.id), t: agg(w?.cur || []), main, views: viewsOnly(ks), d: main && was?.results > 0 ? dlt(main.results, was.results) : null, was };
  }).sort((x, y) => y.t.spend - x.t.spend);
  const money = (m: ApiAcct) => { const f = parseFunds(m.funding_text); return f != null ? inr(f, m.currency || 'INR') : payType(m) === 'postpaid' ? 'Pays by card' : '<span class="muted">Not shared</span>'; };
  const got = (x: any) => (!x.ready ? '<span class="muted">…</span>' : x.main ? `${num(x.main.results)} ${kindWord(x.main, x.main.results)}` : x.views ? `${num(x.t.impr)} views` : '<span class="muted">—</span>');
  const each = (x: any) => (x.main?.results > 0 ? inr2(x.main.spend / x.main.results, x.cur) : '<span class="muted">—</span>');
  const spent = (x: any) => (!x.ready ? '<span class="muted">…</span>' : x.t.spend > 0 ? inr(x.t.spend, x.cur) : '<span class="muted">No ads</span>');
  const tag = (m: ApiAcct) => `${isLost(m.client_id) ? ' <span class="badge bad">Lost</span>' : ''}${!m.portal ? ' <span class="badge n">Not a client yet</span>' : ''}`;
  return `<div class="view">${demoPill()}<div class="head"><div><h1 id="pageTitle" tabindex="-1">Meta Ads</h1><p class="sub">${num(accts.length)} ad accounts · ${datesLine(R)}</p></div></div>
  ${state.dataError ? notice(state.dataError) : ''}
  <section class="card">
    <div class="mads-bar"><label class="big-search">${ph('magnifying-glass')}<input type="search" data-apiq placeholder="Search by account name or ID" value="${esc(state.apiQ)}" aria-label="Search accounts"></label></div>
    <div class="fbar">${filterPop('fstatus', 'Status', 'data-apistatus', state.apiStatus, [['all', 'All', forStatus.length], ...statuses.map((s): [string, string, number] => [s, s, forStatus.filter((m: ApiAcct) => statusOf(m) === s).length])])}${
      filterPop('fpay', 'Payment', 'data-apipay', payOf, PAYS.map(([v, l]): [string, string, number] => [v, l, forPay.filter((m: ApiAcct) => v === 'all' || payType(m) === v).length]))}${
      isSuper() && lostEnabled ? filterPop('fkind', 'Clients', 'data-apifilter', fl[0], FILTERS.map((f): [string, string, number] => [f[0], f[1], forKind.filter(f[2]).length])) : ''}<span class="muted" role="status">${shown.length} ${pl(shown.length, 'account', 'accounts')} shown</span></div>
    ${list.length ? `<div class="tbl-wrap desk-only"><table><thead><tr><th>Account</th><th>Spent</th><th>Result</th><th>Cost of each</th><th>Change</th><th>Money left</th><th>Meta status</th></tr></thead><tbody>${list.map((x) => `<tr class="row-link" data-openapi="${esc(x.m.id)}"><td><button class="row-main" data-openapi="${esc(x.m.id)}" aria-label="Open ${esc(x.m.name)}"><b>${esc(x.m.name)}</b></button>${tag(x.m)}</td><td>${spent(x)}</td><td>${got(x)}</td><td>${each(x)}</td><td>${x.d == null ? '<span class="muted">—</span>' : deltaHTML(x.d, 'up', num(x.was.results))}</td><td>${money(x.m)}</td><td>${bm(x.m)}</td></tr>`).join('')}</tbody></table></div>
    <div class="mcards">${list.map((x) => `<button class="mcard row-link press" data-openapi="${esc(x.m.id)}"><span class="mh"><b>${esc(x.m.name)}${tag(x.m)}</b>${bm(x.m)}</span><span class="mgrid"><span><span>Spent</span><b>${spent(x)}</b></span><span><span>Result</span><b>${got(x)}</b></span><span><span>Cost of each</span><b>${each(x)}</b></span><span><span>Money left</span><b>${money(x.m)}</b></span></span></button>`).join('')}</div>` : '<p class="sub">No accounts match.</p>'}
    <details class="how"><summary>Read older dates from Meta again ${ph('caret-down')}</summary><div class="mads-bar" style="margin-top:8px"><label class="mads-range"><span>Dates</span><select data-fetchrange>${range.map(([v, l]) => `<option value="${v}"${v === state.fetchRange ? ' selected' : ''}>${l}</option>`).join('')}</select></label>
      <button class="btn btn-dark press" data-apisync="manual" ${state.apiBusy ? 'disabled' : ''}>${state.apiBusy ? 'Starting…' : 'Read again'}</button></div><p class="note">Use this when a past number looks wrong. Clients marked lost are skipped.</p></details>
  </section></div>`;
}

// Test site only: one Projects entry for Facebook and Instagram (organic data from the API sync).
const PF_NAME: Record<string, string> = { facebook: 'Facebook', instagram: 'Instagram' };
const orgHelp = (more = '') => `<details class="how no-print"><summary>What do these numbers mean? ${ph('caret-down')}</summary><div class="gloss">${[['people', 'Followers', 'People who chose to see your posts.'], ['eye', 'Views', 'Times your posts were seen. One person can add many.'], ['reach', 'Reach', 'People who saw a post. Someone who saw three posts counts three times in the total.'], ['heart', 'Interactions', 'Likes, comments, shares and saves.']].map(([ic, l, x]) => `<div>${i3d(ic, 32)}<span><b>${l}</b>${x}</span></div>`).join('')}${more}</div><p class="note">Everything here comes from the posts published in the chosen dates, added together. Ads and stories are not counted. A post keeps collecting views after it is published, so new posts can still grow.</p></details>`;
const postsKey = (o: any, R: any) => `${orgDayKey(o, R.fromS, R.toS)}|${JSON.stringify(ringPosts(o, R))}`;
function loadAcctPosts(o: any, more = false) {
  const R = rangeInfo(), k = postsKey(o, R), had = state.acctPosts[k];
  if (had?.busy || (had && !more)) return;
  state.acctPosts[k] = { rows: had?.rows || [], total: had?.total ?? null, busy: true };
  const ids = ringPosts(o, R), n = had?.rows.length || 0;
  (ids ? listPostsByIds(o.platform, ids.slice(n, n + 12)).then((rows) => ({ rows, total: ids.length })) : listAccountPosts(o.platform, o.object_id, R.fromS, R.toS, n))
    .then((r) => { state.acctPosts[k] = { rows: [...(had?.rows || []), ...r.rows], total: r.total }; })
    .catch(() => { state.acctPosts[k] = { rows: had?.rows || [], total: had?.total ?? null, failed: true }; })
    .finally(() => render());
}
// One post as a box: picture on top, then every number, so nothing has to be opened to compare posts.
const POST_KIND: Record<string, [string, string]> = { REELS: ['Reel', 'film-strip'], VIDEO: ['Video', 'play'], added_video: ['Video', 'play'], IMAGE: ['Photo', 'image'], added_photos: ['Photo', 'image'], CAROUSEL_ALBUM: ['Carousel', 'cards'] };
function postTile(p: any, showPlatform = false) {
  const v = postNumbers(p.platform, p.metrics), [kind, kindIcon] = POST_KIND[p.media_type] || ['Post', 'note'];
  const link = /^https:/.test(p.permalink || '') ? p.permalink : '', pic = pictureSrc(p.picture), text = esc(p.caption || 'Post without a caption');
  const val = (n?: number) => (n == null ? '—' : num(n));
  const why = v.blank === 'boosted' ? 'This post was also run as an ad. Meta does not split this number.' : v.blank ? 'Not checked for ads yet' : 'Meta gave no number';
  const small = ([['heart', 'likes', v.likes], ['chat-circle', 'comments', v.comments], ['share-fat', 'shares', v.shares], ...(p.platform === 'facebook' ? [] : [['bookmark-simple', 'saves', v.saves]])] as [string, string, number | undefined][])
    .map(([ic, l, n]) => `<li title="${n == null ? why : l[0].toUpperCase() + l.slice(1)}">${ph(ic)}<span aria-hidden="true">${val(n)}</span><span class="sr">${n == null ? `${l} not given` : `${num(n)} ${l}`}</span></li>`).join('');
  return `<article class="ptile"><div class="pic"${link && previewSrc(link) ? ` data-link="${esc(link)}"` : ''}>${ph(kindIcon, 'ph-bg')}${pic ? `<img src="${esc(pic)}" alt="" loading="lazy" decoding="async" referrerpolicy="no-referrer">` : ''}<span class="kind">${showPlatform ? ph(p.platform === 'facebook' ? 'facebook-logo' : 'instagram-logo') : ph(kindIcon)}<span>${kind} · ${fmtD(new Date(p.created_at))}</span></span></div>
    <div class="ptile-b">${link ? `<a class="cap" target="_blank" rel="noopener noreferrer" href="${esc(link)}">${text}</a>` : `<span class="cap">${text}</span>`}
    <dl>${([['Views', v.views], ['Reach', v.reach], ['Interactions', v.interactions]] as const).map(([l, n]) => `<div${n == null ? ` title="${why}"` : ''}><dt>${l}</dt><dd>${val(n)}</dd></div>`).join('')}</dl><ul>${small}</ul></div></article>`;
}
function acctPostsCard(o: any, R: any) {
  const d = state.acctPosts[postsKey(o, R)];
  const retry = `<p class="note">Could not load the posts. <button class="link press" data-postsmore>Try again</button></p>`;
  const body = !d || (d.busy && !d.rows.length) ? '<p class="muted" role="status">Loading…</p>'
    : !d.rows.length ? (d.failed ? retry : '<p class="muted">No posts were published in these dates. Pick a longer date range at the top.</p>')
      : `<div class="pgrid">${d.rows.map((p: any) => postTile(p)).join('')}</div>${
        d.failed ? retry : d.total > d.rows.length ? `<button class="btn press more-btn no-print" data-postsmore ${d.busy ? 'disabled' : ''}>${d.busy ? 'Loading…' : `Show more (${num(d.total - d.rows.length)} left)`}</button>` : ''}`;
  return panelCard('post', 'Posts', `${ringPosts(o, R) ? `${num(ringPosts(o, R)!.length)} ${pl(ringPosts(o, R)!.length, 'post matches', 'posts match')} what you picked in the rings, newest first` : d?.total != null ? `${num(d.total)} ${pl(d.total, 'post', 'posts')} published in this range, newest first` : 'Published in this range, newest first'}`, body);
}
const orgDayKey = (o: any, from: string, to: string) => `${o.platform}:${o.object_id}|${from}|${to}`;
const moreLess = (a: number, b: number) => (a === b ? 'the same as' : `${num(Math.abs(a - b))} ${a > b ? 'more' : 'fewer'} than`);
// Says which posts are missing from a total, and why. fb and ig: the totals of each platform.
function orgNote(fb: PostTotal, ig: PostTotal, R: any) {
  const wait = fb.unchecked, boosted = fb.posts - fb.unchecked - fb.interactions_n, blank = ig.posts - ig.views_n, staff = isAdmin() && !state.present;
  const say = [
    wait && `${num(wait)} Facebook ${pl(wait, 'post is', 'posts are')} not counted yet, because we have not checked ${pl(wait, 'it', 'them')} for ads.${staff ? ` <button class="link press" data-orgfetch="${syncRange(R.fromS, isoOf(todayDate()))}" ${state.apiBusy ? 'disabled' : ''}>${state.apiBusy ? 'Starting…' : 'Check now'}</button>` : ''}`,
    boosted && `${num(boosted)} Facebook ${pl(boosted, 'post was', 'posts were')} also run as an ad. Meta cannot split ${pl(boosted, 'its', 'their')} reach, likes, comments and shares, so those are left out.`,
    blank && `Meta gives no numbers for ${num(blank)} Instagram ${pl(blank, 'post', 'posts')}.`,
  ].filter(Boolean);
  return say.length ? `<p class="note">${say.join(' ')}</p>` : '';
}
// The three cards after Followers. was: the same posts total for the period before. none: Meta does not share this account's posts.
// open: the account whose rings are below, so each card chooses what they show.
function postCards(t: PostTotal, was: PostTotal | null, none = false, open: any = null) {
  const R = rangeInfo(), only = open && ringPosts(open, R), press = open && !none && t.posts;
  return ([['t1', 'Views', 'eye', 'views'], ['t2', 'Reach', 'reach', 'reach'], ['t3', 'Interactions', 'heart', 'interactions']] as [string, string, string, PostKey][]).map(([tone, label, icon, k]) => {
    const n = t[`${k}_n`], b = beforeOf(t, was, k), posts = pl(t.posts, 'post', 'posts'), on = press && ringMetric(open) === k, attrs = press ? ringCard(k, on) : '';
    if (only && t[k]) { const ids = new Set(only), v = rangePosts(open, R).reduce((s: number, p: any) => s + (ids.has(p.post_id) ? postNumbers(open.platform, p.metrics)[k] ?? 0 : 0), 0); return kpi({ tone, label, icon, hero: on, attrs, value: num(v), hint: `${Math.round((v / t[k]!) * 100)}% of ${num(t[k])}` }); }
    return kpi({ tone, label, icon, hero: on, attrs, value: none || t[k] == null ? '—' : num(t[k]), delta: b ? dlt(t[k], b) : undefined, was: b === undefined ? undefined : num(b),
      hint: none ? 'Meta does not share these posts' : !t.posts ? 'No posts in these dates' : n < t.posts ? `From ${num(n)} of ${num(t.posts)} ${posts}` : k === 'reach' ? `Added up over ${num(t.posts)} ${posts}` : `From ${num(t.posts)} ${posts}` });
  }).join('');
}
/* ---------- the ring pie of one account: one ring per field the reader picks ---------- */
const METRIC: Record<Metric, string> = { followers: 'Followers', views: 'Views', reach: 'Reach', interactions: 'Interactions' };
const METRIC_WORD: Record<Metric, [string, string]> = { followers: ['follower', 'followers'], views: ['view', 'views'], reach: ['person reached', 'people reached'], interactions: ['interaction', 'interactions'] };
const RING_FIRST: Record<Metric, string[]> = { followers: ['age', 'gender', 'city'], views: ['type', 'day', 'time'], reach: ['type', 'day', 'time'], interactions: ['did', 'type', 'time'] };
const RING_ASK: Record<Metric, string> = { followers: 'What do you want to know about your followers?', views: 'What do you want to know about your views?', reach: 'What do you want to know about your reach?', interactions: 'What do you want to know about your interactions?' };
const RINGS = 4, FADE = [0, 26, 44, 59, 71, 81, 88]; // how much lighter each next slice of a ring is
const openOrg = () => state.apiAccts?.organic?.find((x: any) => x.object_id === state.socSel);
const rangePosts = (o: any, R: any) => state.orgRange[orgDayKey(o, R.fromS, R.toS)];
const audOf = (o: any) => state.orgAud[`${o.platform}:${o.object_id}`];
// Followers opens when Meta gave something to show. Staff can always open it, to read why it is empty.
const canOpenFollowers = (o: any) => (isAdmin() && !state.present) || fieldsFor(o.platform, 'followers', [], audOf(o)).length > 0;
const ringMetric = (o: any): Metric => (state.orgMetric === 'followers' && !canOpenFollowers(o) ? 'views' : state.orgMetric);
const ringCard = (k: Metric, on: boolean) => `data-orgmetric="${k}" aria-pressed="${on}"`;
// What the reader pressed holds for one account and one date range.
const ringFilters = (o: any, R: any): Filters => (state.ringFlt.key === orgDayKey(o, R.fromS, R.toS) ? state.ringFlt.f : {});
// The posts of the pressed groups, newest first. null = nothing pressed that chooses posts. "Likes" is a part of every post, so it chooses none.
function ringPosts(o: any, R: any): string[] | null {
  const m = ringMetric(o), posts = rangePosts(o, R), { did: _, ...f } = ringFilters(o, R);
  return m === 'followers' || !posts || !Object.values(f).some((v) => v?.length) ? null : filtered(o.platform, m, posts, f).ids.reverse();
}
// Until the reader picks: three fields that have something to compare. One kind of post only would be a full circle.
function ringSlots(o: any, m: Metric, fields: string[]): (string | null)[] {
  const picked = state.ringSel[`${o.platform}:${m}`];
  if (picked) return picked;
  const posts = rangePosts(o, rangeInfo()) || [], told = [...RING_FIRST[m], 'top'].filter((f) => fields.includes(f) && (m === 'followers' || postParts(o.platform, m, posts, f).length > 1)).slice(0, 3);
  return Array.from({ length: RINGS }, (_, i) => (told.length ? told : fields.slice(0, 1))[i] ?? null);
}
const ringColor = (h: number, p: any) => (p.rest ? 'var(--h-rest)' : `color-mix(in oklab,var(--h${h + 1}) ${100 - FADE[Math.min(p.rank, 6)]}%,var(--h-mix))`);
let ringNow: Ring[] = [], ringText = new Map<string, [string, string]>(), ringHome = '';
function ringPanel(o: any, R: any, t: PostTotal): { tools: string; line: string; body: string; mean: string } {
  const m = ringMetric(o), fol = m === 'followers', posts = rangePosts(o, R), aud = audOf(o), flt = ringFilters(o, R);
  const none = (x: string) => ({ tools: '', line: '', mean: '', body: `<div class="rp-wait"><p class="muted" role="status">${x}</p></div>` });
  ringNow = [];
  if (fol ? aud === undefined : posts === undefined) return none('Loading…');
  if (!fol && posts === null) return { ...none(''), body: notice("Couldn't load the social numbers. The connection may be slow.", 'data-socretry') };
  const fields = fieldsFor(o.platform, m, posts || [], aud);
  if (!fields.length) return none('Who follows this account has not been read from Meta yet. It fills by itself after a data update. Meta gives it only from 100 followers.');
  if (!fol && !t[m]) return none(t[m] == null ? `${METRIC[m]} cannot be shown for these posts.` : `These posts have no ${METRIC_WORD[m][1]} yet.`);
  const partsOf = (f: string, list = posts, use = flt) => (fol ? followerParts(f, aud, o.followers) : postParts(o.platform, m, list, f, use));
  const slots = ringSlots(o, m, fields), vis = slots.flatMap((f, h) => (f && fields.includes(f) ? [{ f, h, parts: partsOf(f) }] : [])), few = vis.length < 3;
  // Compare: the same pressed groups in the period before. Top posts are other posts then, so they have no "before".
  const before = state.ringCmp && !fol ? state.orgRange[orgDayKey(o, R.pFromS, R.pToS)] : null, { top: _, ...sameFlt } = flt;
  const all = fol ? o.followers ?? 0 : filtered(o.platform, m, posts, flt).n, on = Object.entries(flt).filter(([, v]) => v?.length);
  ringText = new Map(); ringHome = `<b>${num(all)}</b><span>${METRIC_WORD[m][1]}</span>`;
  const legs = vis.map(({ f, h, parts }) => {
    const pc = percents(parts), sum = parts.reduce((s, p) => s + p.n, 0), picked = flt[f] || [], can = canFilter(f), mv = before && f !== 'top' ? moves(parts, partsOf(f, before, sameFlt)) : [];
    ringNow.push({ id: `${o.platform}:${o.object_id}|${f}`, field: f, press: can, slices: parts.map((p, i) => ({ v: p.v, title: `${p.label}: ${num(p.n)}, ${pc[i]}%`, share: sum ? p.n / sum : 0, pc: pc[i], color: ringColor(h, p), strong: !p.rest && p.rank < 2, dim: picked.length > 0 && !picked.includes(p.v) })) });
    return `<div class="rp-leg" style="--h:var(--h${h + 1})"><h3><span>${FIELD[f].name}</span><button class="rp-x press no-print" data-ringx="${f}" aria-label="Remove ${FIELD[f].name}">${ph('x')}</button></h3>${parts.map((p, i) => {
      ringText.set(`${f}|${p.v}`, [num(p.n), p.label]);
      const d = mv[i], tag = can ? 'button' : 'div';
      return `<${tag} class="rp-r ${picked.length && !picked.includes(p.v) ? 'dim' : ''}" data-ringv="${esc(`${f}|${p.v}`)}" title="${esc(p.label)}: ${num(p.n)}" ${can ? `data-ringf="${f}" data-v="${esc(p.v)}" aria-pressed="${picked.includes(p.v)}"` : ''}><i style="background:${ringColor(h, p)}"></i><span>${esc(p.label)}</span>${few ? `<small>${num(p.n)}</small>` : ''}<b>${pc[i]}%</b>${d === undefined ? '' : `<em>${d ? `${d > 0 ? '▲' : '▼'}${Math.abs(d)}<span class="sr"> points ${d > 0 ? 'more' : 'less'} than before</span>` : '='}</em>`}</${tag}>`;
    }).join('')}</div>`;
  }).join('');
  const label = (f: string, v: string) => partsOf(f).find((p) => p.v === v)?.label ?? v, tops = vis.filter((x) => x.f !== 'top').map((x) => biggest(x.parts)).filter(Boolean);
  const line = on.length ? `${on.flatMap(([f, v]) => v!.map((x) => `<button class="rp-chip press" data-ringf="${f}" data-v="${esc(x)}" aria-label="Stop looking only at ${esc(label(f, x))}">${esc(label(f, x))} ${ph('x')}</button>`)).join('')}<button class="link press" data-ringclear>Show all</button>`
    : `<span class="muted">${tops.length ? `Biggest: ${esc(list3(tops))}.` : vis.length ? '' : 'Pick a field to see the pie.'}</span>`;
  const full = vis.length >= RINGS, names = vis.map((x) => FIELD[x.f].name);
  const cone = (parts: any[], h: number) => { const s = parts.reduce((a, p) => a + p.n, 0) || 1; let at = 0; return `conic-gradient(${parts.map((p) => { const a = at; at += (p.n / s) * 100; return `${ringColor(h, p)} ${a}% ${at}%`; }).join(',')})`; };
  const tools = `<div class="rp-tools no-print"><button class="btn-sel press rp-btn" data-ringpick aria-expanded="${state.ringPick}"><span class="rp-dots" aria-hidden="true">${vis.map((x) => `<i style="background:var(--h${x.h + 1})"></i>`).join('')}</span><b>${names.length ? `${names.slice(0, 2).join(', ')}${names.length > 2 ? ` +${names.length - 2}` : ''}` : 'Choose fields'}</b>${ph('caret-down')}</button></div>
    ${state.ringPick ? `<div class="rpick no-print ${state.ringNew ? 'new' : ''}" role="group" aria-label="${RING_ASK[m]}"><h3>${RING_ASK[m]}</h3><p class="muted">Each field becomes a ring in the pie. Pick up to ${RINGS}.</p><div class="rp-tiles">${fields.map((f, i) => { const at = vis.find((x) => x.f === f), parts = at?.parts ?? partsOf(f); return `<button class="rp-tile press" data-ringadd="${f}" aria-pressed="${!!at}" style="--i:${i}" ${full && !at ? 'disabled' : ''}><i style="background:${cone(parts, at?.h ?? 0)}"></i><span><b>${FIELD[f].name}</b><small>${esc(biggest(parts)) || 'Nothing here'}</small></span><span class="rp-tick" aria-hidden="true">${ph('check')}</span></button>`; }).join('')}</div>
      <div class="rp-foot"><p class="muted">${fol ? (o.platform === 'facebook' ? 'Facebook does not give age and gender of followers any more.' : '') : 'Meta does not say who saw a post, so age and place are only under Followers.'}</p><button class="btn btn-dark btn-sm press" data-ringpick>Done</button></div></div>` : ''}`;
  const cmpNote = !state.ringCmp || fol ? 'Press a part to look at only that group. You can press more than one.' : before === undefined ? 'Loading the dates before…' : before === null ? 'Could not load the dates before.' : !before.length ? 'No posts in the dates before to compare with.' : `▲ and ▼: points more or less than ${esc(vsLine().replace(/^previous/, 'the previous'))}.`;
  return { tools, line, mean: vis.map((x) => `<div><i class="rp-dot" style="background:var(--h${x.h + 1})"></i><span><b>${FIELD[x.f].name}</b>${FIELD[x.f].mean(m)}</span></div>`).join(''),
    body: `<div class="rp"><div class="rp-pie"><svg id="ringSvg" viewBox="0 0 308 308" aria-hidden="true"></svg><div class="rp-mid" id="ringMid">${ringHome}</div></div><div class="rp-legs n${vis.length}">${legs}</div></div>
      <div class="rp-end"><p class="muted">${fol ? 'Your followers as Meta counts them today, not in the chosen dates.' : cmpNote}</p>${fol ? '' : `<button class="btn-sel press no-print" data-ringcmp aria-pressed="${state.ringCmp}">${ph('arrows-left-right')} Compare with before</button>`}</div>` };
}
const list3 = (a: string[]) => (a.length < 2 ? a.join('') : `${a.slice(0, -1).join(', ')} and ${a[a.length - 1]}`);
// After the page is drawn: the pie, and the middle of it, which names the part under the pointer without drawing the page again.
function bindOrg() {
  mountPictures();
  state.ringNew = false;
  const svg = document.getElementById('ringSvg') as SVGSVGElement | null, box = svg?.closest<HTMLElement>('.rp'), mid = document.getElementById('ringMid');
  if (!svg || !box || !mid) return;
  drawRings(svg, ringNow);
  const show = (e: Event) => {
    const k = (e.target as Element).closest<HTMLElement>('[data-ringv]')?.dataset.ringv, x = k ? ringText.get(k) : undefined;
    mid.innerHTML = x ? `<b>${x[0]}</b><span>${esc(x[1])}</span>` : ringHome;
    box.querySelectorAll<HTMLElement>('[data-ringv]').forEach((el) => el.classList.toggle('hot', !!x && el.dataset.ringv === k));
  };
  box.onpointerover = show; box.onpointerleave = () => show({ target: box } as unknown as Event);
  box.onfocusin = show;
}
const socPlatforms = (): ('facebook' | 'instagram')[] => (state.socMode === 'all' ? ['facebook', 'instagram'] : [state.socMode]);
// In the client view staff see only the pages linked to that client, exactly like the client's own login.
const mineOrg = (list: any[]) => (state.present ? list.filter((o: any) => state.orgLinks?.get(`${o.platform}:${o.object_id}`) === state.clientId) : list);
const orgScope = () => (state.present ? state.clientId : 'all');
function viewSocial() {
  const mode = state.socMode;
  const label = mode === 'all' ? (isAdmin() && !state.present ? 'All social pages' : isAdmin() ? `${clientInfo(state.clientId).name}: social pages` : 'Your social pages') : mode === 'facebook' ? 'Facebook' : 'Instagram';
  const d = state.apiAccts;
  const R = rangeInfo();
  const pfs = socPlatforms();
  const totals = pfs.map((p) => state.orgTotals[`${p}|${R.fromS}|${R.toS}`]);
  const prevT = pfs.map((p) => state.orgTotals[`${p}|${R.pFromS}|${R.pToS}`]);
  const toggle = `<div class="seg" role="group" aria-label="Platform">${([['all', 'All'], ['instagram', 'Instagram'], ['facebook', 'Facebook']] as const).map(([k, l]) => `<button class="press" data-socmode="${k}" aria-pressed="${mode === k}">${l}${d?.organic ? ` (${mineOrg(d.organic).filter((o: any) => k === 'all' || o.platform === k).length})` : ''}</button>`).join('')}</div>`;
  const head = (title: string, back = '') => `<div class="print-only print-head"><img src="${ASSET.tsmFullLight}" alt="tsm."><p>${esc(isAdmin() && !state.present ? 'TSM' : clientInfo(state.clientId).name)}<br>Social report · ${esc(R.label)}</p></div><div class="head"><div>${back}<h1 id="pageTitle" class="h1" tabindex="-1">${title}</h1><p class="sub">${datesLine(R)}</p></div><div class="head-actions no-print">${back ? '' : toggle}<button class="btn btn-ghost press wide-only" data-print>${ph('printer')} Print or PDF</button></div></div>`;
  const linksBad = state.present && state.orgLinksErr;
  if (d === undefined || totals.some((t) => t === undefined) || (state.present && !state.orgLinks)) return `<div class="view tight" data-loading aria-busy="true">${head(label)}<p class="sr" role="status">Loading numbers</p>${skeletonPage()}</div>`;
  if (linksBad || d === null || d.organic === null || totals.some((t) => t === null)) return `<div class="view tight">${head(label)}${notice("Couldn't load the social numbers. The connection may be slow.", 'data-socretry')}</div>`;
  const rows = mineOrg(d.organic).filter((o: any) => pfs.includes(o.platform));
  if (!rows.length) return `<div class="view tight">${head(label)}<section class="card"><p class="empty-note">No ${mode === 'all' ? 'Facebook or Instagram' : label} account is linked yet.${isAdmin() ? '' : ' Your TSM account manager can link it.'}</p></section></div>`;
  // Every total on this page is a sum of posts, so the cards, the list and the posts themselves always agree.
  const pick = (list: any[], of: any[]) => addUp(of.flatMap((o: any) => (list[pfs.indexOf(o.platform)] ?? []).filter((x: any) => x.object_id === o.object_id)));
  const T = (o: any) => pick(totals, [o]);
  const noPosts = (o: any) => !!o.last_error && !T(o).posts; // Meta refused this account, so 0 would be wrong
  const views = (o: any) => T(o).views;
  const sum = (f: (o: any) => number | null, list = rows) => list.reduce((s: number, o: any) => s + (f(o) || 0), 0);
  const access = (o: any) => (o.last_error ? `<span class="badge care" title="${esc(o.last_error)}">No access</span>` : '<span class="badge good">OK</span>');
  const fans = (v: number | null, hint: string, more = {}) => kpi({ tone: 't3', hero: true, ...more, label: 'Followers', icon: 'people', hint, value: v == null ? '—' : num(v) });
  const none = addUp([]);
  const sel = state.socSel ? rows.find((o: any) => o.object_id === state.socSel) : null;
  if (sel) {
    const days = state.orgDays[orgDayKey(sel, R.fromS, R.toS)], before = state.orgDays[orgDayKey(sel, R.pFromS, R.pToS)];
    const top = head(esc(sel.name || 'Unnamed'), `<button class="link press no-print" data-socback>← All accounts</button>`);
    if (days === undefined) return `<div class="view tight" data-loading aria-busy="true">${top}<p class="sr" role="status">Loading numbers</p>${skeletonPage()}</div>`;
    if (days === null) return `<div class="view tight">${top}${notice("Couldn't load the social numbers. The connection may be slow.", 'data-socretry')}</div>`;
    const t = addUp(days), was = before ? addUp(before) : null, m = ringMetric(sel), fol = m === 'followers', b = fol ? undefined : beforeOf(t, was, m), hidden = !!sel.last_error && !t.posts;
    const flt = ringFilters(sel, R), pressed = !fol && !!rangePosts(sel, R) && Object.values(flt).some((v) => v?.length), left = pressed ? filtered(sel.platform, m, rangePosts(sel, R), flt).n : 0, word = (n: number) => pl(n, ...METRIC_WORD[m]);
    const say = fol ? `<em>${num(sel.followers)}</em> ${word(sel.followers)}` : hidden ? 'Meta does not share the posts of this account' : !t.posts ? 'No posts were published in these dates' : pressed ? `<em>${num(left)}</em> ${word(left)} ${left === 1 ? 'matches' : 'match'} what you picked` : t[m] == null ? `${num(t.posts)} ${pl(t.posts, 'post', 'posts')} published`
      : `<em>${num(t[m])}</em> ${word(t[m]!)} from ${num(t[`${m}_n`])} ${pl(t[`${m}_n`], 'post', 'posts')}${b === undefined ? '' : `, ${moreLess(t[m]!, b)} ${esc(vsLine().replace(/^previous/, 'the previous'))}`}`;
    // Hidden or empty accounts have no pie of their posts. The rings, the cards and the posts below always count the same posts.
    const g = !fol && (hidden || !t.posts) ? { tools: '', line: '', mean: '', body: hidden ? '' : '<p class="muted">Pick a longer date range at the top.</p>' } : ringPanel(sel, R, t);
    const story = `<section class="card story rp-card"><div class="card-h"><div><h2>${say}</h2>${g.line ? `<div class="rp-line">${g.line}</div>` : ''}</div>${g.tools}</div>
      ${g.body}${fol ? '' : sel.platform === 'facebook' ? orgNote(t, none, R) : orgNote(none, t, R)}${orgHelp(g.mean)}</section>`;
    return `<div class="view tight">${top}
    ${isAdmin() && !state.present && sel.last_error ? `<p class="note">Meta did not give full access to this account, so some numbers can be missing. ${esc(sel.last_error)}</p>` : ''}
    <section class="kpis four">${fans(sel.followers, PF_NAME[sel.platform], { hero: fol, attrs: canOpenFollowers(sel) ? ringCard('followers', fol) : '' })}${postCards(t, was, hidden, sel)}</section>
    ${story}${acctPostsCard(sel, R)}</div>`;
  }
  const of = (p: string) => rows.filter((o: any) => o.platform === p);
  const followers = sum((o) => o.followers);
  const kpis = `<section class="kpis four">${fans(followers, `Across ${num(rows.length)} ${pl(rows.length, 'account', 'accounts')}`)}${postCards(pick(totals, rows), prevT.every(Boolean) ? pick(prevT, rows) : null)}</section>`;
  const byPlatform = (f: (o: any) => number): [string, number, string][] => [['Instagram', sum(f, of('instagram')), num(sum(f, of('instagram')))], ['Facebook', sum(f, of('facebook')), num(sum(f, of('facebook')))]];
  const ranked = [...rows].sort((a: any, b: any) => (views(b) ?? -1) - (views(a) ?? -1));
  const max = Math.max(1, ...ranked.map((o: any) => views(o) ?? 0));
  const sq = String(state.socQ || '').trim().toLowerCase();
  const listed = ranked.filter((o: any) => !sq || `${o.name || ''} ${o.object_id}`.toLowerCase().includes(sq));
  const list = panelCard('people', `Accounts (${rows.length})`, 'Most viewed first. Open one to see its numbers and posts.', `${rows.length > 6 ? `<label class="field"><span class="sr">Search accounts</span><input type="search" data-socq placeholder="Search by account name or ID" value="${esc(state.socQ)}"></label>` : ''}<div class="plist">${listed.slice(0, state.socShow).map((o: any) => prow({ title: esc(o.name || 'Unnamed'), sub: `${o.platform === 'facebook' ? 'Facebook' : 'Instagram'} · ${noPosts(o) ? 'posts not shared by Meta' : `${num(views(o))} views from ${num(T(o).posts)} ${pl(T(o).posts, 'post', 'posts')}`} · ${o.followers == null ? '—' : num(o.followers)} followers`, bar: ((views(o) ?? 0) / max) * 100, lead: monoAv(o.name || '?'), right: isAdmin() && !state.present && o.last_error ? access(o) : ph('caret-right'), attrs: `data-socopen="${esc(o.object_id)}"` })).join('') || '<p class="muted">No account matches.</p>'}</div>${listed.length > state.socShow ? `<button class="btn press more-btn" data-socmore>Show more (${num(listed.length - state.socShow)} left)</button>` : ''}`);
  const top = state.orgPosts[`${mode}|${orgScope()}|${R.fromS}|${R.toS}`];
  const best = panelCard('sparkles', 'Best posts', 'Published in this range, most liked and shared', top === undefined ? '<p class="muted">Loading…</p>' : top && top.length
    ? `<div class="pgrid best">${top.map((p: any) => postTile(p, mode === 'all')).join('')}</div>`
    : '<p class="muted">No posts in this range.</p>');
  const charts = mode === 'all' ? `<section class="grid-2">${panelCard('eye', 'Where people see you', 'Views of your posts by platform', donut(byPlatform(views), 'Views by platform'))}${panelCard('people', 'Where your followers are', 'Followers by platform', donut(byPlatform((o) => o.followers), 'Followers by platform'))}</section>` : '';
  return `<div class="view tight">${head(label)}${kpis}${orgNote(pick(totals, of('facebook')), pick(totals, of('instagram')), R)}${orgHelp()}${charts}${best}${list}</div>`;
}
/* ---------- Google Ads ---------- */
// Accounts on this page: in the client view only that client's, like the client's own login.
const googleScope = (): GAccount[] => (state.gAccts?.accounts || []).filter((a: GAccount) => !state.present || a.client_id === state.clientId);
const googleSel = (): GAccount | null => { const l = googleScope(); return l.find((a) => a.id === state.gSel) || (l.length === 1 ? l[0] : null); };
const googleKey = (from: string, to: string) => `${googleSel()?.id ?? 'all'}|${from}|${to}`;
// Clients without a Google account keep the "Soon" entry.
function googleNav() {
  const show = googleOn && (isAdmin() || state.gAccts === null || googleScope().length > 0);
  return show ? `<button class="nav-item press ${state.view === 'google' ? 'active' : ''}" data-go="google" title="Google Ads">${brand('googleAds')}<span class="lbl">Google Ads</span>${isAdmin() ? `<span class="count">${state.gAccts?.accounts.length ?? ''}</span>` : ''}</button>`
    : `<span class="nav-item is-soon" title="Google Ads, coming soon">${brand('googleAds')}<span class="lbl">Google Ads</span><span class="soon" aria-hidden="true">Soon</span><span class="sr">, coming soon</span></span>`;
}
let gLoading = false;
function loadGoogle() {
  if (!googleOn) return;
  if (state.gAccts === undefined && !gLoading) {
    gLoading = true;
    listGoogle().then((r) => { state.gAccts = r; }).catch(() => { state.gAccts = null; }).finally(() => { gLoading = false; if (state.view === 'google') loadGoogle(); render(); });
  }
  if (!state.gAccts || state.view !== 'google' || !googleScope().length) return;
  const R = rangeInfo(), id = googleSel()?.id;
  for (const [f, t] of [[R.fromS, R.toS], [R.pFromS, R.pToS]]) {
    const k = googleKey(f, t);
    if (k in state.gData) continue;
    state.gData[k] = undefined;
    getGoogle(f, t, id).then((r) => { state.gData[k] = r; }).catch(() => { state.gData[k] = null; }).finally(() => render());
  }
}
const GOOGLE_NOUN = { s: 'conversion', p: 'conversions', P: 'Conversions', icon: 'c2l', dec: true };
function googleTrend() {
  const a = googleSel(), R = rangeInfo(), d = a && state.gData[googleKey(R.fromS, R.toS)];
  return d ? { n: GOOGLE_NOUN, cur: a.currency, series: trendOf(googleDays(d.rows).map((x) => ({ d: parseISO(x.date), date: x.date, spend: x.spend, results: x.conversions, spendR: x.spend, cpr: x.conversions > 0 ? x.spend / x.conversions : null }))) } : null;
}
function viewGoogle() {
  const G = state.gAccts, R = rangeInfo(), list = googleScope(), a = googleSel(), staff = isAdmin() && !state.present;
  const owner = (x: GAccount) => (x.client_id ? clientInfo(x.client_id).name : 'Not linked to a client');
  const title = a ? esc(staff ? a.name : isAdmin() ? clientInfo(a.client_id).name : a.name) : staff ? 'Google Ads' : 'Your Google Ads';
  const head = `<div class="print-only print-head"><img src="${ASSET.tsmFullLight}" alt="tsm."><p>${esc(a ? owner(a) : staff ? 'TSM' : clientInfo(state.clientId).name)}<br>Google Ads report · ${esc(R.label)}</p></div>${demoPill()}<div class="head"><div>${a && list.length > 1 ? '<button class="link press no-print" data-gback>← All accounts</button>' : ''}<h1 id="pageTitle" class="h1" tabindex="-1">${title}</h1><p class="sub">${datesLine(R)}${a && staff ? ` · ${esc(owner(a))}` : ''}</p></div><div class="head-actions no-print"><button class="btn btn-ghost press wide-only" data-print>${ph('printer')} Print or PDF</button></div></div>`;
  const page = (body: string, attrs = '') => `<div class="view tight" ${attrs}>${head}${body}</div>`;
  const bad = () => page(notice("Couldn't load the Google Ads numbers. The connection may be slow.", 'data-gretry'));
  const wait = () => page(`<p class="sr" role="status">Loading numbers</p>${skeletonPage()}`, 'data-loading aria-busy="true"');
  if (G === undefined) return wait();
  if (G === null) return bad();
  if (!list.length) return page(`<section class="card"><p class="empty-note">${!staff ? 'No Google Ads account is linked yet. Your TSM account manager can link it.' : isSuper() ? 'No Google Ads account has been read yet. Google must first give our service account access; then the first sync fills this page.' : 'No Google Ads account is linked to your clients yet.'}</p></section>`);
  const d = state.gData[googleKey(R.fromS, R.toS)], before = state.gData[googleKey(R.pFromS, R.pToS)];
  if (d === null || before === null) return bad();
  if (!d || !before) return wait();
  const ids = new Set(list.map((x) => x.id)), rows = d.rows.filter((r: any) => ids.has(r.customer_id)), old = before.rows.filter((r: any) => ids.has(r.customer_id));
  const t = addUpG(rows), was = addUpG(old), empty = !rows.length;
  const card = (label: string, icon: string, tone: string, v: number, w: number, hint: string, o = {}) => kpi({ label, icon, tone, hint, value: empty ? '—' : cnt(v), delta: empty ? undefined : dlt(v, w), was: cnt(w), ...o });
  if (!a) {
    const spentOf = (x: GAccount, rs = rows) => addUpG(rs.filter((r: any) => r.customer_id === x.id));
    const byCur = new Map<string, number>(); // rupees and dollars are never added together
    for (const x of list) { const s = spentOf(x).spend; if (s > 0) byCur.set(x.currency, (byCur.get(x.currency) || 0) + s); }
    const one = byCur.size === 1, max = Math.max(1, ...list.map((x) => spentOf(x).spend));
    return page(`<section class="kpis four">${card('Conversions', 'c2l', '', t.conversions, was.conversions, 'What Google counted as results', { hero: 1 })}
      ${kpi({ tone: 't1', label: 'Money spent on ads', icon: 'spend', hint: 'What Google charged', value: byCur.size ? [...byCur].map(([c, v]) => inr(v, c)).join('<br>') : '—', delta: one ? dlt(t.spend, was.spend) : undefined, was: one ? inr(was.spend, [...byCur.keys()][0]) : undefined, mode: 'neutral' })}
      ${card('Clicks', 'chart', 't2', t.clicks, was.clicks, 'On your ads')}${card('Times shown', 'eye', 't3', t.impressions, was.impressions, 'Impressions')}</section>
    ${panelCard('people', `Accounts (${list.length})`, 'Most money first. Open one to see its campaigns.', `<div class="plist">${[...list].sort((x, y) => spentOf(y).spend - spentOf(x).spend).map((x) => { const s = spentOf(x); return prow({ title: esc(x.name), sub: `${staff ? `${esc(owner(x))} · ` : ''}${inr(s.spend, x.currency)} spent · ${cnt(s.conversions)} ${pl(s.conversions, 'conversion', 'conversions')}`, bar: one ? (s.spend / max) * 100 : undefined, lead: monoAv(x.name), right: staff && x.ok === false ? '<span class="badge care">Last update failed</span>' : ph('caret-right'), attrs: `data-gopen="${esc(x.id)}"` }); }).join('')}</div>`)}`);
  }
  const cur = a.currency, cpr = (x: any) => (x.conversions > 0 ? x.spend / x.conversions : null), reach = reachFor(d.reach, R.fromS, R.toS), kinds = googleKinds(d.kinds);
  const status = staff ? `<div class="status-line">${i3d(a.ok === false ? 'sync' : 'done', 28)}<span>${a.at ? `<b>${a.ok ? 'Updated' : 'The last update failed,'} ${fmtDT(a.at)}.</b>` : '<b>No update recorded yet</b> for this account.'}</span></div>` : '';
  if (empty) return page(`${status}<section class="card"><p class="empty-note">No Google Ads activity in these dates.${G.last ? ' Pick other dates at the top.' : ''}</p></section>`);
  const story = summaryText({ who: isAdmin() && !state.present ? 'This client' : 'You', spent: inr(t.spend, cur), got: t.conversions > 0 ? [`${cnt(t.conversions)} ${pl(t.conversions, 'conversion', 'conversions')}`] : [], main: t.conversions > 0 ? { plural: 'conversions', one: 'conversion', change: dlt(t.conversions, was.conversions), costChange: dlt(cpr(t), cpr(was)) } : null, vs: vsThe() });
  const T = googleTrend()!, camps = googleCampaigns(rows), shown = state.more ? camps : camps.slice(0, 5), paid = camps.filter((x) => x.spend > 0);
  const badge = (s: string | null) => ` <span class="badge ${s === 'ENABLED' ? 'good' : s === 'PAUSED' ? 'care' : 'n'}">${s === 'ENABLED' ? 'Active' : esc(plain(s))}</span>`;
  const parts: [string, number, string][] = paid.slice(0, 3).map((x) => [x.campaign_name || x.campaign_id, x.spend, inr(x.spend, cur)]);
  const rest = paid.slice(3).reduce((s, x) => s + x.spend, 0);
  if (rest > 0) parts.push([`${paid.length - 3} other ${pl(paid.length - 3, 'campaign', 'campaigns')}`, rest, inr(rest, cur)]);
  const each = (x: any) => (cpr(x) == null ? '—' : inr2(cpr(x), cur));
  return page(`${status}<p class="summary">${esc(story)}</p><h2 class="sr">Key numbers</h2>
  <section class="kpis four" aria-label="Key numbers">${card('Conversions', 'c2l', '', t.conversions, was.conversions, 'What Google counted as results', { hero: 1 })}
    ${card('Money spent on ads', 'spend', 't1', t.spend, was.spend, 'What Google charged', { value: inr(t.spend, cur), was: inr(was.spend, cur), mode: 'neutral' })}
    ${kpi({ tone: 't2', label: 'Cost per conversion', hint: 'Lower is better', icon: 'cpl', value: each(t), delta: dlt(cpr(t), cpr(was)), was: each(was), mode: 'down' })}
    ${card('Clicks', 'chart', 't3', t.clicks, was.clicks, t.clicks ? `${inr2(t.spend / t.clicks, cur)} each` : 'On your ads')}</section>
  <section class="kpis four" aria-label="Reach and views">${card('Times shown', 'eye', 't1', t.impressions, was.impressions, t.impressions ? `${pct(t.clicks / t.impressions)} were clicked` : 'Impressions')}
    ${kpi({ tone: 't2', label: 'People reached', icon: 'reach', value: reach ? num(reach.unique_users) : '—', hint: reach ? (reach.frequency ? `Each saw an ad about ${cnt(Number(reach.frequency))} times` : 'Different people') : ['7d', '30d', 'tm', 'lm'].includes(state.preset) ? 'Google gave no reach for these dates' : 'Shown for last 7 or 30 days, this month and last month' })}
    ${card('Video views', 'sparkles', 't3', t.video_views, was.video_views, 'On YouTube and partner sites')}
    ${t.conversions_value > 0 ? card('Value of conversions', 'funds', 't1', t.conversions_value, was.conversions_value, `${cnt(t.conversions_value / t.spend)} times the money spent`, { value: inr(t.conversions_value, cur), was: inr(was.conversions_value, cur) }) : kpi({ tone: 't1', label: 'Value of conversions', icon: 'funds', value: '—', hint: 'No value is set in Google Ads' })}</section>
  ${kinds.length ? `<section class="card types"><h2>Conversions by type</h2><div>${kinds.map((k) => `<div class="tline"><b>${cnt(k.conversions)}</b><span>${esc(k.label)}</span></div>`).join('')}</div></section>` : ''}
  <section class="duo"><section class="card"><div class="card-h"><div class="ttl"><div><h2>${T.series.weekly ? 'Week by week' : 'Day by day'}<span class="print-in">: ${state.metric === 'spend' ? 'money spent' : state.metric === 'cpl' ? 'cost per conversion' : 'conversions'}</span></h2><p>${esc(R.label)}<span class="touch-only">. Tap the graph to read a day</span></p></div></div>
    <div class="seg no-print" role="group" aria-label="What the graph shows">${[['leads', 'Conversions'], ['spend', 'Spent'], ['cpl', 'Cost each']].map(([k, l]) => `<button class="press" data-metric="${k}" aria-pressed="${state.metric === k}">${l}</button>`).join('')}</div></div>
    ${T.series.rows.length ? `<div class="trend">${trendSVG(T.series, cur, T.n)}</div>` : '<p class="empty-note">No conversions on these days yet, so there is no cost to show.</p>'}</section>
  <section class="card"><div class="card-h"><div class="ttl"><div><h2>Where the money went</h2><p>${inr(t.spend, cur)} by campaign</p></div></div></div>${donut(parts, 'Share of spend by campaign')}</section></section>
  <section class="card"><div class="card-h"><div class="ttl">${i3d('folder', 32)}<div><h2>Your campaigns, one by one</h2><p>${camps.length} ${pl(camps.length, 'campaign', 'campaigns')}, most money first</p></div></div></div>
    <div class="tbl-wrap camp-tbl"><table><thead><tr><th>Campaign</th><th>Spent</th><th>Conversions</th><th>Cost of each</th><th class="wide">Clicks</th><th class="wide">Times shown</th></tr></thead>
    <tbody>${shown.map((x) => `<tr><td><b style="font-weight:500">${esc(x.campaign_name || x.campaign_id)}</b>${badge(x.campaign_status)}<span class="sub" style="display:block">${esc(plain(x.channel_type))}</span></td><td>${inr(x.spend, cur)}</td><td>${cnt(x.conversions)}</td><td>${each(x)}</td><td class="wide">${num(x.clicks)}</td><td class="wide">${num(x.impressions)}</td></tr>`).join('')}</tbody></table></div>
    <div class="camp-cards">${shown.map((x) => `<div class="mcard"><div class="mh"><b>${esc(x.campaign_name || x.campaign_id)}</b>${badge(x.campaign_status)}</div><div class="mgrid three"><div><span>Spent</span><b>${inr(x.spend, cur)}</b></div><div><span>Conversions</span><b>${cnt(x.conversions)}</b></div><div><span>Cost of each</span><b>${each(x)}</b></div></div></div>`).join('')}</div>
    ${camps.length > 5 ? `<button class="btn btn-ghost btn-sm press more-btn no-print" data-more aria-expanded="${state.more}">${state.more ? 'Show top 5' : `Show all ${camps.length} campaigns`}</button>` : ''}</section>
  <button class="btn btn-ghost press phone-only no-print" data-print>${ph('printer')} Print or save as PDF</button>`);
}
function loadSocial() {
  const R = rangeInfo();
  if (state.apiAccts === undefined) listApiAccounts().then((r) => { state.apiAccts = r; if (state.view === 'social') loadSocial(); render(); }).catch(() => { state.apiAccts = null; render(); });
  for (const pf of socPlatforms()) {
    for (const [f, t] of [[R.fromS, R.toS], [R.pFromS, R.pToS]]) {
      const key = `${pf}|${f}|${t}`;
      if (key in state.orgTotals) continue;
      state.orgTotals[key] = undefined;
      listPostTotals(pf, f, t).then((r) => { state.orgTotals[key] = r; render(); }).catch(() => { state.orgTotals[key] = null; render(); });
    }
  }
  // The client view needs the page list and links first, to ask only for this client's posts.
  const ready = !state.present || (state.apiAccts?.organic && state.orgLinks);
  const only = state.present && ready ? mineOrg(state.apiAccts.organic).map((o: any) => o.object_id) : undefined;
  const open = state.socSel && state.apiAccts?.organic?.find((o: any) => o.object_id === state.socSel);
  if (open) {
    loadAcctPosts(open);
    const ak = `${open.platform}:${open.object_id}`;
    if (!(ak in state.orgAud)) { state.orgAud[ak] = undefined; getAudience(open.platform, open.object_id).then((r) => { state.orgAud[ak] = r; render(); }).catch(() => { state.orgAud[ak] = null; render(); }); }
    for (const [f, t] of [[R.fromS, R.toS], ...(state.ringCmp ? [[R.pFromS, R.pToS]] : [])]) {
      const rk = orgDayKey(open, f, t);
      if (rk in state.orgRange) continue;
      state.orgRange[rk] = undefined;
      listRangePosts(open.platform, open.object_id, f, t).then((r) => { state.orgRange[rk] = r; render(); }).catch(() => { state.orgRange[rk] = null; render(); });
    }
    for (const [f, t] of [[R.fromS, R.toS], [R.pFromS, R.pToS]]) {
      const dk = orgDayKey(open, f, t);
      if (dk in state.orgDays) continue;
      state.orgDays[dk] = undefined;
      listPostTotals(open.platform, f, t, open.object_id).then((r) => { state.orgDays[dk] = r; render(); }).catch(() => { state.orgDays[dk] = null; render(); });
    }
  }
  const pkey = `${state.socMode}|${orgScope()}|${R.fromS}|${R.toS}`;
  if (ready && state.orgPosts[pkey] === undefined) listTopPosts(socPlatforms(), R.fromS, R.toS, only).then((r) => { state.orgPosts[pkey] = r; render(); }).catch(() => { state.orgPosts[pkey] = null; render(); });
}
function activityTab() {
  const a = state.actions;
  if (a === undefined) return '<p class="sub" role="status">Loading…</p>';
  if (a === null) return '<p class="sub">The admin activity log is not set up yet.</p>';
  if (!a.length) return '<p class="sub">No admin actions recorded yet.</p>';
  return `<ul class="split-list">${a.map((x: any) => `<li><span class="nm">${esc(x.actor_email || 'Unknown')} · ${esc(x.action)}${x.target_email ? ' · ' + esc(x.target_email) : ''}</span><span class="vl">${esc(new Date(x.created_at).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata' }))}</span></li>`).join('')}</ul>`;
}

/* ---------- settings ---------- */
function viewSettings() {
  const admin = isAdmin();
  const me = state.me || { full_name: '', email: '' };
  const slots = todaySlots();
  const lastRun = (apiOnly && state.apiSync ? state.apiSync.runs : state.syncRuns)[0];
  return `<div class="view">
  ${demoPill()}
  <div class="head"><div><h1 id="pageTitle" tabindex="-1">Settings</h1><p class="sub">${admin ? 'Your details, password and data updates.' : 'Your details, password and which dates to show first.'}</p></div></div>
  ${state.dataError ? notice(state.dataError) : ''}
  <div class="grid-2">
    <section class="card"><div class="card-h"><div class="ttl">${i3d('people', 32)}<div><h2>Your details</h2><p>${admin ? 'How you appear in the portal' : 'To change these, message your TSM account manager'}</p></div></div></div>
      <div class="kv"><span>Name</span><b>${esc(me.full_name) || '—'}</b><span>Email</span><b>${esc(me.email)}</b></div></section>

    <section class="card"><div class="card-h"><div class="ttl">${i3d('lock', 32)}<div><h2>Password</h2><p>You sign in with your email and this password</p></div></div></div>
      <div class="set-btns"><button class="btn btn-ghost press" data-changepw>Change password</button><button class="btn btn-ghost press" data-signout>Sign out</button></div></section>

    ${isSuper() ? `<section class="card" style="grid-column:1/-1"><div class="card-h"><div class="ttl">${i3d('paint', 32)}<div><h2>Appearance</h2><p>Only a super admin sees this. Saved on this device.</p></div></div></div>
      <div class="seg" role="group" aria-label="Theme">${[['light', 'sun', 'Light'], ['dark', 'moon', 'Dark']].map(([k, i, l]) => `<button class="press" data-theme-set="${k}" aria-pressed="${document.documentElement.dataset.theme === k}">${ph(i)} ${l}</button>`).join('')}</div></section>` : ''}

    ${admin ? `<section class="card"><div class="card-h"><div class="ttl">${i3d('sync', 32)}<div><h2>Data updates</h2><p>Read straight from Meta. Numbers always end yesterday.</p></div></div></div>
      <div class="kv"><span>Automatic</span><b>Every night after 12 AM, and again after 12 PM (IST)</b><span>Last update</span><b>${lastRun ? fmtDT(lastRun.started_at) : 'Not known'}</b><span>Today</span><b>${slots.map((s) => `${s.label}: ${s.txt}`).join(' · ')}</b><span>By hand</span><b>TSM staff, once every ${Math.round(COOLDOWN_MS / 60000)} minutes. Clients never see the button.</b></div></section>` : ''}

    <section class="card"><div class="card-h"><div class="ttl">${i3d('paint', 32)}<div><h2>Dates to show first</h2><p>Saved on this device</p></div></div></div>
      <div class="${admin ? 'two' : ''}"><div class="field"><label for="dr">Default date range</label><select id="dr" data-defrange>${Object.entries(presetOptions()).map(([k, p]) => `<option value="${k}" ${(store.get('tsm.defaultRange') || state.preset) === k ? 'selected' : ''}>${p.label}</option>`).join('')}</select></div>
      ${admin ? `<div class="field"><label for="tz">Time zone</label><select id="tz" disabled><option>India (IST, UTC+5:30)</option></select><span class="hint">Fixed to India time (IST).</span></div>` : ''}</div>
      ${admin ? '<div class="field" style="margin-top:12px"><label for="cur">Currency</label><select id="cur" disabled><option>Follows each Meta ad account</option></select></div>' : ''}</section>
  </div></div>`;
}

/* ---------- modals ---------- */
const personById = (id: string) => (state.people || []).find((p: Person) => p.user_id === id) || null;
// Access is per client (one client = one Meta ad account), so the modal states which account the client sees.
function clientScopeNote(clientId: string) {
  const accs = clientAccounts(clientId);
  if (!accs.length) return 'This client has no Meta ad account yet, so there is nothing to show them.';
  return `They see this client's Meta ad account only: ${accs.map((a) => `${a.name} (${a.id})`).join(', ')}.`;
}
// What the ticked clients will show: Meta Ads always, Organic only for pages linked to the client.
function inviteNote(ids: string[]) {
  if (!ids.length) return '<p class="hint">Tick at least one client.</p>';
  const org = state.apiAccts?.organic, links = state.orgLinks;
  const ready = apiOnly && org && links;
  const pages = (cid: string, pf: string) => org.filter((o: any) => o.platform === pf && links!.get(`${pf}:${o.object_id}`) === cid);
  const row = (cid: string) => {
    if (!ready) return '';
    return ([['instagram', 'Instagram'], ['facebook', 'Facebook']] as const).map(([pf, l]) => {
      const mine = pages(cid, pf);
      if (mine.length) return `<span class="badge good">${l}: ${esc(mine.map((o: any) => o.name || 'Unnamed').join(', '))}</span>`;
      const free = org.filter((o: any) => o.platform === pf && !links!.has(`${pf}:${o.object_id}`));
      return `<label class="acct-select"><span class="sr">${l} for ${esc(clientInfo(cid).name)}</span><select data-invorg="${pf}|${esc(cid)}"><option value="">${l}: not linked, choose…</option>${free.map((o: any) => `<option value="${esc(o.object_id)}">${esc(o.name || o.object_id)}</option>`).join('')}</select></label>`;
    }).join('');
  };
  return `<p class="hint">They will see these and nothing else. If this email already has a login, the access is added to it.${ready ? ' Choosing a page links it to that client straight away.' : ''}</p>${ids.map((cid) => `<div class="inv-row"><b>${esc(clientInfo(cid).name)}</b><span class="badge good">Meta Ads</span>${row(cid)}</div>`).join('')}`;
}
const tickedClients = () => [...document.querySelectorAll('input[name=ic]:checked')].map((x) => (x as HTMLInputElement).value);
// Other accounts in the same group as this client, for the "whole group" invite option.
function groupMates(cid: string): AdAccount[] {
  const gid = clientAccounts(cid).find((a) => a.group_id)?.group_id;
  return gid ? state.accounts.filter((a: AdAccount) => a.group_id === gid && a.client_id !== cid) : [];
}
const grantText = (role: string, _cid: string) => role === 'super_admin'
  ? 'Giving SUPER ADMIN access to everything'
  : role === 'admin'
  ? 'Giving ADMIN access: only the clients you assign them later'
  : 'Giving CLIENT access to the clients you tick above';
// Role picker for a super admin on a person's edit screen (not for yourself).
function roleBlock(p: Person) {
  if (!isSuper() || p.user_id === state.me?.id) return '';
  const opts = (['client', 'admin', 'super_admin'] as Role[]).filter((r) => r !== p.role);
  return `<div class="field"><label for="nrole">Change role</label><select id="nrole" data-newrole>${opts.map((r) => `<option value="${r}">${ROLE_LABEL[r]}</option>`).join('')}</select></div>
    <div class="field" id="keepWrap" ${opts[0] === 'client' ? '' : 'hidden'}><label for="dcl">Client they keep</label><select id="dcl"><option value="">No client (keep the login only)</option>${clientOptions('')}</select></div>
    <button type="button" class="btn btn-ghost press" data-changerole>Change role</button>
    <p class="hint">Admin: sees only the clients you assign. Super admin: sees everything and manages admins. Going to Client clears an admin's assigned clients.</p>`;
}
function clientOptions(selected: string) {
  return clientList().map((c) => `<option value="${esc(c.id)}" ${c.id === selected ? 'selected' : ''}>${esc(c.name)}</option>`).join('');
}
const resetBlock = (p: Person) => p.user_id === state.me?.id ? '' : `<div class="field"><b>Login email</b><p class="hint">Sends the portal link and a new password to ${esc(p.email)}. Their old password stops working.</p>
      <button type="button" class="btn btn-ghost press" data-resend>Resend email</button></div>`;
function modalHTML() {
  if (!state.modal) return '';
  const { kind, arg } = state.modal;
  const close = `<button type="button" class="icon-btn press" data-close aria-label="Close">${ph('x')}</button>`;
  if (kind === 'invite') {
    return `<div class="modal" role="dialog" aria-modal="true" aria-labelledby="mt"><div class="modal-h"><div><h2 id="mt">Invite a person</h2><p class="sub">They get an email with their login and a password. They can change it in Settings.</p></div>${close}</div>
    <form class="form" data-form="invite" novalidate>
      <div class="two"><div class="field"><label for="iname">Full name</label><input id="iname" name="name" placeholder="Their name" autocomplete="off" required></div>
      <div class="field"><label for="iemail">Email</label><input id="iemail" name="email" type="email" placeholder="name@company.com" autocomplete="off" required></div></div>
      <div class="field"><label for="irole">Role</label><select id="irole" name="role" data-invrole><option value="client">Client</option>${isSuper() ? '<option value="admin">Admin</option><option value="super_admin">Super admin</option>' : ''}</select></div>
      <div id="clientFields">
      <div class="field"><label for="icsearch">Clients</label><input id="icsearch" type="search" placeholder="Search clients…" data-icsearch autocomplete="off">
        <div class="checks pick-list" id="iclist">${clientList().map((c) => `<label class="check" data-name="${esc(c.name.toLowerCase())}"><input type="checkbox" name="ic" value="${esc(c.id)}" ${c.id === state.draft.clientId ? 'checked' : ''}> ${esc(c.name)}</label>`).join('') || '<p class="empty-note">No clients yet.</p>'}</div>
        <div id="modalNote">${inviteNote(state.draft.clientId ? [state.draft.clientId] : [])}</div></div>
      </div>
      <p class="hint" id="grantNote"><b>${esc(grantText('client', state.draft.clientId))}</b></p>
      <div class="field" id="adminLimit" hidden><label for="alimit">Client limit for this admin</label><input id="alimit" name="alimit" type="number" min="0" inputmode="numeric" placeholder="Leave empty for automatic (all Meta accounts)"><span class="hint">Tick the clients above to assign them now. The admin sees only those.</span></div>
      <p class="hint" id="adminNote" hidden>Super admins see every client and manage admins: only invite someone you fully trust.</p>
      <p class="form-error" id="modalErr" role="alert"></p>
      <div class="modal-f"><button type="button" class="btn btn-ghost press" data-close>Cancel</button><button class="btn btn-dark press" type="submit" id="modalSubmit">Create login &amp; email</button></div>
    </form></div>`;
  }
  if (kind === 'creds') {
    const c = state.draft.creds || {};
    return `<div class="modal" role="dialog" aria-modal="true" aria-labelledby="mt"><div class="modal-h"><div><h2 id="mt">${esc(c.title || 'Login created')}</h2><p class="sub">${esc(c.note || 'Copy these now.')} Shown once.</p></div>${close}</div>
    <div class="form"><div class="field"><label>Email</label><input value="${esc(c.email || '')}" readonly></div>
    <div class="field"><label>Password</label><input id="credval" value="${esc(c.password || '')}" readonly onfocus="this.select()"></div>
    <div class="modal-f"><button type="button" class="btn btn-ghost press" data-copycred>Copy</button><button type="button" class="btn btn-dark press" data-close>I have copied it</button></div></div></div>`;
  }
  if (kind === 'group') {
    const g = listKnownGroups().find((x) => x.id === arg);
    const members = new Set(state.accounts.filter((a: AdAccount) => g && a.group_id === g.id).map((a: AdAccount) => a.client_id));
    return `<div class="modal" role="dialog" aria-modal="true" aria-labelledby="mt"><div class="modal-h"><div><h2 id="mt">${g ? 'Edit group' : 'New group'}</h2><p class="sub">Tick the ad accounts that belong to this client company. "All accounts" then sums them on screen.</p></div>${close}</div>
    <form class="form" data-form="group" data-gid="${esc(g?.id || '')}" novalidate>
      <div class="field"><label for="gname">Group name</label><input id="gname" name="gname" value="${esc(g?.name || '')}" placeholder="e.g. ABC Traders" autocomplete="off" ${g ? 'readonly' : ''} required></div>
      <div class="checks">${clientList().map((c) => `<label class="check"><input type="checkbox" name="gc" value="${esc(c.id)}" ${members.has(c.id) ? 'checked' : ''}> ${esc(c.name)}</label>`).join('')}</div>
      <p class="form-error" id="modalErr" role="alert"></p>
      <div class="modal-f">${g ? `<button type="button" class="btn btn-quiet btn-remove press" data-delgroup="${esc(g.id)}">Delete group</button>` : ''}<button type="button" class="btn btn-ghost press" data-close>Cancel</button><button class="btn btn-dark press" type="submit" id="modalSubmit">Save group</button></div>
    </form></div>`;
  }
  if (kind === 'edit') {
    const p = personById(arg);
    if (!p) return `<div class="modal" role="dialog" aria-modal="true"><div class="modal-h"><div><h2 id="mt">Person not found</h2></div>${close}</div><p class="sub">Reload the page and try again.</p></div>`;
    if (p.role !== 'client') {
      return `<div class="modal" role="dialog" aria-modal="true" aria-labelledby="mt"><div class="modal-h"><div><h2 id="mt">${esc(p.full_name || p.email)}</h2><p class="sub">${esc(p.email)} · ${ROLE_LABEL[p.role]}</p></div>${close}</div>
      <p class="hint">${p.role === 'super_admin' ? 'Super admins see every client, refresh data and manage admins.' : 'Admins see only the clients assigned to them (Admins tab).'}</p>
      ${p.user_id === state.me?.id ? '<p class="hint">This is you. You cannot change your own role.</p>' : `<div class="form">${roleBlock(p)}${isSuper() && p.role === 'admin' ? '<button type="button" class="btn btn-quiet btn-remove press" data-removeadmin>Remove admin access</button><p class="hint">Keeps their login, email and profile. They become a client with no clients, so they see nothing.</p>' : ''}${isSuper() ? resetBlock(p) : ''}<p class="form-error" id="modalErr" role="alert"></p></div>`}
      <div class="modal-f"><button type="button" class="btn btn-ghost press" data-close>Close</button></div></div>`;
    }
    const ids = p.client_ids ?? (p.client_id ? [p.client_id] : []);
    return `<div class="modal" role="dialog" aria-modal="true" aria-labelledby="mt"><div class="modal-h"><div><h2 id="mt">Edit access</h2><p class="sub">${esc(p.email)}</p></div>${close}</div>
    <div class="form">
      <div class="field"><label for="acsearch">Clients this person can see</label><input id="acsearch" type="search" placeholder="Search clients…" data-icsearch autocomplete="off">
        <div class="checks pick-list" id="iclist">${[...clientList()].sort((x, y) => Number(ids.includes(y.id)) - Number(ids.includes(x.id))).map((c) => `<label class="check" data-name="${esc(c.name.toLowerCase())}"><input type="checkbox" name="rc" value="${esc(c.id)}" ${ids.includes(c.id) ? 'checked' : ''}> ${esc(c.name)}</label>`).join('')}</div>
        <span class="hint">A tick means they can see that client.</span></div>
      <p class="form-error" id="modalErr" role="alert"></p>
      <button type="button" class="btn btn-dark press" data-saveaccess>Save access</button>
      ${resetBlock(p)}
      ${roleBlock(p)}
      <div class="danger-zone"><b>Danger zone</b><p class="hint">Delete login removes their sign-in, email and profile for good. They can be invited again later.</p>
        <button type="button" class="btn btn-quiet btn-remove press" data-deletelogin>Delete login…</button></div>
      <div class="modal-f"><button type="button" class="btn btn-ghost press" data-close>Close</button></div>
    </div></div>`;
  }
  return '';
}

/* ---------- login ---------- */
function viewLogin() {
  const busy = state.authBusy;
  return `<div class="login">
  <div class="login-art" id="art">
    <div class="layer l-grid" data-depth="8"></div>
    <div class="layer l-ring r2" data-depth="14"></div>
    <div class="layer l-ring" data-depth="22"></div>
    <div class="layer l-orb" data-depth="32"></div>
    <div class="login-copy"><img src="${ASSET.tsmFull}" alt="tsm." style="height:30px;width:auto;align-self:flex-start">
      <div><h2>Your ad results, calm and clear.</h2><p>What you spent, what you got and what each result cost. Complete numbers up to yesterday.</p></div><span></span></div>
  </div>
  <div class="login-form"><form class="lf" data-form="login" novalidate>
    <div><h1 id="pageTitle" tabindex="-1">Sign in</h1><p class="sub">Use the email TSM invited you with.</p></div>
    ${state.authError ? `<p class="login-error" role="alert">${esc(state.authError)}</p>` : ''}
    ${googleSignIn ? `<button type="button" class="btn btn-google btn-full press" data-google ${busy ? 'disabled' : ''}><img src="${ASSET.googleG}" alt="" width="18" height="18"> Continue with Google</button>
    <div class="or">or with email</div>` : ''}
    <div class="field"><label for="em">Email</label><input id="em" name="email" type="email" placeholder="you@company.com" autocomplete="email" value="${esc(state.loginEmail)}" data-loginemail required></div>
    <div class="field"><label for="pw">Password</label><span class="pw-wrap"><input id="pw" name="password" type="password" placeholder="••••••••" autocomplete="current-password" required><button type="button" data-showpwd="pw" aria-pressed="false">Show</button></span></div>
    <div class="row-between"><span></span><button type="button" class="link-btn press" data-forgot ${busy ? 'disabled' : ''}>Forgot password?</button></div>
    <button class="btn btn-dark btn-full press" type="submit" ${busy ? 'disabled' : ''}>${busy ? 'Signing in…' : 'Sign in'}</button>
    <p class="fine">Access is invite-only. No invite? Ask your TSM account manager.</p>
  </form></div></div>`;
}
function viewSetPw() {
  const busy = state.authBusy;
  return `<div class="login"><div class="login-form" style="margin:auto"><form class="lf" data-form="setpw" novalidate>
    <div><h1 id="pageTitle" tabindex="-1">Set your new password</h1><p class="sub">Choose a password only you know. You use it the next time you sign in.</p></div>
    ${state.authError ? `<p class="login-error" role="alert">${esc(state.authError)}</p>` : ''}
    <div class="field"><label for="np1">New password</label><span class="pw-wrap"><input id="np1" name="p1" type="password" autocomplete="new-password" minlength="10" required><button type="button" data-showpwd="np1" aria-pressed="false">Show</button></span><span class="hint">At least 10 characters.</span></div>
    <div class="field"><label for="np2">Repeat it</label><span class="pw-wrap"><input id="np2" name="p2" type="password" autocomplete="new-password" minlength="10" required><button type="button" data-showpwd="np2" aria-pressed="false">Show</button></span></div>
    <button class="btn btn-dark btn-full press" type="submit" ${busy ? 'disabled' : ''}>${busy ? 'Saving…' : 'Save password'}</button>
    ${state.pwCancel ? '<button class="btn btn-ghost btn-full press" type="button" data-pwcancel>Cancel</button>' : ''}
  </form></div></div>`;
}
async function submitSetPw(f: HTMLFormElement) {
  const fd = new FormData(f);
  const p1 = String(fd.get('p1') || '');
  const p2 = String(fd.get('p2') || '');
  if (p1.length < 10) { state.authError = 'Use at least 10 characters.'; render(); return; }
  if (p1 !== p2) { state.authError = 'The two passwords do not match.'; render(); return; }
  state.authBusy = true; state.authError = ''; render();
  try {
    await setNewPassword(p1);
    const me = { ...state.me, must_change_password: false } as Me;
    state.authBusy = false;
    resetDone = true;
    toast('Your new password is saved');
    if (state.pwCancel) { state.pwCancel = false; state.screen = 'app'; render(); return; }
    await doStartSession(me);
  } catch (e) {
    state.authBusy = false;
    state.authError = errMsg(e);
    render();
  }
}
function bindParallax() {
  const art = document.getElementById('art');
  if (!art) return;
  if (matchMedia('(prefers-reduced-motion: reduce)').matches || !matchMedia('(hover:hover) and (pointer:fine)').matches) return;
  const layers = [...art.querySelectorAll<HTMLElement>('.layer')];
  let tx = 0, ty = 0, cx = 0, cy = 0, raf = 0;
  const tick = () => {
    cx += (tx - cx) * 0.08; cy += (ty - cy) * 0.08;
    layers.forEach((l) => { const d = +(l.dataset.depth || 0); l.style.transform = `translate3d(${(cx * d).toFixed(2)}px,${(cy * d).toFixed(2)}px,0)`; });
    raf = Math.abs(tx - cx) > 0.001 || Math.abs(ty - cy) > 0.001 ? requestAnimationFrame(tick) : 0;
  };
  art.addEventListener('pointermove', (e) => { const b = art.getBoundingClientRect(); tx = ((e.clientX - b.left) / b.width - 0.5) * -1; ty = ((e.clientY - b.top) / b.height - 0.5) * -1; if (!raf) raf = requestAnimationFrame(tick); });
  art.addEventListener('pointerleave', () => { tx = 0; ty = 0; if (!raf) raf = requestAnimationFrame(tick); });
}

/* ---------- render ---------- */
const root = document.getElementById('root') as HTMLElement;
const scrim = document.getElementById('scrim') as HTMLElement;
const toastEl = document.getElementById('toast') as HTMLElement;

function restoreFocus(sel?: string) {
  if (!sel) return;
  const el = document.querySelector<HTMLElement>(sel);
  if (el) { el.focus({ preventScroll: true }); const i = el as HTMLInputElement; if (/^(text|search|email|password|url|tel|)$/.test(i.getAttribute?.('type') ?? 'text') && i.setSelectionRange && i.value != null) i.setSelectionRange(i.value.length, i.value.length); }
}
// One date range for the whole visit: the dates picked on Home stay when a client, another account or Social is opened.
// Browser Back/Forward: one history entry per screen (view + client + account).
let navKey = '', restoring = false;
function trackHistory() {
  const k = `${state.view}|${state.clientId ?? ''}|${state.accountId ?? ''}|${state.view === 'social' ? state.socSel ?? '' : state.view === 'google' ? state.gSel ?? '' : ''}|${state.present}`;
  if (k === navKey) return;
  const st = { v: state.view, c: state.clientId, a: state.accountId, s: state.socSel, g: state.gSel, p: state.present };
  if (!restoring) { if (navKey) history.pushState(st, ''); else history.replaceState(st, ''); }
  navKey = k;
}
window.addEventListener('popstate', (e) => {
  const st = e.state;
  if (!st || state.screen !== 'app') return;
  if (state.present && !st.p) { history.pushState({ v: state.view, c: state.clientId, a: state.accountId, s: state.socSel, g: state.gSel, p: true }, ''); return; } // only Exit leaves the client view
  restoring = true; state.view = st.v; state.clientId = st.c; state.accountId = st.a;
  state.socSel = st.s ?? null; state.gSel = st.g ?? null; state.present = !!st.p && isAdmin();
  render(); restoring = false; toTop(); afterNavigate();
});
// The element that has the focus, as a selector that finds the same element after the page is drawn again.
function focusKey(): string | undefined {
  const el = document.activeElement as HTMLElement | null;
  if (!el || !root.contains(el)) return undefined;
  if (el.id) return `#${CSS.escape(el.id)}`;
  const at = [...el.attributes].filter((x) => x.name.startsWith('data-')).map((x) => `[${x.name}="${CSS.escape(x.value)}"]`).join('');
  return at ? el.tagName.toLowerCase() + at : undefined;
}
const TITLES: Record<string, string> = { home: 'Home', meta: 'Meta Ads', apimeta: 'Meta Ads', client: 'Ads', social: 'Social', google: 'Google Ads', access: 'Clients & access', settings: 'Settings' };
function render(keepFocus?: string) {
  if (state.screen === 'boot') { root.innerHTML = splash(); return; }
  if (state.screen === 'setpw') { root.innerHTML = viewSetPw(); restoreFocus(keepFocus); return; }
  if (state.screen === 'login') { document.title = 'Sign in · TSM'; root.innerHTML = viewLogin(); bindParallax(); restoreFocus(keepFocus); return; }
  if (state.view === 'google' && !googleOn) state.view = 'home';
  if (!isAdmin() && !['client', 'settings', ...(apiOnly ? ['social', 'google'] : [])].includes(state.view)) state.view = 'client';
  if (state.present && !['client', 'social', 'google'].includes(state.view)) state.present = false;
  const samePage = navKey;
  trackHistory();
  document.title = `${TITLES[state.view] || 'Dashboard'} · TSM Client Portal`;
  const views: Record<string, () => string> = { apimeta: viewApiMeta, social: viewSocial, google: viewGoogle, home: viewHome, meta: viewMeta, access: viewAccess, settings: viewSettings, client: viewClient };
  const v = state.bootError && state.view !== 'settings' ? bootErrorView : (views[state.view] || viewClient);
  const box = root.querySelector<HTMLElement>('[data-keepscroll]'), at = box?.scrollTop, boxId = box?.dataset.keepscroll;
  // Drawing again must not lose the reader's place: scroll position, focus, and dates typed into the open picker are put back.
  const y = window.scrollY, had = keepFocus ?? focusKey(), oldH = document.getElementById('panel')?.offsetHeight ?? 0;
  const typed = state.dateOpen ? ['[data-cfrom]', '[data-cto]'].map((q) => document.querySelector<HTMLInputElement>(`.pop.open ${q}`)?.value) : [];
  root.innerHTML = `<div class="app ${state.present ? 'present' : rail() ? 'collapsed' : ''}">${state.present ? '' : `${sidebar()}<div class="scrim-side ${state.sideOpen ? 'open' : ''}" data-side="close"></div>`}<div class="main" ${state.sideOpen && isPhone() ? 'inert' : ''}>${topbar()}<main class="panel" id="panel">${v()}</main></div></div>`;
  if (at) { const nb = root.querySelector<HTMLElement>('[data-keepscroll]'); if (nb?.dataset.keepscroll === boxId) nb.scrollTop = at; }
  ['[data-cfrom]', '[data-cto]'].forEach((q, i) => { const el = document.querySelector<HTMLInputElement>(`.pop.open ${q}`); if (el && typed[i]) el.value = typed[i]!; });
  if (samePage === navKey) {
    const panel = document.getElementById('panel')!;
    if (panel.querySelector('[data-loading]')) panel.style.minHeight = `${oldH}px`; // the page keeps its height while new dates load
    if (Math.abs(window.scrollY - y) > 1) window.scrollTo(0, y);
  }
  if (['client', 'google'].includes(state.view)) bindTrend();
  if (state.view === 'social') bindOrg();
  restoreFocus(had);
}
// Says short news to screen readers. The box sits outside the drawn page, so it is announced reliably.
const say = (text: string) => { const el = document.getElementById('live'); if (el) el.textContent = text; };
// Error toasts use a warning icon and are announced assertively; success toasts stay polite.
function toast(text: string, tone: 'ok' | 'error' = 'ok') {
  const isErr = tone === 'error';
  toastEl.classList.toggle('is-error', isErr);
  toastEl.setAttribute('role', isErr ? 'alert' : 'status');
  toastEl.setAttribute('aria-live', isErr ? 'assertive' : 'polite');
  toastEl.innerHTML = `${ph(isErr ? 'warning' : 'check')}<span>${esc(text)}</span>`;
  toastEl.classList.add('show');
  clearTimeout((toast as any).t);
  (toast as any).t = setTimeout(() => toastEl.classList.remove('show'), 4200);
}
function setSide(open: boolean) {
  state.sideOpen = open;
  const side = document.getElementById('side');
  if (!side) return;
  side.classList.toggle('open', open);
  (side as any).inert = isPhone() && !open;
  document.querySelector('.scrim-side')?.classList.toggle('open', open);
  document.querySelector('.menu-btn')?.setAttribute('aria-expanded', String(open));
  document.querySelector('.main')?.toggleAttribute('inert', open && isPhone());
  document.body.classList.toggle('drawer-open', open);
  document.body.classList.toggle('no-scroll', open && isPhone());
  if (open) requestAnimationFrame(() => (side.querySelector('.nav-item') as HTMLElement)?.focus());
  else (document.querySelector('.menu-btn') as HTMLElement)?.focus();
}

/* modal open/close */
let lastFocus: HTMLElement | null = null;
function openModal(kind: string, arg?: string) {
  lastFocus = document.activeElement as HTMLElement;
  state.modal = { kind, arg };
  if (kind === 'invite') {
    const cid = arg || state.clientId || clientList()[0]?.id || '';
    state.draft = { clientId: cid };
    if (apiOnly) loadOrgAdmin();
  } else if (kind === 'edit') {
    const p = personById(arg);
    state.draft = { clientId: p?.client_id || '' };
  }
  scrim.innerHTML = modalHTML();
  (root as any).inert = true;
  scrim.setAttribute('aria-hidden', 'false');
  requestAnimationFrame(() => {
    scrim.classList.add('open');
    ((scrim.querySelector('.modal input:not([type=checkbox]):not(:disabled)') || scrim.querySelector('[data-close]')) as HTMLElement)?.focus();
  });
}
function refreshModal() {
  if (!state.modal) return;
  const note = document.getElementById('modalNote');
  if (note) note.innerHTML = inviteNote(tickedClients());
}
function closeModal() {
  if (!state.modal) return;
  state.modal = null;
  state.draft = null;
  state.removeArmed = false;
  scrim.classList.remove('open');
  scrim.setAttribute('aria-hidden', 'true');
  (root as any).inert = false;
  if (lastFocus && lastFocus.isConnected) lastFocus.focus();
}
// Question in the middle of the screen (native dialog: Esc and focus are handled by the browser).
// Gives back 'yes' or the typed text, null when cancelled.
function ask({ title, text = '', yes, danger = false, input = '' }: { title: string; text?: string; yes: string; danger?: boolean; input?: string }): Promise<string | null> {
  return new Promise((done) => {
    const dlg = document.createElement('dialog');
    dlg.className = 'ask';
    dlg.setAttribute('aria-labelledby', 'askT');
    dlg.innerHTML = `<form method="dialog"><h2 id="askT">${esc(title)}</h2>${text ? `<p>${esc(text)}</p>` : ''}${input ? `<div class="field"><label for="askI">${esc(input)}</label><input id="askI" autocomplete="off" required></div>` : ''}
      <div class="ask-f"><button type="button" class="btn btn-ghost press" ${danger ? 'autofocus' : ''}>Cancel</button><button value="yes" class="btn ${danger ? 'btn-danger' : 'btn-dark'} press" ${danger || input ? '' : 'autofocus'}>${esc(yes)}</button></div></form>`;
    // The page's own click, key and form handlers must not see what happens in here.
    for (const ev of ['click', 'submit', 'keydown', 'input', 'change']) dlg.addEventListener(ev, (e) => e.stopPropagation());
    dlg.addEventListener('click', (e) => { if (e.target === dlg || (e.target as HTMLElement).closest('button[type=button]')) dlg.close(); });
    dlg.addEventListener('close', () => { const v = input ? (dlg.querySelector('input') as HTMLInputElement).value : 'yes'; dlg.remove(); done(dlg.returnValue === 'yes' ? v : null); });
    document.body.append(dlg);
    dlg.showModal();
  });
}
function modalError(msg: string) { const e = document.getElementById('modalErr'); if (e) e.textContent = msg; }
function modalBusy(busy: boolean, label: string) {
  const b = document.getElementById('modalSubmit') as HTMLButtonElement | null;
  if (b) { b.disabled = busy; b.textContent = label; }
}

/* date dialog */
function openDate(where: string, btn: HTMLElement) {
  closeDate(false);
  state.dateOpen = where;
  document.getElementById('pop-' + where)?.classList.add('open');
  btn.setAttribute('aria-expanded', 'true');
  document.body.classList.toggle('sheet-open', isPhone());
  requestAnimationFrame(() => ((document.getElementById('pop-' + where)?.querySelector('[aria-checked="true"]') || document.getElementById('pop-' + where)?.querySelector('.opt')) as HTMLElement)?.focus());
}
const dateError = (msg: string) => { const e = document.querySelector('.pop.open #dateErr'); if (e) e.textContent = msg; };
function closeDate(returnFocus = true) {
  if (!state.dateOpen) return;
  const w = state.dateOpen;
  state.dateOpen = null;
  document.querySelectorAll('.pop.open').forEach((p) => p.classList.remove('open'));
  document.querySelectorAll('[data-date]').forEach((b) => b.setAttribute('aria-expanded', 'false'));
  document.body.classList.remove('sheet-open');
  if (returnFocus) (document.querySelector(`[data-date="${w}"]`) as HTMLElement)?.focus();
}
function applyRange(where: string) {
  state.dateOpen = null;
  document.body.classList.remove('sheet-open');
  if (state.view === 'social' && apiOnly) loadSocial();
  if (state.view === 'google') loadGoogle();
  render();
  (document.querySelector(`[data-date="${where}"]`) as HTMLElement)?.focus({ preventScroll: true });
  say('Loading numbers');
  ensureData().then(() => say(state.dataError ? 'Could not load the numbers' : `Showing ${rangeInfo().label}`));
}


// Shown when the chosen range has no rows for this account: names the last day with data and
// offers to show the 30 days up to it, so an idle account does not look broken.
function emptyRangeCard(accId: string) {
  const b = state.bounds[accId];
  if (state.boundsErr[accId]) return `<section class="card">${notice("Couldn't check the data range.")}</section>`;
  if (!b || !b.last) return `<section class="card"><p class="empty-note">No data has been synced for this account yet.</p></section>`;
  const last = parseISO(b.last);
  const from = b.first && b.first > isoOf(addDays(last, -29)) ? b.first : isoOf(addDays(last, -29));
  return `<section class="card"><p class="empty-note">No spend in this range. The latest data for this account is from <b>${fmtD(last)} ${last.getFullYear()}</b>.</p>
    <p style="margin:8px 0 0"><button class="btn press" data-jump="${from}|${b.last}" data-where="chart">Show ${esc(fmtRange(parseISO(from), last))}</button></p></section>`;
}

/* ---------- actions ---------- */
function navigate(view: string) {
  state.view = apiOnly && view === 'meta' ? 'apimeta' : view;
  state.sideOpen = false;
  document.body.classList.remove('drawer-open', 'no-scroll');
  render();
  toTop();
  afterNavigate();
}
// A new page: start at its top, with the keyboard and the screen reader on its title.
function toTop() {
  window.scrollTo(0, 0);
  document.getElementById('pageTitle')?.focus({ preventScroll: true });
  say(document.getElementById('pageTitle')?.innerText || document.title);
}
function afterNavigate() {
  if (state.view === 'access' && isAdmin()) ensurePeople();
  if (state.view === 'settings' && isAdmin()) ensureSync();
  if (state.view === 'apimeta' && isAdmin() && state.apiAccts === undefined) listApiAccounts().then((r) => { state.apiAccts = r; render(); }).catch(() => { state.apiAccts = null; render(); });
  if (state.view === 'social') loadSocial();
  if (state.view === 'google') loadGoogle();
  ensureData();
}
async function ensurePeople(force = false) {
  if (!isAdmin()) return;
  if (state.people && !force) return;
  try { state.people = await listPeople(); state.dataError = null; }
  catch (e) { state.people = state.people || []; state.dataError = errMsg(e); }
  render();
}
async function ensureSync() {
  try { state.syncRuns = await listSyncRuns(50); state.apiSync = await listApiSyncToday().catch(() => null); }
  catch (e) { state.dataError = errMsg(e); }
  render();
}
async function reloadLists() {
  const [accounts, clients] = await Promise.all([listAccounts(), listClients()]);
  state.accounts = accounts; state.groupAccts = listGroupAccounts(accounts); state.clients = clients;
}
// Reads everything on screen again: used after a sync and when a page was left open.
async function reloadNumbers() {
  if (isDemo()) return;
  try {
    const accounts = await listAccounts();
    if (accounts.length) { state.accounts = accounts; state.groupAccts = listGroupAccounts(accounts); }
  } catch { return; } // offline: keep what is on screen
  rowCache.clear(); state.orgTotals = {}; state.orgPosts = {}; state.acctPosts = {}; state.orgDays = {}; state.orgRange = {}; state.orgAud = {}; state.recent = {}; state.monthsErr = {}; state.gData = {}; state.gAccts = undefined;
  loadGoogle();
  if (state.view === 'social') loadSocial();
  await ensureData(true);
}
// The sync writes account by account, so the numbers are read once the newest time has stopped moving. Gives up after 15 minutes.
let watching = false;
async function watchSync(before: string | null) {
  if (watching || isDemo()) return;
  watching = true;
  let last: string | null = null;
  for (let i = 0; i < 30 && state.screen === 'app'; i++) {
    await new Promise((ok) => setTimeout(ok, 30_000));
    const now = await latestSync().catch(() => null);
    if (before === null) { before = now; continue; }
    if (now && now !== before && now === last) { await reloadNumbers(); await ensureSync(); toast('The new numbers are in.'); break; }
    last = now;
  }
  watching = false;
}
async function doRefresh() {
  if (state.refreshing || Date.now() < state.cooldownUntil) return;
  state.refreshing = true;
  render();
  let result: any = null;
  const before = await latestSync().catch(() => null);
  try {
    result = await triggerRefresh();
    toast(result?.ok ? 'Update started. This page shows the new numbers when they arrive, in about 5 minutes. They end yesterday.' : result?.message || 'Could not start the update.', result?.ok === false ? 'error' : 'ok');
    if (result?.ok) {
      state.cooldownUntil = Date.now() + COOLDOWN_MS;
      setTimeout(() => render(), COOLDOWN_MS + 50);
      startCooldownTicker();
    }
  } catch (e) {
    toast(errMsg(e), 'error');
  } finally {
    state.refreshing = false;
    render();
  }
  if (result?.ok) { void ensureSync(); void watchSync(before); }
}
async function submitGroup(f: HTMLFormElement) {
  const fd = new FormData(f);
  const name = String(fd.get('gname') || '').trim();
  const gid = f.dataset.gid || '';
  const picked = new Set(fd.getAll('gc').map(String));
  if (!name) return modalError('Give the group a name.');
  modalError('');
  modalBusy(true, 'Saving…');
  try {
    const before = new Set(state.accounts.filter((a: AdAccount) => gid && a.group_id === gid).map((a: AdAccount) => a.client_id));
    for (const c of clientList()) {
      if (picked.has(c.id) && !before.has(c.id)) await setClientGroup(c.id, name);
      else if (!picked.has(c.id) && before.has(c.id)) await setClientGroup(c.id, null);
    }
    state.accounts = await listAccounts();
    state.groupAccts = listGroupAccounts(state.accounts);
    toast(`Group "${name}" saved`);
    closeModal();
    render();
  } catch (e) {
    modalBusy(false, 'Save group');
    modalError(errMsg(e));
  }
}
// A new admin: set their client limit, then assign the ticked clients (the database enforces the limit).
async function setupAdmin(userId: string, clientIds: string[], limit: string) {
  try {
    if (limit !== '') await setAdminLimit(userId, Math.max(0, Math.floor(Number(limit)) || 0));
    for (const c of clientIds) await assignClient(userId, c, true);
  } catch (e) {
    toast(`Admin created, but: ${errMsg(e)}. Set it in the Admins tab.`, 'error');
  }
}
async function submitInvite(f: HTMLFormElement) {
  const fd = new FormData(f);
  const name = String(fd.get('name') || '').trim();
  const email = String(fd.get('email') || '').trim();
  const clientIds = fd.getAll('ic').map(String);
  const picked = String(fd.get('role') || 'client');
  const role: Role = isSuper() && (picked === 'admin' || picked === 'super_admin') ? picked : 'client';
  if (!name) return modalError('Add their full name.');
  if (!/^\S+@\S+\.\S+$/.test(email)) return modalError('Enter a valid email address.');
  if (role === 'client' && !clientIds.length) return modalError('Tick at least one client.');
  const noAcc = role === 'client' ? clientIds.filter((c) => !clientAccounts(c).length) : [];
  if (noAcc.length) return modalError(`No Meta ad account yet for: ${noAcc.map((c) => clientInfo(c).name).join(', ')}.`);
  modalError('');
  modalBusy(true, 'Sending…');
  try {
    const res = await inviteUser({ email, full_name: name, client_ids: role === 'client' ? clientIds : undefined, role, portal_url: location.origin });
    if (role === 'admin' && res?.user_id) await setupAdmin(res.user_id, clientIds, String(fd.get('alimit') || '').trim());
    if (res?.existing) {
      toast(res.message || 'Access added');
      closeModal();
    } else if (res?.password) {
      state.modal = { kind: 'creds' };
      state.draft = { creds: { email: res.email || email, password: res.password, note: res.note ? res.note.charAt(0).toUpperCase() + res.note.slice(1) + '.' : '' } };
      scrim.innerHTML = modalHTML();
    } else {
      toast(`Login created and emailed to ${email}`);
      closeModal();
    }
    await ensurePeople(true);
  } catch (e) {
    modalBusy(false, 'Create login & email');
    modalError(errMsg(e));
  }
}
/* ---------- auth & session ---------- */
let sessionFor: string | null = null;
let sessionP: Promise<void> | null = null;
function startSession(me: Me): Promise<void> {
  // Another person signed in on this browser (for example from a link in a second tab). Start from an empty page: no number,
  // and no answer still on its way, may cross from one login to the next.
  if (sessionFor && sessionFor !== me.id) { location.reload(); return new Promise(() => {}); }
  if (sessionFor === me.id && sessionP) return sessionP;
  sessionFor = me.id;
  sessionP = doStartSession(me);
  return sessionP;
}
// A visit from a "set a new password" link asks for that password first. Without this the link only signed the person in.
let resetDone = false;
async function doStartSession(me: Me) {
  state.me = me;
  if (fromResetLink && !resetDone) { state.authBusy = false; state.screen = 'setpw'; render('#np1'); return; }
  state.role = me.role === 'client' ? 'client' : 'admin';
  applyTheme(me.role === 'super_admin' ? store.get('tsm.theme') : 'light'); // only a super admin can switch it back
  setMineMode(me.role === 'client');
  if (me.role === 'super_admin') await loadLost(); // lost-client marking: super admin only
  state.authError = '';
  state.authBusy = false;
  state.screen = 'boot';
  render();
  try {
    let [accounts, clients] = await Promise.all([listAccounts(), listClients().catch(() => [])]);
    // An admin always sees clients. Clients but no accounts means the account read came back empty: retry once, then say so.
    if (isAdmin() && clients.length && !accounts.length) accounts = await listAccounts();
    if (isAdmin() && clients.length && !accounts.length) throw new Error(`Found ${clients.length} clients but no ad accounts. Reload the page; if this repeats, tell TSM.`);
    state.accounts = accounts || [];
    state.groupAccts = listGroupAccounts(state.accounts);
    state.clients = clients || [];
    [state.syncRuns, state.apiSync] = isAdmin() ? await Promise.all([listSyncRuns(50).catch(() => []), listApiSyncToday().catch(() => null)]) : [[], null];
    if (apiOnly && isAdmin()) listApiAccounts().then((r) => { state.apiAccts = r; render(); }).catch(() => {});
    state.canGroups = false;
    state.bootError = null;
  } catch (e) {
    state.bootError = errMsg(e);
  }
  if (isAdmin()) {
    state.view = 'home';
    state.clientId = null;
    state.accountId = null;
    // Reloading during a meeting stays in the client view.
    try {
      const [c, a] = JSON.parse(sessionStorage.getItem('tsm.present') || '[]');
      if (c && allAccts().some((x) => x.id === a)) { state.present = true; state.view = 'client'; state.clientId = c; state.accountId = a; loadOrgAdmin(); }
    } catch { /* nothing saved */ }
  } else {
    state.view = 'client';
    const first = state.groupAccts.find((g: AdAccount) => g.group_id === 'mine') || state.accounts[0];
    if (first) setAccount(first.id);
    // A list that was still loading at sign-in: look once more shortly after, so every account and the switcher appear without a refresh.
    if (state.accounts.length < 2) setTimeout(async () => {
      try {
        const again = await listAccounts();
        if (again.length > state.accounts.length && state.me?.id === me.id) { state.accounts = again; state.groupAccts = listGroupAccounts(again); render(); ensureData(); }
      } catch { /* the next sign-in or reload retries */ }
    }, 2500);
  }
  state.people = null;
  state.screen = 'app';
  render();
  loadGoogle(); // the account list decides whether the menu shows Google Ads
  void ensureData(); // Social loads when it is opened: loading it here slowed the first page for everyone
}
function endSession(message = '') {
  try { sessionStorage.removeItem('tsm.present'); } catch { /* private mode */ }
  if (state.me && !isDemo()) { try { sessionStorage.setItem('tsm.msg', message); } catch { /* private mode */ } location.reload(); return; }
  sessionFor = null;
  sessionP = null;
  state.me = null;
  state.role = 'client';
  state.accounts = [];
  state.groupAccts = [];
  state.clients = [];
  state.people = null;
  state.syncRuns = [];
  state.view = 'home';
  state.clientId = null;
  state.accountId = null;
  state.modal = null;
  state.authBusy = false;
  state.authError = message;
  state.bootError = null;
  state.screen = 'login';
  rowCache.clear();
  inflight.clear();
  // Nothing from this person may show to the next one who signs in here.
  state.apiAccts = undefined; state.orgTotals = {}; state.orgPosts = {}; state.acctPosts = {}; state.orgDays = {}; state.orgRange = {}; state.orgAud = {}; state.ringFlt = { key: '', f: {} }; state.orgLinks = undefined; state.orgLost = undefined; state.socSel = null; state.gAccts = undefined; state.gSel = null; state.gData = {};
  render();
}
// getMe, but a signed-in user with no profile is signed out first, so a reload does not loop on the same error.
async function getMeOrSignOut(): Promise<Me | null> {
  try { return await getMe(); }
  catch (e) {
    if (e instanceof NoProfileError) await signOut().catch(() => {});
    throw e;
  }
}
async function handleLogin(f: HTMLFormElement) {
  const fd = new FormData(f);
  const email = String(fd.get('email') || '').trim();
  const password = String(fd.get('password') || '');
  state.loginEmail = email;
  if (!email || !password) { state.authError = 'Enter your email and password.'; render(); return; }
  state.authBusy = true; state.authError = ''; render();
  try {
    await signInWithPassword(email, password);
    const me = await getMeOrSignOut();
    if (me) await startSession(me);
    else { state.authBusy = false; state.authError = 'Signed in, but no portal access is set up for this email. Ask your TSM account manager.'; render(); }
  } catch (e) {
    state.authBusy = false;
    state.authError = errMsg(e) || 'Could not sign in. Check your email and password.';
    render('#em');
  }
}
async function handleGoogle() {
  state.authError = ''; state.authBusy = true; render();
  try { await signInWithGoogle(); }
  catch (e) { state.authBusy = false; state.authError = errMsg(e); render(); }
}
async function handleForgot() {
  const email = (document.getElementById('em') as HTMLInputElement | null)?.value.trim() || state.loginEmail;
  if (!email) { state.authError = 'Type your email above first, then tap “Forgot password?”.'; render('#em'); return; }
  try {
    await sendPasswordReset(email);
    state.authError = '';
    toast('If that email has access, a reset link is on its way.');
  } catch (e) {
    state.authError = errMsg(e);
    render('#em');
  }
}

/* ---------- event wiring ---------- */
document.addEventListener('click', async (e) => {
  const target = e.target as HTMLElement;
  if (target === scrim) { closeModal(); return; }
  const b = target.closest('button,[data-open],[data-openapi],[data-socopen],[data-side],[data-ringf]') as HTMLElement | null;
  if (state.dateOpen && !target.closest('.pop-anchor .pop,[data-date]')) closeDate(false);
  if (state.menu && !target.closest('.menu-pop,[data-menu]')) { state.menu = null; document.querySelector('.menu-pop')?.remove(); document.querySelector('[data-menu][aria-expanded="true"]')?.setAttribute('aria-expanded', 'false'); }
  if (state.ringPick && !target.closest('.rpick,[data-ringpick]')) { state.ringPick = false; document.querySelector('.rpick')?.remove(); document.querySelector('[data-ringpick]')?.setAttribute('aria-expanded', 'false'); }
  if (!b) return;
  const d = b.dataset;
  if (d.more !== undefined) { state.more = !state.more; render('[data-more]'); return; }
  if (d.menu) { state.menu = state.menu === d.menu ? null : d.menu; if (state.menu === 'mail') void loadMail(); render(state.menu ? '.menu-pop h3' : `[data-menu="${d.menu}"]`); return; }
  if (d.themeSet) { applyTheme(d.themeSet); store.set('tsm.theme', d.themeSet); render(`[data-theme-set="${d.themeSet}"]`); return; }
  if (d.showpwd) { // no re-render: it would clear what was typed
    const i = document.getElementById(d.showpwd) as HTMLInputElement, on = i.type === 'password';
    i.type = on ? 'text' : 'password'; b.textContent = on ? 'Hide' : 'Show'; b.setAttribute('aria-pressed', String(on)); return;
  }
  // Stay signed in on screen if sign-out fails; the session may still be live.
  if (d.present !== undefined) { state.present = !state.present; try { if (state.present) sessionStorage.setItem('tsm.present', JSON.stringify([state.clientId, state.accountId])); else sessionStorage.removeItem('tsm.present'); } catch { /* private mode: a reload then shows Home */ } state.menu = null; state.socSel = null; if (state.present) { if (state.orgLinks === undefined) loadOrgAdmin(); state.campFilter = 'all'; } else if (state.view === 'social') state.view = 'client'; render(); toTop(); afterNavigate(); return; }
  if (d.print !== undefined) { window.print(); return; }
  if (d.changepw !== undefined) { state.pwCancel = true; state.authError = ''; state.screen = 'setpw'; render('#np1'); return; }
  if (d.pwcancel !== undefined) { state.pwCancel = false; state.authError = ''; state.screen = 'app'; render('[data-changepw]'); return; }
  if (d.socretry !== undefined) { if (state.orgLinksErr) { state.orgLinksErr = false; state.orgLinks = undefined; loadOrgAdmin(); } for (const k of Object.keys(state.orgTotals)) if (state.orgTotals[k] === null) delete state.orgTotals[k]; for (const k of Object.keys(state.orgDays)) if (state.orgDays[k] === null) delete state.orgDays[k]; for (const k of Object.keys(state.orgRange)) if (state.orgRange[k] === null) delete state.orgRange[k]; if (state.apiAccts === null) state.apiAccts = undefined; if (state.view === 'social') loadSocial(); render(); if (state.view !== 'social') afterNavigate(); return; }
  if (d.signout !== undefined) { if (!(await ask({ title: 'Sign out on this device?', yes: 'Sign out', text: 'You will need your email and password to come back.' }))) return; signOut().then(() => endSession()).catch((err) => toast(errMsg(err) || 'Could not sign out. Try again.', 'error')); return; }
  if (d.retryBoot !== undefined) { if (state.me && !state.bootRetrying) { sessionFor = null; sessionP = null; state.bootRetrying = true; render(); startSession(state.me).finally(() => { state.bootRetrying = false; render(); }); } return; }
  if (d.google !== undefined) { handleGoogle(); return; }
  if (d.forgot !== undefined) { handleForgot(); return; }
  if (d.date) { if (state.dateOpen === d.date) closeDate(); else openDate(d.date, b); return; }
  if (d.preset) { state.preset = d.preset; state.custom = null; applyRange(d.where); return; }
  if (d.jump) { const [jf, jt] = d.jump.split('|'); state.custom = { from: jf, to: jt }; state.preset = 'custom'; applyRange(d.where || 'chart'); return; }
  if (d.applyCustom !== undefined) {
    const pop = b.closest('.pop') as HTMLElement;
    const f = (pop.querySelector('[data-cfrom]') as HTMLInputElement).value;
    const t = (pop.querySelector('[data-cto]') as HTMLInputElement).value;
    if (!f || !t || f > t) { dateError('The start date must be before the end date.'); return; }
    // Clamp to the span the account has data for; a range wholly outside it has nothing to show.
    const span = boundsForView();
    let cf = f, ct = t;
    if (span) {
      if (ct < span.first || cf > span.last) { dateError(`No numbers in those dates. Pick between ${fmtRange(parseISO(span.first), parseISO(span.last))}.`); return; }
      if (cf < span.first) cf = span.first;
      if (ct > span.last) ct = span.last;
    }
    state.custom = { from: cf, to: ct }; state.preset = 'custom'; applyRange(d.where);
    return;
  }
  if (d.close !== undefined) { closeModal(); return; }
  if (d.modal) {
    const [kind, arg] = d.modal.split(':');
    if (kind === 'edit') ensurePeople();
    openModal(kind, arg);
    return;
  }
  if (d.changerole !== undefined) {
    const p = personById(state.modal?.arg);
    if (!p) return;
    const role = (document.getElementById('nrole') as HTMLSelectElement | null)?.value as Role | undefined;
    if (!role) return;
    const keep = (document.getElementById('dcl') as HTMLSelectElement | null)?.value || '';
    const who = p.full_name || p.email;
    const msg = role === 'client' ? (keep ? `Make ${who} a client? They lose staff access and see only ${clientInfo(keep).name}.` : `Make ${who} a client with no clients? They keep their login but see nothing.`)
      : role === 'admin' ? `Make ${who} an admin? They will see only the clients you assign them.`
      : `Make ${who} a super admin? They will see every client and manage admins.`;
    if (!(await ask({ title: 'Change role?', text: msg, yes: 'Change role' }))) return;
    b.disabled = true;
    setRole(p.user_id, role, role === 'client' && keep ? keep : undefined)
      .then(async () => { toast(`Now ${role === 'client' ? 'a client' : role === 'admin' ? 'an admin' : 'a super admin'}`); closeModal(); await ensurePeople(true); })
      .catch((e) => modalError(errMsg(e)))
      .finally(() => { b.disabled = false; });
    return;
  }
  if (d.saveaccess !== undefined) {
    const p = personById(state.modal?.arg);
    if (!p) return;
    const had = new Set(p.client_ids ?? (p.client_id ? [p.client_id] : []));
    const boxes = [...document.querySelectorAll<HTMLInputElement>('input[name=rc]')];
    const add = boxes.filter((x) => x.checked && !had.has(x.value)).map((x) => x.value), drop = boxes.filter((x) => !x.checked && had.has(x.value)).map((x) => x.value);
    if (!add.length && !drop.length) return modalError('Nothing changed.');
    const names = (l: string[]) => l.map((c) => clientInfo(c).name).join(', ');
    if (!(await ask({ title: `Change what ${p.full_name || p.email} can see?`, yes: 'Save access', danger: drop.length > 0, text: [add.length ? `Can now see: ${names(add)}.` : '', drop.length ? `Can no longer see: ${names(drop)}.` : ''].filter(Boolean).join(' ') }))) return;
    b.disabled = true;
    (async () => { if (add.length) await grantClients(p.user_id, add); if (drop.length) await removeClientAccess(p.user_id, drop); })()
      .then(async () => { toast('Access saved'); closeModal(); await ensurePeople(true); })
      .catch((e) => { modalError(errMsg(e)); void ensurePeople(true); })
      .finally(() => { b.disabled = false; });
    return;
  }
  if (d.removeadmin !== undefined) {
    const p = personById(state.modal?.arg);
    if (!p) return;
    if (!(await ask({ title: 'Remove admin access?', yes: 'Remove', danger: true, text: `${p.full_name || p.email} keeps their login and email but will see no clients.` }))) return;
    b.disabled = true;
    setRole(p.user_id, 'client')
      .then(async () => { toast('Admin access removed'); closeModal(); await ensurePeople(true); })
      .catch((e) => modalError(errMsg(e)))
      .finally(() => { b.disabled = false; });
    return;
  }
  if (d.resend !== undefined) {
    const p = personById(state.modal?.arg);
    if (!p || !(await ask({ title: 'Send a new login email?', text: `${p.email} gets the portal link and a new password. Their old password stops working.`, yes: 'Send email' }))) return;
    b.disabled = true;
    b.textContent = 'Sending…';
    resetPassword(p.user_id)
      .then((r) => {
        if (r.email_sent) { toast(`New login email sent to ${p.email}`); return; }
        // The password has changed but the email failed: show it once, or the person is locked out.
        state.modal = { kind: 'creds' };
        state.draft = { creds: { email: r.email || p.email, password: r.password, title: 'The email was not sent', note: `${r.note ? r.note.charAt(0).toUpperCase() + r.note.slice(1) + '. ' : ''}The new password already works, so pass it on yourself.` } };
        scrim.innerHTML = modalHTML();
      })
      .catch((e) => modalError(errMsg(e)))
      .finally(() => { b.disabled = false; b.textContent = 'Resend email'; });
    return;
  }
  if (d.copycred !== undefined) {
    const v = (document.getElementById('credval') as HTMLInputElement | null)?.value || '';
    navigator.clipboard?.writeText(v).then(() => toast('Copied')).catch(() => toast('Select the text and copy it', 'error'));
    return;
  }
  if (d.deletelogin !== undefined) {
    const p = personById(state.modal?.arg);
    if (!p) return;
    if (!(await ask({ title: `Delete the login for ${p.full_name || p.email}?`, yes: 'Delete login', danger: true, text: 'This removes their sign-in, email and profile for good. It cannot be undone, but you can invite them again.' }))) return;
    b.disabled = true;
    deleteLogin(p.user_id)
      .then(async () => { toast(`Login deleted for ${p.full_name || p.email}`); closeModal(); await ensurePeople(true); })
      .catch((e) => modalError(errMsg(e)))
      .finally(() => { b.disabled = false; });
    return;
  }
  if (d.reset !== undefined) {
    if (!state.me?.email) return;
    sendPasswordReset(state.me.email).then(() => toast('Reset link sent to your email.')).catch((err) => toast(errMsg(err), 'error'));
    return;
  }
  if (d.resetlimit) { setAdminLimit(d.resetlimit, null).then(() => ensurePeople(true)).catch((e) => toast(errMsg(e), 'error')); return; }
  if (d.retry !== undefined) { ensureData(true); if (state.view === 'access') ensurePeople(true); return; }
  if (d.collapse !== undefined) {
    state.collapsed = !state.collapsed;
    store.set('tsm.side', state.collapsed ? '1' : '0');
    render('[data-collapse]');
    return;
  }
  if (d.side) { setSide(d.side === 'open'); return; }
  if (d.go) { if (d.go === 'meta' && !isAdmin()) return; if (d.go === 'google') state.gSel = null; navigate(d.go); return; }
  if (d.gopen) { state.gSel = d.gopen; state.more = false; loadGoogle(); render(); toTop(); return; }
  if (d.gback !== undefined) { state.gSel = null; loadGoogle(); render(); toTop(); return; }
  if (d.gretry !== undefined) { state.gAccts = undefined; state.gData = {}; loadGoogle(); render(); return; }
  if (d.toggle === 'meta') { state.metaOpen = !state.metaOpen; render('[data-toggle="meta"]'); return; }
  if (d.toggle === 'proj') {
    if (rail() && isAdmin()) { navigate('meta'); return; }
    state.projOpen = !state.projOpen;
    render('[data-toggle="proj"]');
    return;
  }
  if (d.open) {
    state.menu = null;
    const acc = d.acc || clientAccounts(d.open)[0]?.id || null;
    state.clientId = d.open;
    state.accountId = acc;
    state.view = 'client';
    state.sideOpen = false;
    render();
    toTop();
    afterNavigate();
    return;
  }
  if (d.acct) {
    setAccount(d.acct);
    state.view = 'client';
    state.sideOpen = false;
    document.body.classList.remove('drawer-open', 'no-scroll');
    render();
    afterNavigate();
    return;
  }
  if (d.admkind) { [state.admOpen, state.admKind] = d.admkind.split('|'); state.admQ = ''; render(); return; }
  if ('admonly' in d) { state.admOnly = !state.admOnly; render(); return; }
  if (d.orgall) {
    const [adminId, pf, flag] = d.orgall.split('|');
    const p = (state.people || []).find((x: Person) => x.user_id === adminId);
    const ids: string[] = (state.apiAccts?.organic || []).filter((o: any) => o.platform === pf && !state.orgLost?.has(`${pf}:${o.object_id}`) && !!p?.organic_keys?.includes(`${pf}:${o.object_id}`) !== (flag === '1')).map((o: any) => o.object_id);
    if (!ids.length) { toast(flag === '1' ? 'All are already chosen' : 'Nothing to clear'); return; }
    (b as HTMLButtonElement).disabled = true;
    assignOrganic(adminId, pf, ids, flag === '1')
      .then(() => { toast(flag === '1' ? `${ids.length} accounts chosen` : 'All cleared'); return ensurePeople(true); })
      .catch((e) => { toast(errMsg(e), 'error'); return ensurePeople(true); });
    return;
  }
  if (d.assignall) {
    const [adminId, flag] = d.assignall.split('|');
    const p = (state.people || []).find((x: Person) => x.user_id === adminId);
    const rs = state.roleSettings;
    if (!p || !rs) return;
    const have: string[] = p.assigned_client_ids || [];
    let ids: string[]; let note = '';
    if (flag === '1') {
      const cap = ownCap(p, rs) ?? Infinity;
      const todo = clientList().map((c) => c.id).filter((id) => !have.includes(id));
      const room = Math.max(0, cap - have.length);
      ids = todo.slice(0, room);
      if (!todo.length) { toast('All clients are already ticked'); return; }
      if (!room) { toast(`Limit reached: this admin can have ${cap} clients. Raise the limit first.`, 'error'); return; }
      if (ids.length < todo.length) note = `Stopped at the limit of ${cap} clients.`;
    } else {
      ids = have.slice();
      if (!ids.length) return;
    }
    (b as HTMLButtonElement).disabled = true;
    assignClients(adminId, ids, flag === '1')
      .then(() => { toast(flag === '1' ? `${ids.length} clients ticked. ${note}`.trim() : 'All cleared'); return ensurePeople(true); })
      .catch((e) => { toast(errMsg(e), 'error'); return ensurePeople(true); });
    return;
  }
  if (d.lostone) {
    const ids: string[] = [d.lostone.split('|')[0]];
    const lost = d.lostone.split('|')[1] === '1';
    if (lost && !(await ask({ title: `Mark ${clientInfo(ids[0]).name} as lost?`, yes: 'Mark lost', danger: true, text: 'Their data stops updating. You can mark them active again at any time.' }))) return;
    (b as HTMLButtonElement).disabled = true;
    setClientsLost(ids, lost)
      .then(() => { toast(`${ids.length} ${ids.length === 1 ? 'account' : 'accounts'} marked ${lost ? 'lost' : 'active'}`); render(); })
      .catch((e) => { toast(errMsg(e), 'error'); (b as HTMLButtonElement).disabled = false; });
    return;
  }
  if (d.goalall !== undefined) { state.goal = ''; state.campFilter = 'all'; render('[name=goal][value=""]'); return; }
  if (d.campfilter) { state.campFilter = d.campfilter; render(); return; }
  if (d.metric) { state.metric = d.metric; render(`[data-metric="${d.metric}"]`); return; }
  if (d.filter) {
    state.filter = d.filter;
    document.querySelectorAll('[data-filter]').forEach((x) => x.setAttribute('aria-pressed', String((x as HTMLElement).dataset.filter === d.filter)));
    refreshMetaList();
    return;
  }
  if (d.apifilter || d.apipay || d.apistatus) {
    if (d.apifilter) state.apiFilter = d.apifilter;
    if (d.apipay) state.apiPay = d.apipay;
    if (d.apistatus) state.apiStatus = d.apistatus;
    const back = state.dateOpen; // the dropdown the choice came from; null on the chips of the compare tab
    state.dateOpen = null; document.body.classList.remove('sheet-open');
    render(back ? `[data-date="${back}"]` : undefined); return;
  }
  if (d.socmode) { state.socMode = d.socmode as any; state.socSel = null; state.socShow = 50; loadSocial(); render(); return; }
  // Another card: a pressed day or kind of post stays, a pressed post or "Likes" belongs to the old card only.
  if (d.orgmetric) { if (state.orgMetric !== d.orgmetric) { const { top: _, did: __, ...f } = state.ringFlt.f; state.ringFlt = { ...state.ringFlt, f }; } state.orgMetric = d.orgmetric as Metric; loadSocial(); render(`[data-orgmetric="${d.orgmetric}"]`); return; }
  if (d.ringpick !== undefined) { state.ringPick = state.ringNew = !state.ringPick; render(state.ringPick ? '.rp-tile' : '[data-ringpick]'); return; }
  if (d.ringcmp !== undefined) { state.ringCmp = !state.ringCmp; loadSocial(); render('[data-ringcmp]'); return; }
  if (d.ringclear !== undefined) { state.ringFlt = { key: '', f: {} }; loadSocial(); render('[data-ringpick]'); return; }
  if (d.ringadd || d.ringx || d.ringf) {
    const o = openOrg(), R = rangeInfo(), key = o && orgDayKey(o, R.fromS, R.toS), f = d.ringadd || d.ringx || d.ringf!;
    if (!o) return;
    const now = ringFilters(o, R), drop = () => { state.ringFlt = { key, f: { ...now, [f]: [] } }; };
    if (d.ringf) { const l = now[f] || [], v = d.v!; state.ringFlt = { key, f: { ...now, [f]: l.includes(v) ? l.filter((x) => x !== v) : [...l, v] } }; }
    else {
      const m = ringMetric(o), fields = fieldsFor(o.platform, m, rangePosts(o, R) || [], audOf(o)), s = [...ringSlots(o, m, fields)], at = s.indexOf(f);
      if (at >= 0) { s[at] = null; drop(); } else { const free = s.findIndex((x) => !x || !fields.includes(x)); if (free < 0) return; s[free] = f; }
      state.ringSel[`${o.platform}:${m}`] = s;
    }
    loadSocial(); render(d.ringx || b.closest('.rp-line') ? '[data-ringpick]' : undefined); return;
  }
  if (d.orgfetch !== undefined) {
    state.apiBusy = true; render();
    triggerApiSync('manual', d.orgfetch, 'organic').then((r) => toast(r.message, r.ok ? 'ok' : 'error')).catch(() => toast('Could not start the fetch', 'error')).finally(() => { state.apiBusy = false; render(); });
    return;
  }
  if (d.socopen) { state.socSel = d.socopen; loadSocial(); render(); toTop(); return; }
  if (d.socmore !== undefined) { state.socShow += 50; render('[data-socmore]'); return; }
  if (d.postsmore !== undefined) { const o = state.apiAccts?.organic?.find((x: any) => x.object_id === state.socSel); if (o) { loadAcctPosts(o, true); render(); } return; }
  if (d.socback !== undefined) { state.socSel = null; render(); toTop(); return; }
  if (d.delgroup) {
    const g = listKnownGroups().find((x) => x.id === d.delgroup);
    if (!g || !(await ask({ title: `Delete the group "${g.name}"?`, yes: 'Delete group', danger: true, text: 'Its accounts stay. They just leave the group.' }))) return;
    deleteGroup(g.id)
      .then(async () => { state.accounts = await listAccounts(); state.groupAccts = listGroupAccounts(state.accounts); toast('Group deleted'); closeModal(); render(); })
      .catch((e) => toast(errMsg(e), 'error'));
    return;
  }
  if (d.clikind) { state.cliKind = d.clikind as any; render(); return; }
  if (d.orglost) {
    const [pf, id, flag] = d.orglost.split('|');
    (b as HTMLButtonElement).disabled = true;
    setOrganicLost([{ platform: pf, object_id: id }], flag === '1')
      .then(async () => { state.orgLost = await listOrganicLost(); toast(flag === '1' ? 'Marked lost' : 'Marked active'); render(); })
      .catch((e) => { toast(errMsg(e), 'error'); (b as HTMLButtonElement).disabled = false; });
    return;
  }
  if (d.orgapply) {
    const kind = d.orgapply;
    const cl = clientList().map((c) => ({ id: c.id, name: c.name }));
    const items = (state.apiAccts?.organic || []).filter((o: any) => o.platform === kind && !state.orgLinks?.has(`${kind}:${o.object_id}`))
      .map((o: any) => ({ platform: kind, object_id: o.object_id, client_id: suggestClient(o.name, cl) })).filter((i: any) => i.client_id);
    if (!items.length || !(await ask({ title: `Link ${items.length} ${kind === 'facebook' ? 'Pages' : 'Instagram accounts'}?`, yes: 'Link them', text: 'Each one goes to the client suggested by its name. You can change them afterwards.' }))) return;
    (b as HTMLButtonElement).disabled = true;
    setOrganicLinks(items)
      .then(async () => { state.orgLinks = await listOrganicLinks(); toast(`${items.length} linked`); render(); })
      .catch((e) => { toast(errMsg(e), 'error'); (b as HTMLButtonElement).disabled = false; });
    return;
  }
  if (d.addapi) {
    const row = state.apiAccts?.accounts.find((r: ApiAcct) => r.id === d.addapi);
    if (!row) return;
    (b as HTMLButtonElement).disabled = true;
    addToPortal({ meta_ad_account_id: row.id, name: row.name, currency: row.currency })
      .then(async () => { toast(`${row.name} added as a client`); state.apiAccts = await listApiAccounts(); await reloadLists(); await ensureData(true); render(); })
      .catch((e) => { toast(errMsg(e), 'error'); (b as HTMLButtonElement).disabled = false; });
    return;
  }
  if (d.openapi) {
    const row = state.apiAccts?.accounts.find((r: ApiAcct) => r.id === d.openapi);
    if (!row) return;
    const go = (cid: string) => { state.clientId = cid; state.accountId = row.id; state.view = 'client'; render(); toTop(); afterNavigate(); };
    if (row.client_id && row.portal) { go(row.client_id); return; }
    if (!isSuper()) { toast('This account is not a client yet. Ask a super admin to add it.', 'error'); return; }
    if (!(await ask({ title: `Add ${row.name} as a client?`, yes: 'Add client', text: 'It appears in the client list. Nobody outside TSM sees it until you invite them.' }))) return;
    addToPortal({ meta_ad_account_id: row.id, name: row.name, currency: row.currency })
      .then(async () => { state.apiAccts = await listApiAccounts(); await reloadLists(); const r = state.apiAccts?.accounts.find((x: ApiAcct) => x.id === row.id); if (r?.client_id) go(r.client_id); })
      .catch((e) => toast(errMsg(e), 'error'));
    return;
  }
  if (d.apisync) {
    const range = (document.querySelector('[data-fetchrange]') as HTMLSelectElement | null)?.value || undefined; // read before render() resets the select
    state.apiBusy = true; render();
    triggerApiSync(d.apisync as any, range, apiOnly && state.view === 'apimeta' ? 'ads' : undefined).then((r) => { toast(r.message); }).catch(() => toast('Could not start the API sync'))
      .finally(() => { state.apiBusy = false; state.apiAccts = undefined; navigate(state.view); render(); });
    return;
  }
  if (d.tab) {
    state.accessTab = d.tab;
    if (d.tab === 'admins' && state.roleSettings === undefined) getRoleSettings().then((r) => { state.roleSettings = r; render(); }).catch(() => { state.roleSettings = null; render(); });
    if (d.tab === 'activity' && state.actions === undefined) listAdminActions().then((r) => { state.actions = r; render(); }).catch(() => { state.actions = null; render(); });
    render(`[data-tab="${d.tab}"]`);
    return;
  }
  if (d.switch) {
    state.notif[d.switch] = !state.notif[d.switch];
    store.set('tsm.notif', JSON.stringify(state.notif));
    b.setAttribute('aria-checked', String(!!state.notif[d.switch]));
    return;
  }
  if (d.refresh !== undefined) { doRefresh(); return; }
});

document.addEventListener('submit', (e) => {
  e.preventDefault();
  const f = e.target as HTMLFormElement;
  const form = f.dataset.form;
  if (form === 'login') handleLogin(f);
  else if (form === 'invite') submitInvite(f);
  else if (form === 'setpw') submitSetPw(f);
  else if (form === 'group') submitGroup(f);
});

document.addEventListener('change', async (e) => {
  const t = e.target as HTMLElement;
  if (t.matches('[data-clientgroup]')) {
    const sel = t as HTMLSelectElement;
    const cid = sel.dataset.clientgroup || '';
    let name: string | null = null;
    if (sel.value === '__new') { name = ((await ask({ title: 'New group', yes: 'Create group', input: 'Group name' })) || '').trim(); if (!name) { render(); return; } }
    else if (sel.value) name = listKnownGroups().find((g) => g.id === sel.value)?.name ?? null;
    setClientGroup(cid, name)
      .then(async () => {
        state.accounts = await listAccounts();
        state.groupAccts = listGroupAccounts(state.accounts);
        toast(name ? `Moved to ${name}` : 'Removed from its group');
        render();
      })
      .catch((e) => { toast(errMsg(e)); render(); });
    return;
  }
  if (t.matches('[data-invorg]')) {
    const [pf, cid] = (t as HTMLSelectElement).dataset.invorg!.split('|');
    const id = (t as HTMLSelectElement).value;
    if (!id) return;
    setOrganicLinks([{ platform: pf, object_id: id, client_id: cid }])
      .then(async () => { state.orgLinks = await listOrganicLinks(); toast(`Linked to ${clientInfo(cid).name}`); refreshModal(); })
      .catch((e) => { toast(errMsg(e), 'error'); refreshModal(); });
    return;
  }
  if (t.matches('[data-glink]')) {
    const v = (t as HTMLSelectElement).value;
    setGoogleLink((t as HTMLSelectElement).dataset.glink!, v || null).then(async () => { state.gAccts = await listGoogle(); toast(v ? 'Linked' : 'Link removed'); })
      .catch((e) => toast(errMsg(e), 'error')).finally(() => render());
    return;
  }
  if (t.matches('[data-orglink]')) {
    const [pf, id] = (t as HTMLSelectElement).dataset.orglink!.split('|');
    const v = (t as HTMLSelectElement).value;
    setOrganicLinks([{ platform: pf, object_id: id, client_id: v || null }])
      .then(async () => { state.orgLinks = await listOrganicLinks(); toast(v ? 'Linked' : 'Link removed'); render(); })
      .catch((e) => { toast(errMsg(e), 'error'); render(); });
    return;
  }
  if (t.matches('[data-socrange]')) {
    const v = (t as HTMLInputElement).value;
    if (!v) return;
    if ((t as HTMLInputElement).dataset.socrange === 'from') state.apiFrom = v; else state.apiTo = v;
    if (state.apiFrom <= state.apiTo) { state.orgTotals = {}; loadSocial(); render(); }
    return;
  }
  if (t.matches('[name=goal]')) { const v = (t as HTMLInputElement).value; state.goal = v; state.campFilter = 'all'; render(`[name=goal][value="${v}"]`); return; }
  if (t.matches('[data-acctsel]')) {
    setAccount((t as HTMLSelectElement).value);
    if (state.present) try { sessionStorage.setItem('tsm.present', JSON.stringify([state.clientId, state.accountId])); } catch { /* private mode */ }
    render('[data-acctsel]');
    afterNavigate();
    return;
  }
  if (t.matches('[data-newrole]')) {
    (document.getElementById('keepWrap') as HTMLElement).hidden = (t as HTMLSelectElement).value !== 'client';
    return;
  }
  if (t.matches('[data-maxadmins],[data-adminlimit]')) {
    const inp = t as HTMLInputElement;
    const v = Math.max(0, Math.floor(Number(inp.value)));
    const auto = inp.matches('[data-adminlimit]') && (inp.value === '' || v >= (state.roleSettings?.meta_accounts ?? Infinity));
    if (!Number.isFinite(v) || (inp.value === '' && !auto)) { render(); return; }
    const job = inp.matches('[data-maxadmins]') ? setRoleSettings({ max_admins: v }).then(async () => { state.roleSettings = await getRoleSettings(); })
      : setAdminLimit(inp.dataset.admin || '', auto ? null : v);
    job.then(() => ensurePeople(true)).then(() => toast('Limit saved')).catch((e) => { toast(errMsg(e), 'error'); render(); });
    return;
  }
  if (t.matches('[data-assignorg]')) {
    const box = t as HTMLInputElement;
    const [adminId, pf, id] = (box.dataset.assignorg || '').split('|');
    assignOrganic(adminId, pf, [id], box.checked)
      .then(() => ensurePeople(true))
      .catch((e) => { toast(errMsg(e), 'error'); ensurePeople(true); });
    return;
  }
  if (t.matches('[data-assign]')) {
    const box = t as HTMLInputElement;
    const [adminId, clientId] = (box.dataset.assign || '').split('|');
    assignClient(adminId, clientId, box.checked)
      .then(() => ensurePeople(true))
      .catch((e) => { toast(errMsg(e), 'error'); ensurePeople(true); });
    return;
  }
  if (t.matches('[data-invrole]')) {
    const v = (t as HTMLSelectElement).value;
    (document.getElementById('clientFields') as HTMLElement).hidden = v === 'super_admin';
    (document.getElementById('adminLimit') as HTMLElement).hidden = v !== 'admin';
    (document.getElementById('adminNote') as HTMLElement).hidden = v !== 'super_admin';
    (document.getElementById('grantNote') as HTMLElement).innerHTML = `<b>${esc(grantText((t as HTMLSelectElement).value, state.draft.clientId))}</b>`;
    return;
  }
  if (t.matches('input[name=ic]')) { refreshModal(); return; }
  if (t.matches('[data-defrange]')) {
    const k = (t as HTMLSelectElement).value;
    store.set('tsm.defaultRange', k);
    state.custom = null; state.preset = k; applyRange('top'); toast('Saved');
    return;
  }
});

document.addEventListener('input', (e) => {
  const t = e.target as HTMLInputElement;
  if (t.matches('[data-icsearch]')) {
    const q = t.value.trim().toLowerCase();
    document.querySelectorAll<HTMLElement>('#iclist [data-name]').forEach((l) => { l.hidden = !!q && !(l.dataset.name || '').includes(q); });
    return;
  }
  if (t.matches('[data-loginemail]')) { state.loginEmail = t.value; return; }
  if (t.matches('[data-fetchrange]')) { state.fetchRange = (t as HTMLSelectElement).value; return; }
  if (t.matches('[data-apiq]')) { state.apiQ = t.value; render('[data-apiq]'); return; }
  if (t.matches('[data-socq]')) { state.socQ = t.value; state.socShow = 50; render('[data-socq]'); return; }
  if (t.matches('[data-msearch]')) {
    state.q = t.value;
    refreshMetaList();
    const g = document.querySelector<HTMLInputElement>('[data-gsearch]');
    if (g) g.value = state.q;
    return;
  }
  if (t.matches('[data-admq]')) { state.admQ = (t as HTMLInputElement).value; render('[data-admq]'); return; }
  if (t.matches('[data-gsearch]')) {
    state.q = t.value;
    if (state.view !== (apiOnly ? 'apimeta' : 'meta')) { navigate('meta'); restoreFocus('[data-gsearch]'); }
    else if (apiOnly) { render(); restoreFocus('[data-gsearch]'); }
    else {
      refreshMetaList();
      const m = document.querySelector<HTMLInputElement>('[data-msearch]');
      if (m) m.value = state.q;
    }
  }
});


// A popover closes when the keyboard moves out of it, so it never covers what the person is reading.
document.addEventListener('focusin', (e) => {
  const t = e.target as HTMLElement;
  if (state.dateOpen && !t.closest('.pop,[data-date]')) closeDate(false);
  if (state.menu && !t.closest('.menu-pop,[data-menu]')) { state.menu = null; document.querySelector('.menu-pop')?.remove(); document.querySelector('[data-menu][aria-expanded="true"]')?.setAttribute('aria-expanded', 'false'); }
});
// Printing shows every campaign and every account, in light colours, and names the file after the client.
let printing: { more: boolean; title: string; theme: string; open: number[] } | null = null;
window.addEventListener('beforeprint', () => {
  if (printing || state.screen !== 'app' || !['client', 'social', 'google'].includes(state.view)) return;
  const all = () => [...document.querySelectorAll('main details')] as HTMLDetailsElement[];
  printing = { more: state.more, title: document.title, theme: document.documentElement.dataset.theme || 'light', open: all().flatMap((x, i) => (x.open ? [i] : [])) };
  state.more = true; applyTheme('light'); render();
  all().filter((x) => x.classList.contains('pays-d')).forEach((x) => { x.open = true; });
  const g = state.view === 'google' && isAdmin() ? googleSel() : null;
  const who = g ? (g.client_id ? clientInfo(g.client_id).name : g.name) : isAdmin() && state.view !== 'client' && !state.present ? (state.view === 'google' ? 'All accounts' : 'All pages') : clientInfo(state.clientId).name;
  document.title = `${who} - ${state.view === 'social' ? 'Social' : state.view === 'google' ? 'Google Ads' : 'Meta Ads'} report - ${rangeInfo().label}`;
});
window.addEventListener('afterprint', () => {
  if (!printing) return;
  const was = printing; printing = null;
  state.more = was.more; applyTheme(was.theme); render(); document.title = was.title;
  const all = [...document.querySelectorAll('main details')] as HTMLDetailsElement[];
  was.open.forEach((i) => { if (all[i]) all[i].open = true; });
});
// Someone who left the page open overnight sees the new numbers when they come back to it.
let hiddenAt = 0;
document.addEventListener('visibilitychange', () => {
  if (document.hidden) hiddenAt = Date.now();
  else if (hiddenAt && Date.now() - hiddenAt > 10 * 60_000 && state.screen === 'app' && !state.modal) void reloadNumbers();
});

document.addEventListener('keydown', (e) => {
  const t = e.target as HTMLElement;
  if (e.key === 'Escape') {
    if (state.modal) { closeModal(); return; }
    if (state.dateOpen) { closeDate(); return; }
    if (state.ringPick) { state.ringPick = false; render('[data-ringpick]'); return; }
    if (state.menu) { const k = state.menu; state.menu = null; render(`[data-menu="${k}"]`); return; }
    if (state.sideOpen) setSide(false);
  }
  if (state.dateOpen && (e.key === 'ArrowDown' || e.key === 'ArrowUp') && t.matches('.opt')) {
    e.preventDefault();
    const opts = [...(t.parentElement as HTMLElement).querySelectorAll<HTMLElement>('.opt')];
    const i = opts.indexOf(t);
    opts[(i + (e.key === 'ArrowDown' ? 1 : opts.length - 1)) % opts.length].focus();
  }
});

[mqPhone, mqTablet].forEach((m) => m.addEventListener('change', () => {
  if (printing) return; // paper is narrower than a tablet: that is not a new screen size
  if (!isPhone()) { state.sideOpen = false; document.body.classList.remove('drawer-open', 'no-scroll'); }
  render();
}));

/* ---------- boot ---------- */
const LINK_EXPIRED = 'This link has expired or was already used. Type your email and press "Forgot password?" to get a new one.';
export async function boot() {
  onAuthChange((me: Me | null) => {
    if (!me) { if (state.screen !== 'login') endSession(takeSignOutReason()); return; }
    startSession(me);
  });
  try {
    let left = '';
    try { left = sessionStorage.getItem('tsm.msg') || ''; sessionStorage.removeItem('tsm.msg'); } catch { /* private mode */ }
    const me = await getMeOrSignOut();
    if (me) { await startSession(me); if (linkExpired) toast(LINK_EXPIRED, 'error'); }
    else { state.screen = 'login'; state.authError = linkExpired ? LINK_EXPIRED : left; render(); }
  } catch (e) {
    state.screen = 'login';
    state.authError = errMsg(e);
    render();
  }
}
