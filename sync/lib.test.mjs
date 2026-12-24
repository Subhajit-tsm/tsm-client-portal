import test from 'node:test';
import assert from 'node:assert/strict';
import { hasData, daysToRead, pickResult, resultOf, logId, windows, addDays, dayIn, toRow, rangeFor, pool, throttleDelay, chunks, spendIn, flattenDaily, totalValues, lifetimeValues, pageAdDays, postAdViews, audienceParts, reactionParts } from './lib.mjs';

test('rangeFor matches the dashboard presets and never passes yesterday', () => {
  const y = '2026-12-16';
  assert.deepEqual(rangeFor('last_7', y), ['2026-12-10', y]);
  assert.deepEqual(rangeFor('last_30', y), ['2026-11-17', y]);
  assert.deepEqual(rangeFor('this_month', y), ['2026-12-01', y]);
  assert.deepEqual(rangeFor('last_month', y), ['2026-11-01', '2026-11-30']);
  assert.deepEqual(rangeFor('custom', y, '2026-10-05', '2027-01-01'), ['2026-10-05', y]);
  assert.equal(rangeFor('lifetime', y)[0], addDays(y, -37 * 30));
  assert.throws(() => rangeFor('custom', y, '', ''));
  assert.throws(() => rangeFor('nope', y));
});

test('pickResult follows priority and never adds action types', () => {
  const r = pickResult([
    { action_type: 'lead', value: '3' },
    { action_type: 'onsite_conversion.lead_grouped', value: '5' },
  ]);
  assert.deepEqual(r, { leads: 5, result_action: 'onsite_conversion.lead_grouped' });
  assert.deepEqual(pickResult(undefined), { leads: 0, result_action: null });
});

const act = (o) => Object.entries(o).map(([action_type, value]) => ({ action_type, value: String(value) }));
const res = (indicator, value) => [{ indicator, ...(value == null ? {} : { values: [{ value: String(value), attribution_windows: ['default'] }] }) }];
const CHAT = 'onsite_conversion.messaging_conversation_started_7d';

test('an awareness campaign counts reach, never the stray chat or lead it happened to bring', () => {
  const actions = act({ [CHAT]: 2, lead: 1 });
  assert.deepEqual(resultOf({ objective: 'OUTCOME_AWARENESS', results: res('reach', 5211), actions }), { leads: 5211, result_action: 'reach' });
  assert.deepEqual(resultOf({ objective: 'OUTCOME_AWARENESS', reach: '900', actions }), { leads: 900, result_action: 'reach' });
});
test('one stray form lead does not hide a day of registrations', () => {
  const type = 'offsite_conversion.fb_pixel_complete_registration';
  const actions = act({ 'onsite_conversion.lead_grouped': 1, [type]: 146 });
  assert.equal(pickResult(actions).leads, 1); // the old rule
  assert.deepEqual(resultOf({ objective: 'OUTCOME_LEADS', results: res(`actions:${type}`, 146), actions }), { leads: 146, result_action: type });
});
test('a form campaign leaves out leads given in the Page chat', () => {
  const r = { actions: act({ 'onsite_conversion.lead_grouped': 4, 'onsite_conversion.lead': 1, onsite_web_lead: 1 }) };
  assert.equal(resultOf(r, true).leads, 3);
  assert.equal(resultOf(r).leads, 4); // not a form campaign: unchanged
  assert.deepEqual(resultOf({ actions: act({ 'onsite_conversion.lead_grouped': 1, 'onsite_conversion.lead': 1 }) }, true), { leads: 0, result_action: 'onsite_conversion.lead_grouped' });
  assert.equal(resultOf({ ...r, results: res('actions:onsite_conversion.lead_grouped', 4) }, true).leads, 4); // Meta's own answer wins
});
test('a day without results keeps the campaign type, so its spend counts', () => {
  assert.deepEqual(resultOf({ results: res(`actions:${CHAT}`), actions: act({ link_click: 9 }) }), { leads: 0, result_action: CHAT });
});
test('custom conversions keep their type; unknown or several goals fall back to the old rule', () => {
  assert.equal(resultOf({ results: res('conversions:offsite_conversion.fb_pixel_custom.QualifiedLead', 66) }).result_action, 'offsite_conversion.fb_pixel_custom.QualifiedLead');
  assert.deepEqual(resultOf({ objective: 'OUTCOME_LEADS', actions: act({ lead: 3 }) }), { leads: 3, result_action: 'lead' });
  assert.deepEqual(resultOf({ results: [...res('actions:lead', 1), ...res('reach', 5)], actions: act({ lead: 1 }) }), { leads: 1, result_action: 'lead' });
});
test('the default attribution window is read, wherever it stands', () => {
  const values = [{ value: '9', attribution_windows: ['1d_click'] }, { value: '4', attribution_windows: ['default'] }];
  assert.equal(resultOf({ results: [{ indicator: 'actions:lead', values }] }).leads, 4);
});
test('only a day with nothing in it is skipped; a late lead without spend stays', () => {
  const none = { spend: '0', impressions: '0', clicks: '0', results: [{ indicator: 'reach' }], objective: 'OUTCOME_AWARENESS', reach: '0' };
  assert.equal(hasData(none), false);
  assert.equal(hasData({}), false);
  assert.equal(hasData({ ...none, spend: '0.01' }), true);
  assert.equal(hasData({ ...none, impressions: '3' }), true);
  assert.equal(hasData({ ...none, actions: [{ action_type: 'lead', value: '1' }] }), true);
  assert.equal(hasData({ spend: '0', results: [{ indicator: 'actions:lead', values: [{ value: '1' }] }] }), true);
});

