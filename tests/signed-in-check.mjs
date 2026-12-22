// The signed-in portal against a made-up Supabase: real sign-in screens and real data reading, invented people and numbers.
// Covers what the demo cannot: who sees what, switching logins in one tab, weak connections, password links, updates.
//   npm run test:signed-in      Needs Google Chrome. Nothing leaves this computer: every address is answered here.
import { chromium } from 'playwright-core';
import { build } from 'vite';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';

const DIST = fs.mkdtempSync(path.join(os.tmpdir(), 'portal-test-'));
Object.assign(process.env, { VITE_API_ONLY: 'true', VITE_SUPABASE_URL: 'https://mock.supabase.co', VITE_SUPABASE_ANON_KEY: 'public-test-key' });
await build({ configFile: false, logLevel: 'error', build: { outDir: DIST, emptyOutDir: true, target: 'es2020' } });

const day = (n) => new Date(Date.now() + 330 * 6e4 - n * 864e5).toISOString().slice(0, 10);
const CHAT = 'onsite_conversion.messaging_conversation_started_7d';
const CLIENTS = [['c1', 'Alpha', '1001'], ['c2', 'Beta', '1002'], ['c3', 'Gamma', '1003'], ['c5', 'Echo', '1005'], ['c6', 'Foxtrot', '1006']]
  .map(([id, name, a]) => ({ id, name, meta_ad_account_id: a, currency: 'INR', portal_enabled: true, group_id: null }));
const PEOPLE = { boss: ['super_admin', null], ann: ['client', ['c1', 'c2']], ben: ['client', ['c5', 'c6']], idle: ['client', ['c3']] };
const ROWS = [];
for (let n = 1; n <= 200; n++) {
  const add = (a, c, spend, leads, act) => ROWS.push({ meta_ad_account_id: a, date: day(n), campaign_id: c, campaign_name: `Camp ${c}`, campaign_status: 'ACTIVE', spend, leads, clicks: 100, link_clicks: 10, impressions: 1000, result_action: act, synced_at: new Date().toISOString() });
  add('1001', 'a1', 100, n % 2 ? 2 : 1, n % 2 ? 'lead' : CHAT); // one campaign with two result types
  add('1002', 'b1', 50, 4, 'offsite_conversion.fb_pixel_custom'); // a goal without a name of its own
  add('1005', 'e1', 777, 1, 'lead'); add('1006', 'f1', 333, 1, 'lead');
}
const cors = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': '*', 'access-control-expose-headers': '*' };
const jwt = (u) => `e30.${Buffer.from(JSON.stringify({ sub: u, exp: (Date.now() / 1e3 + 36000) | 0, role: 'authenticated' })).toString('base64url')}.sig`;
const user = (u) => ({ id: u, email: `${u}@test.example`, aud: 'authenticated', user_metadata: {}, app_metadata: {} });
const session = (u) => ({ access_token: jwt(u), refresh_token: 'r', token_type: 'bearer', expires_in: 36000, expires_at: (Date.now() / 1e3 + 36000) | 0, user: user(u) });

