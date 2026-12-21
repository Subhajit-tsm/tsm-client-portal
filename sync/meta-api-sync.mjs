// Meta Marketing API -> Supabase api_* tables. Runs in GitHub Actions (or locally with DRY_RUN=1).
//   MODE=schedule|manual : last 7 days through yesterday (or RANGE), every account set to 'fetch'
//   MODE=backfill        : walk back in time, BACKFILL_DAYS (default 366) per account per run
//   SCOPE=ads|organic|both (default both)   ACCOUNT=<digits> : one ad account   DRY_RUN=1 : read Meta only
//   CONCURRENCY (default 4): accounts synced at the same time
// Which accounts: every ad account the Business Manager can see, except ones an admin set to 'skip'.
// An account seen for the first time is 'pending' and is not fetched until an admin picks 'fetch' (0018).
// Speed: accounts run in parallel; the account total and campaign rows are fetched together; ranges longer
// than ASYNC_OVER_DAYS use Meta's async report jobs (one job per year) instead of 31-day blocking calls;
// every response's usage headers set the pause before the next call, so we slow down before Meta blocks us.
// Secrets (env only, never in git): META_SYSTEM_TOKEN, META_BUSINESS_ID, SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY
import { createClient } from '@supabase/supabase-js';
import { addDays, chunks, dayIn, pool, rangeFor, spendIn, throttleDelay, toRow, windows } from './lib.mjs';
import { syncOrganic } from './organic.mjs';

const {
  META_SYSTEM_TOKEN: TOKEN, META_BUSINESS_ID: BM, SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY,
  META_API_VERSION: VERSION = 'v23.0', MODE = 'schedule', SCOPE = 'both', ACCOUNT, DRY_RUN,
  BACKFILL_DAYS = '366', RECENT_DAYS = '7', RANGE = '', FROM = '', TO = '',
  CONCURRENCY = '4', ASYNC_OVER_DAYS = '93',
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

async function discoverAccounts() {
  const fields = 'account_id,name,account_status,disable_reason,currency,timezone_name,balance,amount_spent,spend_cap,is_prepay_account,funding_source_details';
  const [owned, shared] = await Promise.all([
    graph(`${BM}/owned_ad_accounts`, { fields }),
    graph(`${BM}/client_ad_accounts`, { fields }),
  ]);
  return [...new Map([...owned, ...shared].map((a) => [a.account_id, a])).values()];
}

// Catalog every account (new ones land as 'pending' by the column default), then return the fetch choices.
// Before migration 0018 there is no sync_choice column: then every account is fetched.
async function catalogAndChoices(accounts, clientByAcct) {
  const choice = new Map();
  if (!db) { for (const a of accounts) choice.set(a.account_id, 'fetch'); return choice; }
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
  const { data, error: e2 } = await db.from('api_ad_accounts').select('meta_ad_account_id, sync_choice');
  if (e2 && /sync_choice/.test(e2.message)) {
    console.log('sync_choice column missing (migration 0018 not applied): fetching every account');
    for (const a of accounts) choice.set(a.account_id, 'fetch');
  } else if (e2) throw e2;
  else for (const r of data) choice.set(r.meta_ad_account_id, r.sync_choice);
  return choice;
}

async function main() {
  const t0 = Date.now();
  let failed = 0;
  if (SCOPE !== 'organic') failed += await syncAds();
  if (SCOPE !== 'ads') failed += await syncOrganic({ db, graph, graphOne, BM, MODE, DRY_RUN, CONCURRENCY: Number(CONCURRENCY), RANGE: MODE === 'manual' ? RANGE : '' });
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
  const choice = await catalogAndChoices(all, clientByAcct);
  // A client marked lost is never fetched, not even on request, until an admin marks it active again.
  const lostAcct = new Set();
  if (db) {
    const { data: ls } = await db.from('client_status').select('client_id').eq('status', 'lost');
    const lostIds = new Set((ls ?? []).map((r) => r.client_id));
    for (const [acct, cid] of clientByAcct) if (lostIds.has(cid)) lostAcct.add(acct);
  }
  // ACCOUNT=<id> is an admin asking for that account explicitly: fetch it unless it was set to skip.
  const todo = all.filter((a) => !lostAcct.has(a.account_id) && (ACCOUNT ? choice.get(a.account_id) !== 'skip' : choice.get(a.account_id) === 'fetch'));
  if (lostAcct.size) console.log(`${lostAcct.size} account(s) belong to lost clients and are not fetched`);
  const pending = all.filter((a) => choice.get(a.account_id) === 'pending');
  console.log(`Business Manager ${BM}: ${all.length} ad account(s), ${todo.length} to fetch, ` +
    `${pending.length} waiting for an admin's choice, mode ${MODE}, ${CONCURRENCY} at a time${DRY_RUN ? ' (dry run)' : ''}`);
  if (pending.length) console.log(`pending: ${pending.map((a) => a.name || a.account_id).join(', ')}`);

  const results = await pool(todo, Number(CONCURRENCY), (a) => syncAccount(a));
  let failed = 0;
  results.forEach((r, i) => { if (!r.ok) { failed++; console.error(`account ${todo[i].account_id}: ${r.error.message}`); } });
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
  let start, stop = yesterday, written = 0;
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
            asyncInsights(id, { level: 'campaign', time_increment: '1', time_range: range, fields: CAMPAIGN_FIELDS }),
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
    await finish(flags.includes('write_rejected') ? 'partial' : 'success');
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
      graph(`act_${id}/insights`, { level: 'campaign', time_increment: '1', time_range: range, fields: CAMPAIGN_FIELDS }),
    ]);
    await write(s, e, rows, Number(total[0]?.spend ?? 0));
  }

  async function write(s, e, raw, expected) {
    const rows = raw.map((r) => toRow(r, status, a.currency));
    if (db) {
      const { error } = await db.rpc('api_write_window', {
        p_account: id, p_start: s, p_stop: e, p_rows: rows, p_expected_spend: expected, p_sync_run_id: runId,
      });
      if (error) { flags.push('write_rejected'); notes += `${s}..${e}: ${error.message}\n`; return; }
    }
    written += rows.length;
  }
  async function finish(statusText) {
    const secs = Math.round((Date.now() - t0) / 1000);
    console.log(`${a.name || id}: ${statusText}, ${written} rows, ${start ?? '-'}..${stop ?? '-'}, ${secs} s${flags.length ? ' [' + flags.join(',') + ']' : ''}`);
    if (!db) return;
    await db.from('api_sync_runs').update({
      status: statusText, flags: [...new Set(flags)], notes: notes || `${written} rows`, finished_at: new Date().toISOString(),
      date_start: start ?? null, date_stop: stop ?? null,
    }).eq('id', runId);
  }
}

await main();
