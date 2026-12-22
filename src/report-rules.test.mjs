import test from 'node:test';
import assert from 'node:assert/strict';
import { monthToDate, emailScope, viewsOnly } from './report-rules.ts';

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
