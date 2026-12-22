// Groups one account's saved days into bars: days up to 62 days, weeks up to a year, months beyond that.
export interface OrgDay { date: string; metric: string; value: number }
export interface OrgBar { from: string; to: string; v: Record<string, number | undefined> }

const DAY = 864e5
const iso = (t: number) => new Date(t).toISOString().slice(0, 10)

// Starts at the first saved day. A bar with no saved day keeps an undefined value, so a gap is never shown as 0.
export function orgBuckets(rows: OrgDay[], end: string): { unit: 'day' | 'week' | 'month'; bars: OrgBar[] } {
  if (!rows.length) return { unit: 'day', bars: [] }
  const start = rows.reduce((m, r) => (r.date < m ? r.date : m), rows[0].date)
  const last = Date.parse(end), first = Date.parse(start), days = Math.round((last - first) / DAY) + 1
  const unit = days <= 62 ? 'day' : days <= 370 ? 'week' : 'month'
  const step = unit === 'week' ? 7 : 1
  const key = (d: string) => (unit === 'month' ? d.slice(0, 7) : Math.floor((Date.parse(d) - first) / DAY / step))
  const bars = new Map<string | number, OrgBar>()
  for (let t = first; t <= last; t += DAY) {
    const d = iso(t), b = bars.get(key(d))
    if (b) b.to = d
    else bars.set(key(d), { from: d, to: d, v: {} })
  }
  for (const r of rows) {
    const b = bars.get(key(r.date))
    if (b) b.v[r.metric] = (b.v[r.metric] ?? 0) + r.value
  }
  return { unit, bars: [...bars.values()] }
}
