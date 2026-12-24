// Meta Marketing API -> Supabase api_* tables. Runs in GitHub Actions (or locally with DRY_RUN=1).
//   MODE=schedule|manual : last 7 days through yesterday (or RANGE), every account not marked lost
//   MODE=backfill        : walk back in time, BACKFILL_DAYS (default 366) per account per run
//   SCOPE=ads|organic|both (default both)   ACCOUNT=<digits> : one ad account   DRY_RUN=1 : read Meta only
//   REREAD=1 : organic days already stored are read again   CONCURRENCY (default 4): accounts synced at the same time
// Which accounts: every ad account the Business Manager can see, except ones whose
// client is marked lost in the portal (client_status). A new account is fetched from the first run that sees it.
// Speed: accounts run in parallel; the account total and campaign rows are fetched together; ranges longer
// than ASYNC_OVER_DAYS use Meta's async report jobs (one job per year) instead of 31-day blocking calls;
// every response's usage headers set the pause before the next call, so we slow down before Meta blocks us.
// Secrets (env only, never in git): META_SYSTEM_TOKEN, META_BUSINESS_ID, SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY
import { createClient } from '@supabase/supabase-js';
import { hasData, addDays, chatLeads, chunks, dayIn, GOAL_FIELDS, logId, pickResult, pool, rangeFor, resultOf, spendIn, throttleDelay, toRow, windows } from './lib.mjs';
import { syncOrganic } from './organic.mjs';

const {
  META_SYSTEM_TOKEN: TOKEN, META_BUSINESS_ID: BM, SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY,
  META_API_VERSION: VERSION = 'v23.0', MODE = 'schedule', SCOPE = 'both', ACCOUNT, DRY_RUN,
  BACKFILL_DAYS = '366', RECENT_DAYS = '7', RANGE = '', FROM = '', TO = '',
  REREAD = '', CONCURRENCY = '4', ASYNC_OVER_DAYS = '93',
} = process.env;
for (const [k, v] of Object.entries({ META_SYSTEM_TOKEN: TOKEN, META_BUSINESS_ID: BM }))
  if (!v) throw new Error(`${k} is not set`);
if (!DRY_RUN && (!SUPABASE_URL || !SUPABASE_SERVICE_ROLE_KEY)) throw new Error('Supabase env is not set');
if (!['schedule', 'manual', 'backfill'].includes(MODE)) throw new Error(`bad MODE ${MODE}`);
if (!['ads', 'organic', 'both'].includes(SCOPE)) throw new Error(`bad SCOPE ${SCOPE}`);

const db = DRY_RUN ? null : createClient(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, { auth: { persistSession: false } });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const BASE = `https://graph.facebook.com/${VERSION}`;
const stats = { calls: 0, pausedMs: 0 };

// Shared pause: when any response says we're near a limit, every worker waits before its next call.
let pauseUntil = 0;
async function call(url, init) {
  const wait = pauseUntil - Date.now();
  if (wait > 0) { stats.pausedMs += wait; await sleep(wait); }
  for (let attempt = 0; ; attempt++) {
    stats.calls++;
    const res = await fetch(url, init);
    const delay = throttleDelay(res.headers);
    if (delay > 0) pauseUntil = Math.max(pauseUntil, Date.now() + delay);
    const body = await res.json();
    if (!body.error) return body;
    // 4/17/32/613/80000-80014: rate limits. 1/2: transient. Anything else is real.
    const code = body.error.code;
    const tooBig = code === 1 && /reduce the amount/i.test(body.error.message || ''); // retrying the same request cannot help
    const retry = !tooBig && ([1, 2, 4, 17, 32, 613].includes(code) || (code >= 80000 && code <= 80014));
    if (!retry || attempt >= 4) {
      const err = new Error(`Meta ${code}${body.error.error_subcode ? '/' + body.error.error_subcode : ''}: ${body.error.message}${tooBig ? ` [${String(url).split('?')[0].replace(BASE, '')}]` : ''}`); // path only: tells which call was too big, no token
      err.code = code;
      throw err;
    }
    await sleep(Math.max(2 ** attempt * 15_000, pauseUntil - Date.now()));
  }
}

