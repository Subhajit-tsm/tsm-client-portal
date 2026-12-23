// Small rules behind the report pages, kept free of the DOM so they can be tested.

const at = (y: number, m: number, d: number) => new Date(y, m, d)

// "This month": the 1st up to yesterday, because today is never synced, against the same days of the month before.
// On the 1st there is no finished day yet, so it still shows the month that just ended (the sync does the same).
export function monthToDate(today: Date): { from: Date; to: Date; pFrom: Date; pTo: Date } {
  const to = at(today.getFullYear(), today.getMonth(), today.getDate() - 1)
  const y = to.getFullYear(), m = to.getMonth()
  const daysInPrev = at(y, m, 0).getDate()
  return { from: at(y, m, 1), to, pFrom: at(y, m - 1, 1), pTo: at(y, m - 1, Math.min(to.getDate(), daysInPrev)) }
}

// Accounts whose numbers go into "Email a report". On one client's page, and for a client login, only the account on
// screen: a draft addressed to one client must never carry another client's numbers.
export function emailScope<A>(accounts: A[], current: A | null | undefined, o: { staff: boolean; onClientPage: boolean }): A[] {
  if (o.staff && !o.onClientPage) return accounts
  return current ? [current] : []
}

// True when Meta says every campaign in the range was bought for views, reach, clicks or similar, not for leads or sales.
// 'result' means Meta's goal is unknown: that stays an ordinary "0 results", never dressed up as awareness.
export const viewsOnly = (kinds: { key: string; isOutcome: boolean }[]): boolean =>
  kinds.length > 0 && kinds.every((k) => !k.isOutcome && k.key !== 'result')

export interface KindTotal { key: string; label: string; plural: string; isOutcome: boolean; results: number; spend: number }

// The result the page leads with: the one most of the money went to. Leads and chats are never added into one number.
export const mainKind = <K extends KindTotal>(kinds: K[]): K | null =>
  kinds.filter((k) => k.isOutcome).sort((a, b) => b.spend - a.spend || b.results - a.results)[0] ?? null

// The results in the order people meet the ads. Stages without campaigns are left out. It says what each campaign was bought
// for, never that the same person went from one stage to the next: Meta does not tell us that.
const STAGES: [string, string, string[]][] = [
  ['saw', 'Saw your ads', ['reach', 'video_view', 'engagement']],
  ['interest', 'Showed interest', ['page_view', 'link_click', 'profile_visit', 'fb_visit']],
]
export function stagesOf<K extends KindTotal>(kinds: K[]): { key: string; title: string; kinds: K[] }[] {
  const by = (keep: (k: K) => boolean) => kinds.filter(keep).sort((a, b) => b.spend - a.spend || b.results - a.results)
  return [
    ...STAGES.map(([key, title, keys]) => ({ key, title, kinds: by((k) => keys.includes(k.key)) })),
    { key: 'contact', title: 'Contacted you or bought', kinds: by((k) => k.isOutcome) },
  ].filter((s) => s.kinds.length)
}

const pctText = (d: number) => `${Math.max(1, Math.round(Math.abs(d) * 100))}%`
const same = (d: number) => Math.abs(d) < 0.05
const list = (x: string[]) => (x.length < 2 ? x.join('') : `${x.slice(0, -1).join(', ')} and ${x[x.length - 1]}`)

// The page in one or two plain sentences. Changes under 5% read as "about the same", as on the cards.
export function summaryText(o: {
  who: string // 'You' for a client, 'This account' for staff
  spent: string
  got: string[] // '219 leads', main result first
  views?: string // only when no campaign was bought for leads or chats
  main?: { plural: string; one: string; change: number | null; costChange: number | null } | null
  vs: string // 'the previous 30 days'
}): string {
  const first = `${o.who} spent ${o.spent}${o.views ? `, and the ads were shown ${o.views} times` : o.got.length ? ` and got ${list(o.got)}` : ', but nothing came in yet'}.`
  const m = o.main
  if (!m || m.change == null) return first
  const more = same(m.change) ? `about as many ${m.plural} as in ${o.vs}` : `${pctText(m.change)} ${m.change > 0 ? 'more' : 'fewer'} ${m.plural} than in ${o.vs}`
  const cost = m.costChange == null ? '' : same(m.costChange) ? `, and each ${m.one} cost about the same` : `, and each ${m.one} cost ${pctText(m.costChange)} ${m.costChange > 0 ? 'more' : 'less'}`
  return `${first} That is ${more}${cost}.`
}

// First day of the month `back` months before the month of `day` ("YYYY-MM-DD").
export function monthStart(day: string, back = 0): string {
  const [y, m] = day.split('-').map(Number)
  const d = new Date(Date.UTC(y, m - 1 - back, 1))
  return d.toISOString().slice(0, 10)
}

// One line per calendar month, newest first, for one result type. Months without spend are left out. All spend is shown, but the
// cost of a result counts only the money that went to that result.
export function monthRows(rows: { date: string; spend: number; key: string; results: number }[], mainKey: string | null) {
  const m = new Map<string, { month: string; spend: number; spendMain: number; results: number }>()
  for (const r of rows) {
    const k = r.date.slice(0, 7)
    const x = m.get(k) ?? { month: k, spend: 0, spendMain: 0, results: 0 }
    x.spend += r.spend
    if (r.key === mainKey) { x.results += r.results; x.spendMain += r.spend }
    m.set(k, x)
  }
  return [...m.values()].filter((x) => x.spend > 0 || x.results > 0).sort((a, b) => (a.month < b.month ? 1 : -1))
    .map((x) => ({ month: x.month, spend: x.spend, results: x.results, cost: x.results > 0 ? x.spendMain / x.results : null }))
}
