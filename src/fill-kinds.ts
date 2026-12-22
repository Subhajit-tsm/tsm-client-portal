// Meta stores no result type on a day without results. That day's spend still bought the campaign's results,
// so it takes the campaign's main type. Without this, cost per result leaves out the money of every zero-result day.
interface KindRow { campaign_id: string; results: number; result_action?: string | null }
export function fillKinds<T extends KindRow>(rows: T[], isOutcome: (action: string) => boolean): T[] {
  const totals = new Map<string, Map<string, number>>()
  for (const r of rows) {
    if (!r.result_action) continue
    const m = totals.get(r.campaign_id) ?? new Map<string, number>()
    m.set(r.result_action, (m.get(r.result_action) ?? 0) + r.results)
    totals.set(r.campaign_id, m)
  }
  const main = new Map<string, string>()
  for (const [id, m] of totals) {
    main.set(id, [...m].sort((a, b) => Number(isOutcome(b[0])) - Number(isOutcome(a[0])) || b[1] - a[1])[0][0])
  }
  return rows.map((r) => (r.result_action || !main.has(r.campaign_id) ? r : { ...r, result_action: main.get(r.campaign_id) }))
}
