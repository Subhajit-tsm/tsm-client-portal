import test from 'node:test'
import assert from 'node:assert/strict'
import { orgBuckets } from './org-buckets.ts'

const row = (date, value, metric = 'views') => ({ date, metric, value })
const total = (g) => g.bars.reduce((s, b) => s + (b.v.views ?? 0), 0)

test('a day that was never saved stays undefined, a saved 0 stays 0', () => {
  const g = orgBuckets([row('2026-12-01', 5), row('2026-12-03', 0)], '2026-12-04')
  assert.equal(g.unit, 'day')
  assert.deepEqual(g.bars.map((b) => b.v.views), [5, undefined, 0, undefined])
})

test('weeks and months keep every value', () => {
  const rows = (n) => Array.from({ length: n }, (_, i) => row(new Date(Date.parse('2026-12-21') - i * 864e5).toISOString().slice(0, 10), 1))
  const w = orgBuckets(rows(100), '2026-12-21'), m = orgBuckets(rows(730), '2026-12-21')
  assert.equal(w.unit, 'week'); assert.equal(total(w), 100); assert.equal(w.bars.length, 15)
  assert.equal(m.unit, 'month'); assert.equal(total(m), 730); assert.equal(m.bars.at(-1).to, '2026-12-21')
  assert.equal(orgBuckets([], '2026-12-21').bars.length, 0)
})
