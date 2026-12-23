// Groups one account's saved days into bars: days up to 62 days, weeks up to a year, months beyond that.
export interface OrgDay { date: string; metric: string; value: number }
// short: a week or month at the end of the range that is not over, so its bar is lower without being worse
export interface OrgBar { from: string; to: string; short?: boolean; v: Record<string, number | undefined> }

const DAY = 864e5
const iso = (t: number) => new Date(t).toISOString().slice(0, 10)

// Starts at the first saved day; day bars start at `from` when it is given, so the graph covers the dates that were picked. A bar with no saved day keeps an undefined value, so a gap is never shown as 0.
export function orgBuckets(rows: OrgDay[], end: string, from?: string): { unit: 'day' | 'week' | 'month'; bars: OrgBar[] } {
  if (!rows.length) return { unit: 'day', bars: [] }
  const saved = rows.reduce((m, r) => (r.date < m ? r.date : m), rows[0].date)
  const start = from && from < saved && (Date.parse(end) - Date.parse(from)) / DAY < 62 ? from : saved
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
  const list = [...bars.values()], tail = list[list.length - 1]
  if (unit === 'week') tail.short = Date.parse(tail.to) - Date.parse(tail.from) < 6 * DAY
  if (unit === 'month') tail.short = iso(last + DAY).slice(0, 7) === tail.to.slice(0, 7)
  return { unit, bars: list }
}
