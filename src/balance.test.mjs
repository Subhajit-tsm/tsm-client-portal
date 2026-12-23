import test from 'node:test';
import assert from 'node:assert/strict';
import { paySummary } from './balance.ts';

const a = (balance, card = null, currency = 'INR') => ({ name: 'x', currency, balance, card });

test('prepaid accounts are added up; card and unknown accounts are only counted', () => {
  assert.deepEqual(paySummary([a(100), a(50.5), a(null, 'Visa card'), a(null)]), { totals: [['INR', 150.5]], prepaid: 2, postpaid: 1, unknown: 1 });
});
test('an empty prepaid account counts as prepaid with 0, not as unknown', () => {
  assert.deepEqual(paySummary([a(0)]), { totals: [['INR', 0]], prepaid: 1, postpaid: 0, unknown: 0 });
});
test('currencies are never added together', () => {
  assert.deepEqual(paySummary([a(100), a(20, null, 'USD')]).totals, [['INR', 100], ['USD', 20]]);
});
