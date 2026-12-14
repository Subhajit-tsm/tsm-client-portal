const T: Record<string, any[]> = {
  clients: [
    { id: 'c1', name: 'Overbooked Academy', meta_ad_account_id: '1677730166706809', currency: 'INR', portal_enabled: true, group_id: 'g1' },
    { id: 'c2', name: 'Think Surf Media (Ads)', meta_ad_account_id: '276529237823791', currency: 'INR', portal_enabled: true, group_id: null },
    { id: 'c3', name: 'Sales On Steroid', meta_ad_account_id: '1469358041611751', currency: 'INR', portal_enabled: true, group_id: 'g1' },
  ],
  client_groups: [{ id: 'g1', name: 'Test group' }],
  v_latest_account: [], sync_runs: [], meta_daily_insights: [],
}
function q(t: string) {
  const b: any = { then: (res: any) => res({ data: T[t] ?? [], error: null }) }
  for (const m of ['select','eq','not','order','limit','range','gte','lte','in','is']) b[m] = () => b
  b.maybeSingle = () => Promise.resolve({ data: (T[t] ?? [])[0] ?? null, error: null })
  return b
}
export const supabase = { from: q }
export const supabaseConfigured = true