function fakeServer(world) {
  return async (r) => {
    const q = r.request(), u = new URL(q.url()), S = u.searchParams, t = u.pathname.split('/v1/')[1];
    const send = (o, h = {}, status = 200) => r.fulfill({ status, headers: { ...cors, 'content-type': 'application/json', ...h }, body: JSON.stringify(o) });
    if (q.method() === 'OPTIONS') return r.fulfill({ status: 200, headers: cors });
    if (world.fail && t.includes(world.fail)) return r.abort();
    let me = ''; try { me = JSON.parse(Buffer.from(q.headers().authorization.split('.')[1], 'base64url')).sub; } catch { /* not signed in */ }
    if (t === 'token') return send(session(JSON.parse(q.postData()).email.split('@')[0]));
    if (t === 'user') { if (q.method() === 'PUT') world.password = JSON.parse(q.postData()).password; return send(user(me)); }
    if (t === 'logout') return send({});
    const [role, own] = PEOPLE[me] || ['client', []], clients = [...CLIENTS, ...(world.added || [])];
    const see = clients.filter((c) => !own || own.includes(c.id)), ids = see.map((c) => c.meta_ad_account_id);
    if (t === 'profiles') return send({ id: me, email: `${me}@test.example`, full_name: `User ${me}`, role });
    if (t === 'clients') {
      if (q.method() === 'POST') { (world.added ||= []).push({ id: 'c4', group_id: null, ...JSON.parse(q.postData()) }); return send({}, {}, 201); }
      if (S.get('group_id')) return send([]);
      const m = S.get('meta_ad_account_id'); return send(m ? see.filter((c) => m === `eq.${c.meta_ad_account_id}`) : see);
    }
    if (t === 'rpc/portal_daily_summary') return send(ids.filter((i) => ROWS.some((x) => x.meta_ad_account_id === i)).map((i) => ({ meta_ad_account_id: i, first_date: day(200), last_date: day(1), actions: ['lead'] })));
    if (t === 'rpc/portal_sync_status') return send(ids.map((i) => ({ meta_ad_account_id: i, synced_at: '2026-12-22T08:00:00Z', ok: true })));
    if (t === 'rpc/account_funds') return send(ids.map((i) => ({ meta_ad_account_id: i, funding_text: 'Available balance (₹90.00)', ...(world.migrated ? { account_status: i === '1005' ? 3 : 1 } : {}) })));
    if (t === 'api_ad_accounts') return send([...CLIENTS.map((c) => [c.meta_ad_account_id, c.name]), ['1004', 'Delta']].map(([i, n]) => ({ meta_ad_account_id: i, name: n, account_status: 1, currency: 'INR' })));
    if (t === 'api_daily_insights') {
      let x = ROWS.filter((y) => ids.includes(y.meta_ad_account_id)); const a = S.get('meta_ad_account_id');
      if (a) x = x.filter((y) => a === `eq.${y.meta_ad_account_id}`);
      for (const d of S.getAll('date')) x = x.filter((y) => (d.startsWith('gte.') ? y.date >= d.slice(4) : y.date <= d.slice(4)));
      const o = +(S.get('offset') || 0), pg = x.slice(o, o + +(S.get('limit') || 1000)).map((y) => Object.fromEntries(S.get('select').split(',').map((c) => [c, y[c]])));
      return send(pg, { 'content-range': `${o}-${o + pg.length}/${x.length}` });
    }
    return send([], { 'content-range': '*/0' });
  };
}
const browser = await chromium.launch({ channel: 'chrome' });
async function visit(world = {}) {
  const c = await browser.newContext({ viewport: { width: 1300, height: 900 }, reducedMotion: 'reduce' });
  await c.route('https://mock.supabase.co/**', fakeServer(world));
  await c.route('https://app.test/**', (r) => { const f = new URL(r.request().url()).pathname, p = path.join(DIST, f === '/' ? 'index.html' : f); return fs.existsSync(p) ? r.fulfill({ path: p }) : r.fulfill({ status: 404, body: '' }); });
  return c;
}
async function login(c, who) {
  const p = await c.newPage(); p.errs = []; p.on('pageerror', (e) => p.errs.push(e.message));
  await p.goto('https://app.test/'); await p.fill('#em', `${who}@test.example`); await p.fill('#pw', 'invented-only');
  await p.click('form button[type=submit]'); await p.waitForSelector('main .kpis, main .card', { timeout: 8000 }); await p.waitForTimeout(900);
  return p;
}
const text = (p, s = 'main') => p.locator(s).first().innerText();
const go = async (p, s) => { await p.evaluate((x) => document.querySelector(x).click(), s); await p.waitForTimeout(700); };
const wake = (p, minutes) => p.evaluate((m) => { const o = Date.now.bind(Date); window.__d = 0; Date.now = () => o() + window.__d; Object.defineProperty(document, 'hidden', { get: () => window.__h, configurable: true }); Object.defineProperty(document, 'visibilityState', { get: () => (window.__h ? 'hidden' : 'visible'), configurable: true }); window.__h = true; document.dispatchEvent(new Event('visibilitychange')); window.__d = m * 6e4; window.__h = false; document.dispatchEvent(new Event('visibilitychange')); }, minutes);