// GET with paging.
export async function graph(path, params = {}) {
  const out = [];
  let url = `${BASE}/${path}?${new URLSearchParams({ limit: '500', access_token: TOKEN, ...params })}`;
  while (url) {
    const body = await call(url);
    out.push(...(body.data ?? []));
    url = body.paging?.next ?? null;
  }
  return out;
}

// GET one object (no paging), optionally with another token (Page tokens for organic data).
export const graphOne = (path, params = {}, token = TOKEN) =>
  call(`${BASE}/${path}?${new URLSearchParams({ ...params, access_token: token })}`);

// Async insights report: submit, poll, read. Throws on 'Job Failed' / 'Job Skipped' so the caller can fall back.
async function asyncInsights(acct, params) {
  const form = new URLSearchParams({ ...params, access_token: TOKEN });
  const { report_run_id: id } = await call(`${BASE}/act_${acct}/insights`, { method: 'POST', body: form });
  if (!id) throw new Error('async insights: no report_run_id');
  const started = Date.now();
  for (let i = 0; ; i++) {
    await sleep(Math.min(2_000 + i * 1_000, 10_000));
    const s = await graphOne(id, { fields: 'async_status,async_percent_completion' });
    if (s.async_status === 'Job Completed' && s.async_percent_completion === 100) break;
    if (['Job Failed', 'Job Skipped'].includes(s.async_status)) throw new Error(`async insights: ${s.async_status}`);
    if (Date.now() - started > 15 * 60_000) throw new Error('async insights: still running after 15 min');
  }
  return graph(`${id}/insights`);
}

const major = (v) => (v == null ? null : Number(v) / 100); // Meta money fields are minor units (paise)
const CAMPAIGN_FIELDS = 'campaign_id,campaign_name,spend,impressions,clicks,inline_link_clicks,actions';

// Campaign rows with Meta's own result per campaign. If this API version refuses those fields (error 100), the rows are read
// without them, so spend still arrives; the run is flagged because results then follow the old guess.
async function campaignRows(read, flags) {
  try { return await read(`${CAMPAIGN_FIELDS},${GOAL_FIELDS}`); }
  catch (e) {
    if (e.code !== 100) throw e;
    flags.push('goal_fields_refused');
    return read(CAMPAIGN_FIELDS);
  }
}

async function discoverAccounts() {
  const fields = 'account_id,name,account_status,disable_reason,currency,timezone_name,balance,amount_spent,spend_cap,is_prepay_account,funding_source_details';
  const [owned, shared] = await Promise.all([
    graph(`${BM}/owned_ad_accounts`, { fields }),
    graph(`${BM}/client_ad_accounts`, { fields }),
  ]);
  return [...new Map([...owned, ...shared].map((a) => [a.account_id, a])).values()];
}

async function catalog(accounts, clientByAcct) {
  if (!db) return;
  const now = new Date().toISOString();
  const rows = accounts.map((a) => ({
    meta_ad_account_id: a.account_id, name: a.name, client_id: clientByAcct.get(a.account_id) ?? null,
    account_status: a.account_status, disable_reason: a.disable_reason, currency: a.currency,
    timezone_name: a.timezone_name || 'Asia/Kolkata', balance: major(a.balance), amount_spent: major(a.amount_spent),
    spend_cap: Number(a.spend_cap) ? major(a.spend_cap) : null, synced_at: now,
    is_prepay: a.is_prepay_account ?? null, funding_text: a.funding_source_details?.display_string ?? null, // prepaid: Meta's own text, e.g. "Available balance (₹1,234)"
  }));
  const { error } = await db.from('api_ad_accounts').upsert(rows, { onConflict: 'meta_ad_account_id' });
  if (error) throw error;
}

async function main() {
  const t0 = Date.now();
  let failed = 0;
  if (SCOPE !== 'organic') failed += await syncAds();
  if (SCOPE !== 'ads') failed += await syncOrganic({ db, graph, graphOne, BM, MODE, DRY_RUN, CONCURRENCY: Number(CONCURRENCY), RANGE: MODE === 'manual' ? RANGE : '', REREAD: !!REREAD });
  console.log(`done in ${Math.round((Date.now() - t0) / 1000)} s, ${stats.calls} Meta calls, paused ${Math.round(stats.pausedMs / 1000)} s for rate limits`);
  if (failed) process.exitCode = 1;
}

