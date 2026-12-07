// @ts-nocheck
/* TSM Client Portal: UI layer. Port of design/mockup-v2.html (markup and CSS unchanged).
   Every number comes from ./data. Nothing here is hardcoded sample data. */
import {
  isDemo, getMe, signInWithPassword, signInWithGoogle, signOut, sendPasswordReset, onAuthChange,
  listClients, listAccounts, getDaily, listSyncRuns, triggerRefresh, listPeople, inviteUser, setAccess, revokeUser,
  getSnapshotInfo, type SnapshotInfo, hasDailyData, getDataBounds, resultKind,
} from './data';
import type { Me, AdAccount, Client, DailyRow, SyncRun, Person } from './types';

/* ---------- assets & icons ---------- */
const ASSET = {
  tsmFull: '/assets/tsm-logo-on-dark.png',
  tsmMark: '/assets/tsm-mark-square.png',
  meta: 'https://upload.wikimedia.org/wikipedia/commons/0/05/Meta_Platforms_Inc._logo_%28cropped%29.svg',
  googleAds: 'https://upload.wikimedia.org/wikipedia/commons/c/c7/Google_Ads_logo.svg',
  googleG: 'https://upload.wikimedia.org/wikipedia/commons/c/c1/Google_%22G%22_logo.svg',
  seo: 'https://upload.wikimedia.org/wikipedia/commons/5/5c/Google_Search_Console_Logo_2025.svg',
};
const FE = 'https://cdn.jsdelivr.net/gh/microsoft/fluentui-emoji@1ffb34c752ecf5d402f04cfb4b392c77f57c54bc/assets/';
const I3D_PATHS: Record<string, string> = {
  house: 'House/3D/house_3d.png', folder: 'File%20folder/3D/file_folder_3d.png', people: 'Busts%20in%20silhouette/3D/busts_in_silhouette_3d.png', gear: 'Gear/3D/gear_3d.png',
  lead: 'Bust%20in%20silhouette/3D/bust_in_silhouette_3d.png', call: 'Telephone%20receiver/3D/telephone_receiver_3d.png', message: 'Speech%20balloon/3D/speech_balloon_3d.png',
  cpl: 'Label/3D/label_3d.png', spend: 'Money%20with%20wings/3D/money_with_wings_3d.png', ctr: 'Computer%20mouse/3D/computer_mouse_3d.png', cpc: 'Coin/3D/coin_3d.png', c2l: 'Bullseye/3D/bullseye_3d.png',
  funds: 'Purse/3D/purse_3d.png', done: 'Check%20mark%20button/3D/check_mark_button_3d.png', pending: 'Hourglass%20not%20done/3D/hourglass_not_done_3d.png',
  sync: 'Counterclockwise%20arrows%20button/3D/counterclockwise_arrows_button_3d.png', calendar: 'Spiral%20calendar/3D/spiral_calendar_3d.png',
  chart: 'Chart%20increasing/3D/chart_increasing_3d.png', bars: 'Bar%20chart/3D/bar_chart_3d.png', bell: 'Bell/3D/bell_3d.png', lock: 'Locked/3D/locked_3d.png', key: 'Key/3D/key_3d.png',
  sparkles: 'Sparkles/3D/sparkles_3d.png', calm: 'Herb/3D/herb_3d.png', door: 'Door/3D/door_3d.png', building: 'Office%20building/3D/office_building_3d.png', invite: 'Envelope%20with%20arrow/3D/envelope_with_arrow_3d.png',
};
const I3D: Record<string, string> = Object.fromEntries(Object.entries(I3D_PATHS).map(([k, v]) => [k, FE + v]));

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
// Snapshot mode (no daily rows) offers only the synced 28-day window.
const LIVE_PRESET = '28d';
// Daily mode: the account has rows in meta_daily_insights, so every range is real.
// state.daily / state.bounds are filled by loadDailyFlags() before the picker is drawn.
const dailyMode = (): boolean => {
  if (isDemo()) return false;
  if (state.view === 'client') { const a = currentAccount(); return !!a && !!state.daily[a.id]; }
  return state.accounts.some((a: AdAccount) => state.daily[a.id]);
};
// Data span for the current view: the account's own span on a client page, else the union over daily accounts.
function boundsForView(): { first: string; last: string } | null {
  if (isDemo() || !dailyMode()) return null;
  const ids = state.view === 'client' ? [currentAccount()?.id].filter(Boolean) : state.accounts.filter((a: AdAccount) => state.daily[a.id]).map((a: AdAccount) => a.id);
  const spans = ids.map((id: string) => state.bounds[id]).filter((b: any) => b && b.first && b.last);
  if (!spans.length) return null;
  return { first: spans.map((b: any) => b.first).sort()[0], last: spans.map((b: any) => b.last).sort().pop() };
}
const presetOptions = (): Record<string, { label: string; days?: number }> => {
  if (isDemo()) return Object.fromEntries(Object.entries(PRESETS).filter(([k]) => k !== LIVE_PRESET && k !== 'life'));
  if (dailyMode()) return { ...PRESETS };
  return { [LIVE_PRESET]: PRESETS[LIVE_PRESET] };
};
const VS_WORD: Record<string, string> = { '7d': 'previous 7 days', '14d': 'previous 14 days', '28d': 'previous 28 days', '30d': 'previous 30 days', tm: 'same days last month', lm: 'the month before', life: 'the period before', custom: 'previous period' };
const NOUN: Record<string, { s: string; p: string; P: string; icon: string }> = {
  leads: { s: 'lead', p: 'leads', P: 'Leads', icon: 'lead' },
  calls: { s: 'call', p: 'calls', P: 'Calls', icon: 'call' },
  messages: { s: 'conversation', p: 'conversations', P: 'Conversations', icon: 'message' },
  results: { s: 'result', p: 'results', P: 'Results', icon: 'chart' },
};
const COOLDOWN_MS = 10 * 60 * 1000; // matches the server-side cooldown in trigger-sync
const ROW_TTL_MS = 2 * 60 * 1000;
const DAY_MS = 864e5;
const LOW_FUNDS_DAYS = 5;

/* ---------- helpers ---------- */
const esc = (s: unknown) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]!));
const i3d = (k: string, s = 28, alt = '') => (I3D[k] ? `<img class="i3d" src="${I3D[k]}" width="${s}" height="${s}" alt="${alt}" loading="lazy" decoding="async">` : '');
const ph = (n: string, cls = '') => `<i class="ph ph-${n} ${cls}" aria-hidden="true"></i>`;
const brand = (k: keyof typeof ASSET, crop?: boolean) => `<span class="brand-ic ${crop ? 'crop' : ''}"><img src="${ASSET[k]}" alt="" height="24"></span>`;
const errMsg = (e: unknown) => (e && (e as Error).message) || String(e) || 'Something went wrong.';
const pad = (n: number) => String(n).padStart(2, '0');
const isoOf = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const parseISO = (s: string) => { const [y, m, d] = s.split('-').map(Number); return new Date(y, m - 1, d); };
const addDays = (d: Date, n: number) => { const x = new Date(d); x.setDate(x.getDate() + n); return x; };
// Today's date in IST (the ad accounts' timezone), so ranges match Meta whatever timezone the browser is in.
const IST_OFFSET_MS = 330 * 60_000;
const todayDate = () => { const t = new Date(Date.now() + IST_OFFSET_MS); return new Date(t.getUTCFullYear(), t.getUTCMonth(), t.getUTCDate()); };
const daysBetween = (a: Date, b: Date) => Math.round((b.getTime() - a.getTime()) / DAY_MS);
const sameDay = (a: Date, b: Date) => a.getFullYear() === b.getFullYear() && a.getMonth() === b.getMonth() && a.getDate() === b.getDate();
const fmtD = (d: Date) => d.toLocaleDateString('en-GB', { day: 'numeric', month: 'short' });
// Exact range for labels: "6 Nov – 3 Dec 2026", or "6 Nov 2025 – 3 Jan 2026" across a year end.
const fmtRange = (from: Date, to: Date) => from.getFullYear() === to.getFullYear()
  ? `${fmtD(from)} – ${fmtD(to)} ${to.getFullYear()}`
  : `${fmtD(from)} ${from.getFullYear()} – ${fmtD(to)} ${to.getFullYear()}`;
