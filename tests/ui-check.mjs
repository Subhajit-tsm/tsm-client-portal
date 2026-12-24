// Real taps on phone, iPad and desktop sizes, on the demo data. Needs Google Chrome; starts its own server.
//   npm run test:ui            BASE=http://localhost:5199 npm run test:ui   (use a server that already runs)
import { chromium } from 'playwright-core';
import { createServer } from 'vite';
import assert from 'node:assert/strict';

process.env.VITE_API_ONLY = 'true';
const server = process.env.BASE ? null : await (await createServer({ logLevel: 'error', server: { port: 5299 } })).listen();
const BASE = process.env.BASE || 'http://localhost:5299';
const browser = await chromium.launch({ channel: 'chrome' });
const SIZES = { 'phone 360': [360, 740, true], 'phone 390': [390, 844, true], 'phone sideways': [844, 390, true], 'iPad split 600': [600, 1024, true], 'iPad 768': [768, 1024, true], 'iPad 820': [820, 1180, true], 'iPad 1024': [1024, 1366, true], 'iPad sideways': [1180, 820, true], 'laptop': [1280, 720, false], 'desktop': [1440, 900, false] };
const phoneLike = (n) => /phone|split/.test(n);
const tests = [], add = (name, sizes, who, run) => { for (const s of sizes) tests.push({ name: `${name} · ${s}`, size: s, who, run }); };
const ALL = Object.keys(SIZES), TOUCH = ALL.filter((n) => SIZES[n][2]);
const inside = async (p, sel) => { const b = await p.locator(sel).first().boundingBox(); const v = p.viewportSize(); assert.ok(b && b.x >= 0 && b.y >= 0 && b.x + b.width <= v.width + 1 && b.y + b.height <= v.height + 1, `${sel} is outside the screen: ${JSON.stringify(b)}`); };
const tap = async (p, sel) => { const l = p.locator(sel).first(); await (p.touch ? l.tap({ timeout: 4000 }) : l.click({ timeout: 4000 })); await p.waitForTimeout(250); };
const dates = (p) => p.locator('main .sub').first().innerText();

