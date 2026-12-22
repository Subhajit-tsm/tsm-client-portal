import test from 'node:test';
import assert from 'node:assert/strict';
import { fillKinds } from './fill-kinds.ts';

const outcome = (a) => a !== 'reach';
const row = (campaign_id, spend, results, result_action = null) => ({ campaign_id, spend, results, result_action });

test('a zero-result day takes the campaign main type, so its spend counts in cost per result', () => {
  const rows = fillKinds([row('a', 500, 0), row('a', 400, 2, 'lead'), row('a', 300, 1, 'lead'), row('a', 100, 1, 'chat')], outcome);
  const leads = rows.filter((r) => r.result_action === 'lead');
  assert.equal(leads.reduce((s, r) => s + r.spend, 0), 1200);
  assert.equal(rows.reduce((s, r) => s + r.spend, 0), 1300); // no spend added or lost
});
test('an outcome beats a bigger non-outcome; a campaign with no results at all is left as it is', () => {
  const rows = fillKinds([row('a', 1, 0), row('a', 1, 900, 'reach'), row('a', 1, 1, 'lead'), row('b', 5, 0)], outcome);
  assert.equal(rows[0].result_action, 'lead');
  assert.equal(rows[3].result_action, null);
});
