// Connection test for Google Ads: which accounts can we read, and does every number the portal needs arrive?
// Reads only and saves nothing. The log is public, so it shows no names, no full account ids and no amounts.
// Secret (env only): GOOGLE_ADS_SA_KEY
import { addDays, dayIn, logId, pool, rangeFor } from './lib.mjs';
import { accessToken, client, listAccounts, parseKey, QUERIES, sum } from './google-lib.mjs';

const DETAILED = 10; // the busiest accounts get every check; one light query is enough for the rest
if (!process.env.GOOGLE_ADS_SA_KEY) throw new Error('GOOGLE_ADS_SA_KEY is not set');

let failed = 0;
const line = (ok, name, text = '') => { if (!ok) failed++; console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${text ? `: ${text}` : ''}`); };
async function check(name, fn) {
  try { line(true, name, await fn()); } catch (e) { line(false, name, e.message); }
}

async function main() {
  const api = client(await accessToken(parseKey(process.env.GOOGLE_ADS_SA_KEY)));
  line(true, 'sign-in with the service account');

  await check('field names', async () => {
    const want = [...new Set(Object.values(QUERIES).flatMap((q) => q('', '').match(/\b(?:metrics|segments|campaign)\.[a-z_]+/g)))];
    const have = new Set(await api.fields(want));
    const missing = want.filter((n) => !have.has(n));
    if (missing.length) throw new Error(`unknown to this API version: ${missing.join(', ')}`);
    return `all ${want.length} exist`;
  });

  const accounts = await listAccounts(api, (login, e) => line(false, `accounts under ${logId(login)}`, e.message));
  line(accounts.length > 0, 'advertising accounts found', accounts.length ? String(accounts.length)
    : 'none. Add the service account email to the manager account: Admin > Access and security > Users');

  const range = (a) => rangeFor('last_30', addDays(dayIn(a.timezone), -1));
  const totals = await pool(accounts.filter((a) => a.status === 'ENABLED'), 4, async (a) => ({ a, total: await api.query(a.id, a.login, QUERIES.total(...range(a))) }));
  const errors = totals.filter((r) => !r.ok).map((r) => r.error.message);
  if (totals.length) line(!errors.length, 'open accounts readable', `${totals.length - errors.length} of ${totals.length}${errors.length ? ` (${[...new Set(errors)].join('; ')})` : ''}`);
  const busy = totals.filter((r) => r.ok && sum(r.value.total, 'impressions') > 0).map((r) => r.value)
    .sort((x, y) => sum(y.total, 'impressions') - sum(x.total, 'impressions'));
  console.log(`INFO  accounts with ads shown in the last 30 days: ${busy.length}`);

  const reachTypes = {};
  for (const { a, total } of busy.slice(0, DETAILED)) {
    const at = (name) => `${logId(a.id)} ${name}`;
    const get = (q) => api.query(a.id, a.login, QUERIES[q](...range(a)));
    let daily = [];
    await check(at('daily campaigns add up to the account spend'), async () => {
      daily = await get('daily');
      const off = Math.abs(sum(daily, 'costMicros') - sum(total, 'costMicros')) / 1e6;
      if (off > 1) throw new Error('campaign spend and account spend differ');
      return `${daily.length} rows`;
    });
    await check(at('conversions by type'), async () => {
      const rows = await get('conversions');
      if (Math.abs(sum(rows, 'conversions') - sum(daily, 'conversions')) > 0.5) throw new Error('types do not add up to the total');
      return `${new Set(rows.map((r) => r.segments.conversionAction)).size} types`;
    });
    await check(at('video views'), async () => (sum(await get('views'), 'videoTrueviewViews') ? 'has views' : 'no views'));
    await check(at('reach'), async () => (sum(await get('reach'), 'uniqueUsers') ? 'returned' : 'empty'));
    await check(at('reach by campaign'), async () => {
      const rows = await get('reachByCampaign');
      for (const r of rows) {
        const t = (reachTypes[r.campaign.advertisingChannelType] ??= [0, 0]);
        t[1]++; if (Number(r.metrics?.uniqueUsers ?? 0) > 0) t[0]++;
      }
      return `${rows.length} campaigns`;
    });
  }
  for (const [type, [has, all]] of Object.entries(reachTypes)) console.log(`INFO  reach for ${type}: ${has} of ${all} campaigns`);
  console.log(failed ? `${failed} check(s) failed` : 'all checks passed');
  if (failed) process.exitCode = 1;
}

main().catch((e) => { line(false, 'connection', e.message); process.exitCode = 1; });