add('nothing runs off the side, on every page', ALL, 'client', async (p, n) => {
  for (const page of ['client', 'social', 'google', 'settings']) {
    await p.evaluate((v) => document.querySelector(`[data-go="${v}"]`).click(), page); await p.waitForTimeout(250);
    const w = await p.evaluate(() => [document.documentElement.scrollWidth, document.documentElement.clientWidth]);
    assert.ok(w[0] <= w[1], `${page} is ${w[0]} wide on a ${w[1]} screen (${n})`);
  }
});
add('staff pages do not run off the side', ['phone 360', 'iPad 768', 'iPad sideways', 'laptop'], 'staff', async (p) => {
  for (const page of ['home', 'apimeta', 'social', 'google', 'access', 'settings']) {
    await p.evaluate((v) => document.querySelector(`[data-go="${v}"]`).click(), page); await p.waitForTimeout(250);
    const w = await p.evaluate(() => [document.documentElement.scrollWidth, document.documentElement.clientWidth]);
    assert.ok(w[0] <= w[1], `${page} is ${w[0]} wide on a ${w[1]} screen`);
  }
});
add('each kind of result has its card, and the graph and the list follow the card picked', ALL, 'client', async (p) => {
  const card = (k) => p.locator('.rcard', { has: p.locator(`input[value="${k}"]`) });
  const pick = async (k) => { await (p.touch ? card(k).tap() : card(k).click()); await p.waitForTimeout(250); };
  const days = async () => (await p.locator('.trend .sr td:last-child').allTextContents()).reduce((a, x) => a + Number(x.replace(/\D/g, '')), 0);
  const number = (s) => Number(s.replace(/\D/g, ''));
  assert.deepEqual((await p.locator('.rname small').allInnerTexts()).slice(0, 3), ['Everything', 'Saw your ads', 'Showed interest']);
  assert.equal(await p.locator('.rcard').count(), 7);
  await pick('page_view');
  const rows = p.locator('.camp-tbl tbody tr:visible, .camp-cards .mcard:visible');
  assert.equal(await rows.count(), 1); assert.match(await rows.first().innerText(), /Website visitors[^]*website visits/);
  await pick('profile_visit');
  assert.equal(await p.evaluate(() => document.activeElement?.value), 'profile_visit', 'focus was lost');
  assert.equal(await p.locator('[data-metric=leads]').innerText(), 'Profile visits');
  assert.equal(await days(), number(await card('profile_visit').locator('b').innerText()), 'the graph and the card differ');
  await tap(p, '[data-metric=spend]');
  const paid = await days(), own = number((await card('profile_visit').locator('.rfoot').innerText()).split('·')[0]);
  assert.ok(Math.abs(paid - own) <= 31, `the graph shows ${paid}, the card ${own}`); // each day is rounded to a rupee
  await pick('reach'); await tap(p, '[data-metric=cpl]');
  const axis = await p.locator('.trend svg .axis[text-anchor=end]').allTextContents();
  assert.equal(new Set(axis.slice(0, 3)).size, 3, `the scale repeats: ${axis}`);
  const gap = await p.evaluate(() => { const c = document.querySelector('.duo .card'), s = c.querySelector('.trend svg'); return c.getBoundingClientRect().bottom - s.getBoundingClientRect().bottom; });
  assert.ok(gap >= 0 && gap < 40, `${gap}px empty under the graph`);
  await tap(p, '[data-goalall]'); assert.ok(await rows.count() >= 5, 'the list did not come back');
  assert.match(await p.locator('main .kpi').first().innerText(), /Leads/, 'the first card changed with the graph');
});
add('Google Ads: the cards, graph and campaigns work', ['phone 390', 'iPad 768', 'laptop'], 'client', async (p) => {
  await p.evaluate(() => document.querySelector('[data-go=google]').click()); await p.waitForTimeout(400);
  assert.equal(await p.locator('main .kpi').count(), 8); assert.ok(await p.locator('.trend svg').isVisible());
  assert.match(await p.locator('main').innerText(), /Click rate[^]*4\.00%/);
  await tap(p, '[data-metric=spend]'); assert.equal(await p.locator('[data-metric=spend]').getAttribute('aria-pressed'), 'true');
  await tap(p, '[data-date=top]'); await tap(p, '#pop-top [data-preset="7d"]'); await p.waitForTimeout(300);
  assert.match(await p.locator('main .sub').first().innerText(), /complete up to yesterday/); assert.equal(await p.locator('main .kpi').count(), 8);
});
add('Google Ads: staff open an account and go back', ['phone 390', 'laptop'], 'staff', async (p) => {
  await p.evaluate(() => document.querySelector('[data-go=google]').click()); await p.waitForTimeout(400);
  assert.equal(await p.locator('[data-gopen]').count(), 3);
  await tap(p, '[data-gopen="9000000001"]'); assert.match(await p.locator('main h1').innerText(), /DEMO Google A/);
  await p.goBack(); await p.waitForTimeout(300); assert.equal(await p.locator('[data-gopen]').count(), 3, 'the back button left the page');
});
add('dates open on screen, work by touch and stay when moving around', ALL, 'client', async (p) => {
  await tap(p, '[data-date=top]'); await p.waitForTimeout(300);
  await inside(p, '#pop-top [data-preset="7d"]');
  const y = new Date(Date.now() + 330 * 60000 - 864e5).toISOString().slice(0, 10);
  assert.equal(await p.locator('#pop-top [data-cto]').getAttribute('max'), y, 'today can be picked');
  await tap(p, '#pop-top [data-preset="7d"]'); await p.waitForTimeout(300);
  const seven = await dates(p);
  assert.match(seven, /complete up to yesterday/);
  await p.locator('[data-acctsel]').selectOption({ index: 1 }); await p.waitForTimeout(300);
  assert.equal(await dates(p), seven, 'dates changed with the account');
  await p.evaluate(() => document.querySelector('[data-go=social]').click()); await p.waitForTimeout(400);
  assert.equal(await dates(p), seven, 'dates changed on Social');
});
add('every menu entry has a name, also with Reduce Motion on', ALL.filter((n) => !phoneLike(n)), 'client', async (p) => {
  assert.equal(await p.locator('#side').evaluate((e) => getComputedStyle(e).visibility), 'visible');
  const names = await p.locator('#side .nav-item:visible').evaluateAll((l) => l.map((e) => e.innerText.trim()));
  assert.ok(names.length >= 4 && names.every(Boolean), `blank menu entries: ${JSON.stringify(names)}`);
});
add('the menu drawer opens, locks the page and closes', TOUCH.filter(phoneLike), 'client', async (p) => {
  await tap(p, '[data-side=open]'); await p.waitForTimeout(350);
  await p.locator('#side [data-go=settings]').scrollIntoViewIfNeeded();
  await inside(p, '#side [data-go=settings]');
  assert.ok(await p.evaluate(() => document.querySelector('.main').inert));
  const names = await p.locator('#side [data-acct]').evaluateAll((l) => l.map((e) => e.innerText));
  assert.equal(new Set(names).size, names.length, `accounts share a name: ${names}`);
  await tap(p, '#side [data-side=close]');
  assert.equal(await p.evaluate(() => document.querySelector('.main').inert), false);
});
add('mail and bell boxes fit the screen, and low money is announced at once', ALL, 'client', async (p) => {
  await tap(p, '[data-menu=mail]'); await inside(p, '.menu-pop');
  await tap(p, '[data-menu=bell]'); await inside(p, '.menu-pop');
  assert.match(await p.locator('.menu-pop').innerText(), /running low/);
  assert.match(await p.locator('main .status-line').innerText(), /running low/);
});
add('a tapped day stays readable on the graph', TOUCH, 'client', async (p) => {
  const g = p.locator('.trend #hit'); await g.scrollIntoViewIfNeeded(); await g.tap(); await p.waitForTimeout(300);
  assert.ok(await p.locator('.trend .tip.show').isVisible());
});
add('a page keeps its place when something is pressed', ['phone 390', 'iPad 820', 'desktop'], 'client', async (p) => {
  await p.evaluate(() => document.querySelector('[data-metric=spend]').scrollIntoView({ block: 'center' })); await p.waitForTimeout(200);
  const before = await p.evaluate(() => scrollY); assert.ok(before > 0); await tap(p, '[data-metric=spend]');
  const moved = Math.abs(await p.evaluate(() => scrollY) - before); assert.ok(moved < 5, `the page jumped ${moved}px`);
  assert.equal(await p.evaluate(() => document.activeElement?.dataset.metric), 'spend', 'focus was lost');
});
add('posts are boxes side by side, two on a phone, three on an iPad, four on a laptop', ALL, 'client', async (p, n) => {
  await p.evaluate(() => document.querySelector('[data-go=social]').click()); await p.waitForTimeout(400);
  await p.evaluate(() => document.querySelector('[data-socopen]').click()); await p.waitForTimeout(400);
  const [cols, cut, wide] = await p.evaluate(() => { const g = document.querySelector('.pgrid'); return [getComputedStyle(g).gridTemplateColumns.split(' ').length, [...g.querySelectorAll('dl,ul,dl div')].filter((e) => e.scrollWidth > e.clientWidth + 1).length, document.documentElement.scrollWidth <= document.documentElement.clientWidth]; });
  assert.equal(cols, SIZES[n][0] <= 640 ? 2 : SIZES[n][0] < 1280 ? 3 : 4); assert.equal(cut, 0, 'numbers are cut off'); assert.ok(wide);
});
add('social numbers are the posts added up, with no ad numbers', ['phone 390', 'desktop'], 'client', async (p) => {
  await p.evaluate(() => document.querySelector('[data-go=social]').click()); await p.waitForTimeout(400);
  await p.evaluate(() => document.querySelector('[data-socopen=demo-fb]').click()); await p.waitForTimeout(400);
  while (await p.locator('[data-postsmore]').count()) { await p.evaluate(() => document.querySelector('[data-postsmore]').click()); await p.waitForTimeout(150); }
  const [cards, posts, blank] = await p.evaluate(() => { const n = (e) => Number(e.innerText.replace(/,/g, '')) || 0; return [[...document.querySelectorAll('.kpis .kpi-val')].slice(1).map(n), [1, 2, 3].map((i) => [...document.querySelectorAll(`.ptile dl div:nth-child(${i}) dd`)].reduce((s, e) => s + n(e), 0)), [...document.querySelectorAll('.ptile dd')].filter((e) => e.innerText === '—').length]; });
  assert.deepEqual(cards, posts); assert.equal(blank, 2, 'the boosted post shows its reach or interactions');
  assert.doesNotMatch(await p.locator('main').innerText(), /ads (added|included)|views from ads|video views/i);
});
add('the ring pie: fields are picked, pressed and compared, and the page does not grow', ALL, 'client', async (p, n) => {
  await p.evaluate(() => document.querySelector('[data-go=social]').click()); await p.waitForTimeout(400);
  await p.evaluate(() => document.querySelector('[data-socopen=demo-ig]').click()); await p.waitForTimeout(400);
  const tall = () => p.evaluate(() => Math.round(document.querySelector('.rp-card').offsetHeight));
  const fits = async (what) => { const w = await p.evaluate(() => [document.documentElement.scrollWidth, document.documentElement.clientWidth]); assert.ok(w[0] <= w[1], `${what} is ${w[0]} wide on ${w[1]}`); };
  const three = await tall(); assert.equal(await p.locator('#ringSvg g').count(), 3);
  await tap(p, '[data-ringpick]'); await fits('the picker'); assert.equal(await p.locator('.rp-tile').count(), 4);
  await tap(p, '[data-ringadd=time]'); assert.ok(await p.locator('.rpick').isVisible(), 'the picker closed by itself');
  await tap(p, '.rp-foot [data-ringpick]'); assert.equal(await p.locator('#ringSvg g').count(), 4); await fits('four rings');
  if (SIZES[n][0] >= 1280) assert.equal(await tall(), three, 'four rings are taller than three');
  const cut = await p.evaluate(() => [...document.querySelectorAll('.rp-r b')].filter((e) => e.scrollWidth > e.clientWidth + 1).length); assert.equal(cut, 0);
  await tap(p, '.rp-r[data-v=Reels]'); assert.match(await p.locator('.story h2').innerText(), /match what you picked/); await tap(p, '[data-ringclear]');
  await tap(p, '[data-ringcmp]'); assert.equal(await p.locator('[data-ringcmp]').getAttribute('aria-pressed'), 'true'); await fits('compare');
  await p.evaluate(() => document.querySelector('[data-orgmetric=followers]').click()); await p.waitForTimeout(300);
  assert.match(await p.locator('.rp-legs').innerText(), /25–34[^]*Women/); await fits('followers');
});
add('Back returns from one social page to the list', ['phone 390', 'desktop'], 'client', async (p) => {
  await p.evaluate(() => document.querySelector('[data-go=social]').click()); await p.waitForTimeout(400);
  await p.evaluate(() => document.querySelector('[data-socopen]').click()); await p.waitForTimeout(300);
  assert.match(await p.locator('main h1').innerText(), /DEMO/);
  await p.goBack(); await p.waitForTimeout(300);
  assert.equal(await p.locator('main h1').innerText(), 'Your social pages');
});
add('client view shows one client and no staff parts', ['iPad 820', 'desktop'], 'staff', async (p) => {
  await p.evaluate(() => document.querySelector('[data-open="demo-client-a"]').click()); await p.waitForTimeout(400);
  await tap(p, '[data-present]');
  assert.equal(await p.locator('#side,[data-menu=bell],[data-refresh]').count(), 0);
  assert.doesNotMatch(await p.locator('body').innerText(), /Demo Client [B-E]/);
  assert.match(await p.locator('.summary').innerText(), /^You spent/);
  // Browser Back and a reload stay in the client view: only Exit leaves it.
  await p.goBack(); await p.waitForTimeout(250); await p.goBack().catch(() => {}); await p.waitForTimeout(250);
  assert.equal(await p.locator('#side').count(), 0, 'Back showed a staff page');
  await p.reload(); await p.waitForSelector('main .kpi-val');
  assert.equal(await p.locator('#side').count(), 0, 'a reload showed a staff page');
  assert.doesNotMatch(await p.locator('body').innerText(), /Demo Client [B-E]/);
  await tap(p, 'header [data-present]');
  assert.equal(await p.locator('#side').count(), 1);
});
add('good and bad news can be read on the green card', ['phone 390', 'desktop'], 'client', async (p) => {
  const low = await p.evaluate(() => ['good', 'care', 'n'].filter((k) => { const e = document.querySelector('.kpi.hero .tone'); e.className = `tone ${k}`; return getComputedStyle(e).color !== 'rgb(255, 255, 255)'; }));
  assert.deepEqual(low, []);
});
add('big amounts are never broken in the middle', ['phone 360', 'phone 390', 'iPad 768', 'iPad sideways'], 'client', async (p) => {
  const bad = await p.evaluate(() => [...document.querySelectorAll('.kpis .kpi-val')].filter((e) => { e.textContent = '₹1,23,45,678'; e.classList.add('long'); return e.scrollWidth > e.clientWidth + 1 || e.offsetHeight > 40; }).length);
  assert.equal(bad, 0);
});
add('the keyboard starts on the title of a new page', ['desktop', 'iPad 820'], 'client', async (p) => {
  await p.evaluate(() => document.querySelector('[data-go=social]').click()); await p.waitForTimeout(700);
  assert.equal(await p.evaluate(() => document.activeElement?.id), 'pageTitle');
});
add('paper shows one client, the graph name and every balance', ['desktop', 'iPad 820'], 'client', async (p) => {
  await p.evaluate(() => window.dispatchEvent(new Event('beforeprint'))); await p.emulateMedia({ media: 'print' }); await p.waitForTimeout(300);
  assert.match(await p.title(), /^Demo Client A - Meta Ads report/);
  const text = await p.locator('main').innerText();
  assert.match(text, /Day by day: leads/); assert.match(text, /Deferred Settlement/);
  assert.equal(await p.locator('button:visible').count(), 0, 'buttons on paper');
  await p.emulateMedia({ media: 'screen' }); await p.evaluate(() => window.dispatchEvent(new Event('afterprint')));
  assert.match(await p.title(), /TSM Client Portal/);
});
add('dialog buttons are visible without scrolling', ['phone 360', 'iPad sideways', 'laptop'], 'staff', async (p) => {
  await p.evaluate(() => document.querySelector('[data-go=access]').click()); await p.waitForTimeout(400);
  await tap(p, '.head [data-modal=invite]'); await p.waitForTimeout(350);
  await inside(p, '#modalSubmit');
});
add('sign out asks first', ['iPad 820'], 'client', async (p) => {
  await tap(p, '#side [data-signout]');
  assert.ok(await p.locator('dialog.ask').isVisible());
});

let failed = 0, next = 0;
const one = async (t) => {
  const [width, height, touch] = SIZES[t.size];
  const ctx = await browser.newContext({ viewport: { width, height }, hasTouch: touch, isMobile: touch, reducedMotion: 'reduce' });
  const p = await ctx.newPage(); p.touch = touch;
  const errs = []; p.on('pageerror', (e) => errs.push(String(e)));
  try {
    await p.goto(`${BASE}/?demo=1${t.who === 'client' ? '&as=client' : ''}`); await p.waitForSelector('main .kpi-val'); await p.waitForTimeout(200);
    await t.run(p, t.size); assert.deepEqual(errs, []);
    console.log('ok  ', t.name);
  } catch (e) { failed++; console.log('FAIL', t.name, '\n     ', String(e.message || e).split('\n')[0]); }
  await ctx.close();
};
await Promise.all(Array.from({ length: 4 }, async () => { while (next < tests.length) await one(tests[next++]); }));
await browser.close(); await server?.close();
console.log(`${tests.length - failed} of ${tests.length} passed`);
process.exit(failed ? 1 : 0);