async function syncAds() {
  const all = (await discoverAccounts()).filter((a) => !ACCOUNT || a.account_id === ACCOUNT);
  const clientByAcct = new Map();
  if (db) {
    const { data, error } = await db.from('clients').select('id, meta_ad_account_id');
    if (error) throw error;
    for (const c of data) clientByAcct.set(String(c.meta_ad_account_id).replace(/^act_/, ''), c.id);
  }
  await catalog(all, clientByAcct);
  // A client marked lost is never fetched, not even on request, until an admin marks it active again.
  const lostAcct = new Set();
  if (db) {
    const { data: ls, error } = await db.from('client_status').select('client_id').eq('status', 'lost');
    if (error) throw error; // without the list, lost accounts would be fetched
    const lostIds = new Set((ls ?? []).map((r) => r.client_id));
    for (const [acct, cid] of clientByAcct) if (lostIds.has(cid)) lostAcct.add(acct);
  }
  const todo = all.filter((a) => !lostAcct.has(a.account_id));
  if (lostAcct.size) console.log(`${lostAcct.size} account(s) belong to lost clients and are not fetched`);
  console.log(`Business Manager ${BM}: ${all.length} ad account(s), ${todo.length} to fetch, ` +
    `mode ${MODE}, ${CONCURRENCY} at a time${DRY_RUN ? ' (dry run)' : ''}`);

  const results = await pool(todo, Number(CONCURRENCY), (a) => syncAccount(a));
  let failed = 0;
  // 'partial' (the database refused some days) counts as failed too, so the run turns red and someone looks.
  results.forEach((r, i) => { if (r.ok && r.value === 'partial') failed++; if (!r.ok) { failed++; console.error(`account ${logId(todo[i].account_id)}: ${r.error.message}`); } });
  return failed;
}

