// Pure helpers for the Meta API sync (no network, no database): easy to test.

// Result action types, in the order Ads Manager's "Results" usually follows. First one present wins.
// Fallback only: resultOf() below uses Meta's own result first. Picking per row counts a stray lead or chat as the
// result of an awareness campaign, and hides a day's real results behind one action of a higher-ranked type.
export const RESULT_PRIORITY = [
  'onsite_conversion.lead_grouped',
  'lead',
  'offsite_conversion.fb_pixel_lead',
  'offsite_conversion.fb_pixel_complete_registration',
  'offsite_conversion.fb_pixel_purchase',
  'onsite_conversion.messaging_conversation_started_7d',
  'click_to_call_native_call_placed',
];

export function pickResult(actions) {
  for (const type of RESULT_PRIORITY) {
    const hit = (actions ?? []).find((a) => a.action_type === type);
    if (hit) return { leads: Math.round(Number(hit.value) || 0), result_action: type };
  }
  return { leads: 0, result_action: null };
}

// Extra insights fields that carry Meta's own answer to "what was this campaign bought for, and how much of it came in".
export const GOAL_FIELDS = 'objective,results,reach';
const AWARENESS = new Set(['OUTCOME_AWARENESS', 'BRAND_AWARENESS', 'REACH']);

// The result Ads Manager shows for this campaign and day. Meta sends results: [{ indicator: 'actions:<type>', values: [{ value,
// attribution_windows }] }]; the indicator is there on a day without results too, so that day keeps its type and its spend counts.
// formOnly: the campaign's ads all use an instant form. Ads Manager then counts form leads only, but lead_grouped also holds leads
// given in the Page chat (onsite_conversion.lead), so those are taken off. They stay readable in the saved actions.
export const chatLeads = (r) => Number((r.actions ?? []).find((a) => a.action_type === 'onsite_conversion.lead')?.value) || 0;
export function resultOf(r, formOnly = false) {
  const list = Array.isArray(r.results) ? r.results : [];
  const type = list.length === 1 ? String(list[0].indicator ?? '').replace(/^(actions|conversions):/, '') : '';
  if (type && type !== 'mixed') {
    const values = list[0].values ?? [];
    const v = values.find((x) => (x.attribution_windows ?? ['default']).includes('default')) ?? values[0];
    return { leads: Math.round(Number(v?.value) || 0), result_action: type };
  }
  // No usable answer: an awareness campaign still never counts leads or chats.
  if (AWARENESS.has(r.objective)) return { leads: Math.round(Number(r.reach) || 0), result_action: 'reach' };
  const hit = pickResult(r.actions);
  if (formOnly && hit.result_action === 'onsite_conversion.lead_grouped') hit.leads = Math.max(0, hit.leads - chatLeads(r));
  return hit;
}

// Meta's long-range reports send a row for every campaign on every day, also when it did not run; saving those would fill the
// database. A day without spend or views can still hold a late lead, so a row is empty only when nothing at all is in it.
export const hasData = (r) => [r.spend, r.impressions, r.clicks, r.inline_link_clicks].some((v) => Number(v) > 0)
  || (r.actions ?? []).length > 0 || resultOf(r).leads > 0;

// Sync logs are public with the repo: name an account by the end of its id, never by the client's name.
export const logId = (id) => `…${String(id ?? '').slice(-4)}`;

// "YYYY-MM-DD" for a Date in an IANA timezone (the ad account's own timezone).
export function dayIn(tz, date = new Date()) {
  return new Intl.DateTimeFormat('en-CA', { timeZone: tz }).format(date);
}

