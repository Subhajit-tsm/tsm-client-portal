import test from 'node:test';
import assert from 'node:assert/strict';
import { pickResult, windows, addDays, dayIn, toRow } from './lib.mjs';

test('pickResult follows priority and never adds action types', () => {
  const r = pickResult([
    { action_type: 'lead', value: '3' },
    { action_type: 'onsite_conversion.lead_grouped', value: '5' },
  ]);
  assert.deepEqual(r, { leads: 5, result_action: 'onsite_conversion.lead_grouped' });
  assert.deepEqual(pickResult(undefined), { leads: 0, result_action: null });
});

test('windows are contiguous, at most 31 days, and cover the range', () => {
  const w = windows('2026-01-01', '2026-03-10');
  assert.equal(w[0][0], '2026-01-01');
  assert.equal(w.at(-1)[1], '2026-03-10');
  for (let i = 1; i < w.length; i++) assert.equal(w[i][0], addDays(w[i - 1][1], 1));
  for (const [s, e] of w) assert.ok((new Date(e) - new Date(s)) / 864e5 <= 30);
  assert.deepEqual(windows('2026-05-05', '2026-05-05'), [['2026-05-05', '2026-05-05']]);
});

test('dayIn uses the account timezone, not UTC', () => {
  const t = new Date('2026-12-16T20:00:00Z'); // 01:30 on 17 Dec in IST
  assert.equal(dayIn('Asia/Kolkata', t), '2026-12-17');
  assert.equal(dayIn('UTC', t), '2026-12-16');
});

test('toRow maps Meta fields', () => {
  const row = toRow({ date_start: '2026-12-01', campaign_id: '9', spend: '12.50', clicks: '4',
    inline_link_clicks: '3', impressions: '100', actions: [{ action_type: 'lead', value: '2' }] },
    new Map([['9', 'ACTIVE']]), 'INR');
  assert.equal(row.spend, 12.5);
  assert.equal(row.leads, 2);
  assert.equal(row.campaign_status, 'ACTIVE');
  assert.equal(row.link_clicks, 3);
});
