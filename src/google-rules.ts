// Rules behind the Google Ads page, kept free of the DOM so they can be tested.
export interface GSum { spend: number; impressions: number; clicks: number; conversions: number; conversions_value: number; video_views: number }
export interface GRow extends GSum { customer_id: string; date: string; campaign_id: string; campaign_name: string | null; campaign_status: string | null; channel_type: string | null }
export interface GConv { action_id: string; action_name: string | null; category: string | null; conversions: number; conversions_value: number }
export interface GReach { date_start: string; date_stop: string; unique_users: number | null; frequency: number | null }

const KEYS = ['spend', 'impressions', 'clicks', 'conversions', 'conversions_value', 'video_views'] as const
const none = (): GSum => ({ spend: 0, impressions: 0, clicks: 0, conversions: 0, conversions_value: 0, video_views: 0 })
const add = (t: GSum, r: GSum) => { for (const k of KEYS) t[k] += r[k] }
export const addUpG = (rows: GSum[]): GSum => rows.reduce((t: GSum, r) => { add(t, r); return t }, none())

// One line per campaign, most money first. Name and status are those of its latest day.
export function googleCampaigns(rows: GRow[]): GRow[] {
  const m = new Map<string, GRow>()
  for (const r of rows) {
    const k = `${r.customer_id}|${r.campaign_id}`, t = m.get(k)
    if (!t) { m.set(k, { ...r }); continue }
    add(t, r)
    if (r.date > t.date) Object.assign(t, { date: r.date, campaign_name: r.campaign_name, campaign_status: r.campaign_status, channel_type: r.channel_type })
  }
  return [...m.values()].sort((a, b) => b.spend - a.spend)
}

export function googleDays(rows: GRow[]): (GSum & { date: string })[] {
  const m = new Map<string, GSum & { date: string }>()
  for (const r of rows) { if (!m.has(r.date)) m.set(r.date, { date: r.date, ...none() }); add(m.get(r.date)!, r) }
  return [...m.values()].sort((a, b) => a.date.localeCompare(b.date))
}

// PERFORMANCE_MAX -> Performance max
export const plain = (s: string | null): string => { const t = (s ?? '').toLowerCase().replace(/_/g, ' '); return t.charAt(0).toUpperCase() + t.slice(1) }
const KIND: Record<string, string> = { SUBMIT_LEAD_FORM: 'Lead forms', PHONE_CALL_LEAD: 'Phone calls', PURCHASE: 'Purchases', SIGNUP: 'Sign-ups', CONTACT: 'Contacts', BOOK_APPOINTMENT: 'Bookings', REQUEST_QUOTE: 'Quote requests' }
// Conversions by type. A type Google does not name goes under the name the account gave it.
export function googleKinds(rows: GConv[]): { label: string; conversions: number; value: number }[] {
  const m = new Map<string, { label: string; conversions: number; value: number }>()
  for (const r of rows) {
    const label = KIND[r.category ?? ''] ?? (!r.category || ['DEFAULT', 'UNKNOWN', 'UNSPECIFIED'].includes(r.category) ? r.action_name || 'Other' : plain(r.category))
    const t = m.get(label) ?? { label, conversions: 0, value: 0 }
    t.conversions += r.conversions; t.value += r.conversions_value; m.set(label, t)
  }
  return [...m.values()].filter((k) => k.conversions > 0).sort((a, b) => b.conversions - a.conversions)
}

// Reach counts people, so it exists only for the exact dates Google was asked about.
export const reachFor = (list: GReach[], from: string, to: string): GReach | null => list.find((r) => r.date_start === from && r.date_stop === to && r.unique_users != null) ?? null
