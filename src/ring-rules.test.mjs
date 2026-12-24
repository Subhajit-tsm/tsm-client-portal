import test from 'node:test'
import assert from 'node:assert/strict'
import { biggest, fieldsFor, filtered, followerParts, moves, percents, postParts, topIds } from './ring-rules.ts'

// 23 Dec 2026 is a Wednesday. 13:00 UTC is 6:30 pm in India.
const ig = (id, at, type, views, m = {}) => ({ post_id: id, created_at: at, media_type: type, caption: `Post ${id}`, metrics: { views, reach: views / 2, likes: 5, comments: 2, shares: 1, saved: 1, total_interactions: 10, ...m } })
const POSTS = [ig('a', '2026-12-23T13:00:00Z', 'REELS', 100), ig('b', '2026-12-22T04:00:00Z', 'REELS', 60), ig('c', '2026-12-22T20:00:00Z', 'IMAGE', 40)]
const sum = (l) => l.reduce((s, x) => s + x.n, 0)
const at = (l, v) => l.find((x) => x.v === v)?.n

test('every ring about posts adds up to the same total', () => {
  for (const f of ['type', 'day', 'time', 'top']) assert.equal(sum(postParts('instagram', 'views', POSTS, f)), 200, f)
  for (const f of ['did', 'type', 'day']) assert.equal(sum(postParts('instagram', 'interactions', POSTS, f)), 30, f)
})
test('days and times are India time', () => {
  const day = postParts('instagram', 'views', POSTS, 'day'), time = postParts('instagram', 'views', POSTS, 'time')
  assert.deepEqual(day.map((x) => [x.v, x.n]), [['Tue', 60], ['Wed', 140]]) // c went out at 1:30 am on Wednesday in India
  assert.deepEqual(time.map((x) => [x.v, x.n]), [['9 am–12', 60], ['6–9 pm', 100], ['9 pm–6 am', 40]])
})
test('a filter shrinks the other rings but not its own, and never changes a colour', () => {
  const flt = { type: ['Reels'] }, day = postParts('instagram', 'views', POSTS, 'day', flt), type = postParts('instagram', 'views', POSTS, 'type', flt)
  assert.equal(at(day, 'Wed'), 100); assert.equal(sum(type), 200)
  assert.deepEqual(day.map((x) => x.rank), postParts('instagram', 'views', POSTS, 'day').map((x) => x.rank))
  assert.deepEqual(filtered('instagram', 'views', POSTS, flt), { n: 160, ids: ['a', 'b'] })
  assert.deepEqual(filtered('instagram', 'views', POSTS, { type: ['Reels'], day: ['Wed'] }), { n: 100, ids: ['a'] })
  assert.equal(filtered('instagram', 'interactions', POSTS, { did: ['Likes'] }).n, 15)
  assert.equal(filtered('instagram', 'views', POSTS, { did: ['Likes'] }).n, 200) // likes are not a part of views
})
test('interactions Meta counts beyond likes, comments, shares and saves are shown as other', () => {
  const p = postParts('instagram', 'interactions', POSTS, 'did')
  assert.deepEqual([at(p, 'Likes'), at(p, 'Saves'), at(p, 'rest')], [15, 3, 3]); assert.equal(p.at(-1).label, 'Other')
})
test('a boosted Facebook post counts only where its number is known', () => {
  const fb = (id, ads, m = {}) => ({ post_id: id, created_at: '2026-12-23T06:00:00Z', media_type: 'added_photos', metrics: { post_media_view: 100, post_media_view_ads: ads, post_total_media_view_unique: 70, reactions: 4, comments: 1, shares: 0, react_like: 3, react_love: 1, ...m } })
  const l = [fb('x', 0), fb('y', 90), fb('z', undefined)]
  assert.equal(sum(postParts('facebook', 'views', l, 'type')), 110); assert.equal(sum(postParts('facebook', 'reach', l, 'type')), 70)
  assert.deepEqual(postParts('facebook', 'interactions', l, 'react').map((x) => [x.v, x.n]), [['Like', 3], ['Love', 1]])
  assert.ok(fieldsFor('facebook', 'interactions', l, null).includes('react'))
  assert.ok(!fieldsFor('facebook', 'interactions', [fb('x', 0, { react_like: undefined, react_love: undefined })], null).includes('react'))
})
test('top posts are the four biggest, the rest is one part', () => {
  const l = [1, 2, 3, 4, 5, 6].map((n) => ig(`p${n}`, '2026-12-23T06:00:00Z', 'IMAGE', n * 10))
  assert.deepEqual(topIds('instagram', 'views', l), ['p6', 'p5', 'p4', 'p3'])
  const p = postParts('instagram', 'views', l, 'top'); assert.equal(at(p, 'rest'), 30); assert.equal(p[0].label, 'Post p6')
})
test('followers Meta does not place are shown as not known, never guessed', () => {
  const aud = { gender: { F: 50, M: 30, U: 5 }, city: { 'Nagpur, Maharashtra': 40, 'Pune, Maharashtra': 10 }, country: { IN: 80 }, age: { '25-34': 60, '18-24': 20 } }
  assert.deepEqual(followerParts('gender', aud, 100).map((x) => [x.label, x.n]), [['Women', 50], ['Men', 30], ['Not known', 20]])
  assert.deepEqual(followerParts('city', aud, 100).map((x) => [x.label, x.n]), [['Nagpur', 40], ['Pune', 10], ['Other places', 50]])
  assert.equal(followerParts('country', aud, 100)[0].label, 'India'); assert.deepEqual(followerParts('age', aud, 80).map((x) => x.label), ['18–24', '25–34'])
  assert.deepEqual(fieldsFor('instagram', 'followers', [], aud), ['age', 'gender', 'city', 'country']); assert.deepEqual(fieldsFor('instagram', 'followers', [], null), [])
})
test('percentages add up to 100, and moves compare the same parts', () => {
  assert.equal(percents([{ n: 1 }, { n: 1 }, { n: 1 }]).reduce((a, b) => a + b), 100); assert.deepEqual(percents([{ n: 0 }]), [0])
  const now = postParts('instagram', 'views', POSTS, 'type'), was = postParts('instagram', 'views', [POSTS[0], ig('d', '2026-12-01T06:00:00Z', 'IMAGE', 100)], 'type')
  assert.deepEqual(moves(now, was), [30, -30]); assert.deepEqual(moves(now, []), [undefined, undefined])
  assert.equal(biggest(now), 'Reels (80%)'); assert.equal(biggest([]), '')
})
