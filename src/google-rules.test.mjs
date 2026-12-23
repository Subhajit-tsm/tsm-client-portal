import test from 'node:test';
import assert from 'node:assert/strict';
import { addUpG, googleCampaigns, googleDays, googleKinds, plain, reachFor } from './google-rules.ts';

const row = (date, id, spend, o = {}) => ({ customer_id: '1', date, campaign_id: id, campaign_name: `c${id}`, campaign_status: 'ENABLED', channel_type: 'SEARCH', spend, impressions: 10, clicks: 2, conversions: 0.5, conversions_value: 0, video_views: 0, ...o });
const rows = [row('2026-12-02', '1', 5, { campaign_status: 'PAUSED', campaign_name: 'new' }), row('2026-12-01', '1', 5), row('2026-12-01', '2', 30), row('2026-12-01', '1', 7, { customer_id: '9' })];

test('campaigns, days and the total agree, and the latest name and status win', () => {
  const c = googleCampaigns(rows);
  assert.deepEqual(c.map((x) => [x.customer_id, x.campaign_id, x.spend, x.campaign_name, x.campaign_status]), [['1', '2', 30, 'c2', 'ENABLED'], ['1', '1', 10, 'new', 'PAUSED'], ['9', '1', 7, 'c1', 'ENABLED']]);
  assert.equal(addUpG(rows).spend, 47); assert.equal(addUpG(rows).conversions, 2);
  assert.deepEqual(googleDays(rows).map((d) => [d.date, d.spend]), [['2026-12-01', 42], ['2026-12-02', 5]]);
  assert.equal(rows[0].spend, 5, 'the loaded rows were changed');
});
test('conversion types: known names, unnamed ones by the account\'s own name, zeros left out', () => {
  const k = (category, action_name, conversions) => ({ action_id: 'x', action_name, category, conversions, conversions_value: 1 });
  assert.deepEqual(googleKinds([k('PHONE_CALL_LEAD', 'a', 1), k('SUBMIT_LEAD_FORM', 'b', 2), k('SUBMIT_LEAD_FORM', 'c', 0.5), k('DEFAULT', 'WhatsApp', 1.5), k('GET_DIRECTIONS', 'd', 0.2), k('PURCHASE', 'e', 0)]).map((x) => [x.label, x.conversions]),
    [['Lead forms', 2.5], ['WhatsApp', 1.5], ['Phone calls', 1], ['Get directions', 0.2]]);
  assert.equal(plain('PERFORMANCE_MAX'), 'Performance max');
});
test('reach only for exactly the dates Google was asked about', () => {
  const list = [{ date_start: '2026-12-01', date_stop: '2026-12-07', unique_users: 90, frequency: 1.5 }, { date_start: '2026-11-01', date_stop: '2026-11-30', unique_users: null, frequency: null }];
  assert.equal(reachFor(list, '2026-12-01', '2026-12-07').unique_users, 90);
  assert.equal(reachFor(list, '2026-12-01', '2026-12-06'), null); assert.equal(reachFor(list, '2026-11-01', '2026-11-30'), null);
});
