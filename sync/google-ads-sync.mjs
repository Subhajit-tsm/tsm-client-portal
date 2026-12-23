// Google Ads -> Supabase google_* tables. Runs in GitHub Actions.
//   No RANGE: the last 30 days, because Google adds conversions to past days. An account never saved before gets its whole history.
//   RANGE=last_7|...|lifetime : those days for every account.   DRY_RUN=1 : read Google only, save nothing.
// The log is public: no names, no full account ids, no amounts. Secrets: GOOGLE_ADS_SA_KEY, SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY
import { createClient } from '@supabase/supabase-js';
import { addDays, chunks, dayIn, logId, pool, rangeFor, windows } from './lib.mjs';
import { accessToken, client, listAccounts, parseKey, QUERIES, sum, toConversions, toDaily } from './google-lib.mjs';

const { GOOGLE_ADS_SA_KEY: KEY, SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, RANGE = '', DRY_RUN, TRIGGER = 'manual' } = process.env;
if (!KEY) throw new Error('GOOGLE_ADS_SA_KEY is not set');
if (!DRY_RUN && (!SUPABASE_URL || !SUPABASE_SERVICE_ROLE_KEY)) throw new Error('Supabase env is not set');
const db = DRY_RUN ? null : createClient(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, { auth: { persistSession: false } });
const must = ({ data, error }) => { if (error) throw new Error(`Database: ${error.message}`); return data; };

let refused = 0; // manager accounts we could not open
const api = client(await accessToken(parseKey(KEY)));
const accounts = await listAccounts(api, (login, e) => { refused++; console.error(`accounts under ${logId(login)}: ${e.message}`); });
const saved = new Set(), lost = new Set();
if (db) {
  if (accounts.length) must(await db.from('google_ad_accounts').upsert(accounts.map((a) => ({
    customer_id: a.id, name: a.name, currency: a.currency, time_zone: a.timezone, status: a.status, synced_at: new Date().toISOString() }))));
  // A client marked lost is not fetched, as on Meta.
  const gone = new Set(must(await db.from('client_status').select('client_id').eq('status', 'lost')).map((r) => r.client_id));
  for (const l of must(await db.from('google_links').select('customer_id, client_id'))) if (gone.has(l.client_id)) lost.add(l.customer_id);
  await Promise.all(accounts.map(async (a) => {
    if (must(await db.from('google_sync_runs').select('id').eq('customer_id', a.id).eq('status', 'success').limit(1)).length) saved.add(a.id);
  }));
}
const todo = accounts.filter((a) => a.status === 'ENABLED' && !lost.has(a.id)); // Google answers only for open accounts
console.log(`${accounts.length} account(s), ${todo.length} to fetch${DRY_RUN ? ' (dry run)' : ''}`);
if (!accounts.length) console.error('No account found. Is the service account a user of the manager account?');

const results = await pool(todo, 4, syncAccount);
const failed = results.filter((r) => !r.ok || r.value !== 'success').length;
if (failed || refused || !accounts.length) process.exitCode = 1;

async function syncAccount(a) {
  const yesterday = addDays(dayIn(a.timezone), -1); // never today: a partial day still moves
  const [start, stop] = rangeFor(RANGE || (saved.has(a.id) || DRY_RUN ? 'last_30' : 'lifetime'), yesterday);
  const run = db && must(await db.from('google_sync_runs').insert({ trigger: TRIGGER, customer_id: a.id, date_start: start, date_stop: stop }).select('id').single()).id;
  const get = (q, s, e) => api.query(a.id, a.login, QUERIES[q](s, e));
  const notes = [];
  let status = 'success', count = 0;
  try {
    for (const [cs, ce] of chunks(start, stop)) { // one set of questions a year keeps us inside Google's daily limit
      const [total, daily, views, conv] = await Promise.all(['total', 'daily', 'views', 'conversions'].map((q) => get(q, cs, ce)));
      const rows = toDaily(daily, views), kinds = toConversions(conv);
      count += rows.length;
      for (const [s, e] of windows(cs, ce)) {
        const within = (d) => d >= s && d <= e;
        if (!db) continue;
        const { error } = await db.rpc('google_write_window', { p_customer: a.id, p_start: s, p_stop: e, p_rows: rows.filter((r) => within(r.date)),
          p_conversions: kinds.filter((r) => within(r.date)), p_expected_spend: sum(total.filter((r) => within(r.segments.date)), 'costMicros') / 1e6 });
        if (error) { status = 'partial'; notes.push(`${s}..${e}: ${error.message}`); }
      }
    }
    for (const preset of ['last_7', 'last_30', 'this_month', 'last_month']) { // reach cannot be added up, so it is asked for per range
      const [s, e] = rangeFor(preset, yesterday);
      try {
        const m = (await get('reach', s, e))[0]?.metrics, users = Number(m?.uniqueUsers ?? 0);
        if (db) must(await db.from('google_reach').upsert({ customer_id: a.id, preset, date_start: s, date_stop: e, unique_users: users || null,
          frequency: users ? m.averageImpressionFrequencyPerUser ?? null : null, synced_at: new Date().toISOString() }));
      } catch (err) { status = 'partial'; notes.push(`reach ${preset}: ${err.message}`); }
    }
  } catch (e) { status = 'failed'; notes.push(e.message); }
  // Database messages can hold amounts, so the public log gets the status only; the reasons are in google_sync_runs.notes.
  console.log(`${logId(a.id)}: ${status}, ${count} rows, ${start}..${stop}${notes.length ? `, ${notes.length} problem(s)` : ''}`);
  if (db) must(await db.from('google_sync_runs').update({ status, finished_at: new Date().toISOString(), notes: notes.join('\n') || null }).eq('id', run));
  return status;
}