test('logs show only the end of an id', () => assert.equal(logId('1234567890'), '…7890'));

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

test('pool keeps order, caps concurrency and returns errors instead of throwing', async () => {
  let live = 0, peak = 0;
  const r = await pool([1, 2, 3, 4, 5, 6], 2, async (x) => {
    live++; peak = Math.max(peak, live);
    await new Promise((res) => setTimeout(res, 5));
    live--;
    if (x === 3) throw new Error('boom');
    return x * 10;
  });
  assert.equal(peak, 2);
  assert.deepEqual(r.map((x) => (x.ok ? x.value : x.error.message)), [10, 20, 'boom', 40, 50, 60]);
});

test('throttleDelay: no pause when quiet, ramps near the limit, waits when blocked', () => {
  const h = (o) => ({ 'x-business-use-case-usage': JSON.stringify({ 1: [o] }) });
  assert.equal(throttleDelay({}), 0);
  assert.equal(throttleDelay(h({ call_count: 30, total_cputime: 10, total_time: 20 })), 0);
  assert.equal(throttleDelay(h({ call_count: 70 })), 5000);
  assert.equal(throttleDelay(h({ call_count: 95 })), 10000);
  assert.equal(throttleDelay(h({ call_count: 100, estimated_time_to_regain_access: 3 })), 180000);
  assert.equal(throttleDelay({ 'x-ad-account-usage': '{"acc_id_util_pct":90}' }), 10000);
  assert.equal(throttleDelay({ 'x-app-usage': 'not json' }), 0);
});

test('chunks cover a 3-year range in yearly pieces; spendIn sums one window', () => {
  const c = chunks('2023-11-01', '2026-12-16');
  assert.equal(c[0][0], '2023-11-01');
  assert.equal(c.at(-1)[1], '2026-12-16');
  assert.equal(c.length, 4);
  const t = [{ date_start: '2026-01-01', spend: '10.10' }, { date_start: '2026-01-31', spend: '5.05' }, { date_start: '2026-02-01', spend: '99' }];
  assert.equal(spendIn(t, '2026-01-01', '2026-01-31'), 15.15);
});

test('a gap in the middle is read again, saved older days are not', () => {
  const stored = new Set(['2026-12-01', '2026-12-02', '2026-12-05', '2026-12-10']);
  assert.deepEqual(daysToRead('2026-12-01', '2026-12-10', stored, 3), ['2026-12-03', '2026-12-04', '2026-12-06', '2026-12-07', '2026-12-08', '2026-12-09', '2026-12-10']);
});
test('organic flatteners: end_time is the next day; total and lifetime values', () => {
  const daily = flattenDaily([{ name: 'reach', values: [{ value: 12, end_time: '2026-12-16T08:00:00+0000' }, { value: 'x', end_time: '2026-12-17T08:00:00+0000' }] }]);
  assert.deepEqual(daily, [{ date: '2026-12-15', metric: 'reach', value: 12 }]);
  const ig = flattenDaily([{ name: 'reach', values: [{ value: 12, end_time: '2026-12-16T08:00:00+0000' }] }], 0);
  assert.equal(ig[0].date, '2026-12-16'); // Instagram marks the day itself
  assert.deepEqual(totalValues([{ name: 'views', total_value: { value: 40 } }, { name: 'likes' }]), { views: 40 });
  assert.deepEqual(lifetimeValues([{ name: 'reach', values: [{ value: 7 }] }, { name: 'saved', total_value: { value: 2 } }]), { reach: 7, saved: 2 });
});

test('the ad part of a Facebook post: counted when Meta gives the split, unknown when it does not', () => {
  assert.equal(postAdViews([{ name: 'post_media_view', values: [{ value: 90, is_from_ads: '1' }, { value: 10, is_from_ads: '0' }] }]), 90);
  assert.equal(postAdViews([{ values: [{ value: { 1: 90, 0: 10 } }] }]), 90);
  assert.equal(postAdViews([{ values: [{ value: 10, is_from_ads: false }] }]), 0);
  assert.equal(postAdViews([{ values: [{ value: 100 }] }]), undefined);
  assert.equal(postAdViews([]), undefined);
  assert.deepEqual(pageAdDays([{ values: [{ end_time: '2026-12-02T08:00:00+0000', value: 5, is_from_ads: '1' }, { end_time: '2026-12-02T08:00:00+0000', value: 3, is_from_ads: '0' }] }]), [{ date: '2026-12-01', value: 5 }]);
});

test('followers by group are read from both kinds of answers, and nothing is not an empty group', () => {
  const ig = [{ name: 'follower_demographics', total_value: { breakdowns: [{ dimension_keys: ['age'], results: [{ dimension_values: ['25-34'], value: 12 }, { dimension_values: ['18-24'], value: 0 }] }] } }];
  assert.deepEqual(audienceParts(ig), { '25-34': 12 });
  assert.deepEqual(audienceParts([{ name: 'page_follows_city', values: [{ value: { Pune: 1 } }, { value: { Pune: 4, Nagpur: 9 } }] }]), { Pune: 4, Nagpur: 9 });
  assert.equal(audienceParts([]), null); assert.equal(audienceParts([{ total_value: { breakdowns: [{ dimension_keys: ['age'] }] } }]), null);
});

test('reactions keep their type, and a post without them adds nothing', () => {
  assert.deepEqual(reactionParts([{ name: 'post_reactions_by_type_total', values: [{ value: { like: 5, sorry: 1 } }] }]), { react_like: 5, react_sorry: 1 });
  assert.deepEqual(reactionParts([{ name: 'post_clicks', values: [{ value: 3 }] }]), {});
});
