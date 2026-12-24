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
const LIVE = path.join(DIST, 'live');
await build({ configFile: false, mode: 'staging', logLevel: 'error', build: { outDir: DIST, emptyOutDir: true, target: 'es2020' } });
await build({ configFile: false, mode: 'production', logLevel: 'error', build: { outDir: LIVE, target: 'es2020' } }); // the live site: no Google Ads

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
// Organic: one Page and one Instagram account of Alpha, one Instagram account of Echo. Only posts count, never the daily account numbers.
const ORG = [['instagram', 'ig1', '@alpha', 'c1'], ['facebook', 'fb1', 'Alpha Page', 'c1'], ['instagram', 'ig5', '@echo', 'c5']];
const OPOSTS = [];
// Facebook: one post without ads, one boosted (900 of 1,000 views from the ad), one never checked for ads.
for (const [i, ads] of [0, 900, undefined].entries()) OPOSTS.push({ platform: 'facebook', object_id: 'fb1', post_id: `f${i}`, caption: `Page post ${i}`, permalink: null, created_at: `${day(i + 2)}T06:00:00Z`, media_type: 'added_photos',
  metrics: { post_media_view: 1000, post_total_media_view_unique: 700, reactions: 30, comments: 4, shares: 2, ...(ads === undefined ? {} : { post_media_view_ads: ads }) } });
