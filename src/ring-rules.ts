// What the ring pie on an account's Social page counts. Each field the reader picks is one ring that adds up to 100%.
// Fields about posts are exact: every post brings its own number (postNumbers, without ads), so a ring adds up to the card above it.
// Fields about followers are Meta's own counts of the followers today. Meta never gives two of them together, so they cannot be filtered.
import { postNumbers, type PostKey } from './social-rules.ts'

export type Metric = 'followers' | PostKey
export interface RangePost { post_id: string; created_at: string; media_type: string | null; metrics: Partial<Record<string, number>> | null; caption?: string | null }
export type Audience = Partial<Record<string, Record<string, number>>>
export type Filters = Partial<Record<string, string[]>>
// n = the number, rank = 0 for the biggest (darkest). rest = "other" or "not known", drawn in grey.
export interface Part { v: string; label: string; n: number; rank: number; rest?: boolean }
interface Cell { id: string; n: number; type: string; day: string; time: string; did?: string }

const DAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun']
const TIMES = ['6–9 am', '9 am–12', '12–3 pm', '3–6 pm', '6–9 pm', '9 pm–6 am']
const KIND: Record<string, string> = { REELS: 'Reels', VIDEO: 'Videos', added_video: 'Videos', IMAGE: 'Photos', added_photos: 'Photos', CAROUSEL_ALBUM: 'Carousels' }
const REACTIONS: [string, string][] = [['react_like', 'Like'], ['react_love', 'Love'], ['react_haha', 'Haha'], ['react_wow', 'Wow'], ['react_sorry', 'Sad'], ['react_anger', 'Angry']]
const REST = 'rest'

const WHAT: Record<PostKey, string> = { views: 'views', reach: 'reach', interactions: 'interactions' }
export const FIELD: Record<string, { name: string; mean: (m: Metric) => string }> = {
  age: { name: 'Age', mean: () => 'How old your followers are.' },
  gender: { name: 'Gender', mean: () => 'How many of your followers are women or men.' },
  city: { name: 'Top cities', mean: () => 'The cities where your followers live.' },
  country: { name: 'Top countries', mean: () => 'The countries where your followers live.' },
  type: { name: 'Kind of post', mean: (m) => `Which kind of post brought your ${WHAT[m as PostKey]}, such as reels or photos.` },
  day: { name: 'Day posted', mean: (m) => `The day each post went out, and how much of your ${WHAT[m as PostKey]} it brought. A day with more posts can bring more.` },
  time: { name: 'Time posted', mean: (m) => `The time each post went out (India time), and how much of your ${WHAT[m as PostKey]} it brought.` },
  top: { name: 'Top posts', mean: (m) => `The four posts that brought the most ${WHAT[m as PostKey]}.` },
  did: { name: 'What people did', mean: () => 'Whether people liked, commented, shared or saved.' },
  react: { name: 'Type of reaction', mean: () => 'Which reaction people picked on your posts: like, love, haha, wow, sad or angry.' },
}
// Rings whose slices can be pressed to look at only that group.
export const canFilter = (f: string) => ['type', 'day', 'time', 'top', 'did'].includes(f)

// The fields that have real numbers for this account now. A field without numbers is not offered.
export function fieldsFor(platform: string, m: Metric, posts: RangePost[], aud: Audience | null | undefined): string[] {
  if (m === 'followers') return ['age', 'gender', 'city', 'country'].filter((f) => Object.keys(aud?.[f] ?? {}).length)
  return [...(m === 'interactions' ? ['did'] : []), 'type', 'day', 'time', 'top', ...(platform === 'facebook' && m === 'interactions' && reactions(platform, posts).length ? ['react'] : [])]
}

const dayTime = (iso: string) => {
  const d = new Date(Date.parse(iso) + 330 * 6e4), h = d.getUTCHours() // IST, whatever the browser's time zone is
  return { day: DAYS[(d.getUTCDay() + 6) % 7], time: h < 6 || h >= 21 ? TIMES[5] : TIMES[Math.floor((h - 6) / 3)] }
}
// One line per post; for interactions one line per post and per thing people did.
const cells = (platform: string, m: PostKey, posts: RangePost[]): Cell[] => posts.flatMap((p): Cell[] => {
  const v = postNumbers(platform, p.metrics), n = v[m]
  if (n == null) return []
  const c = { id: p.post_id, type: KIND[p.media_type ?? ''] ?? 'Text and links', ...dayTime(p.created_at) }
  if (m !== 'interactions') return [{ ...c, n }]
  const did: [string, number][] = [[platform === 'facebook' ? 'Reactions' : 'Likes', v.likes ?? 0], ['Comments', v.comments ?? 0], ['Shares', v.shares ?? 0], ['Saves', v.saves ?? 0]]
  const known = did.reduce((s, x) => s + x[1], 0)
  if (n > known) did.push([REST, n - known]) // Meta counts a few more things, such as reposts
  return did.filter((x) => x[1] > 0).map(([d, x]) => ({ ...c, did: d, n: x }))
})
// The four posts with the most of this number.
export function topIds(platform: string, m: PostKey, posts: RangePost[]): string[] {
  return posts.map((p) => [p.post_id, postNumbers(platform, p.metrics)[m] ?? 0] as const).filter((x) => x[1] > 0).sort((a, b) => b[1] - a[1]).slice(0, 4).map((x) => x[0])
}
const valueOf = (c: Cell, f: string, top: string[]) => (f === 'top' ? (top.includes(c.id) ? c.id : REST) : (c as unknown as Record<string, string>)[f])
const passes = (c: Cell, flt: Filters, top: string[], skip = '') => Object.entries(flt).every(([f, v]) => f === skip || !v?.length || (f === 'did' && c.did === undefined) || v.includes(valueOf(c, f, top)))

