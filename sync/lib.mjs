// Pure helpers for the Meta API sync (no network, no database): easy to test.

// Result action types, in the order Ads Manager's "Results" usually follows. First one present wins.
// shortcut: per-row pick, not per-campaign optimization goal; compare with the MCP data and refine.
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

// "YYYY-MM-DD" for a Date in an IANA timezone (the ad account's own timezone).
export function dayIn(tz, date = new Date()) {
  return new Intl.DateTimeFormat('en-CA', { timeZone: tz }).format(date);
}

export function addDays(ymd, n) {
  const d = new Date(`${ymd}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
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
export function toRow(r, status, currency) {
  const { leads, result_action } = pickResult(r.actions);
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