async function syncAccount(a) {
  const id = a.account_id;
  const tz = a.timezone_name || 'Asia/Kolkata';
  const yesterday = addDays(dayIn(tz), -1); // never today: a partial day still moves
  const t0 = Date.now();

  let runId = null;
  if (db) {
    const { data, error } = await db.from('api_sync_runs').insert({ trigger: MODE, meta_ad_account_id: id }).select('id').single();
    if (error) throw error;
    runId = data.id;
  }

  const flags = [];
  let notes = '';
  let start, stop = yesterday, written = 0, empty = 0, retyped = 0, chatOff = 0; // retyped: campaign days where Meta's result differs from the old guess
  const formOnly = new Map(); // campaign id -> every ad set uses an instant form (asked only for campaigns with chat leads)
  let status = new Map(); // campaign id -> effective_status, read by write()
  try {
    if (MODE === 'backfill') {
      const { data } = db ? await db.from('api_ad_accounts').select('backfilled_to').eq('meta_ad_account_id', id).single() : { data: null };
      stop = data?.backfilled_to ? addDays(data.backfilled_to, -1) : yesterday;
      start = addDays(stop, -(Number(BACKFILL_DAYS) - 1));
      const floor = addDays(yesterday, -37 * 30); // Meta keeps about 37 months
      if (start < floor) start = floor;
      if (stop < floor) { notes = 'backfill complete'; return await finish('success'); }
    } else if (RANGE) {
      [start, stop] = rangeFor(RANGE, yesterday, FROM, TO);
    } else {
      start = addDays(yesterday, -(Number(RECENT_DAYS) - 1));
    }
    if (Number(a.amount_spent) === 0) { notes = 'never spent'; return await finish('success'); }
    if (a.account_status !== 1) flags.push(`account_status_${a.account_status}`);

    status = new Map((await graph(`act_${id}/campaigns`, { fields: 'id,effective_status' }))
      .map((c) => [c.id, c.effective_status]));

    const days = (Date.parse(stop) - Date.parse(start)) / 864e5 + 1;
    if (days > Number(ASYNC_OVER_DAYS)) {
      // Long range: one async job pair per year, then write in 31-day windows checked against Meta's daily totals.
      for (const [cs, ce] of chunks(start, stop)) {
        const range = JSON.stringify({ since: cs, until: ce });
        let totals, rowsRaw;
        try {
          [totals, rowsRaw] = await Promise.all([
            asyncInsights(id, { level: 'account', time_increment: '1', time_range: range, fields: 'spend' }),
            campaignRows((fields) => asyncInsights(id, { level: 'campaign', time_increment: '1', time_range: range, fields }), flags),
          ]);
        } catch (e) {
          flags.push('async_fallback');
          notes += `${cs}..${ce}: async failed (${e.message}), used 31-day calls\n`;
          for (const [s, e2] of windows(cs, ce)) await syncWindow(s, e2);
          continue;
        }
        for (const [s, e2] of windows(cs, ce)) {
          const rows = rowsRaw.filter((r) => r.date_start >= s && r.date_start <= e2);
          await write(s, e2, rows, spendIn(totals, s, e2));
        }
      }
    } else {
      for (const [s, e] of windows(start, stop)) await syncWindow(s, e);
    }
    if (db && MODE === 'backfill' && !flags.includes('write_rejected'))
      await db.from('api_ad_accounts').update({ backfilled_to: start }).eq('meta_ad_account_id', id);
    const end = flags.includes('write_rejected') ? 'partial' : 'success';
    await finish(end);
    return end;
  } catch (e) {
    flags.push('fetch_failed');
    notes += e.message;
    await finish('failed');
    throw e;
  }

  async function syncWindow(s, e) {
    const range = JSON.stringify({ since: s, until: e });
    const [total, rows] = await Promise.all([
      graph(`act_${id}/insights`, { fields: 'spend', time_range: range }),
      campaignRows((fields) => graph(`act_${id}/insights`, { level: 'campaign', time_increment: '1', time_range: range, fields }), flags),
    ]);
    await write(s, e, rows, Number(total[0]?.spend ?? 0));
  }

  async function write(s, e, all, expected) {
    const raw = all.filter(hasData);
    empty += all.length - raw.length;
    for (const cid of new Set(raw.filter(chatLeads).map((r) => r.campaign_id))) {
      if (formOnly.has(cid)) continue;
      try {
        const sets = await graph(`${cid}/adsets`, { fields: 'destination_type' });
        formOnly.set(cid, sets.length > 0 && sets.every((x) => x.destination_type === 'ON_AD'));
      } catch (e) { // spend must still arrive; the flag says the lead count may include chat leads
        formOnly.set(cid, false);
        flags.push('lead_place_unread');
        notes += `campaign ${cid}: ${e.message}\n`;
      }
    }
    const rows = raw.map((r) => toRow(r, status, a.currency, formOnly.get(r.campaign_id)));
    raw.forEach((r, i) => { chatOff += resultOf(r).leads - rows[i].leads; });
    raw.forEach((r, i) => { if (pickResult(r.actions).result_action !== rows[i].result_action) retyped++; });
    if (db) {
      const save = () => db.rpc('api_write_window', {
        p_account: id, p_start: s, p_stop: e, p_rows: rows, p_expected_spend: expected, p_sync_run_id: runId,
      });
      let { error } = await save();
      if (error?.code === '23505') { await sleep(2_000); ({ error } = await save()); } // another run wrote the same days just now
      if (error) { flags.push('write_rejected'); notes += `${s}..${e}: ${error.message}\n`; return; }
    }
    written += rows.length;
  }
  async function finish(statusText) {
    const secs = Math.round((Date.now() - t0) / 1000);
    console.log(`ads ${logId(id)}: ${statusText}, ${written} rows, ${empty} empty days skipped, ${retyped} with a corrected result type, ${chatOff} chat leads left out, ${start ?? '-'}..${stop ?? '-'}, ${secs} s${flags.length ? ' [' + flags.join(',') + ']' : ''}`);
    if (!db) return;
    await db.from('api_sync_runs').update({
      status: statusText, flags: [...new Set(flags)], notes: notes || `${written} rows`, finished_at: new Date().toISOString(),
      date_start: start ?? null, date_stop: stop ?? null,
    }).eq('id', runId);
  }
}

await main();