const fmtDT = (iso?: string | null) => (iso ? new Date(iso).toLocaleString('en-IN', { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' }) : 'not yet');
const money = (n: number | null, cur = 'INR', dec = 0) => (n == null || isNaN(n) ? '—' : new Intl.NumberFormat('en-IN', { style: 'currency', currency: cur || 'INR', minimumFractionDigits: dec, maximumFractionDigits: dec }).format(n));
const inr = (n: number | null, cur = 'INR') => money(n, cur, 0);
const inr2 = (n: number | null, cur = 'INR') => money(n, cur, 2);
const num = (n: number | null) => (n == null || isNaN(n) ? '—' : Math.round(n).toLocaleString('en-IN'));
const pct = (n: number | null) => (n == null || isNaN(n) ? '—' : (n * 100).toFixed(2) + '%');
const compact = (n: number) => (n >= 1e7 ? (n / 1e7).toFixed(2) + ' Cr' : n >= 1e5 ? (n / 1e5).toFixed(2) + ' L' : n >= 1e3 ? (n / 1e3).toFixed(1) + 'K' : String(Math.round(n)));
const initials = (s: string) => String(s || '?').replace(/^Dr\.\s*/, '').split(/\s+/).map((w) => w[0]).slice(0, 2).join('').toUpperCase();
const firstName = (s: string) => String(s || '').trim().split(/\s+/)[0] || 'there';
const shortName = (a: AdAccount) => (a.name.split('· ')[1] || a.name).trim();
const runway = (dl: number) => (dl < 1.5 ? 'about a day' : dl < 14 ? `about ${Math.round(dl)} days` : dl < 60 ? `about ${Math.round(dl / 7)} weeks` : '2 months or more');
const greeting = () => { const h = new Date().getHours(); return h < 12 ? 'Good morning' : h < 17 ? 'Good afternoon' : 'Good evening'; };
const dlt = (a: number | null, b: number | null) => (a != null && b != null && b !== 0 ? (a - b) / b : null);
const isAdmin = () => state.role === 'admin';

/* ---------- state ---------- */
const state: any = {
  screen: 'boot', // boot | login | app
  me: null as Me | null,
  role: 'client' as 'admin' | 'client',
  accounts: [] as AdAccount[],
  clients: [] as Client[],
  people: null as Person[] | null,
  syncRuns: [] as SyncRun[],
  view: 'home',
  clientId: null as string | null,
  accountId: null as string | null,
  preset: '30d',
  custom: null as { from: string; to: string } | null,
  snapshot: null as SnapshotInfo | null, // live only: period of the latest synced snapshot
  daily: {} as Record<string, boolean>, // account id -> has daily campaign rows (live)
  bounds: {} as Record<string, { first: string | null; last: string | null }>, // account id -> first/last data date
  boundsAt: {} as Record<string, number>,
  metric: 'leads',
  q: '',
  filter: 'all',
  projOpen: true,
  dateOpen: null as string | null,
  sideOpen: false,
  collapsed: false,
  refreshing: false,
  cooldownUntil: 0,
  accessTab: 'people',
  modal: null as { kind: string; arg?: string } | null,
  draft: null as any,
  removeArmed: false,
  authError: '',
  authBusy: false,
  loginEmail: '',
  dataError: null as string | null,
  bootError: null as string | null,
  notif: { fail: true, funds: true, weekly: false },
};
const store = {
  get(k: string) { try { return localStorage.getItem(k); } catch (e) { return null; } },
  set(k: string, v: string) { try { localStorage.setItem(k, v); } catch (e) { /* private mode: ignore */ } },
};
state.collapsed = store.get('tsm.side') === '1';
{
  const dp = store.get('tsm.defaultRange');
  if (dp && PRESETS[dp]) state.preset = dp;
  // Live: ensureData() drops to the 28-day snapshot if the account has no daily rows.
  try { const n = JSON.parse(store.get('tsm.notif') || 'null'); if (n) state.notif = { ...state.notif, ...n }; } catch (e) { /* ignore */ }
}

const mqPhone = matchMedia('(max-width:720px)');
const mqTablet = matchMedia('(min-width:721px) and (max-width:1180px)');
const isPhone = () => mqPhone.matches;
const rail = () => !isPhone() && (state.collapsed || mqTablet.matches);

/* ---------- accounts & clients ---------- */
const clientAccounts = (cid: string) => state.accounts.filter((a: AdAccount) => a.client_id === cid);
const currentAccount = (): AdAccount | null =>
  state.accounts.find((a: AdAccount) => a.id === state.accountId) || clientAccounts(state.clientId || '')[0] || state.accounts[0] || null;
const clientInfo = (id: string | null): Client => {
  const c = state.clients.find((x: Client) => x.id === id);
  if (c) return c;
  const a = state.accounts.find((x: AdAccount) => x.client_id === id);
  return { id: id || '', name: a?.client_name || 'Client', industry: a?.industry ?? null, status: 'active' };
};
const clientList = (): Client[] => {
  if (state.clients.length) return state.clients;
  const seen = new Map<string, Client>();
  state.accounts.forEach((a: AdAccount) => { if (!seen.has(a.client_id)) seen.set(a.client_id, clientInfo(a.client_id)); });
  return [...seen.values()];
};
const setAccount = (id: string) => {
  const a = state.accounts.find((x: AdAccount) => x.id === id);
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
  else if (p === 'tm') { from = new Date(t.getFullYear(), t.getMonth(), 1); to = t; }
  else if (p === 'lm') { from = new Date(t.getFullYear(), t.getMonth() - 1, 1); to = new Date(t.getFullYear(), t.getMonth(), 0); }
  else { const n = PRESETS[p]?.days ?? 30; to = addDays(t, -1); from = addDays(to, -(n - 1)); } // ends yesterday, as in Meta Ads Manager
  const days = daysBetween(from, to) + 1;
  let pFrom: Date, pTo: Date;
  if (p === 'tm') {
    pFrom = new Date(t.getFullYear(), t.getMonth() - 1, 1);
    const lastDay = new Date(t.getFullYear(), t.getMonth(), 0).getDate();
    pTo = new Date(t.getFullYear(), t.getMonth() - 1, Math.min(t.getDate(), lastDay));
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
    W: { from: isoOf(addDays(t, -6)), to: isoOf(t) }, // 7-day window used for funds run-rate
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
  if (isAdmin() && (state.view === 'home' || state.view === 'meta')) accs = state.accounts;
  else if (state.view === 'client') { const a = currentAccount(); if (a) accs = [a]; }
  const plan: [string, string, string][] = [];
  accs.forEach((a) => plan.push([a.id, R.fromS, R.toS], [a.id, R.pFromS, R.pToS], [a.id, R.W.from, R.W.to]));
  return plan;
}
async function loadSnapshotNote() {
  if (isDemo()) return;
  const a = currentAccount() || state.accounts[0];
  if (!a) return;
  try { state.snapshot = await getSnapshotInfo(a.id); }
  catch (e) { console.warn('Could not load the data period:', e); state.snapshot = null; }
}
// Which accounts have daily rows, and their first/last dates. Bounds are re-read after 2 minutes.
const BOUNDS_TTL_MS = 2 * 60 * 1000;
async function loadDailyFlags(force = false) {
  if (isDemo() || !state.accounts.length) return;
  await Promise.all(state.accounts.map(async (a: AdAccount) => {
    state.daily[a.id] = await hasDailyData(a.id);
  }));
  const now = Date.now();
  await Promise.all(state.accounts
    .filter((a: AdAccount) => state.daily[a.id] && (force || !state.boundsAt[a.id] || now - state.boundsAt[a.id] > BOUNDS_TTL_MS))
    .map(async (a: AdAccount) => {
      try {
        state.bounds[a.id] = await getDataBounds(a.id);
        state.boundsAt[a.id] = now;
      } catch (e) {
        console.warn('Could not read the data span:', e);
      }
    }));
}
async function ensureData(force = false) {
  try {
    await loadDailyFlags(force);
    // Snapshot accounts only offer the synced 28-day window; drop any other choice.
    if (!isDemo() && !dailyMode() && (state.preset !== LIVE_PRESET || state.custom)) {
      state.preset = LIVE_PRESET;
      state.custom = null;
    }
    const plan = neededLoads();
    if (plan.length) await Promise.all([loadSnapshotNote(), ...plan.map(([a, f, t]) => loadRows(a, f, t, force))]);
    state.dataError = null;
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
// Run-rate from the last 7 calendar days (calc). Null when the account has no balance or no spend.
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
    if (!x) { x = { ...k, results: 0, spend: 0, rows: 0 }; m.set(k.key, x); }
    x.results += Number(r.results) || 0;
    x.spend += Number(r.spend) || 0;
    x.rows++;
  }
  return [...m.values()].sort((a, b) => (Number(b.isOutcome) - Number(a.isOutcome)) || b.results - a.results);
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
const KIND_ICON: Record<string, string> = { lead: 'lead', registration: 'lead', conversation: 'message', call: 'call' };
// Wording for a headline: the one kind when it is the only one, else generic outcome wording.
function nounFor(kinds: any[]) {
  if (kinds.length === 1) {
    const k = kinds[0];
    return { s: k.label.toLowerCase(), p: k.plural, P: cap(k.plural), icon: KIND_ICON[k.key] || 'chart' };
  }
  return { s: 'outcome', p: 'outcomes', P: 'Outcomes', icon: 'chart' };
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
    return `${num(main.results)} ${main.plural}${each} · +${more} other type${more > 1 ? 's' : ''}`;
  }
  return `${num(t.results)} ${nounFor(kinds).p}${t.cpr != null ? ' · ' + inr2(t.cpr, cur) + ' each' : ''}`;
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
// One row per campaign. Its kind is its outcome kind with the most results, else its largest kind,
// so every campaign count is labelled with what Meta counted.
function campaignsOf(rows: DailyRow[] = []) {
  const m = new Map<string, any>();
  for (const r of rows) {
    let x = m.get(r.campaign_id);
    if (!x) { x = { id: r.campaign_id, name: r.campaign_name, spend: 0, clicks: 0, impr: 0, kinds: new Map<string, any>() }; m.set(r.campaign_id, x); }
    x.name = r.campaign_name || x.name;
    const s = Number(r.spend) || 0;
    x.spend += s;
    x.clicks += Number(r.clicks) || 0;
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
      const main: any = kinds.find((k: any) => k.isOutcome) || kinds[0];
      return { id: x.id, name: x.name, spend: x.spend, clicks: x.clicks, impr: x.impr, main, results: main.results, cost: main.results > 0 ? main.spend / main.results : null };
    })
    .sort((a, b) => b.spend - a.spend);
}
const resultLabel = (x: any) => `${x.main.nonAdditive ? '≈ ' : ''}${num(x.results)} ${x.main.plural}`;
const syncedToday = (a: AdAccount) => !!a.last_sync_at && sameDay(new Date(a.last_sync_at), new Date()) && a.last_sync_ok === true;
const syncedAfterNoon = (a: AdAccount) => { if (!a.last_sync_at) return false; const d = new Date(a.last_sync_at); return sameDay(d, new Date()) && d.getHours() >= 12 && a.last_sync_ok === true; };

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
    const todays = state.syncRuns.filter((r: SyncRun) => r.trigger === 'scheduled' && r.started_at && sameDay(new Date(r.started_at), now));
    const pick = (lo: number, hi: number) => todays
      .filter((r: SyncRun) => { const h = new Date(r.started_at).getHours(); return h >= lo && h < hi; })
      .sort((a: SyncRun, b: SyncRun) => (a.started_at < b.started_at ? 1 : -1))[0];
    return [
      slotState({ label: '12:00 AM', run: pick(0, 12), passed: true }),
      slotState({ label: '12:00 PM', run: pick(12, 24), passed: now.getHours() >= 12 }),
    ];
  }
  const accs = clientAccounts(state.clientId || '');
  const all = accs.length > 0 && accs.every(syncedToday);
  const anyFail = accs.some((a) => a.last_sync_ok === false);
  const pmPassed = new Date().getHours() >= 12;
  return [
    { label: '12:00 AM', ic: all ? 'done' : 'sync', txt: all ? 'Done' : anyFail ? 'Missed' : 'Not yet', cls: all ? 'done' : 'missed', badge: all ? 'good' : 'care' },
    pmPassed
      ? { label: '12:00 PM', ic: accs.length && accs.every(syncedAfterNoon) ? 'done' : 'pending', txt: accs.length && accs.every(syncedAfterNoon) ? 'Done' : 'Waiting', cls: '', badge: 'n' }
      : { label: '12:00 PM', ic: 'pending', txt: 'Pending', cls: '', badge: 'n' },
  ];
}

/* ---------- small components ---------- */
function vsLine() { return vsWord(); }
function deltaHTML(d: number | null, mode = 'up') {
  if (d == null) return '';
  const flat = Math.abs(d) < 0.05;
  if (flat) return `<span class="delta"><span class="tone n">About the same</span>as ${vsLine()}</span>`;
  const up = d >= 0;
  const tone = mode === 'neutral' ? 'n' : ((mode === 'up') === up ? 'good' : 'care');
  return `<span class="delta"><span class="tone ${tone}">${ph(up ? 'arrow-up-right' : 'arrow-down-right')} ${Math.abs(d * 100).toFixed(1)}%<span class="sr"> ${up ? 'higher' : 'lower'}</span></span>vs ${vsLine()}</span>`;
}
function kpi({ label, hint, formula, icon, value, delta, mode = 'up', hero }: any) {
  return `<article class="kpi ${hero ? 'hero' : ''}"><div class="kpi-top">${i3d(icon, 40)}<div class="kpi-label"><span>${esc(label)}</span>${hint ? `<small ${formula ? `title="${esc(formula)}"` : ''}>${esc(hint)}</small>` : ''}</div></div>
   <div class="kpi-val ${value === '—' ? 'none' : ''}">${value}</div>${delta === undefined ? '' : deltaHTML(delta, mode)}</article>`;
}
function demoPill() { return isDemo() ? `<span class="sample">${ph('flask')} DEMO DATA</span>` : ''; }
function splash() { return `<div class="login"><div class="login-form"><p class="sub" role="status">Loading…</p></div></div>`; }

// Live data is a fixed snapshot: say which period it covers and when it was synced.
function snapshotNote() {
  const s = state.snapshot as SnapshotInfo | null;
  if (!s || !s.date_start || !s.date_stop) return '';
  return `<p class="note" style="margin:12px 0 0">Data period: ${esc(s.date_start)} – ${esc(s.date_stop)} · synced ${fmtDT(s.synced_at)}</p>`;
}
function datePop(where: string) {
  const open = state.dateOpen === where;
  const R = rangeInfo();
  const s = state.custom?.from || R.fromS;
  const e = state.custom?.to || R.toS;
  const span = boundsForView();
  const canCustom = isDemo() || !!span || dailyMode();
  const minD = span ? span.first : '';
  const maxD = span ? span.last : isoOf(todayDate());
  return `<div class="pop ${open ? 'open' : ''}" role="dialog" aria-label="Date range for the whole dashboard" id="pop-${where}">
   <div class="pop-title">Date range · applies to the whole dashboard</div>
   <div role="radiogroup" aria-label="Preset ranges">${Object.entries(presetOptions()).map(([k, p]) => `<button class="opt" role="radio" aria-checked="${state.preset === k && !state.custom}" data-preset="${k}" data-where="${where}">${p.label}${state.preset === k && !state.custom ? ph('check') : ''}</button>`).join('')}</div>
   ${canCustom ? `<hr><div class="pop-title" style="padding-top:0">Custom range</div><div class="custom"><label>From<input type="date" data-cfrom value="${s}"${minD ? ` min="${minD}"` : ''} max="${maxD}"></label><label>To<input type="date" data-cto value="${e}"${minD ? ` min="${minD}"` : ''} max="${maxD}"></label></div>
   <button class="apply press" data-apply-custom data-where="${where}" type="button">Apply custom range</button>` : ''}
   ${span ? `<p class="note" style="margin:10px 4px 4px">Data available ${esc(span.first)} – ${esc(span.last)}</p>` : snapshotNote()}</div>`;
}

/* ---------- sidebar ---------- */
function syncCard() {
  const slots = todaySlots();
  let summary = '';
  if (isAdmin()) {
    const ok = state.accounts.filter(syncedToday).length;
    summary = `<p>${ok} of ${state.accounts.length} accounts updated today</p>`;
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
  const top = `<div class="side-top"><img class="logo-full" src="${ASSET.tsmFull}" alt="tsm."><img class="logo-mark" src="${ASSET.tsmMark}" alt="tsm.">
    <button class="collapse-btn press" data-collapse aria-label="${state.collapsed ? 'Expand' : 'Collapse'} sidebar" title="${state.collapsed ? 'Expand' : 'Collapse'} sidebar">${ph(state.collapsed ? 'caret-double-right' : 'caret-double-left')}</button>
    <button class="side-close press" data-side="close" aria-label="Close menu">${ph('x')}</button></div>`;
  const attrs = `id="side" class="side ${state.sideOpen ? 'open' : ''}" aria-label="Sidebar" ${phone && !state.sideOpen ? 'inert' : ''}`;
  if (isAdmin()) {
    const projOpen = state.projOpen || r;
    return `<aside ${attrs}>${top}
    <nav class="nav" aria-label="Main">
      <button class="nav-item press ${state.view === 'home' ? 'active' : ''}" data-go="home" title="Home">${i3d('house', 24)}<span class="lbl">Home</span></button>
      <button class="nav-item press" data-toggle="proj" aria-expanded="${projOpen}" aria-controls="subnav-proj" title="Projects">${i3d('folder', 24)}<span class="lbl">Projects</span>${ph('caret-down', 'caret')}</button>
      <div class="subnav" id="subnav-proj" ${projOpen ? '' : 'hidden'}>
        <button class="nav-item press ${['meta', 'client'].includes(state.view) ? 'active' : ''}" data-go="meta" title="Meta Ads">${brand('meta')}<span class="lbl">Meta Ads</span><span class="count">${clientList().length}</span></button>
        <button class="nav-item" aria-disabled="true" title="Google Ads (coming soon)">${brand('googleAds')}<span class="lbl">Google Ads</span><span class="soon">Soon</span></button>
        <button class="nav-item" aria-disabled="true" title="SEO (coming soon)">${brand('seo', true)}<span class="lbl">SEO</span><span class="soon">Soon</span></button>
      </div>
      <div class="nav-label">Admin</div><div class="nav-sep"></div>
      <button class="nav-item press ${state.view === 'access' ? 'active' : ''}" data-go="access" title="Clients & access">${i3d('people', 24)}<span class="lbl">Clients &amp; access</span></button>
      <button class="nav-item press ${state.view === 'settings' ? 'active' : ''}" data-go="settings" title="Settings">${i3d('gear', 24)}<span class="lbl">Settings</span></button>
      <button class="nav-item press" data-signout title="Sign out">${i3d('door', 24)}<span class="lbl">Sign out</span></button>
    </nav>${syncCard()}</aside>`;
  }
  const accs = clientAccounts(state.clientId || '');
  return `<aside ${attrs}>${top}
    <nav class="nav" aria-label="Main">
      <button class="nav-item press ${state.view === 'client' ? 'active' : ''}" data-go="client" title="Dashboard">${i3d('chart', 24)}<span class="lbl">Dashboard</span></button>
      ${accs.length > 1 ? `<div class="nav-label">Your ad accounts</div><div class="nav-sep"></div>
      ${accs.map((a) => `<button class="nav-item press" data-acct="${esc(a.id)}" title="${esc(a.name)}" aria-current="${a.id === currentAccount()?.id && state.view === 'client'}">${brand('meta')}<span class="lbl">${esc(shortName(a))}</span></button>`).join('')}` : ''}
      <div class="nav-label">Account</div><div class="nav-sep"></div>
      <button class="nav-item press ${state.view === 'settings' ? 'active' : ''}" data-go="settings" title="Settings">${i3d('gear', 24)}<span class="lbl">Settings</span></button>
      <button class="nav-item press" data-signout title="Sign out">${i3d('door', 24)}<span class="lbl">Sign out</span></button>
    </nav>${syncCard()}</aside>`;
}
function topbar() {
  const showDate = ['home', 'meta', 'client'].includes(state.view);
  const R = rangeInfo();
  const me = state.me || { full_name: '', email: '' };
  const who = isAdmin() ? (me.full_name || 'Admin') : (me.full_name || me.email);
  const sub = isAdmin() ? 'Admin · TSM' : clientInfo(state.clientId).name;
  return `<header class="topbar">
    <button class="tb-btn tb-icon menu-btn press" data-side="open" aria-label="Open menu" aria-expanded="${state.sideOpen}" aria-controls="side">${ph('list')}</button>
    <img class="mob-logo" src="${ASSET.tsmFull}" alt="tsm.">
    ${isAdmin() ? `<label class="tb-search">${ph('magnifying-glass')}<input placeholder="Search clients or ad accounts…" data-gsearch value="${esc(state.q)}" aria-label="Search clients"><kbd>/</kbd></label>` : ''}
    <div class="spacer"></div>
    ${showDate ? `<div class="pop-anchor"><button class="tb-btn press" data-date="top" aria-haspopup="dialog" aria-expanded="${state.dateOpen === 'top'}" aria-controls="pop-top" aria-label="Date range: ${R.label}">${ph('calendar-blank')}<span class="lbl">${R.label}</span>${ph('caret-down')}</button>${datePop('top')}</div>` : ''}
    <div class="user"><span class="avatar" aria-hidden="true">${esc(initials(who))}</span><div><b>${esc(who)}</b><span>${esc(sub)}</span></div></div>
  </header>`;
}
function notice(msg: string) {
  return `<p class="notice" role="alert">${ph('warning')} <span>${esc(msg)}</span><button class="btn btn-ghost btn-sm press" data-retry>Retry</button></p>`;
}
function loadingCard(title = 'Loading numbers…') {
  return `<section class="card"><p class="empty-note" role="status">${esc(title)}</p></section>`;
}
function emptyAccounts() {
  return `<div class="view"><div class="head"><div><h1>No ad accounts yet</h1><p class="sub">Your TSM account manager grants access to ad accounts. Nothing is shown until they do.</p></div></div></div>`;
}

/* ---------- views ---------- */
function refreshButton(label = 'Refresh all') {
  const left = Math.max(0, state.cooldownUntil - Date.now());
  const busy = state.refreshing || left > 0;
  const mins = Math.ceil(left / 60000);
  const inner = state.refreshing
    ? `<span class="spin">${ph('arrows-clockwise')}</span> Fetching…`
    : left > 0 ? `${ph('clock-counter-clockwise')} Available in ${mins} min` : `${ph('arrows-clockwise')} ${label}`;
  return `<button class="btn btn-dark press" data-refresh ${busy ? 'disabled' : ''}>${inner}</button>`;
}

function viewHome() {
  const accs = state.accounts;
  if (!accs.length) return emptyAccounts();
  const R = rangeInfo();
  const ready = accs.every((a) => { const d = dataFor(a.id); return d.cur && d.prev && d.week; });
  const head = (statusHTML: string) => `<div class="head"><div><h1>${greeting()}, ${esc(firstName(state.me?.full_name))}</h1>
    <div class="status-line">${i3d(ready ? 'calm' : 'pending', 28)}<span>${statusHTML}</span></div></div>
    <div class="head-actions">${refreshButton('Refresh all')}</div></div>`;
  if (!ready) {
    return `<div class="view">${demoPill()}${head('Loading the latest numbers…')}${state.dataError ? notice(state.dataError) : loadingCard()}</div>`;
  }
  const rows = accs.map((a) => {
    const d = dataFor(a.id);
    return { a, t: agg(d.cur), p: agg(d.prev), dl: daysLeft(a, d.week), H: headlineOf(d.cur || []) };
  });
  const sum = (k: string, f: (r: any) => boolean = () => true) => rows.filter(f).reduce((s, r) => s + (r.t[k] || 0), 0);
  const psum = (k: string, f: (r: any) => boolean = () => true) => rows.filter(f).reduce((s, r) => s + (r.p[k] || 0), 0);
  const sp = sum('spend'), rs = sum('results'), psp = psum('spend'), prs = psum('results');
  const merged = mergeKinds(rows.map((r) => r.H.kinds));
  const N = nounFor(merged);
  const mixed = new Set(accs.map((a) => a.currency)).size > 1;
  const cur = accs[0].currency || 'INR';
  const look: any[] = [];
  rows.forEach((r) => {
    if (r.a.balance != null && r.dl != null && r.dl < LOW_FUNDS_DAYS) {
      look.push({ ic: 'funds', t: `${r.a.client_name} — funds running low`, s: `${shortName(r.a)} · ${inr(r.a.balance, r.a.currency)} left, lasts ${runway(r.dl)}`, id: r.a.client_id, acc: r.a.id, b: 'Top-up' });
    }
  });
  const failedClients = [...new Set(accs.filter((a) => a.last_sync_ok === false).map((a) => a.client_id))];
  failedClients.forEach((cid) => {
    const failing = clientAccounts(cid).filter((a) => a.last_sync_ok === false);
    look.push({ ic: 'sync', t: `${clientInfo(cid).name} — couldn't update`, s: `The latest sync couldn't read ${failing.map(shortName).join(', ')}. Figures may be out of date.`, id: cid, acc: failing[0]?.id, b: 'Sync' });
  });
  const top = [...rows].sort((a, b) => b.t.spend - a.t.spend).slice(0, 5);
  const statusTxt = look.length
    ? `<b>${look.length} ${look.length === 1 ? 'thing needs' : 'things need'} a look.</b> Everything else is running across ${accs.length} ad accounts.`
    : `<b>Everything is running normally</b> across ${accs.length} ad accounts.`;
  const slots = todaySlots();
  const updatedToday = accs.filter(syncedToday).length;
  return `<div class="view">
  ${demoPill()}
  ${head(statusTxt)}
  ${state.dataError ? notice(state.dataError) : ''}
  ${mixed ? `<p class="note" style="margin:0">Totals combine accounts in different currencies. Check each account for its own figures.</p>` : ''}
  <section class="kpis" aria-label="Totals across all clients">
    ${kpi({ hero: 1, label: 'Total ' + N.p, hint: merged.map((k: any) => `${num(k.results)} ${k.plural}`).join(' · ') || 'No outcome results yet', icon: 'chart', value: merged.length ? num(rs) : '—', delta: dlt(rs, prs) })}
    ${kpi({ label: 'Total spend', hint: 'All Meta ad accounts', icon: 'spend', value: inr(sp, cur), delta: dlt(sp, psp), mode: 'neutral' })}
    <article class="kpi"><div class="kpi-top">${i3d('cpl', 40)}<div class="kpi-label"><span>${merged.length === 1 ? 'Cost per ' + N.s : 'Cost per result'}</span><small>By type, so different results aren't mixed</small></div></div>
      <div class="mix">${merged.map((k: any) => `<div class="mix-row"><b>${inr2(k.results > 0 ? k.spend / k.results : null, cur)}</b><span>per ${esc(k.label.toLowerCase())}</span></div>`).join('') || '<span class="muted">—</span>'}</div></article>
  </section>

  <section class="grid-main">
    <div class="card"><div class="card-h"><div class="ttl">${i3d(look.length ? 'bell' : 'done', 32)}<div><h2>Needs a look</h2><p>${look.length ? 'Only what needs action. Everything else is fine.' : 'All clear.'}</p></div></div></div>
      <div class="look">${look.length ? look.map((x) => `<button class="look-item press" data-open="${esc(x.id)}" data-acc="${esc(x.acc)}">${i3d(x.ic, 32)}<div class="t"><b>${esc(x.t)}</b><span>${esc(x.s)}</span></div><span class="badge care">${x.b}</span>${ph('caret-right', 'go')}</button>`).join('')
        : `<div class="calm-empty">${i3d('done', 28)} Nothing needs attention right now.</div>`}</div>
      <details class="how"><summary class="press">${ph('info')} How is this list decided?</summary><ul>
        <li><b>Funds running low</b>: prepaid balance covers less than 5 days at the last 7 days' average spend (calc).</li>
        <li><b>Couldn't update</b>: the latest scheduled or manual sync failed for that ad account.</li>
        <li>Items clear on their own once the next sync succeeds or funds are topped up.</li></ul></details>
    </div>
    <div class="stack">
      <div class="card"><div class="card-h"><div class="ttl">${i3d('calendar', 32)}<div><h2>Today's syncs</h2><p>Scheduled agent runs, IST</p></div></div></div>
        <div class="sync-today">
          ${slots.map((s) => `<div class="st-row">${i3d(s.ic === 'done' ? 'done' : s.ic === 'sync' ? 'sync' : 'pending', 28)}<div class="t"><b>${s.label}</b><span>${updatedToday} of ${accs.length} ad accounts updated today</span></div><span class="badge ${s.badge}">${s.txt}</span></div>`).join('')}
        </div></div>
      <div class="card"><div class="card-h"><div class="ttl">${i3d('bars', 32)}<div><h2>Top spenders</h2><p>${esc(R.label)}</p></div></div><button class="link press" data-go="meta">All clients ${ph('caret-right')}</button></div>
        <div class="rows">${top.length ? top.map((r) => `<button class="r row-link press" data-open="${esc(r.a.client_id)}" data-acc="${esc(r.a.id)}"><div class="t"><b>${esc(r.a.name)}</b><span>${esc(headlineLine(r.t, r.H, r.a.currency))}</span></div><b class="num" style="font-weight:500">${inr(r.t.spend, r.a.currency)}</b></button>`).join('') : '<p class="muted">No spend in this range.</p>'}</div></div>
      <div class="card"><div class="card-h"><div class="ttl">${i3d('sync', 32)}<div><h2>Sync log</h2><p>Latest runs, newest first</p></div></div></div>
        <div class="rows">${state.syncRuns.slice(0, 6).map((r: SyncRun) => `<div class="r"><div class="t"><b>${fmtDT(r.started_at)} · ${r.trigger === 'manual' ? 'Manual' : 'Scheduled'}</b><span>${esc(r.requested_by_email || 'Scheduled run')}${r.note ? ' · ' + esc(r.note) : ''}</span></div><span class="badge ${r.status === 'ok' ? 'good' : r.status === 'failed' ? 'care' : 'n'}">${r.status === 'ok' ? 'Done' : r.status === 'failed' ? 'Failed' : 'Running'}</span></div>`).join('') || '<p class="muted">No runs recorded yet.</p>'}</div></div>
    </div>
  </section></div>`;
}

function clientRows() {
  return clientList().map((c) => {
    const accs = clientAccounts(c.id);
    const per = accs.map((a) => { const d = dataFor(a.id); return { a, t: agg(d.cur || []), dl: daysLeft(a, d.week), ready: !!(d.cur && d.week) }; });
    const t = agg(per.flatMap((x) => dataFor(x.a.id).cur || []));
    const low = per.filter((x) => x.dl != null && x.dl < LOW_FUNDS_DAYS);
    const bal = accs.some((a) => a.balance != null) ? accs.reduce((s, a) => s + (a.balance || 0), 0) : null;
    const types = [...new Set(accs.map((a) => a.result_type))];
    const res = mergeKinds(per.map((x) => headlineOf(dataFor(x.a.id).cur || []).kinds)).map((k: any) => ({ n: k.results, cpr: k.results > 0 ? k.spend / k.results : null, s: k.label.toLowerCase(), p: k.plural }));
    const failed = accs.some((a) => a.last_sync_ok === false);
    const latest = accs.map((a) => a.last_sync_at).filter(Boolean).sort().pop() || null;
    return { c, accs, t, low, bal, types, res, failed, latest, ready: per.every((x) => x.ready) };
  });
}
function metaList() {
  const q = state.q.trim().toLowerCase();
  let list = clientRows();
  if (q) list = list.filter((r) => r.c.name.toLowerCase().includes(q) || (r.c.industry || '').toLowerCase().includes(q) || r.accs.some((a) => a.id.toLowerCase().includes(q) || a.name.toLowerCase().includes(q)));
  if (state.filter === 'low') list = list.filter((r) => r.low.length);
  if (state.filter === 'failed') list = list.filter((r) => r.failed);
  const resCell = (r: any) => r.res.map((x: any) => `${num(x.n)} ${x.p}`).join('<br>') || '—';
  const cplCell = (r: any) => r.res.map((x: any) => `${inr2(x.cpr)} / ${x.s}`).join('<br>') || '—';
  const fundsCell = (r: any) => r.bal == null ? '<span class="muted">Postpaid</span>'
    : r.low.length ? `${inr(r.bal)} <span class="badge care" title="${esc(r.low.map((x: any) => `${x.a.name}: ${inr(x.a.balance)}`).join(', '))}">${r.low.length === r.accs.length ? 'Low' : `${r.low.length} of ${r.accs.length} low`}</span>`
    : inr(r.bal);
  const syncCell = (r: any) => r.failed ? `<span class="badge care">${ph('clock-counter-clockwise')} Couldn't update</span>` : `<span class="muted">${fmtDT(r.latest)}</span>`;
  const empty = `<div class="empty">No clients match “${esc(state.q)}”.</div>`;
  const loading = !list.every((r) => r.ready) ? '<p class="note" style="margin:0 0 12px">Loading numbers…</p>' : '';
  return `${loading}<div class="tbl-wrap desk-only"><table><thead><tr><th>Client</th><th>Ad accounts</th><th>Spend</th><th>Results</th><th>Cost per result</th><th>Funds</th><th>Last update</th><th><span class="sr">Open</span></th></tr></thead>
    <tbody>${list.length ? list.map((r) => `<tr class="row-link" data-open="${esc(r.c.id)}"><td><div class="client-cell"><span class="mono-av" aria-hidden="true">${esc(initials(r.c.name))}</span><div><button class="row-main" data-open="${esc(r.c.id)}" aria-label="Open ${esc(r.c.name)} dashboard"><b>${esc(r.c.name)}</b></button><span>${esc(r.c.industry || '—')} · ${r.types.map((t: string) => NOUN[t]?.P || t).join(' · ')}</span></div></div></td>
      <td>${r.accs.length}</td><td>${inr(r.t.spend)}</td><td>${resCell(r)}</td><td>${cplCell(r)}</td><td>${fundsCell(r)}</td><td>${syncCell(r)}</td><td class="muted">${ph('caret-right')}</td></tr>`).join('')
      : `<tr><td colspan="8">${empty}</td></tr>`}</tbody></table></div>
    <div class="mcards">${list.length ? list.map((r) => `<button class="mcard row-link press" data-open="${esc(r.c.id)}"><div class="mh"><div class="client-cell"><span class="mono-av" aria-hidden="true">${esc(initials(r.c.name))}</span><div><b>${esc(r.c.name)}</b><span>${esc(r.c.industry || '—')} · ${r.accs.length} account${r.accs.length > 1 ? 's' : ''}</span></div></div>${ph('caret-right')}</div>
      <div class="mgrid"><div><span>Spend</span><b>${inr(r.t.spend)}</b></div><div><span>Results</span><b>${resCell(r)}</b></div><div><span>Cost per result</span><b>${cplCell(r)}</b></div><div><span>Funds</span><b>${r.bal == null ? 'Postpaid' : inr(r.bal)}</b></div></div>
      ${r.low.length || r.failed ? `<div class="mrow">${r.low.length ? '<span class="badge care">Low funds</span>' : ''}${r.failed ? '<span class="badge care">Couldn\'t update</span>' : ''}</div>` : ''}</button>`).join('') : empty}</div>`;
}
function viewMeta() {
  const R = rangeInfo();
  const accs = state.accounts;
  const list = clientList();
  return `<div class="view">
  ${demoPill()}
  <div class="head"><div><div class="crumbs"><button class="press" data-go="home">Home</button>${ph('caret-right')}<span>Projects</span>${ph('caret-right')}<span>Meta Ads</span></div>
    <h1 style="display:flex;align-items:center;gap:12px"><img src="${ASSET.meta}" alt="" height="28"> Meta Ads clients</h1><p class="sub">${list.length} active clients · ${accs.length} ad accounts · ${esc(R.label)}</p></div>
    <div class="head-actions">${refreshButton('Refresh all')}</div></div>
  <div class="searchbar"><label class="big-search">${ph('magnifying-glass')}<input data-msearch placeholder="Search client, industry or ad account ID" value="${esc(state.q)}" aria-label="Search Meta clients"></label>
    <div class="chips" role="group" aria-label="Filter">${[['all', 'All'], ['low', 'Low funds'], ['failed', 'Couldn\'t update']].map(([k, l]) => `<button class="press" data-filter="${k}" aria-pressed="${state.filter === k}">${l}</button>`).join('')}</div></div>
  <section class="card" id="metaResults" aria-live="polite">${metaList()}</section></div>`;
}

function viewClient() {
  const a = currentAccount();
  if (!a) return emptyAccounts();
  const c = clientInfo(a.client_id);
  const R = rangeInfo();
  const d = dataFor(a.id);
  const n = nounFor(headlineOf(d.cur || []).kinds);
  const cur = a.currency || 'INR';
  const multi = clientAccounts(a.client_id).length > 1;
  const admin = isAdmin();
  const head = (statusHTML: string, iconKey: string) => `<div class="head"><div>
    ${admin ? `<div class="crumbs"><button class="press" data-go="meta">Projects</button>${ph('caret-right')}<button class="press" data-go="meta">Meta Ads</button>${ph('caret-right')}<span>${esc(c.name)}</span></div>` : ''}
    <h1>${admin ? esc(c.name) : `Hi ${esc(firstName(state.me?.full_name))}`}</h1>
    <p class="sub">${esc(a.name)} · ${esc(a.result_type)} campaigns · ${esc(R.label)}</p>
    <div class="status-line">${i3d(iconKey, 28)}<span>${statusHTML}</span></div></div>
  <div class="head-actions">
    ${multi ? `<label class="acct-select"><span class="sr">Ad account</span><select data-acctsel>${clientAccounts(a.client_id).map((x) => `<option value="${esc(x.id)}" ${x.id === a.id ? 'selected' : ''}>${esc(shortName(x))} account</option>`).join('')}</select>${ph('caret-down')}</label>` : ''}
    ${admin ? refreshButton('Refresh now') : ''}
  </div></div>`;
  if (!d.cur || !d.prev || !d.week) {
    return `<div class="view">${demoPill()}${head('Loading the latest numbers…', 'calm')}${state.dataError ? notice(state.dataError) : loadingCard()}</div>`;
  }
  const empty = d.cur.length === 0;
  const t = agg(d.cur), pv = agg(d.prev);
  const V = (f: () => string) => (empty || !t.heads ? '—' : f());
  const data = dayAgg(d.cur);
  const trendData = state.metric === 'cpl' ? data.filter((x: any) => x.cpr != null) : data;
  const camps = campaignsOf(d.cur);
  const kindRows = kindsOf(d.cur);
  const outcomeKinds = kindRows.some((k: any) => k.isOutcome);
  const typeRowsHTML = kindRows.map((k: any) => {
    const inTotal = k.isOutcome || (!outcomeKinds && k.key === 'result');
    return `<tr><td>${esc(cap(k.plural))}${inTotal ? '' : ' <span class="badge n">Not in total</span>'}</td><td>${k.nonAdditive ? '≈ ' : ''}${num(k.results)}</td><td>${inr(k.spend, cur)}</td><td>${k.results > 0 ? inr2(k.spend / k.results, cur) : '—'}</td></tr>`;
  }).join('');
  const typeCard = `<div class="card"><div class="card-h"><div class="ttl">${i3d('chart', 32)}<div><h2>Results by type</h2><p>Each Meta result type, counted on its own</p></div></div></div>
      ${kindRows.length ? `<div class="tbl-wrap"><table><thead><tr><th>Type</th><th>Results</th><th>Spend</th><th>Cost each</th></tr></thead><tbody>${typeRowsHTML}</tbody></table></div>
      ${kindRows.some((k: any) => k.nonAdditive) ? '<p class="note" style="margin:12px 0 0">Reach counts unique people; adding days over-counts, Ads Manager shows a lower total.</p>' : ''}` : '<p class="empty-note">No results in this range.</p>'}</div>`;
  const dl = daysLeft(a, d.week);
  const avg = agg(d.week).spend / 7;
  const low = dl != null && dl < LOW_FUNDS_DAYS;
  const failed = a.last_sync_ok === false;
  const status = failed
    ? `<b>Showing the last figures we have.</b> The latest update didn't come through. Figures may be out of date.`
    : low ? `<b>Your ads are running.</b> A top-up in the next couple of days keeps them going without a break.`
    : a.last_sync_at ? `<b>Your ads are running normally.</b> Last updated ${fmtDT(a.last_sync_at)}.`
    : `<b>No sync recorded yet</b> for this account.`;
  const per1000 = t.ctr != null ? Math.round(t.ctr * 1000) : null;
  const per100 = t.c2r != null ? Math.round(t.c2r * 100) : null;
  const fundsBlock = a.balance == null
    ? `<div class="funds-val postpaid">Postpaid — no balance</div><p class="funds-line">Postpaid accounts are billed later, so there is no balance to track.</p>`
    : `<div class="funds-val">${inr(a.balance, cur)}</div>
       <p class="funds-line">${dl == null ? 'Not enough spend in the last 7 days to estimate how long this lasts.' : `Lasts <b>${runway(dl)}</b> at your recent spend.`} ${dl == null ? '' : '<span class="calc">calc</span>'}</p>
       <p class="note" style="margin:4px 0 0">Based on ${inr2(avg, cur)} a day, the average over the last 7 days.</p>`;
  return `<div class="view">
  ${demoPill()}
  ${head(status, failed ? 'sync' : low ? 'funds' : 'calm')}
  ${state.dataError ? notice(state.dataError) : ''}
  <p class="note" style="margin:0 0 12px">Figures for <b style="font-weight:500">${esc(R.label)}</b>, summed from the campaign rows in that range. CTR = clicks ÷ impressions · cost per ${n.s} = spend ÷ ${n.p} · cost per click = spend ÷ clicks.</p>
  <section class="kpis" aria-label="Key metrics">
    ${kpi({ hero: 1, label: 'Total ' + n.p, hint: !t.heads ? 'No outcome results in this range' : n.s === 'outcome' ? 'Outcome types added together, see Results by type' : `Meta ${n.p} in this range`, icon: n.icon, value: V(() => num(t.results)), delta: empty || !t.heads ? undefined : dlt(t.results, pv.results) })}
    ${kpi({ label: 'Cost per ' + n.s, hint: `What you paid, on average, for each ${n.s}`, formula: 'Spend ÷ ' + n.P, icon: 'cpl', value: V(() => inr2(t.cpr, cur)), delta: empty || !t.heads ? undefined : dlt(t.cpr, pv.cpr), mode: 'down' })}
    ${kpi({ label: 'Amount spent', hint: `Total ad spend, ${R.label}`, icon: 'spend', value: V(() => inr(t.spend, cur)), delta: empty ? undefined : dlt(t.spend, pv.spend), mode: 'neutral' })}
    ${kpi({ label: 'Click-through rate', hint: per1000 != null ? `About ${per1000} in every 1,000 people who saw your ad clicked it` : 'No impressions in this range', formula: 'Clicks ÷ impressions', icon: 'ctr', value: V(() => pct(t.ctr)), delta: empty ? undefined : dlt(t.ctr, pv.ctr) })}
    ${kpi({ label: 'Cost per click', hint: 'What you paid, on average, for each click', formula: 'Spend ÷ clicks', icon: 'cpc', value: V(() => inr2(t.cpc, cur)), delta: empty ? undefined : dlt(t.cpc, pv.cpc), mode: 'down' })}
    ${kpi({ label: 'Click to ' + n.s, hint: per100 != null ? `${per100 || 'Under 1'} in every 100 clicks became a ${n.s}` : 'No clicks in this range', formula: n.P + ' ÷ clicks', icon: 'c2l', value: V(() => pct(t.c2r)), delta: empty ? undefined : dlt(t.c2r, pv.c2r) })}
  </section>

  ${empty ? emptyRangeCard(a.id) : ''}

  <section class="grid-main">
    <div class="card"><div class="card-h"><div class="ttl">${i3d('chart', 32)}<div><h2>Performance trend</h2><p>Daily · ${R.label}</p></div></div>
      <div class="card-tools"><div class="seg" role="group" aria-label="Metric">${[['leads', n.P], ['spend', 'Spend'], ['cpl', 'Cost / ' + n.s]].map(([k, l]) => `<button class="press" data-metric="${k}" aria-pressed="${state.metric === k}">${l}</button>`).join('')}</div>
        <div class="pop-anchor"><button class="icon-btn press" data-date="chart" aria-haspopup="dialog" aria-expanded="${state.dateOpen === 'chart'}" aria-controls="pop-chart" aria-label="Change date range" title="Change date range">${ph('calendar-blank')}</button>${datePop('chart')}</div></div></div>
      ${empty ? '' : !isDemo() && !dailyMode() && data.length <= 1 ? '<p class="empty-note">Trend appears once daily data is synced</p>' : trendData.length ? `<div class="trend">${trendSVG(trendData, cur, n)}<div class="tip" aria-hidden="true"></div></div>` : '<p class="empty-note">No results on these days yet, so there is no cost per result to chart.</p>'}</div>
    <div class="stack">
      <div class="card"><div class="card-h" style="margin-bottom:8px"><div class="ttl">${i3d('funds', 32)}<div><h2>Available funds</h2><p>Meta ad account balance</p></div></div></div>
        ${fundsBlock}
      </div>
      <div class="card"><div class="card-h"><div class="ttl">${i3d('bars', 32)}<div><h2>Spend by campaign</h2><p>Share of ${inr(t.spend, cur)}</p></div></div></div>
        ${camps.length && t.spend > 0 ? `<div class="split">${camps.map((x: any) => { const sh = (x.spend / t.spend) * 100; return `<div class="split-row"><div class="top"><span class="nm" title="${esc(x.name)}">${esc(x.name)}</span><span class="vl"><b>${Math.round(sh)}%</b> · ${inr(x.spend, cur)}</span></div><div class="track" role="img" aria-label="${Math.round(sh)} percent of spend"><i style="width:${sh}%"></i></div></div>`; }).join('')}</div>` : '<p class="muted">No spend in this range.</p>'}</div>
      ${typeCard}
    </div>
  </section>

  <section class="card"><div class="card-h"><div class="ttl">${i3d('folder', 32)}<div><h2>Campaign breakdown</h2><p>${camps.length} campaigns · ${esc(R.label)}</p></div></div></div>
    ${camps.length ? `<div class="tbl-wrap desk-only"><table><thead><tr><th>Campaign name</th><th>Spend</th><th>Results</th><th>Cost per result</th><th>Clicks</th><th><abbr title="Times your ads were shown on screen">Impressions</abbr></th><th><abbr title="Click-through rate: clicks ÷ impressions">CTR</abbr></th></tr></thead>
    <tbody>${camps.map((x: any) => { const ctr = x.impr > 0 ? x.clicks / x.impr : null; return `<tr><td><b style="font-weight:500">${esc(x.name)}</b></td><td>${inr(x.spend, cur)}</td><td>${resultLabel(x)}</td><td>${x.cost != null ? inr2(x.cost, cur) : '—'}</td><td>${num(x.clicks)}</td><td>${num(x.impr)}</td><td>${pct(ctr)}</td></tr>`; }).join('')}</tbody></table></div>
    <div class="mcards">${camps.map((x: any) => { const ctr = x.impr > 0 ? x.clicks / x.impr : null; return `<div class="mcard"><div class="mh"><b>${esc(x.name)}</b></div><div class="mgrid">
      <div><span>Spend</span><b>${inr(x.spend, cur)}</b></div><div><span>Results</span><b>${resultLabel(x)}</b></div>
      <div><span>Cost per result</span><b>${x.cost != null ? inr2(x.cost, cur) : '—'}</b></div><div><span>Clicks</span><b>${num(x.clicks)}</b></div>
      <div><span>Impressions</span><b>${num(x.impr)}</b></div><div><span>CTR</span><b>${pct(ctr)}</b></div></div></div>`; }).join('')}</div>
    <p class="note" style="margin:16px 0 0">Cost per result and CTR are worked out by the portal from Meta's spend, results, clicks and impressions (calc). Results are counted per type, so reach and other non-outcome types are never added into a result total.</p>` : '<p class="empty-note">No campaigns in this range yet.</p>'}
  </section></div>`;
}

/* ---------- trend chart (ported from mockup) ---------- */
function smooth(p: number[][]) {
  let d = `M${p[0][0]},${p[0][1]}`;
  for (let i = 0; i < p.length - 1; i++) {
    const a = p[i - 1] || p[i], b = p[i], c = p[i + 1], e = p[i + 2] || c;
    d += ` C${(b[0] + (c[0] - a[0]) / 6).toFixed(1)},${(b[1] + (c[1] - a[1]) / 6).toFixed(1)} ${(c[0] - (e[0] - b[0]) / 6).toFixed(1)},${(c[1] - (e[1] - b[1]) / 6).toFixed(1)} ${c[0].toFixed(1)},${c[1].toFixed(1)}`;
  }
  return d;
}
const tg = () => (isPhone() ? { W: 360, H: 240, L: 48, R: 8, T: 12, B: 28, labels: 4 } : { W: 720, H: 260, L: 60, R: 16, T: 16, B: 32, labels: 6 });
const trendVals = (data: any[], m: string) => data.map((x) => (m === 'spend' ? x.spend : m === 'cpl' ? x.cpr : x.results));
const axisLabel = (v: number, m: string, cur: string) => (m === 'leads' ? num(v) : cur === 'INR' ? '₹' + compact(v) : cur + ' ' + compact(v));
function trendSVG(data: any[], cur: string, n: any) {
  const { W, H, L, R, T, B, labels } = tg();
  const m = state.metric;
  const vals = trendVals(data, m);
  const mx = Math.max(1, ...vals) * 1.12;
  const step = vals.length > 1 ? (W - L - R) / (vals.length - 1) : 0;
  const pts = vals.map((v, i) => [L + i * step, T + (H - T - B) * (1 - v / mx)]);
  const line = smooth(pts);
  let grid = '';
  for (let k = 0; k <= 4; k++) {
    const y = T + (H - T - B) * k / 4;
    const v = mx * (1 - k / 4);
    grid += `<line x1="${L}" x2="${W - R}" y1="${y}" y2="${y}" stroke="rgba(22,21,22,.08)" ${k === 4 ? '' : 'stroke-dasharray="3 4"'}/><text class="axis" x="${L - 8}" y="${y + 4}" text-anchor="end">${axisLabel(v, m, cur)}</text>`;
  }
  const every = Math.max(1, Math.ceil(vals.length / labels));
  let xl = '';
  data.forEach((x, i) => {
    if ((i % every === 0 && i < data.length - every / 2) || i === data.length - 1) {
      xl += `<text class="axis" x="${L + i * step}" y="${H - 6}" text-anchor="${i === data.length - 1 ? 'end' : i === 0 ? 'start' : 'middle'}">${fmtD(x.d)}</text>`;
    }
  });
  const label = m === 'cpl' ? 'cost per ' + n.s : m === 'leads' ? n.p : 'spend';
  const last = pts[pts.length - 1];
  return `<svg viewBox="0 0 ${W} ${H}" role="img" aria-label="Daily ${label} for ${esc(rangeInfo().label)}"><defs><linearGradient id="tg" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#73f700" stop-opacity=".28"/><stop offset="1" stop-color="#73f700" stop-opacity="0"/></linearGradient></defs>
   ${grid}${xl}<path d="${line} L${last[0]},${H - B} L${L},${H - B} Z" fill="url(#tg)"/><path d="${line}" fill="none" stroke="#2f6b00" stroke-width="2.5" stroke-linecap="round"/>
   <line id="guide" x1="0" x2="0" y1="${T}" y2="${H - B}" stroke="#161516" stroke-opacity=".25" stroke-dasharray="3 3" opacity="0"/><circle id="gdot" r="5" fill="#2f6b00" stroke="#fff" stroke-width="2" opacity="0"/>
   <rect x="${L}" y="${T}" width="${W - L - R}" height="${H - T - B}" fill="transparent" id="hit"/></svg>`;
}
function bindTrend() {
  const a = currentAccount();
  const d = a && dataFor(a.id);
  if (!d || !d.cur) return;
  const data0 = dayAgg(d.cur);
  const data = state.metric === 'cpl' ? data0.filter((x: any) => x.cpr != null) : data0;
  if (!data.length) return;
  const wrap = document.querySelector('.trend');
  if (!wrap) return;
  const svg = wrap.querySelector('svg') as SVGSVGElement;
  const tip = wrap.querySelector('.tip') as HTMLElement;
  const hit = svg.querySelector('#hit') as SVGRectElement;
  const g = svg.querySelector('#guide') as SVGLineElement;
  const dot = svg.querySelector('#gdot') as SVGCircleElement;
  const { W, H, L, R, T, B } = tg();
  const m = state.metric;
  const vals = trendVals(data, m);
  const mx = Math.max(1, ...vals) * 1.12;
  const step = vals.length > 1 ? (W - L - R) / (vals.length - 1) : 0;
  const n = nounFor(headlineOf(d.cur || []).kinds);
  const cur = a.currency || 'INR';
  const show = (e: PointerEvent) => {
    const b = svg.getBoundingClientRect();
    const x = (e.clientX - b.left) * W / b.width;
    const i = Math.max(0, Math.min(vals.length - 1, step ? Math.round((x - L) / step) : 0));
    const px = L + i * step, py = T + (H - T - B) * (1 - vals[i] / mx);
    g.setAttribute('x1', String(px)); g.setAttribute('x2', String(px)); g.setAttribute('opacity', '1');
    dot.setAttribute('cx', String(px)); dot.setAttribute('cy', String(py)); dot.setAttribute('opacity', '1');
    const v = m === 'leads' ? num(vals[i]) + ' ' + n.p : m === 'cpl' ? inr2(vals[i], cur) : inr(vals[i], cur);
    tip.innerHTML = `<b>${v}</b>${fmtD(data[i].d)}`;
    tip.style.left = Math.max(56, Math.min(b.width - 56, px * b.width / W)) + 'px';
    tip.style.top = (py * b.height / H - 12) + 'px';
    tip.classList.add('show');
  };
  const hide = () => { tip.classList.remove('show'); g.setAttribute('opacity', '0'); dot.setAttribute('opacity', '0'); };
  hit.addEventListener('pointermove', show as any);
  hit.addEventListener('pointerdown', show as any);
  hit.addEventListener('pointerleave', hide);
}

/* ---------- clients & access ---------- */
function viewAccess() {
  const people = state.people;
  const clients = clientList();
  const accName = (id: string) => { const a = state.accounts.find((x: AdAccount) => x.id === id); return a ? shortName(a) : id; };
  const isAdminPerson = (p: Person) => p.role === 'tsm_admin';
  const clientName = (p: Person) => (p.client_id ? clientInfo(p.client_id).name : 'TSM');
  const accChips = (p: Person) => isAdminPerson(p)
    ? '<span class="badge lime">All accounts</span>'
    : (p.account_ids || []).map((id) => `<span class="badge n">${esc(accName(id))}</span>`).join('') || '<span class="muted">None</span>';
  const actions = (p: Person) => `<button class="btn btn-ghost btn-sm press" data-modal="edit:${esc(p.user_id)}">Edit</button>`;
  const peopleTab = people === null
    ? loadingCard('Loading people…')
    : `<section class="card">
    <div class="tbl-wrap desk-only"><table><thead><tr><th>Person</th><th class="l">Role</th><th class="l">Client</th><th>Can see</th><th><span class="sr">Actions</span></th></tr></thead>
    <tbody>${people.map((p) => `<tr><td><div class="client-cell"><span class="mono-av" aria-hidden="true">${esc(initials(p.full_name || p.email))}</span><div><b>${esc(p.full_name || '—')}</b><span>${esc(p.email)}</span></div></div></td>
      <td class="l">${isAdminPerson(p) ? 'TSM admin' : 'Client'}</td><td class="l">${esc(clientName(p))}</td><td><div class="access-chips">${accChips(p)}</div></td><td>${actions(p)}</td></tr>`).join('') || '<tr><td colspan="5"><div class="empty">No people yet.</div></td></tr>'}</tbody></table></div>
    <div class="mcards">${people.map((p) => `<div class="mcard"><div class="mh"><div class="client-cell"><span class="mono-av" aria-hidden="true">${esc(initials(p.full_name || p.email))}</span><div><b>${esc(p.full_name || '—')}</b><span>${isAdminPerson(p) ? 'TSM admin' : 'Client'} · ${esc(clientName(p))}</span></div></div></div>
      <div class="access-chips" style="justify-content:flex-start">${accChips(p)}</div><div class="mrow">${actions(p)}</div></div>`).join('')}</div></section>`;
  const clientsTab = `<section class="card"><div class="rows">${clients.map((c) => {
    const accs = clientAccounts(c.id);
    const ppl = (people || []).filter((p) => p.client_id === c.id);
    return `<div class="r" style="flex-wrap:wrap">
    <div class="client-cell" style="flex:1;min-width:220px"><span class="mono-av" aria-hidden="true">${esc(initials(c.name))}</span><div><b>${esc(c.name)}</b><span>${accs.length} Meta ad account${accs.length === 1 ? '' : 's'}${accs.length ? ' · ' + accs.map((a) => esc(a.id)).join(', ') : ''}</span></div></div>
    <span class="badge n">${ppl.length} ${ppl.length === 1 ? 'person' : 'people'}</span><button class="btn btn-ghost btn-sm press" data-modal="invite:${esc(c.id)}">${ph('plus')} Invite</button></div>`;
  }).join('') || '<p class="empty-note">No clients yet.</p>'}</div></section>`;
  return `<div class="view">
  ${demoPill()}
  <div class="head"><div><h1>Clients &amp; access</h1><p class="sub">Who can sign in, and which ad accounts each person can see. Clients only ever see the accounts you tick for them.</p></div>
    <div class="head-actions"><button class="btn btn-dark press" data-modal="invite">${ph('user-plus')} Invite person</button></div></div>
  ${state.dataError ? notice(state.dataError) : ''}
  <div class="seg" role="group" aria-label="Show"><button class="press" data-tab="people" aria-pressed="${state.accessTab === 'people'}">People (${people ? people.length : '…'})</button><button class="press" data-tab="clients" aria-pressed="${state.accessTab === 'clients'}">Clients (${clients.length})</button></div>
  ${state.accessTab === 'people' ? peopleTab : clientsTab}</div>`;
}

/* ---------- settings ---------- */
function viewSettings() {
  const admin = isAdmin();
  const me = state.me || { full_name: '', email: '' };
  const sw = (k: string, title: string, desc: string) => `<div class="setting"><div class="t"><b id="n-${k}">${title}</b><span id="d-${k}">${desc}</span></div><button class="switch" role="switch" aria-checked="${!!state.notif[k]}" data-switch="${k}" aria-labelledby="n-${k}" aria-describedby="d-${k}"></button></div>`;
  const slots = todaySlots();
  const last = state.syncRuns[0];
  const nextRun = new Date().getHours() < 12 ? '12:00 PM today' : '12:00 AM tomorrow';
  const R = rangeInfo();
  return `<div class="view">
  ${demoPill()}
  <div class="head"><div><h1>Settings</h1><p class="sub">${admin ? 'Your profile, sign-in, data sync and notifications.' : 'Your profile, sign-in and notifications.'}</p></div></div>
  ${state.dataError ? notice(state.dataError) : ''}
  <div class="grid-2">
    <section class="card"><div class="card-h"><div class="ttl">${i3d('people', 32)}<div><h2>Profile</h2><p>How you appear in the portal</p></div></div></div>
      <div class="form">
        <div class="field"><label for="fn">Full name</label><input id="fn" value="${esc(me.full_name)}" disabled><span class="hint">To change your name, ask your TSM account manager.</span></div>
        <div class="field"><label for="em2">Email</label><input id="em2" value="${esc(me.email)}" disabled><span class="hint">${admin ? 'Your sign-in ID.' : 'Your sign-in ID. Ask your TSM account manager to change it.'}</span></div>
      </div></section>

    <section class="card"><div class="card-h"><div class="ttl">${i3d('lock', 32)}<div><h2>Sign-in &amp; security</h2><p>Ways you can log in</p></div></div></div>
      <div class="checks">
        <div class="method"><img src="${ASSET.googleG}" alt="" width="24" height="24"><div class="t"><b>Google</b><span>Use “Continue with Google” with ${esc(me.email)}</span></div></div>
        <div class="method">${i3d('key', 24)}<div class="t"><b>Email &amp; password</b><span>We email a reset link to ${esc(me.email)}</span></div><button class="btn btn-ghost btn-sm press" data-reset>Send reset link</button></div>
      </div>
      <div class="setting" style="margin-top:16px;padding-top:16px;border-top:1px solid var(--line)"><div class="t"><b>Sign out</b><span>Signs you out on this device</span></div><button class="btn btn-ghost btn-sm press" data-signout>Sign out</button></div></section>

    ${admin ? `<section class="card"><div class="card-h"><div class="ttl">${i3d('sync', 32)}<div><h2>Data sync</h2><p>Claude agent that pulls Meta data into the portal</p></div></div><span class="badge good">Scheduled</span></div>
      <div class="kv"><span>Schedule</span><b>Daily, 12:00 AM &amp; 12:00 PM IST</b><span>Last run</span><b>${last ? `${fmtDT(last.started_at)} · ${last.status === 'ok' ? 'Done' : last.status === 'failed' ? 'Failed' : 'Running'}` : 'No runs recorded'}</b><span>Today</span><b>${slots.map((s) => `${s.label}: ${s.txt}`).join(' · ')}</b><span>Next run</span><b>${nextRun}</b></div>
      <div class="setting" style="margin-top:16px"><div class="t"><b>Manual refresh cooldown</b><span>Stops repeated runs. Each run costs agent time.</span></div><span class="badge n">10 minutes</span></div>
      <div class="setting"><div class="t"><b>Who can refresh</b><span>Only TSM admins. Clients never see this button.</span></div><span class="badge lime">Admins only</span></div></section>` : ''}

    <section class="card"><div class="card-h"><div class="ttl">${i3d('bell', 32)}<div><h2>Notifications</h2><p>Saved on this device. Email alerts are not switched on yet.</p></div></div></div>
      ${admin ? sw('fail', "A sync couldn't update", 'Tell me which ad account and why') : ''}
      ${sw('funds', 'Funds running low', 'When the balance covers less than 5 days')}
      ${sw('weekly', 'Weekly summary', "Monday morning, last week's key numbers")}</section>

    <section class="card"><div class="card-h"><div class="ttl">${i3d('sparkles', 32)}<div><h2>Display</h2><p>Defaults for your dashboard, saved on this device</p></div></div></div>
      <div class="two"><div class="field"><label for="dr">Default date range</label><select id="dr" data-defrange>${Object.entries(presetOptions()).map(([k, p]) => `<option value="${k}" ${state.preset === k ? 'selected' : ''}>${p.label}</option>`).join('')}</select></div>
      <div class="field"><label for="tz">Time zone</label><select id="tz" disabled><option>India (IST, UTC+5:30)</option></select></div></div>
      <div class="field" style="margin-top:12px"><label for="cur">Currency</label><select id="cur" disabled><option>Follows each Meta ad account</option></select><span class="hint">Currency follows each Meta ad account.</span></div></section>
  </div></div>`;
}

/* ---------- modals ---------- */
const personById = (id: string) => (state.people || []).find((p: Person) => p.user_id === id) || null;
function acctChecks() {
  const d = state.draft;
  const accs = clientAccounts(d.clientId);
  if (!accs.length) return '<p class="hint">This client has no ad accounts yet.</p>';
  return accs.map((a) => `<label class="check"><input type="checkbox" data-acct-check="${esc(a.id)}" ${d.accountIds.includes(a.id) ? 'checked' : ''} ${d.locked ? 'disabled' : ''}><div class="t">${esc(a.name)}<span>${esc(a.id)} · ${esc(a.result_type)}</span></div></label>`).join('');
}
function clientOptions(selected: string) {
  return clientList().map((c) => `<option value="${esc(c.id)}" ${c.id === selected ? 'selected' : ''}>${esc(c.name)}</option>`).join('');
}
function modalHTML() {
  if (!state.modal) return '';
  const { kind, arg } = state.modal;
  const close = `<button type="button" class="icon-btn press" data-close aria-label="Close">${ph('x')}</button>`;
  if (kind === 'invite') {
    return `<div class="modal" role="dialog" aria-modal="true" aria-labelledby="mt"><div class="modal-h"><div><h2 id="mt">Invite a person</h2><p class="sub">They get an email to sign in with Google or set a password.</p></div>${close}</div>
    <form class="form" data-form="invite" novalidate>
      <div class="two"><div class="field"><label for="iname">Full name</label><input id="iname" name="name" placeholder="Their name" autocomplete="off" required></div>
      <div class="field"><label for="iemail">Email</label><input id="iemail" name="email" type="email" placeholder="name@company.com" autocomplete="off" required></div></div>
      <div class="field"><label for="icl">Client</label><select id="icl" data-modalclient>${clientOptions(state.draft.clientId)}</select></div>
      <div class="field"><span class="lab">Ad accounts they can see</span><div class="checks" id="modalChecks">${acctChecks()}</div><span class="hint">Tick at least one. They see nothing else.</span></div>
      <p class="form-error" id="modalErr" role="alert"></p>
      <div class="modal-f"><button type="button" class="btn btn-ghost press" data-close>Cancel</button><button class="btn btn-dark press" type="submit" id="modalSubmit">Send invite</button></div>
    </form></div>`;
  }
  if (kind === 'edit') {
    const p = personById(arg);
    if (!p) return `<div class="modal" role="dialog" aria-modal="true"><div class="modal-h"><div><h2 id="mt">Person not found</h2></div>${close}</div><p class="sub">Reload the page and try again.</p></div>`;
    if (p.role === 'tsm_admin') {
      return `<div class="modal" role="dialog" aria-modal="true" aria-labelledby="mt"><div class="modal-h"><div><h2 id="mt">${esc(p.full_name || p.email)}</h2><p class="sub">${esc(p.email)}</p></div>${close}</div>
      <p class="hint">TSM admins see every client and can refresh data. Their access is not changed from this screen.</p>
      <div class="modal-f"><button type="button" class="btn btn-ghost press" data-close>Close</button></div></div>`;
    }
    return `<div class="modal" role="dialog" aria-modal="true" aria-labelledby="mt"><div class="modal-h"><div><h2 id="mt">Edit access</h2><p class="sub">${esc(p.email)}</p></div>${close}</div>
    <form class="form" data-form="edit" novalidate>
      <div class="field"><span class="lab">Client</span><input value="${esc(clientInfo(p.client_id).name)}" disabled><span class="hint">Clients can't be moved between companies. Invite them again instead.</span></div>
      <div class="field"><span class="lab">Ad accounts they can see</span><div class="checks" id="modalChecks">${acctChecks()}</div><span class="hint">With no accounts ticked, they see nothing.</span></div>
      <p class="form-error" id="modalErr" role="alert"></p>
      <p class="confirm-note" id="removeNote" hidden>They lose access right away. You can invite them again later.</p>
      <div class="modal-f"><button type="button" class="btn btn-quiet btn-remove press" data-remove>Remove access</button><button type="button" class="btn btn-ghost press" data-close>Cancel</button><button class="btn btn-dark press" type="submit" id="modalSubmit">Save</button></div>
    </form></div>`;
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
      <div><h2>Your ad results, calm and clear.</h2><p>Results, spend and cost per result for every Meta account we run for you. Updated twice a day.</p></div><span></span></div>
  </div>
  <div class="login-form"><form class="lf" data-form="login" novalidate>
    <div><h1>Sign in</h1><p class="sub">Use the email TSM invited you with.</p></div>
    ${state.authError ? `<p class="login-error" role="alert">${esc(state.authError)}</p>` : ''}
    <button type="button" class="btn btn-google btn-full press" data-google ${busy ? 'disabled' : ''}><img src="${ASSET.googleG}" alt="" width="18" height="18"> Continue with Google</button>
    <div class="or">or with email</div>
    <div class="field"><label for="em">Email</label><input id="em" name="email" type="email" placeholder="you@company.com" autocomplete="email" value="${esc(state.loginEmail)}" data-loginemail required></div>
    <div class="field"><label for="pw">Password</label><input id="pw" name="password" type="password" placeholder="••••••••" autocomplete="current-password" required></div>
    <div class="row-between"><span></span><button type="button" class="link-btn press" data-forgot ${busy ? 'disabled' : ''}>Forgot password?</button></div>
    <button class="btn btn-dark btn-full press" type="submit" ${busy ? 'disabled' : ''}>${busy ? 'Signing in…' : 'Sign in'}</button>
    <p class="fine">Access is invite-only. No invite? Ask your TSM account manager.</p>
  </form></div></div>`;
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
  if (el) { el.focus(); const i = el as HTMLInputElement; if (i.setSelectionRange && i.value != null) i.setSelectionRange(i.value.length, i.value.length); }
}
function render(keepFocus?: string) {
  if (state.screen === 'boot') { root.innerHTML = splash(); return; }
  if (state.screen === 'login') { root.innerHTML = viewLogin(); bindParallax(); restoreFocus(keepFocus); return; }
  if (!isAdmin() && !['client', 'settings'].includes(state.view)) state.view = 'client';
  const views: Record<string, () => string> = { home: viewHome, meta: viewMeta, access: viewAccess, settings: viewSettings, client: viewClient };
  const v = views[state.view] || viewClient;
  root.innerHTML = `<div class="app ${rail() ? 'collapsed' : ''}">${sidebar()}<div class="scrim-side ${state.sideOpen ? 'open' : ''}" data-side="close"></div><div class="main">${topbar()}<main class="panel" id="panel">${v()}</main></div></div>`;
  if (state.view === 'client') bindTrend();
  restoreFocus(keepFocus);
}
function toast(text: string) {
  toastEl.innerHTML = `${ph('check')}<span>${esc(text)}</span>`;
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
    state.draft = { clientId: cid, accountIds: [], locked: false };
  } else if (kind === 'edit') {
    const p = personById(arg);
    state.draft = { clientId: p?.client_id || '', accountIds: [...(p?.account_ids || [])], locked: false };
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
  const checks = document.getElementById('modalChecks');
  if (checks) checks.innerHTML = acctChecks();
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
  render();
  (document.querySelector(`[data-date="${where}"]`) as HTMLElement)?.focus();
  ensureData();
}


// Shown when the chosen range has no rows for this account: names the last day with data and
// offers to show the 30 days up to it, so an idle account does not look broken.
function emptyRangeCard(accId: string) {
  const b = state.bounds[accId];
  if (!b || !b.last) return `<section class="card"><p class="empty-note">No data has been synced for this account yet.</p></section>`;
  const last = parseISO(b.last);
  const from = b.first && b.first > isoOf(addDays(last, -29)) ? b.first : isoOf(addDays(last, -29));
  return `<section class="card"><p class="empty-note">No spend in this range. The latest data for this account is from <b>${fmtD(last)} ${last.getFullYear()}</b>.</p>
    <p style="margin:8px 0 0"><button class="btn press" data-jump="${from}|${b.last}" data-where="chart">Show ${esc(fmtRange(parseISO(from), last))}</button></p></section>`;
}

/* ---------- actions ---------- */
function navigate(view: string) {
  state.view = view;
  state.sideOpen = false;
  document.body.classList.remove('drawer-open', 'no-scroll');
  render();
  window.scrollTo(0, 0);
  afterNavigate();
}
function afterNavigate() {
  if (state.view === 'access' && isAdmin()) ensurePeople();
  if (state.view === 'settings' && isAdmin()) ensureSync();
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
  try { state.syncRuns = await listSyncRuns(50); }
  catch (e) { state.dataError = errMsg(e); }
  render();
}
async function doRefresh() {
  if (state.refreshing || Date.now() < state.cooldownUntil) return;
  state.refreshing = true;
  render();
  let result: any = null;
  try {
    result = await triggerRefresh();
    toast(result?.message || 'Fetch started. New numbers in a few minutes.');
    if (result?.ok) {
      state.cooldownUntil = Date.now() + COOLDOWN_MS;
      setTimeout(() => render(), COOLDOWN_MS + 50);
    }
  } catch (e) {
    toast(errMsg(e));
  } finally {
    state.refreshing = false;
    render();
  }
  if (result?.ok) ensureSync();
}
async function doRevoke(userId: string, name: string) {
  try {
    await revokeUser(userId);
    toast(`Access removed for ${name}`);
    closeModal();
    await ensurePeople(true);
  } catch (e) {
    modalError(errMsg(e));
  }
}
async function submitInvite(f: HTMLFormElement) {
  const fd = new FormData(f);
  const name = String(fd.get('name') || '').trim();
  const email = String(fd.get('email') || '').trim();
  const clientId = state.draft.clientId;
  const ids: string[] = state.draft.accountIds;
  if (!name) return modalError('Add their full name.');
  if (!/^\S+@\S+\.\S+$/.test(email)) return modalError('Enter a valid email address.');
  if (!clientId) return modalError('Choose a client.');
  if (!ids.length) return modalError('Tick at least one ad account.');
  modalError('');
  modalBusy(true, 'Sending…');
  try {
    await inviteUser({ email, full_name: name, client_id: clientId, account_ids: ids });
    toast(`Invite sent to ${email}`);
    closeModal();
    await ensurePeople(true);
  } catch (e) {
    modalBusy(false, 'Send invite');
    modalError(errMsg(e));
  }
}
async function submitEdit() {
  const p = personById(state.modal?.arg);
  if (!p) return modalError('Person not found. Reload and try again.');
  modalError('');
  modalBusy(true, 'Saving…');
  try {
    await setAccess(p.user_id, state.draft.accountIds);
    toast(`Access updated for ${p.full_name || p.email}`);
    closeModal();
    await ensurePeople(true);
  } catch (e) {
    modalBusy(false, 'Save');
    modalError(errMsg(e));
  }
}

/* ---------- auth & session ---------- */
let sessionFor: string | null = null;
let sessionP: Promise<void> | null = null;
function startSession(me: Me): Promise<void> {
  if (sessionFor === me.id && sessionP) return sessionP;
  sessionFor = me.id;
  sessionP = doStartSession(me);
  return sessionP;
}
async function doStartSession(me: Me) {
  state.me = me;
  state.role = me.role === 'tsm_admin' ? 'admin' : 'client';
  state.authError = '';
  state.authBusy = false;
  state.screen = 'boot';
  render();
  try {
    const [accounts, clients] = await Promise.all([listAccounts(), listClients().catch(() => [])]);
    state.accounts = accounts || [];
    state.clients = clients || [];
    state.syncRuns = isAdmin() ? await listSyncRuns(50).catch(() => []) : [];
    state.bootError = null;
  } catch (e) {
    state.bootError = errMsg(e);
  }
  if (isAdmin()) {
    state.view = 'home';
    state.clientId = null;
    state.accountId = null;
  } else {
    state.view = 'client';
    const first = state.accounts[0];
    if (first) setAccount(first.id);
  }
  state.people = null;
  state.screen = 'app';
  render();
  ensureData();
}
function endSession(message = '') {
  sessionFor = null;
  sessionP = null;
  state.me = null;
  state.role = 'client';
  state.accounts = [];
  state.clients = [];
  state.people = null;
  state.syncRuns = [];
  state.view = 'home';
  state.clientId = null;
  state.accountId = null;
  state.modal = null;
  state.authBusy = false;
  state.authError = message;
  state.screen = 'login';
  rowCache.clear();
  inflight.clear();
  render();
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
    const me = await getMe();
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
document.addEventListener('click', (e) => {
  const target = e.target as HTMLElement;
  if (target === scrim) { closeModal(); return; }
  const b = target.closest('button,[data-open],[data-side]') as HTMLElement | null;
  if (state.dateOpen && !target.closest('.pop-anchor .pop,[data-date]')) closeDate(false);
  if (!b) return;
  const d = b.dataset;
  if (d.signout !== undefined) { signOut().catch(() => {}).finally(() => endSession()); return; }
  if (d.google !== undefined) { handleGoogle(); return; }
  if (d.forgot !== undefined) { handleForgot(); return; }
  if (d.date) { if (state.dateOpen === d.date) closeDate(); else openDate(d.date, b); return; }
  if (d.preset) { state.preset = d.preset; state.custom = null; applyRange(d.where); return; }
  if (d.jump) { const [jf, jt] = d.jump.split('|'); state.custom = { from: jf, to: jt }; state.preset = 'custom'; applyRange(d.where || 'chart'); return; }
  if (d.applyCustom !== undefined) {
    const pop = b.closest('.pop') as HTMLElement;
    const f = (pop.querySelector('[data-cfrom]') as HTMLInputElement).value;
    const t = (pop.querySelector('[data-cto]') as HTMLInputElement).value;
    if (!f || !t || f > t) { toast('Pick a start date that is on or before the end date.'); return; }
    // Clamp to the span the account has data for; a range wholly outside it has nothing to show.
    const span = boundsForView();
    let cf = f, ct = t;
    if (span) {
      if (ct < span.first || cf > span.last) { toast(`No data in those dates. Data is available from ${span.first} to ${span.last}.`); return; }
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
  if (d.remove !== undefined) {
    const p = personById(state.modal?.arg);
    if (!p) return;
    if (b.dataset.armed) {
      b.disabled = true;
      doRevoke(p.user_id, p.full_name || p.email).finally(() => { b.disabled = false; });
      return;
    }
    b.dataset.armed = '1';
    b.textContent = `Yes, remove ${(p.full_name || 'them').split(' ')[0]}`;
    (document.getElementById('removeNote') as HTMLElement).hidden = false;
    setTimeout(() => {
      if (!b.isConnected) return;
      delete b.dataset.armed;
      b.textContent = 'Remove access';
      (document.getElementById('removeNote') as HTMLElement).hidden = true;
    }, 4000);
    return;
  }
  if (d.reset !== undefined) {
    if (!state.me?.email) return;
    sendPasswordReset(state.me.email).then(() => toast('Reset link sent to your email.')).catch((err) => toast(errMsg(err)));
    return;
  }
  if (d.retry !== undefined) { ensureData(true); if (state.view === 'access') ensurePeople(true); return; }
  if (d.collapse !== undefined) {
    state.collapsed = !state.collapsed;
    store.set('tsm.side', state.collapsed ? '1' : '0');
    render('[data-collapse]');
    return;
  }
  if (d.side) { setSide(d.side === 'open'); return; }
  if (d.go) { if (d.go === 'meta' && !isAdmin()) return; navigate(d.go); return; }
  if (d.toggle === 'proj') {
    if (rail()) { navigate('meta'); return; }
    state.projOpen = !state.projOpen;
    render('[data-toggle="proj"]');
    return;
  }
  if (d.open) {
    const acc = d.acc || clientAccounts(d.open)[0]?.id || null;
    state.clientId = d.open;
    state.accountId = acc;
    state.view = 'client';
    state.sideOpen = false;
    render();
    window.scrollTo(0, 0);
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
  if (d.metric) { state.metric = d.metric; render(`[data-metric="${d.metric}"]`); return; }
  if (d.filter) {
    state.filter = d.filter;
    document.querySelectorAll('[data-filter]').forEach((x) => x.setAttribute('aria-pressed', String((x as HTMLElement).dataset.filter === d.filter)));
    const box = document.getElementById('metaResults');
    if (box) box.innerHTML = metaList();
    return;
  }
  if (d.tab) {
    state.accessTab = d.tab;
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
  else if (form === 'edit') submitEdit();
});

document.addEventListener('change', (e) => {
  const t = e.target as HTMLElement;
  if (t.matches('[data-acctsel]')) {
    setAccount((t as HTMLSelectElement).value);
    render('[data-acctsel]');
    afterNavigate();
    return;
  }
  if (t.matches('[data-modalclient]')) {
    state.draft.clientId = (t as HTMLSelectElement).value;
    state.draft.accountIds = [];
    refreshModal();
    return;
  }
  if (t.matches('[data-acct-check]')) {
    const id = (t as HTMLElement).dataset.acctCheck!;
    const on = (t as HTMLInputElement).checked;
    const set = new Set<string>(state.draft.accountIds);
    if (on) set.add(id); else set.delete(id);
    state.draft.accountIds = [...set];
    return;
  }
  if (t.matches('[data-defrange]')) {
    const k = (t as HTMLSelectElement).value;
    store.set('tsm.defaultRange', k);
    if (!state.custom) { state.preset = k; applyRange('top'); }
    return;
  }
});

document.addEventListener('input', (e) => {
  const t = e.target as HTMLInputElement;
  if (t.matches('[data-loginemail]')) { state.loginEmail = t.value; return; }
  if (t.matches('[data-msearch]')) {
    state.q = t.value;
    const box = document.getElementById('metaResults');
    if (box) box.innerHTML = metaList();
    const g = document.querySelector<HTMLInputElement>('[data-gsearch]');
    if (g) g.value = state.q;
    return;
  }
  if (t.matches('[data-gsearch]')) {
    state.q = t.value;
    if (state.view !== 'meta') { navigate('meta'); restoreFocus('[data-gsearch]'); }
    else {
      const box = document.getElementById('metaResults');
      if (box) box.innerHTML = metaList();
      const m = document.querySelector<HTMLInputElement>('[data-msearch]');
      if (m) m.value = state.q;
    }
  }
});

document.addEventListener('keydown', (e) => {
  const t = e.target as HTMLElement;
  if (e.key === '/' && !state.modal && !t.matches('input,select,textarea') && isAdmin() && state.screen === 'app') {
    e.preventDefault();
    (document.querySelector('[data-gsearch]') as HTMLElement | null)?.focus();
  }
  if (e.key === 'Escape') {
    if (state.modal) { closeModal(); return; }
    if (state.dateOpen) { closeDate(); return; }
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
  if (!isPhone()) { state.sideOpen = false; document.body.classList.remove('drawer-open', 'no-scroll'); }
  render();
}));

/* ---------- boot ---------- */
export async function boot() {
  onAuthChange((me: Me | null) => {
    if (!me) { if (state.screen !== 'login') endSession(); return; }
    startSession(me);
  });
  try {
    const me = await getMe();
    if (me) await startSession(me);
    else { state.screen = 'login'; render(); }
  } catch (e) {
    state.screen = 'login';
    state.authError = errMsg(e);
    render();
  }
}
