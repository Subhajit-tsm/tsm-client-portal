// What the Social page counts, in one place: the posts published in the chosen dates, added up, without ads.
// Instagram's post numbers never include ads. Facebook's do when a post was boosted: the sync saves the ad part of its views as
// post_media_view_ads. Meta gives no ad part for reach, likes, comments and shares, so a boosted post shows none of those.
import type { OrgDay } from './org-buckets'

export type Platform = 'facebook' | 'instagram'
export type PostKey = 'views' | 'reach' | 'interactions'
export const POST_KEYS: PostKey[] = ['views', 'reach', 'interactions']

// One post's numbers under one set of names. undefined = Meta gave no number we may show, which is not the same as 0.
export interface PostNumbers { views?: number; reach?: number; interactions?: number; likes?: number; comments?: number; shares?: number; saves?: number; blank?: 'boosted' | 'unchecked' }
export function postNumbers(platform: string, m: Partial<Record<string, number>> | null | undefined): PostNumbers {
  const x = m ?? {}
  if (platform !== 'facebook') return { views: x.views, reach: x.reach, interactions: x.total_interactions, likes: x.likes, comments: x.comments, shares: x.shares, saves: x.saved }
  const ads = x.post_media_view_ads
  if (ads == null) return { blank: 'unchecked' }
  const views = x.post_media_view == null ? undefined : x.post_media_view - ads
  if (ads > 0) return { views, blank: 'boosted' }
  return { views, reach: x.post_total_media_view_unique, interactions: (x.reactions ?? 0) + (x.comments ?? 0) + (x.shares ?? 0), likes: x.reactions, comments: x.comments, shares: x.shares }
}

// One line of api_organic_post_totals (migration 0030): the posts of one account, or of one account on one day. *_n = posts behind that sum.
export type PostSum = { object_id: string; day: string | null; posts: number; unchecked: number } & Record<PostKey, number | null> & Record<`${PostKey}_n`, number>
export type PostTotal = Omit<PostSum, 'object_id' | 'day'>
export function addUp(rows: PostSum[]): PostTotal {
  const t: PostTotal = { posts: 0, unchecked: 0, views: null, reach: null, interactions: null, views_n: 0, reach_n: 0, interactions_n: 0 }
  for (const r of rows) {
    t.posts += r.posts; t.unchecked += r.unchecked
    for (const k of POST_KEYS) { t[`${k}_n`] += r[`${k}_n`]; if (r[k] != null) t[k] = (t[k] ?? 0) + r[k]! }
  }
  if (!t.posts) for (const k of POST_KEYS) t[k] = 0 // no posts is a real 0; posts without a number stay unknown
  return t
}
// The same number for the period before, only when every post of both periods is counted.
export const beforeOf = (now: PostTotal, was: PostTotal | null | undefined, k: PostKey): number | undefined =>
  (was && was.posts > 0 && now.posts > 0 && was[`${k}_n`] === was.posts && now[`${k}_n`] === now.posts ? was[k] ?? undefined : undefined)
// Day lines as rows for the graph. A day without posts has no row, so it stays an empty slot.
export const postDays = (rows: PostSum[]): OrgDay[] => rows.flatMap((r) => (['posts', ...POST_KEYS] as const)
  .flatMap((metric) => (r.day && r[metric] != null ? [{ date: r.day, metric, value: r[metric]! }] : [])))
// The smallest range of the sync that reaches back to a date, for reading its posts again.
export const syncRange = (from: string, today: string): string => {
  const days = (Date.parse(today) - Date.parse(from)) / 864e5
  return [30, 90, 180, 365].map((n) => [n, `last_${n}`] as const).find(([n]) => days <= n)?.[1] ?? 'lifetime'
}