const short = (t: string) => { const s = t.replace(/\s+/g, ' ').trim(); return s.length > 34 ? `${s.slice(0, 32).trimEnd()}…` : s }
function ranked(rows: { v: string; label: string; n: number; base: number; rest?: boolean }[]): Part[] {
  const by = rows.filter((r) => !r.rest).sort((a, b) => b.base - a.base)
  return rows.map(({ v, label, n, rest }) => ({ v, label, n, rank: rest ? 0 : by.findIndex((x) => x.v === v), ...(rest && { rest }) }))
}
// One ring about posts. Its own filter does not shrink it, so the reader can add a second group.
// Colours follow the unfiltered numbers, so a filter never changes them.
export function postParts(platform: string, m: PostKey, posts: RangePost[], f: string, flt: Filters = {}): Part[] {
  if (f === 'react') return reactions(platform, posts)
  const top = topIds(platform, m, posts), now = new Map<string, number>(), base = new Map<string, number>()
  for (const c of cells(platform, m, posts)) {
    const v = valueOf(c, f, top)
    base.set(v, (base.get(v) ?? 0) + c.n)
    if (passes(c, flt, top, f)) now.set(v, (now.get(v) ?? 0) + c.n)
  }
  const name = new Map(posts.map((p) => [p.post_id, short(p.caption || '') || 'Post without a caption']))
  const order = f === 'day' ? DAYS : f === 'time' ? TIMES : f === 'top' ? [...top, REST] : f === 'did' ? ['Likes', 'Reactions', 'Comments', 'Shares', 'Saves', REST] : [...base.keys()].sort((a, b) => base.get(b)! - base.get(a)!)
  return ranked(order.filter((v) => base.get(v)).map((v) => ({ v, n: now.get(v) ?? 0, base: base.get(v)!, rest: v === REST, label: v !== REST ? (f === 'top' ? name.get(v)! : v) : f === 'top' ? 'All other posts' : 'Other' })))
}
// Not from boosted posts: their reactions include the ad's.
function reactions(platform: string, posts: RangePost[]): Part[] {
  const sum = (k: string) => posts.reduce((s, p) => s + (postNumbers(platform, p.metrics).likes == null ? 0 : p.metrics?.[k] ?? 0), 0)
  return ranked(REACTIONS.map(([k, label]) => ({ v: label, label, n: sum(k), base: sum(k) })).filter((x) => x.n))
}
// The number left after the filters, and the posts behind it.
export function filtered(platform: string, m: PostKey, posts: RangePost[], flt: Filters): { n: number; ids: string[] } {
  const top = topIds(platform, m, posts), hit = cells(platform, m, posts).filter((c) => passes(c, flt, top))
  return { n: hit.reduce((s, c) => s + c.n, 0), ids: [...new Set(hit.map((c) => c.id))] }
}

const GENDER: Record<string, string> = { F: 'Women', M: 'Men' }
const country = (code: string) => { try { return new Intl.DisplayNames(['en'], { type: 'region' }).of(code) || code } catch { return code } }
// One ring about followers. Meta names at most 45 cities or countries and leaves some followers out, so the rest is shown as unknown, never guessed.
export function followerParts(f: string, aud: Audience, followers: number | null): Part[] {
  const got = Object.entries(aud[f] ?? {}).filter(([, n]) => n > 0), place = f === 'city' || f === 'country'
  const label = (k: string) => (f === 'gender' ? GENDER[k] : f === 'country' ? country(k) : f === 'city' ? k.split(',')[0] : k === '65+' ? '65 and over' : k.replace('-', '–'))
  const named = got.filter(([k]) => label(k)).sort((a, b) => (place || f === 'gender' ? b[1] - a[1] : a[0].localeCompare(b[0]))).slice(0, place ? 4 : 7)
  const sum = got.reduce((s, x) => s + x[1], 0), rest = Math.max(followers ?? 0, sum) - named.reduce((s, x) => s + x[1], 0)
  return ranked([...named.map(([k, n]) => ({ v: k, label: label(k), n, base: n })), ...(rest > 0 ? [{ v: REST, label: place ? 'Other places' : 'Not known', n: rest, base: 0, rest: true }] : [])])
}

// Whole percentages that always add up to 100.
export function percents(parts: { n: number }[]): number[] {
  const t = parts.reduce((s, p) => s + p.n, 0)
  if (!t) return parts.map(() => 0)
  const raw = parts.map((p) => (p.n / t) * 100), out = raw.map(Math.floor)
  raw.map((x, i) => [x - out[i], i]).sort((a, b) => b[0] - a[0]).slice(0, 100 - out.reduce((a, b) => a + b, 0)).forEach(([, i]) => out[i]++)
  return out
}
// The biggest group of a ring that has a name.
export function biggest(parts: Part[]): string {
  const pc = percents(parts), i = parts.reduce((m, p, k) => (!p.rest && p.n > 0 && (m < 0 || p.n > parts[m].n) ? k : m), -1)
  return i < 0 ? '' : `${parts[i].label} (${pc[i]}%)`
}
// How many points each part moved since the period before. undefined when there is nothing to compare with.
export function moves(now: Part[], was: Part[]): (number | undefined)[] {
  if (!was.some((p) => p.n) || !now.some((p) => p.n)) return now.map(() => undefined)
  const a = percents(now), old = percents(was), b = new Map(was.map((p, i) => [p.v, old[i]]))
  return now.map((p, i) => a[i] - (b.get(p.v) ?? 0))
}
