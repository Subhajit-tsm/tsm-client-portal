// What is left in several ad accounts together. Only prepaid accounts have a balance; an account on a
// card has none, and Meta gives no payment details at all for some. Those are counted, never guessed.
export interface AcctPay { name: string; currency: string; balance: number | null; card?: string | null }

export function paySummary(parts: AcctPay[]) {
  const totals = new Map<string, number>() // one total per currency: they cannot be added together
  let prepaid = 0, postpaid = 0, unknown = 0
  for (const p of parts) {
    if (p.balance != null) { prepaid++; totals.set(p.currency, (totals.get(p.currency) ?? 0) + p.balance) }
    else if (p.card) postpaid++
    else unknown++
  }
  return { totals: [...totals], prepaid, postpaid, unknown }
}
