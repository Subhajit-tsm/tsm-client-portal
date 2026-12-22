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