const TESTS = {
  'a client sees only their own accounts': async () => {
    const c = await visit(), p = await login(c, 'ann'), t = await text(p, 'body');
    assert.match(t, /Alpha/); assert.doesNotMatch(t, /Echo|Foxtrot|Gamma/); assert.deepEqual(p.errs, []);
  },
  'another login in the same browser never shows the first one\'s numbers': async () => {
    const c = await visit(), p = await login(c, 'ann');
    assert.match(await text(p), /Camp a1/);
    const q = await c.newPage(); const s = session('ben');
    await q.goto(`https://app.test/#access_token=${s.access_token}&refresh_token=r&expires_in=36000&expires_at=${s.expires_at}&token_type=bearer&type=recovery`);
    await q.waitForSelector('#np1'); await p.bringToFront(); await wake(p, 0);
    await p.waitForFunction(() => /User ben/.test(document.body.innerText) && document.querySelector('main .kpis'), null, { timeout: 15000 });
    assert.doesNotMatch(await text(p, 'body'), /Alpha|Beta|Camp a1|Camp b1/);
  },
  'a password link asks for the new password and saves it': async () => {
    const w = {}, c = await visit(w), p = await c.newPage(), s = session('ann');
    await p.goto(`https://app.test/#access_token=${s.access_token}&refresh_token=r&expires_in=36000&expires_at=${s.expires_at}&token_type=bearer&type=recovery`);
    await p.waitForSelector('#np1'); await p.fill('#np1', 'invented-new-1'); await p.fill('#np2', 'invented-new-1'); await p.click('form button[type=submit]');
    await p.waitForSelector('main .kpis'); assert.equal(w.password, 'invented-new-1');
  },
  'an expired password link says so': async () => {
    const c = await visit(), p = await c.newPage(); await p.goto('https://app.test/#error=access_denied&error_code=otp_expired&error_description=x');
    await p.waitForSelector('#em'); assert.match(await text(p, '.lf'), /expired or was already used/);
  },
  'weak Wi-Fi on return does not sign anyone out': async () => {
    const w = {}, c = await visit(w), p = await login(c, 'ann'); w.fail = 'profiles'; await wake(p, 0); await p.waitForTimeout(3000);
    assert.equal(await p.locator('#em').count(), 0); assert.match(await text(p), /Camp a1/);
  },
  'one page never contradicts itself': async () => {
    const c = await visit(), p = await login(c, 'boss'); await go(p, '[data-open=c1]');
    // Alpha, 30 days: 15 lead days x 2 = 30 leads on Rs 1,500; 15 chat days x 1 = 15 chats on Rs 1,500.
    assert.match(await text(p, '.summary'), /₹3,000 and got (30 leads and 15 chats|15 chats and 30 leads)/);
    const row = await text(p, '.camp-tbl tbody tr'), hero = await text(p, '.kpi.hero'), cost = await text(p, '.kpis .kpi:nth-child(3)');
    const each = /₹[\d,.]+/.exec(cost)[0]; assert.ok(row.includes(each), `card says ${each}, table says ${row}`);
    assert.match(row, /and (15 chats|30 leads)/); assert.match(hero, /Also (15 chats|30 leads)/);
    assert.match(row, /\b300\b/); assert.doesNotMatch(row, /\t3,000\t/); // link clicks, not all clicks
    await go(p, '[data-open=c1]').catch(() => {});
  },
  'a goal without a name still counts as a result': async () => {
    const c = await visit(), p = await login(c, 'boss'); await go(p, '[data-open=c2]');
    assert.match(await text(p, '.summary'), /got 120 (results|conversions)/); assert.match(await text(p, '.kpi.hero'), /120/);
  },
  'a client without data keeps the chosen dates for everyone': async () => {
    const c = await visit(), p = await login(c, 'boss'), before = await text(p, '[data-date=top]');
    await go(p, '[data-open=c3]'); await go(p, '[data-go=home]'); assert.equal(await text(p, '[data-date=top]'), before);
  },
  'adding a client opens that client': async () => {
    const c = await visit(), p = await login(c, 'boss'); await go(p, '[data-go=apimeta]'); await go(p, '[data-openapi="1004"]');
    await p.click('dialog button[value=yes]'); await p.waitForTimeout(1500); assert.equal(await text(p, 'main h1'), 'Delta');
  },
  'low money warnings survive a reload of the numbers': async () => {
    const c = await visit(), p = await login(c, 'boss'); await go(p, '[data-open=c1]'); await wake(p, 11); await p.waitForTimeout(1500);
    await go(p, '[data-menu=bell]'); const t = await text(p, '.menu-pop'); for (const n of ['Alpha', 'Beta', 'Echo', 'Foxtrot']) assert.match(t, new RegExp(n));
  },
  'the report email always has numbers, and only this client': async () => {
    const c = await visit(), p = await login(c, 'boss'); await go(p, '[data-open=c1]'); await go(p, '[data-menu=mail]');
    const m = decodeURIComponent(await p.locator('a[href^=mailto]').getAttribute('href')); assert.match(m, /Alpha: spent ₹3,000/); assert.doesNotMatch(m, /Beta|Echo/);
  },
  'a stopped ad account is announced once the database can say so': async () => {
    const c = await visit({ migrated: true }), p = await login(c, 'ben'); assert.match(await text(p, '.status-line'), /Echo.*waiting for a payment/s);
  },
  'signing out leaves nothing behind': async () => {
    const c = await visit(), p = await login(c, 'ann'); await go(p, '[data-signout]'); await p.click('dialog button[value=yes]');
    await p.waitForSelector('#em'); assert.doesNotMatch(await text(p, 'body'), /Alpha/);
    await p.fill('#em', 'ben@test.example'); await p.fill('#pw', 'x'); await p.click('form button[type=submit]'); await p.waitForSelector('main .kpis'); await p.waitForTimeout(700);
    assert.doesNotMatch(await text(p, 'body'), /Alpha|Camp a1/);
  },
};
let failed = 0; const todo = Object.entries(TESTS).filter(([n]) => !process.env.ONLY || n.includes(process.env.ONLY));
await Promise.all(Array.from({ length: 4 }, async () => { while (todo.length) { const [n, f] = todo.shift(); try { await f(); console.log('ok  ', n); } catch (e) { failed++; console.log('FAIL', n, '\n     ', String(e.message || e).split('\n').slice(0, 4).join(' ')); } } }));
await browser.close(); fs.rmSync(DIST, { recursive: true, force: true });
console.log(`${Object.keys(TESTS).length - failed} of ${Object.keys(TESTS).length} passed`); process.exit(failed ? 1 : 0);
