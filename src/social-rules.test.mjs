import test from 'node:test'
import assert from 'node:assert/strict'
import { dayCount, groupCover, postNumbers, stillCounting, sumOf, withoutAds } from './social-rules.ts'

const r = (date, metric, value) => ({ date, metric, value })

test('ads are taken out of views and interactions, and organic plus ads is the total Meta gave', () => {
  const x = withoutAds('instagram', [r('2026-12-01', 'views', 100), r('2026-12-01', 'views_ads', 90), r('2026-12-01', 'total_interactions', 8), r('2026-12-01', 'total_interactions_ads', 3), r('2026-12-01', 'reach', 70)])
  assert.equal(x.split, true)
  assert.deepEqual(['views', 'ad_views', 'total_interactions', 'reach'].map((m) => sumOf(x.rows, m)), [10, 90, 5, 70])
})
test('one day without its ad part keeps the whole range as Meta gave it, never half and half', () => {
  const x = withoutAds('facebook', [r('2026-12-01', 'page_media_view', 100), r('2026-12-01', 'page_media_view_ads', 90), r('2026-12-02', 'page_media_view', 50)])
  assert.equal(x.split, false)
  assert.equal(sumOf(x.rows, 'page_media_view'), 150)
  assert.equal(sumOf(x.rows, 'ad_views'), null)
})
test('nothing saved is null, not 0', () => assert.equal(sumOf([], 'views'), null))
test('a group is complete only when every account has every day', () => {
  assert.deepEqual(groupCover({ views: 60, ads: 60 }, 2, 30), { full: true, saved: 30, days: 30, split: true })
  assert.deepEqual(groupCover({ views: 26, ads: 10 }, 2, 30), { full: false, saved: 13, days: 30, split: false })
  assert.equal(groupCover({ views: 0, ads: 0 }, 0, 30).full, false)
  assert.equal(dayCount('2026-12-01', '2026-12-30'), 30)
})
test('yesterday read at midnight or noon in India is still counting, read in the afternoon it is not', () => {
  assert.equal(stillCounting('2026-12-22', '2026-12-22T19:30:00Z'), true)
  assert.equal(stillCounting('2026-12-22', '2026-12-23T06:40:00Z'), true)
  assert.equal(stillCounting('2026-12-22', '2026-12-23T10:20:00Z'), false)
  assert.equal(stillCounting('2026-12-22', null), false)
})
test('Facebook and Instagram posts get the same names; a missing number stays missing', () => {
  assert.deepEqual(postNumbers('facebook', { post_media_view: 50, post_total_media_view_unique: 40, reactions: 5, comments: 2, shares: 1 }), { views: 50, reach: 40, interactions: 8, likes: 5, comments: 2, shares: 1 })
  assert.equal(postNumbers('instagram', { likes: 3, comments: 1 }).views, undefined)
  assert.equal(postNumbers('facebook', null).interactions, undefined)
})
