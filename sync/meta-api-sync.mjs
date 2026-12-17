// Meta Marketing API -> Supabase api_* tables. Runs in GitHub Actions (or locally with DRY_RUN=1).
//   MODE=schedule|manual : last 7 days through yesterday, every Business Manager account
//   MODE=backfill        : walk back in time, BACKFILL_DAYS (default 186) per account per run
//   ACCOUNT=<digits>     : limit to one account;  DRY_RUN=1 : read Meta only, write nothing
// Secrets (env only, never in git): META_SYSTEM_TOKEN, META_BUSINESS_ID, SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY
import { createClient } from '@supabase/supabase-js';
import { addDays, dayIn, rangeFor, toRow, windows } from './lib.mjs';

const {
  META_SYSTEM_TOKEN: TOKEN, META_BUSINESS_ID: BM, SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY,
  META_API_VERSION: VERSION = 'v23.0', MODE = 'schedule', ACCOUNT, DRY_RUN,
  BACKFILL_DAYS = '186', RECENT_DAYS = '7', RANGE = '', FROM = '', TO = '', // RANGE: last_7|last_14|last_28|last_30|this_month|last_month|lifetime|custom
} = process.env;
for (const [k, v] of Object.entries({ META_SYSTEM_TOKEN: TOKEN, META_BUSINESS_ID: BM }))
  if (!v) throw new Error(`${k} is not set`);
if (!DRY_RUN && (!SUPABASE_URL || !SUPABASE_SERVICE_ROLE_KEY)) throw new Error('Supabase env is not set');
if (!['schedule', 'manual', 'backfill'].includes(MODE)) throw new Error(`bad MODE ${MODE}`);

const db = DRY_RUN ? null : createClient(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, { auth: { persistSession: false } });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// One Graph API GET with paging and backoff on rate limits (codes 4, 17, 32, 613).
async function graph(path, params = {}) {
  const out = [];
  let url = `https://graph.facebook.com/${VERSION}/${path}?${new URLSearchParams({ ...params, limit: '500', access_token: TOKEN })}`;
  while (url) {
    let body;
    for (let attempt = 0; ; attempt++) {
      const res = await fetch(url);
      body = await res.json();
      if (!body.error) break;
      if (![4, 17, 32, 613].includes(body.error.code) || attempt >= 4) {
        throw new Error(`Meta ${body.error.code}: ${body.error.message}`);
      }
      await sleep(2 ** attempt * 15_000);
    }
    out.push(...(body.data ?? []));
    url = body.paging?.next ?? null;
  }
  return out;
}

const major = (v) => (v == null ? null : Number(v) / 100); // Meta money fields are minor units (paise)

async function discoverAccounts() {
  const fields = 'account_id,name,account_status,disable_reason,currency,timezone_name,balance,amount_spent,spend_cap';
  const [owned, shared] = await Promise.all([
    graph(`${BM}/owned_ad_accounts`, { fields }),
    graph(`${BM}/client_ad_accounts`, { fields }),
  ]);
  const byId = new Map([...owned, ...shared].map((a) => [a.account_id, a]));
  return [...byId.values()];
}

async function main() {
  const accounts = (await discoverAccounts()).filter((a) => !ACCOUNT || a.account_id === ACCOUNT);
  console.log(`Business Manager ${BM}: ${accounts.length} account(s), mode ${MODE}${DRY_RUN ? ' (dry run)' : ''}`);

  const clientByAcct = new Map();
  if (db) {
    const { data, error } = await db.from('clients').select('id, meta_ad_account_id');
    if (error) throw error;
    for (const c of data) clientByAcct.set(String(c.meta_ad_account_id).replace(/^act_/, ''), c.id);
  }

  let failed = 0;
  for (const a of accounts) {
    try {
      await syncAccount(a, clientByAcct.get(a.account_id) ?? null);
    } catch (e) {
      failed++;
      console.error(`account ${a.account_id}: ${e.message}`);
    }
  }
  if (failed) process.exitCode = 1;
}

async function syncAccount(a, clientId) {
  const id = a.account_id;
  const tz = a.timezone_name || 'Asia/Kolkata';
  const yesterday = addDays(dayIn(tz), -1); // never today: a partial day still moves
  const row = {
    meta_ad_account_id: id, name: a.name, client_id: clientId,
    account_status: a.account_status, disable_reason: a.disable_reason, currency: a.currency,
    timezone_name: tz, balance: major(a.balance), amount_spent: major(a.amount_spent),
    spend_cap: Number(a.spend_cap) ? major(a.spend_cap) : null, synced_at: new Date().toISOString(),
  };

  let runId = null;
  if (db) {
    const { error } = await db.from('api_ad_accounts').upsert(row, { onConflict: 'meta_ad_account_id' });
    if (error) throw error;
    const { data, error: e2 } = await db.from('api_sync_runs')
      .insert({ trigger: MODE, meta_ad_account_id: id }).select('id').single();
    if (e2) throw e2;
    runId = data.id;
  }

  const flags = [];
  let notes = '';
  let start, stop = yesterday, written = 0;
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
    // An account that never spent has no rows to fetch (saves two API calls per window).
    if (Number(a.amount_spent) === 0) { notes = 'never spent'; return await finish('success'); }
    if (a.account_status !== 1) flags.push(`account_status_${a.account_status}`);

    const status = new Map((await graph(`act_${id}/campaigns`, { fields: 'id,effective_status' }))
      .map((c) => [c.id, c.effective_status]));

    for (const [s, e] of windows(start, stop)) {
      const range = JSON.stringify({ since: s, until: e });
      const total = await graph(`act_${id}/insights`, { fields: 'spend', time_range: range });
      const expected = Number(total[0]?.spend ?? 0);
      const insights = await graph(`act_${id}/insights`, {
        level: 'campaign', time_increment: '1', time_range: range,
        fields: 'campaign_id,campaign_name,spend,impressions,clicks,inline_link_clicks,actions',
      });
      const rows = insights.map((r) => toRow(r, status, a.currency));
      if (db) {
        const { error } = await db.rpc('api_write_window', {
          p_account: id, p_start: s, p_stop: e, p_rows: rows, p_expected_spend: expected, p_sync_run_id: runId,
        });
        if (error) { flags.push('write_rejected'); notes += `${s}..${e}: ${error.message}\n`; continue; }
      }
      written += rows.length;
      console.log(`${id} ${s}..${e}: ${rows.length} rows, spend ${expected}`);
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

  async function finish(statusText) {
    if (!db) return;
    await db.from('api_sync_runs').update({
      status: statusText, flags, notes: notes || `${written} rows`, finished_at: new Date().toISOString(),
      date_start: start ?? null, date_stop: stop ?? null,
    }).eq('id', runId);
  }
}

await main();