const LINKS = { ok: 'https://scontent.cdninstagram.com/ok.jpg?oe=1', dead: 'https://scontent.cdninstagram.com/dead.jpg?oe=1' };
for (let i = 0; i < 14; i++) OPOSTS.push({ platform: 'instagram', object_id: 'ig1', post_id: `p${i}`, caption: `Post number ${i}`, permalink: `https://www.instagram.com/p/code${i}/`, created_at: `${day(i + 2)}T06:00:00Z`, media_type: ['IMAGE', 'REELS', 'CAROUSEL_ALBUM'][i % 3], picture: i === 1 ? LINKS.dead : LINKS.ok, metrics: { views: 120345, reach: 98765, likes: 41, comments: 17, shares: 5, saved: 2, total_interactions: 65 } });
// Google Ads: one account of Alpha with 40 campaigns (so 30 days need two reads), one of Echo, one not linked to anyone.
const GOOGLE = [['g1', 'Alpha Google', 'c1'], ['g5', 'Echo Google', 'c5'], ['g9', 'Loose Google', null]], GROWS = [];
for (let n = 1; n <= 40; n++) for (let c = 0; c < 40; c++) GROWS.push({ customer_id: 'g1', date: day(n), campaign_id: `k${c}`, campaign_name: `Search ${c}`, campaign_status: 'ENABLED', channel_type: 'SEARCH', spend: 10, impressions: 100, clicks: 5, conversions: c ? 0 : 0.5, conversions_value: 0, video_views: 0 });
for (let n = 1; n <= 40; n++) GROWS.push({ ...GROWS[0], customer_id: 'g5', date: day(n), campaign_name: 'Echo search', spend: 7 });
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
    const pages = ORG.filter((o) => !own || own.includes(o[3])), mine = (x) => pages.some((o) => o[1] === x.object_id);
    if (t === 'api_organic_accounts') return send(pages.map(([platform, object_id, name]) => ({ platform, object_id, name, followers: 1200, last_error: null, synced_at: world.readAt || new Date().toISOString() })));
    if (t === 'organic_links') return send(pages.map(([platform, object_id, , client_id]) => ({ platform, object_id, client_id })));
    if (t === 'rpc/api_organic_post_totals') { // the same rules as migration 0030
      const b = JSON.parse(q.postData()), g = new Map(), fb = b.p_platform === 'facebook';
      for (const x of OPOSTS.filter((y) => mine(y) && y.platform === b.p_platform && (!b.p_object || y.object_id === b.p_object) && y.created_at.slice(0, 10) >= b.p_from && y.created_at.slice(0, 10) <= b.p_to)) {
        const d = b.p_object ? x.created_at.slice(0, 10) : null, k = `${x.object_id}|${d}`, m = x.metrics, ads = m.post_media_view_ads;
        const r = g.get(k) || { object_id: x.object_id, day: d, posts: 0, unchecked: 0, views: null, reach: null, interactions: null, views_n: 0, reach_n: 0, interactions_n: 0 }; g.set(k, r);
        r.posts++; if (fb && ads == null) r.unchecked++;
        const v = fb ? { views: ads == null ? null : m.post_media_view - ads, reach: ads === 0 ? m.post_total_media_view_unique : null, interactions: ads === 0 ? m.reactions + m.comments + m.shares : null } : { views: m.views, reach: m.reach, interactions: m.total_interactions };
        for (const [n, y] of Object.entries(v)) if (y != null) { r[n] = (r[n] || 0) + y; r[`${n}_n`]++; }
      }
      return send([...g.values()]);
    }
    const gs = GOOGLE.filter((g) => !own || own.includes(g[2]));
    if (t === 'google_ad_accounts') return send(gs.map(([customer_id, name]) => ({ customer_id, name, currency: 'INR', status: 'ENABLED' })));
    if (t === 'google_links') {
      if (q.method() === 'POST') { world.glink = JSON.parse(q.postData()); return send({}, {}, 201); }
      return send(gs.filter((g) => g[2]).map(([customer_id, , client_id]) => ({ customer_id, client_id })));
    }
    if (t === 'google_sync_runs') return send(own ? [] : [{ customer_id: 'g1', finished_at: '2026-12-22T08:00:00Z', status: 'success' }]);
    if (t === 'google_reach') return send([{ date_start: day(30), date_stop: day(1), unique_users: 4321, frequency: 2.5 }]);
    if (t === 'google_daily' || t === 'google_conversions_daily') {
      let x = GROWS.filter((y) => gs.some((g) => g[0] === y.customer_id)); const a = S.get('customer_id');
      if (t !== 'google_daily') x = x.filter((y) => y.conversions).map((y) => ({ ...y, action_id: '1', action_name: 'Form', category: 'SUBMIT_LEAD_FORM' }));
      if (a) x = x.filter((y) => a === `eq.${y.customer_id}`);
      for (const d of S.getAll('date')) x = x.filter((y) => (d.startsWith('gte.') ? y.date >= d.slice(4) : y.date <= d.slice(4)));
      if (S.get('order') === 'date.asc') x = [...x].reverse();
      const o = +(S.get('offset') || 0), pg = x.slice(o, o + Math.min(1000, +(S.get('limit') || 1000)));
      return send(pg, { 'content-range': `${o}-${o + pg.length}/${x.length}` });
    }
    if (t === 'api_organic_audience') return send(world.audience && pages.some((o) => S.get('object_id') === `eq.${o[1]}`) ? [{ field: 'gender', parts: { F: 600, M: 360 } }] : []);
    if (t === 'api_organic_posts') {
      const cols = (S.get('select') || '').split(',');
      if (world.oldTable && cols.includes('picture')) return send({ code: '42703', message: 'column api_organic_posts.picture does not exist' }, {}, 400);
      let x = OPOSTS.filter(mine);
      for (const [k, v] of S) {
        if (['select', 'order', 'offset', 'limit'].includes(k)) continue;
        const [, op, a] = /^(eq|in|gte|lte)\.(.*)$/.exec(v), at = (y) => (k === 'created_at' ? Date.parse(y[k]) : k.startsWith('metrics->>') ? y.metrics[k.slice(10)] : y[k]), w = k === 'created_at' ? Date.parse(a) : a;
        x = x.filter((y) => (op === 'eq' ? String(at(y)) === a : op === 'in' ? a.slice(1, -1).split(',').map((z) => z.replace(/"/g, '')).includes(y[k]) : op === 'gte' ? at(y) >= w : at(y) <= w));
      }
      const o = +(S.get('offset') || 0), pg = x.slice(o, o + +(S.get('limit') || 1000)), h = { 'content-range': `${pg.length ? `${o}-${o + pg.length - 1}` : '*'}/${x.length}` };
      return q.method() === 'HEAD' ? r.fulfill({ status: 200, headers: { ...cors, ...h } }) : send(pg.map((y) => Object.fromEntries(cols.map((c) => [c, y[c]]))), h);
    }
    return send([], { 'content-range': '*/0' });
  };
}
const browser = await chromium.launch({ channel: 'chrome' });
async function visit(world = {}) {
  const c = await browser.newContext({ viewport: { width: 1300, height: 900 }, reducedMotion: 'reduce' });
  await c.route('https://mock.supabase.co/**', fakeServer(world));
  await c.route('https://mock.supabase.co/functions/v1/trigger-api-sync', (r) => { if (r.request().method() === 'POST') world.sync = JSON.parse(r.request().postData()); return r.fulfill({ status: 200, headers: { ...cors, 'content-type': 'application/json' }, body: '{"ok":true,"message":"Sync started"}' }); });
  await c.route('https://scontent.cdninstagram.com/**', (r) => (r.request().url().includes('dead') ? r.fulfill({ status: 403, body: '' }) : r.fulfill({ contentType: 'image/svg+xml', body: '<svg xmlns="http://www.w3.org/2000/svg" width="400" height="500"><rect width="400" height="500" fill="#2a7d57"/><circle cx="200" cy="230" r="90" fill="#ffd27a"/></svg>' })));
  await c.route('https://www.instagram.com/**', (r) => r.fulfill({ contentType: 'text/html', body: '<p style="margin-top:200px">made-up embed</p>' }));
  await c.route('https://app.test/**', (r) => { const f = new URL(r.request().url()).pathname, p = path.join(world.live ? LIVE : DIST, f === '/' ? 'index.html' : f); return fs.existsSync(p) ? r.fulfill({ path: p }) : r.fulfill({ status: 404, body: '' }); });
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
    await q.waitForSelector('#np1'); await p.bringToFront(); await wake(p, 0).catch((e) => { if (!/context was destroyed/.test(e.message)) throw e; }); // the portal reloads on purpose when the login changes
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
  'organic numbers are the posts added up, and card, headline, rings, list and boxes agree': async () => {
    const c = await visit(), p = await login(c, 'ann'); await go(p, '[data-go=social]');
    const all = await text(p, '.kpis .kpi:nth-child(2)'); assert.match(all, /16,85,930/); assert.match(all, /From 16 of 17 posts/);
    assert.match(await text(p, '[data-socopen=ig1]'), /16,84,830 views from 14 posts/); assert.match(await text(p, '[data-socopen=fb1]'), /1,100 views from 3 posts/);
    assert.doesNotMatch(await text(p), /ads (added|included)|views from ads|video views/i);
    await go(p, '[data-socopen=ig1]'); assert.match(await text(p, '.story h2'), /^16,84,830 views from 14 posts/);
    for (const [n, v] of [[2, /16,84,830/], [3, /13,82,710/], [4, /910/]]) assert.match(await text(p, `.kpis .kpi:nth-child(${n})`), v);
    // Every ring adds up to the card: the numbers behind the parts are in their titles.
    const rings = () => p.evaluate(() => [...document.querySelectorAll('.rp-leg')].map((l) => [...l.querySelectorAll('.rp-r')].reduce((a, e) => a + Number(e.title.split(': ').pop().replace(/,/g, '')), 0)));
    await p.mouse.move(2, 2); await p.waitForTimeout(100); // off the pie: its middle names the part under the pointer
    assert.match(await text(p, '#ringMid'), /16,84,830/); assert.deepEqual(await rings(), [1684830, 1684830, 1684830]);
    await go(p, '[data-orgmetric=reach]'); assert.deepEqual(await rings(), [1382710, 1382710, 1382710]); assert.deepEqual(p.errs, []);
  },
  'pressing a part of the pie changes the headline, the cards and the posts together': async () => {
    const c = await visit(), p = await login(c, 'ann'); await go(p, '[data-go=social]'); await go(p, '[data-socopen=ig1]');
    await go(p, '.rp-r[data-v=Reels]'); // 5 of the 14 posts
    assert.match(await text(p, '.story h2'), /^6,01,725 views match/); assert.match(await text(p, '.kpis .kpi:nth-child(3)'), /4,93,825/); assert.equal(await p.locator('.ptile').count(), 5);
    await go(p, '[data-ringclear]'); assert.equal(await p.locator('.ptile').count(), 12);
    // "Likes" is a part of every post: the headline changes, the posts stay.
    await go(p, '[data-orgmetric=interactions]'); await go(p, '.rp-r[data-v=Likes]'); assert.match(await text(p, '.story h2'), /^574 interactions match/); assert.equal(await p.locator('.ptile').count(), 12);
    assert.deepEqual(p.errs, []);
  },
  'followers open for a client only when Meta gave something to show': async () => {
    const p = await login(await visit(), 'ann'); await go(p, '[data-go=social]'); await go(p, '[data-socopen=ig1]'); assert.equal(await p.locator('[data-orgmetric=followers]').count(), 0);
    const b = await login(await visit(), 'boss'); await go(b, '[data-go=social]'); await go(b, '[data-socopen=ig1]'); await go(b, '[data-orgmetric=followers]'); assert.match(await text(b, '.story'), /has not been read from Meta yet/);
    const q = await login(await visit({ audience: true }), 'ann'); await go(q, '[data-go=social]'); await go(q, '[data-socopen=ig1]'); await go(q, '[data-orgmetric=followers]');
    assert.match(await text(q, '.rp-legs'), /Women[^]*50%[^]*Men[^]*30%[^]*Not known[^]*20%/); assert.equal(await q.locator('[data-ringf]').count(), 0); assert.deepEqual([...p.errs, ...b.errs, ...q.errs], []);
  },
  'a boosted Facebook post shows its views without the ad, and an unchecked one nothing': async () => {
    const c = await visit(), p = await login(c, 'ann'); await go(p, '[data-go=social]'); await go(p, '[data-socopen=fb1]');
    for (const [n, v] of [[2, /1,100/], [3, /700/], [4, /36/]]) assert.match(await text(p, `.kpis .kpi:nth-child(${n})`), v);
    assert.match(await text(p, '.kpis .kpi:nth-child(3)'), /From 1 of 3 posts/);
    assert.deepEqual(await p.locator('.ptile').evaluateAll((l) => l.map((e) => [...e.querySelectorAll('dd')].map((x) => x.innerText).join(' '))), ['1,000 700 36', '100 — —', '— — —']);
    const note = await text(p, '.story'); assert.match(note, /1 Facebook post is not counted yet/); assert.match(note, /1 Facebook post was also run as an ad/); assert.doesNotMatch(note, /Check now/);
    const w = {}, b = await login(await visit(w), 'boss'); await go(b, '[data-go=social]'); await b.getByRole('button', { name: 'Check now' }).click(); await b.waitForTimeout(500);
    assert.deepEqual(w.sync, { mode: 'manual', range: 'last_30', scope: 'organic' }); assert.match(await text(b, 'body'), /Sync started/);
  },
  'dates without posts say so instead of showing old numbers': async () => {
    const c = await visit(), p = await login(c, 'ben'); await go(p, '[data-go=social]'); assert.match(await text(p, '.kpis .kpi:nth-child(2)'), /No posts in these dates/);
    await go(p, '[data-socopen=ig5]'); assert.match(await text(p, '.story'), /No posts were published in these dates/); assert.deepEqual(p.errs, []);
  },
  'every post box has its picture and all its numbers': async () => {
    const c = await visit(), p = await login(c, 'ann'); await go(p, '[data-go=social]'); await go(p, '[data-socopen=ig1]');
    assert.equal(await p.locator('.ptile').count(), 12); await go(p, '[data-postsmore]'); assert.equal(await p.locator('.ptile').count(), 14);
    const t = await p.locator('.ptile').first().innerText(); for (const n of ['1,20,345', '98,765', '65', '41', '17', '5', '2']) assert.ok(t.includes(n), `${n} missing in ${t}`);
    const bad = p.locator('.ptile').nth(1); await bad.scrollIntoViewIfNeeded(); await bad.locator('iframe').waitFor({ state: 'attached', timeout: 4000 });
    assert.equal(await bad.locator('iframe').getAttribute('src'), 'https://www.instagram.com/p/code1/embed/'); assert.equal(await p.locator('.ptile iframe').count(), 1);
    assert.equal(await p.locator('.peek').count(), 0); assert.deepEqual(p.errs, []);
  },
  'posts still load before the picture column exists': async () => {
    const c = await visit({ oldTable: true }), p = await login(c, 'ann'); await go(p, '[data-go=social]'); assert.equal(await p.locator('.ptile').count(), 4);
    await go(p, '[data-socopen=ig1]'); assert.equal(await p.locator('.ptile').count(), 12); assert.equal(await p.locator('.ptile img').count(), 0);
  },
  'Google Ads: a client sees only their own account, with every row counted': async () => {
    const c = await visit(), p = await login(c, 'ann'); await go(p, '[data-go=google]'); const t = await text(p);
    assert.match(t, /You spent ₹12,000 and got 15 conversions/); assert.match(t, /₹800/); assert.match(t, /4,321/); assert.match(t, /15\s*Lead forms/); // 40 campaigns x 30 days x Rs 10
    assert.equal(await p.locator('.camp-tbl tbody tr').count(), 5); await go(p, '[data-more]'); assert.equal(await p.locator('.camp-tbl tbody tr').count(), 40);
    assert.doesNotMatch(await text(p, 'body'), /Echo|Loose/); assert.deepEqual(p.errs, []);
  },
  'Google Ads: the client view hides other clients, and a client without an account has no page': async () => {
    const p = await login(await visit(), 'boss'); await go(p, '[data-go=google]'); await p.waitForSelector('[data-gopen]'); assert.equal(await p.locator('[data-gopen]').count(), 3); assert.match(await text(p), /₹12,210/);
    await go(p, '[data-go=home]'); await go(p, '[data-open=c1]'); await go(p, '.head-actions [data-present]'); await go(p, '.present-bar [data-go=google]');
    assert.match(await text(p), /₹12,000/); assert.doesNotMatch(await text(p, 'body'), /Echo|Loose|Updated/); assert.deepEqual(p.errs, []);
    const q = await login(await visit(), 'idle'); assert.equal(await q.locator('[data-go=google]').count(), 0); assert.deepEqual(q.errs, []);
  },
  'Google Ads: a super admin links an account, and a failed read says so': async () => {
    const w = {}, p = await login(await visit(w), 'boss'); await go(p, '[data-go=access]'); await go(p, '[data-tab=clients]'); await go(p, '[data-clikind=google]');
    await p.locator('[data-glink=g9]').selectOption('c2'); await p.waitForTimeout(500); assert.equal(w.glink.customer_id, 'g9'); assert.equal(w.glink.client_id, 'c2');
    w.fail = 'google_daily'; await go(p, '[data-go=google]'); await p.waitForSelector('main [data-gretry]', { timeout: 15000 }); w.fail = null;
    await go(p, 'main [data-gretry]'); await p.waitForTimeout(600); assert.match(await text(p), /₹12,210/);
  },
  'Google Ads: the live site never shows it or asks for it': async () => {
    for (const who of ['boss', 'ann']) {
      const c = await visit({ live: true }), asked = []; c.on('request', (r) => { if (/\/google_/.test(r.url())) asked.push(r.url()); });
      const p = await login(c, who); assert.equal(await p.locator('[data-go=google]').count(), 0); assert.match(await text(p, '#side'), /Google Ads[^]*Soon/);
      if (who === 'boss') { await go(p, '[data-go=access]'); await go(p, '[data-tab=clients]'); assert.equal(await p.locator('[data-clikind=facebook]').count(), 1); assert.equal(await p.locator('[data-clikind=google]').count(), 0); }
      assert.deepEqual(asked, []); assert.deepEqual(p.errs, []);
    }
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
