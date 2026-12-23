import test from 'node:test';
import assert from 'node:assert/strict';
import { monthToDate, emailScope, viewsOnly, mainKind, summaryText, monthStart, monthRows, stagesOf } from './report-rules.ts';

const ymd = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const run = (y, m, d) => Object.values(monthToDate(new Date(y, m - 1, d))).map(ymd);

test('this month ends yesterday and is compared with the same number of days', () => {
  assert.deepEqual(run(2026, 12, 22), ['2026-12-01', '2026-12-21', '2026-11-01', '2026-11-21']);
  assert.deepEqual(run(2027, 1, 2), ['2027-01-01', '2027-01-01', '2026-12-01', '2026-12-01']);
});
test('on the 1st it shows the month that just ended, also over new year', () => {
  assert.deepEqual(run(2026, 12, 1), ['2026-11-01', '2026-11-30', '2026-10-01', '2026-10-30']);
  assert.deepEqual(run(2027, 1, 1), ['2026-12-01', '2026-12-31', '2026-11-01', '2026-11-30']);
});
test('a longer month never runs past the end of a shorter one', () => {
  assert.deepEqual(run(2027, 3, 31), ['2027-03-01', '2027-03-30', '2027-02-01', '2027-02-28']);
});
test('an email from one client page, or by a client, holds only the account on screen', () => {
  const all = ['a', 'b', 'c'];
  assert.deepEqual(emailScope(all, 'b', { staff: true, onClientPage: true }), ['b']);
  assert.deepEqual(emailScope(all, 'b', { staff: false, onClientPage: false }), ['b']);
  assert.deepEqual(emailScope(all, null, { staff: true, onClientPage: true }), []);
  assert.deepEqual(emailScope(all, 'b', { staff: true, onClientPage: false }), all);
});
test('views-only needs a known goal on every campaign', () => {
  const k = (key, isOutcome = false) => ({ key, isOutcome });
  assert.equal(viewsOnly([k('reach'), k('link_click')]), true);
  assert.equal(viewsOnly([k('reach'), k('lead', true)]), false);
  assert.equal(viewsOnly([k('reach'), k('result')]), false);
  assert.equal(viewsOnly([]), false);
});

const K = (key, results, spend, isOutcome = true) => ({ key, label: key, plural: `${key}s`, isOutcome, results, spend });
test('the page leads with the result most of the money went to, never a mix', () => {
  assert.equal(mainKind([K('chat', 561, 51874), K('lead', 219, 92155)]).key, 'lead');
  assert.equal(mainKind([K('reach', 9000, 5000, false)]), null);
});
test('the summary says spent, got and better or worse in plain words', () => {
  const base = { who: 'You', spent: '₹1,000', got: ['10 leads', '3 chats'], vs: 'the previous 30 days' };
  assert.equal(summaryText({ ...base, main: { plural: 'leads', one: 'lead', change: 0.12, costChange: -0.08 } }),
    'You spent ₹1,000 and got 10 leads and 3 chats. That is 12% more leads than in the previous 30 days, and each lead cost 8% less.');
  assert.equal(summaryText({ ...base, main: { plural: 'leads', one: 'lead', change: 0.01, costChange: 0.02 } }),
    'You spent ₹1,000 and got 10 leads and 3 chats. That is about as many leads as in the previous 30 days, and each lead cost about the same.');
  assert.equal(summaryText({ ...base, got: [], main: null }), 'You spent ₹1,000, but nothing came in yet.');
  assert.equal(summaryText({ ...base, got: [], views: '7,97,345', main: null }), 'You spent ₹1,000, and the ads were shown 7,97,345 times.');
});
test('months: newest first, all spend shown, cost only from the main result', () => {
  assert.equal(monthStart('2026-01-15', 5), '2025-08-01');
  const rows = [{ date: '2026-11-30', spend: 100, key: 'lead', results: 2 }, { date: '2026-12-01', spend: 60, key: 'lead', results: 3 },
    { date: '2026-12-02', spend: 40, key: 'reach', results: 900 }, { date: '2026-10-01', spend: 0, key: 'lead', results: 0 }];
  assert.deepEqual(monthRows(rows, 'lead'), [{ month: '2026-12', spend: 100, results: 3, cost: 20 }, { month: '2026-11', spend: 100, results: 2, cost: 50 }]);
});

test('results stand in three stages, never added together, and empty stages are left out', () => {
  const k = (key, spend, isOutcome = false) => ({ key, label: key, plural: key, isOutcome, results: 1, spend });
  const s = stagesOf([k('conversation', 5, true), k('lead', 90, true), k('fb_visit', 1), k('page_view', 3), k('reach', 2), k('result', 7)]);
  assert.deepEqual(s.map((x) => [x.key, x.kinds.map((y) => y.key)]), [['saw', ['reach']], ['interest', ['page_view', 'fb_visit']], ['contact', ['lead', 'conversation']]]);
  assert.deepEqual(stagesOf([k('lead', 1, true)]).map((x) => x.key), ['contact']);
  assert.deepEqual(stagesOf([k('result', 1)]), []); // no type from Meta: never put in a stage
});
