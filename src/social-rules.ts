// What the Social page counts, in one place. Meta's totals include ads; the sync saves the ad part beside each total as
// '<metric>_ads'. Views and interactions are shown without ads as soon as the ad part is known for every saved day.
import type { OrgDay } from './org-buckets'

export type Platform = 'facebook' | 'instagram'
export const VIEWS: Record<Platform, string> = { facebook: 'page_media_view', instagram: 'views' }
export const ACTS: Record<Platform, string> = { facebook: 'page_post_engagements', instagram: 'total_interactions' }
export const AD_VIEWS = 'ad_views' // made here, never saved

// One account's days. split: the ad part is known for every day that has views, so ads are taken out. Never half and half.
export function withoutAds(platform: Platform, rows: OrgDay[]): { split: boolean; rows: OrgDay[] } {
  const ads = new Map(rows.filter((r) => r.metric.endsWith('_ads')).map((r) => [`${r.date}|${r.metric}`, r.value]))
  const plain = rows.filter((r) => !r.metric.endsWith('_ads'))
  const days = plain.filter((r) => r.metric === VIEWS[platform])
  const split = days.length > 0 && days.every((r) => ads.has(`${r.date}|${r.metric}_ads`))
  if (!split) return { split, rows: plain }
  const out: OrgDay[] = []
  for (const r of plain) {
    const a = ads.get(`${r.date}|${r.metric}_ads`)
    out.push(a === undefined ? r : { ...r, value: Math.max(0, r.value - a) })
    if (r.metric === VIEWS[platform]) out.push({ ...r, metric: AD_VIEWS, value: a! })
  }
  return { split, rows: out }
}

export const sumOf = (rows: OrgDay[], metric: string): number | null => {
  const hit = rows.filter((r) => r.metric === metric)
  return hit.length ? hit.reduce((s, r) => s + r.value, 0) : null // nothing saved is not the same as 0
}
export const dayCount = (from: string, to: string) => Math.max(0, Math.round((Date.parse(to) - Date.parse(from)) / 864e5) + 1)

// Saved days of a group of accounts, from counted rows: `views` rows of `accounts` accounts over `days` days, `ads` rows with the ad part.
export function groupCover(c: { views: number; ads: number }, accounts: number, days: number) {
  const want = accounts * days
  return { full: want > 0 && c.views >= want, saved: accounts ? Math.min(days, Math.floor(c.views / accounts)) : 0, days, split: c.views > 0 && c.ads >= c.views }
}

// Meta closes a day at midnight in California, which is 12:30 or 1:30 in the afternoon in India. A day read before that is still growing.
export function stillCounting(day: string, readAt: string | null | undefined): boolean {
  return !!readAt && Date.parse(readAt) < Date.parse(`${day}T00:00:00Z`) + 32 * 36e5
}

// One post's numbers under one set of names. undefined = Meta gave no number, which is not the same as 0.
export interface PostNumbers { views?: number; reach?: number; interactions?: number; likes?: number; comments?: number; shares?: number; saves?: number }
export function postNumbers(platform: string, m: Partial<Record<string, number>> | null | undefined): PostNumbers {
  const x = m ?? {}
  if (platform !== 'facebook') return { views: x.views, reach: x.reach, interactions: x.total_interactions, likes: x.likes, comments: x.comments, shares: x.shares, saves: x.saved }
  const parts = [x.reactions, x.comments, x.shares]
  return { views: x.post_media_view, reach: x.post_total_media_view_unique, interactions: parts.every((v) => v == null) ? undefined : parts.reduce<number>((s, v) => s + (v ?? 0), 0), likes: x.reactions, comments: x.comments, shares: x.shares }
}
