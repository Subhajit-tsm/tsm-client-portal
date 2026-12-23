import test from 'node:test'
import assert from 'node:assert/strict'
import { addUp, beforeOf, postDays, postNumbers, syncRange } from './social-rules.ts'

const fb = { post_media_view: 50, post_total_media_view_unique: 40, reactions: 5, comments: 2, shares: 1 }
const line = (o) => ({ object_id: 'a', day: null, posts: 1, unchecked: 0, views: 10, reach: 8, interactions: 2, views_n: 1, reach_n: 1, interactions_n: 1, ...o })

test('a Facebook post that never ran as an ad shows all its numbers', () =>
  assert.deepEqual(postNumbers('facebook', { ...fb, post_media_view_ads: 0 }), { views: 50, reach: 40, interactions: 8, likes: 5, comments: 2, shares: 1 }))
test('a boosted Facebook post shows only its views without ads', () =>
  assert.deepEqual(postNumbers('facebook', { ...fb, post_media_view_ads: 45 }), { views: 5, blank: 'boosted' }))
test('a Facebook post whose ad part is unknown shows nothing', () => {
  assert.deepEqual(postNumbers('facebook', fb), { blank: 'unchecked' })
  assert.deepEqual(postNumbers('facebook', null), { blank: 'unchecked' })
})
test('an Instagram number Meta did not give stays missing', () => {
  assert.equal(postNumbers('instagram', { likes: 3 }).views, undefined)
  assert.equal(postNumbers('instagram', { views: 9 }).views, 9)
})
test('posts are added up; unknown is not 0, and no posts is 0', () => {
  const t = addUp([line({ posts: 2, views: 30, views_n: 2, reach: null, reach_n: 0 }), line({ unchecked: 1, reach: null, reach_n: 0 })])
  assert.deepEqual([t.posts, t.unchecked, t.views, t.views_n, t.reach, t.interactions], [3, 1, 40, 3, null, 4])
  assert.deepEqual([addUp([]).posts, addUp([]).views], [0, 0])
})
test('two periods are compared only when every post of both is counted', () => {
  const full = addUp([line({})]), part = addUp([line({ posts: 2 })])
  assert.equal(beforeOf(full, full, 'views'), 10)
  assert.equal(beforeOf(full, part, 'views'), undefined)
  assert.equal(beforeOf(part, full, 'views'), undefined)
  assert.equal(beforeOf(full, addUp([]), 'views'), undefined)
  assert.equal(beforeOf(full, null, 'views'), undefined)
})
test('graph rows leave out what is unknown', () =>
  assert.deepEqual(postDays([line({ day: '2026-12-01', reach: null })]).map((r) => [r.metric, r.value]), [['posts', 1], ['views', 10], ['interactions', 2]]))
test('the sync range reaches back far enough', () => {
  assert.equal(syncRange('2026-12-16', '2026-12-23'), 'last_30')
  assert.equal(syncRange('2026-11-22', '2026-12-23'), 'last_90')
  assert.equal(syncRange('2020-01-01', '2026-12-23'), 'lifetime')
})