export function addDays(ymd, n) {
  const d = new Date(`${ymd}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

// Same presets as the dashboard's date picker. All end yesterday at the latest (today is still moving).
// Meta keeps about 37 months, so "lifetime" starts there.
export function rangeFor(preset, yesterday, from = '', to = '') {
  const floor = addDays(yesterday, -37 * 30);
  const first = (ymd) => `${ymd.slice(0, 8)}01`;
  const ymd = /^\d{4}-\d{2}-\d{2}$/;
  let s, e = yesterday;
  const m = /^last_(\d+)$/.exec(preset);
  if (m) s = addDays(yesterday, -(Number(m[1]) - 1));
  else if (preset === 'this_month') s = first(yesterday);
  else if (preset === 'last_month') { e = addDays(first(yesterday), -1); s = first(e); }
  else if (preset === 'lifetime') s = floor;
  else if (preset === 'custom') {
    if (!ymd.test(from) || !ymd.test(to)) throw new Error('custom range needs from and to as YYYY-MM-DD');
    s = from; e = to;
  } else throw new Error(`bad range ${preset}`);
  if (e > yesterday) e = yesterday;
  if (s < floor) s = floor;
  if (s > e) throw new Error(`empty range ${s}..${e}`);
  return [s, e];
}

// Split start..stop (inclusive) into windows of at most `size` days (the database allows 31).
export function windows(start, stop, size = 31) {
  const out = [];
  for (let s = start; s <= stop; s = addDays(s, size)) {
    const e = addDays(s, size - 1);
    out.push([s, e < stop ? e : stop]);
  }
  return out;
}

// One Meta insights row -> one api_daily_insights row.
export function toRow(r, status, currency, formOnly = false) {
  const { leads, result_action } = resultOf(r, formOnly);
  return {
    date: r.date_start,
    campaign_id: r.campaign_id,
    campaign_name: r.campaign_name ?? null,
    campaign_status: status.get(r.campaign_id) ?? 'UNKNOWN',
    spend: Number(r.spend) || 0,
    leads,
    result_action,
    clicks: Number(r.clicks) || 0,
    link_clicks: Number(r.inline_link_clicks) || 0,
    impressions: Number(r.impressions) || 0,
    currency,
    actions: r.actions ?? null,
  };
}

// ---- Speed helpers (Phase 1) ------------------------------------------------------------------

// Run fn over items with at most n in flight. Results keep item order; errors are returned, not thrown.
export async function pool(items, n, fn) {
  const out = new Array(items.length);
  let next = 0;
  async function worker() {
    while (next < items.length) {
      const i = next++;
      try { out[i] = { ok: true, value: await fn(items[i], i) }; }
      catch (e) { out[i] = { ok: false, error: e }; }
    }
  }
  await Promise.all(Array.from({ length: Math.min(n, items.length) }, worker));
  return out;
}

// How long to pause (ms) before the next call, from Meta's usage headers.
// x-business-use-case-usage: {"<id>":[{"call_count":n,"total_cputime":n,"total_time":n,"estimated_time_to_regain_access":minutes}]}
// x-ad-account-usage: {"acc_id_util_pct":n}   x-app-usage: {"call_count":n,"total_cputime":n,"total_time":n}
// Under 50% of any budget: no pause. 50-90%: ramp up to 10 s. Blocked: wait the minutes Meta asks for.
export function throttleDelay(headers) {
  const get = (k) => {
    const v = typeof headers?.get === 'function' ? headers.get(k) : headers?.[k];
    if (!v) return null;
    try { return JSON.parse(v); } catch { return null; }
  };
  let pct = 0, regainMin = 0;
  const buc = get('x-business-use-case-usage');
  if (buc) for (const list of Object.values(buc)) for (const u of list ?? []) {
    pct = Math.max(pct, u.call_count ?? 0, u.total_cputime ?? 0, u.total_time ?? 0);
    regainMin = Math.max(regainMin, u.estimated_time_to_regain_access ?? 0);
  }
  const acc = get('x-ad-account-usage');
  if (acc) pct = Math.max(pct, acc.acc_id_util_pct ?? 0);
  const app = get('x-app-usage');
  if (app) pct = Math.max(pct, app.call_count ?? 0, app.total_cputime ?? 0, app.total_time ?? 0);
  if (regainMin > 0) return regainMin * 60_000;
  if (pct < 50) return 0;
  return Math.round(Math.min(1, (pct - 50) / 40) * 10_000);
}

// Split start..stop into chunks of at most `size` days (async report jobs: one per chunk).
export const chunks = (start, stop, size = 366) => windows(start, stop, size);

// Sum account-level daily spend rows ({date_start, spend}) into a 31-day window's expected total.
export function spendIn(dailyTotals, s, e) {
  let t = 0;
  for (const r of dailyTotals) if (r.date_start >= s && r.date_start <= e) t += Number(r.spend) || 0;
  return Math.round(t * 100) / 100;
}

// ---- Organic helpers -------------------------------------------------------------------------

// Page / IG "day" insights response -> flat rows {date, metric, value}. end_time is the END of the day
// (next midnight in the page's timezone), so the day it describes is the previous date.
// `shift` is that step back in days.
export function flattenDaily(data, shift = -1) {
  const out = [];
  for (const m of data ?? []) {
    for (const v of m.values ?? []) {
      if (!v.end_time || typeof v.value !== 'number') continue;
      out.push({ date: addDays(v.end_time.slice(0, 10), shift), metric: m.name, value: v.value });
    }
  }
  return out;
}

// Days of start..stop that still have to be read: every day not stored yet, plus the last `redo` days, which Meta still revises.
export function daysToRead(start, stop, stored, redo = 7) {
  const out = [], from = addDays(stop, -(redo - 1));
  for (let d = start; d <= stop; d = addDays(d, 1)) if (d >= from || !stored.has(d)) out.push(d);
  return out;
}

// The part of an Instagram total that came from ads: total_value split by media_product_type -> {metric: value}.
// No entry when Meta gave a total but no split: unknown is not the same as 0.
export function igAdValues(data) {
  const out = {};
  for (const m of data ?? []) {
    const total = m.total_value?.value, results = m.total_value?.breakdowns?.flatMap((b) => b.results ?? []) ?? [];
    if (results.length) out[m.name] = results.filter((r) => r.dimension_values?.includes('AD')).reduce((s, r) => s + (Number(r.value) || 0), 0);
    else if (total === 0) out[m.name] = 0;
  }
  return out;
}

// The part of a Page's daily views that came from ads: page_media_view split by is_from_ads -> [{date, value}].
// A day is marked with the day after, like every Page number. Meta leaves out a part that is zero, so a day with only the
// other part has 0 ad views, and a day with no part at all is not reported here.
const adParts = (v) => (v.value && typeof v.value === 'object' ? Object.entries(v.value) : [[v.is_from_ads, v.value]])
  .filter(([from, value]) => from !== undefined && typeof value === 'number').map(([from, value]) => [/^(1|true)$/i.test(String(from)), value]);
export function pageAdDays(data) {
  const days = new Map();
  for (const m of data ?? []) for (const v of m.values ?? []) {
    if (!v.end_time) continue;
    const date = addDays(v.end_time.slice(0, 10), -1);
    for (const [ad, value] of adParts(v)) days.set(date, (days.get(date) ?? 0) + (ad ? value : 0));
  }
  return [...days].map(([date, value]) => ({ date, value }));
}

// The part of one Facebook post's views that came from ads: post_media_view split by is_from_ads.
// undefined = Meta gave no split, which must never be read as "no ads".
export function postAdViews(data) {
  const parts = (data ?? []).flatMap((m) => m.values ?? []).flatMap(adParts);
  return parts.length ? parts.reduce((s, [ad, value]) => s + (ad ? value : 0), 0) : undefined;
}

// The still picture of an Instagram post. A video has a thumbnail; a carousel that starts with a video has no still picture.
export const igPicture = (p) => p.thumbnail_url ?? (p.media_url && !/\.mp4(\?|$)/.test(p.media_url) ? p.media_url : null);

// IG total_value metrics (one number for a since..until span) -> {metric: value}.
export function totalValues(data) {
  const out = {};
  for (const m of data ?? []) if (typeof m.total_value?.value === 'number') out[m.name] = m.total_value.value;
  return out;
}

// Lifetime post/media insights -> {metric: value}.
export function lifetimeValues(data) {
  const out = {};
  for (const m of data ?? []) {
    const v = m.values?.[0]?.value ?? m.total_value?.value;
    if (typeof v === 'number') out[m.name] = v;
  }
  return out;
}

// Followers split by one thing (age, gender, city, country) -> {"25-34": 1200}. Instagram sends a breakdown, a Page one list of names.
// null when Meta gave nothing, for example below 100 followers.
export function audienceParts(data) {
  const out = {};
  for (const m of data ?? []) {
    for (const r of m.total_value?.breakdowns?.flatMap((b) => b.results ?? []) ?? []) if (r.dimension_values?.[0] && Number(r.value) > 0) out[r.dimension_values[0]] = Number(r.value);
    const list = m.values?.at(-1)?.value; // the newest day
    if (list && typeof list === 'object') for (const [k, v] of Object.entries(list)) if (Number(v) > 0) out[k] = Number(v);
  }
  return Object.keys(out).length ? out : null;
}

// A Facebook post's reactions by type -> {react_like: 5, react_love: 2}. Meta names them like, love, haha, wow, sorry, anger.
export function reactionParts(data) {
  const v = (data ?? []).find((m) => m.name === 'post_reactions_by_type_total')?.values?.[0]?.value;
  return v && typeof v === 'object' ? Object.fromEntries(Object.entries(v).filter(([, n]) => typeof n === 'number').map(([k, n]) => [`react_${k.toLowerCase()}`, n])) : {};
}
