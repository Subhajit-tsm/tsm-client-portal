// A pretend Meta and database: which posts get their comments read.
import test from 'node:test';
import assert from 'node:assert/strict';
import { syncOrganic } from './organic.mjs';

const ago = (n) => new Date(Date.now() - n * 864e5).toISOString();
const POSTS = [['new', 5], ['old', 200], ['read', 210], ['quiet', 220], ['ancient', 900]];

function world({ refuse = false, column = true } = {}) {
  const asked = [], saved = new Map();
  const stored = POSTS.filter(([id]) => id !== 'new').map(([post_id, n]) => ({ post_id, created_at: ago(n), metrics: { reach: 5, views: 9 }, comment_list: post_id === 'read' ? [] : null }));
  const db = { from(table) {
    let cols = '', first = 0;
    const q = {
      select(c) { cols = c; return q; }, eq: () => q, gte: () => q, lte: () => q, in: () => q, order: () => q, limit: () => q, update: () => q, insert: () => q, range(a) { first = a; return q; },
      upsert(rows) { if (table === 'api_organic_posts') for (const r of rows) if (r.comment_list) saved.set(r.post_id, r.comment_list); return q; },
      then(ok, no) {
        const error = !column && cols.includes('comment_list') ? { message: 'column does not exist' } : null;
        return Promise.resolve({ error, data: error ? null : table === 'api_organic_posts' && cols.startsWith('post_id') && !first ? stored : [] }).then(ok, no);
      },
    };
    return q;
  } };
  const graph = async (path, params = {}) => {
    if (path.endsWith('/owned_pages')) return [{ id: 'pg', name: 'Page' }];
    if (path.endsWith('/media')) return POSTS.filter(([, n]) => ago(n) >= params.since).map(([id, n]) => ({ id, media_type: 'IMAGE', timestamp: ago(n), comments_count: id === 'quiet' ? 0 : 3 }));
    return [];
  };
  const graphOne = async (path) => {
    if (path === 'pg') return { id: 'pg', name: 'Page', access_token: 't', instagram_business_account: { id: 'ig', username: 'x' } };
    if (path.endsWith('/comments')) {
      asked.push(path.split('/')[0]);
      if (refuse) throw Object.assign(new Error('(#10) no permission'), { code: 10 });
      return { data: [{ text: 'hello', username: 'asha', timestamp: ago(1) }] };
    }
    return { data: [] };
  };
  const run = (RANGE) => syncOrganic({ db, graph, graphOne, BM: 'bm', MODE: 'manual', DRY_RUN: false, CONCURRENCY: 1, RANGE });
  return { asked, saved, run };
}

test('a year reads the comments of saved posts once, a normal run only of recent posts', async () => {
  const y = world(); assert.equal(await y.run('last_365'), 0);
  assert.deepEqual([...y.asked].sort(), ['new', 'old']);
  assert.equal(y.saved.get('old')[0].text, 'hello');
  assert.deepEqual(y.saved.get('quiet'), []);
  const n = world(); assert.equal(await n.run('last_30'), 0);
  assert.deepEqual(n.asked, ['new']);
});

test('without the permission or the column the run still succeeds and saves no comments', async () => {
  const r = world({ refuse: true }); assert.equal(await r.run('last_365'), 0); assert.ok(r.asked.length > 0); assert.equal(r.saved.get('old'), undefined);
  const c = world({ column: false }); assert.equal(await c.run('last_365'), 0); assert.deepEqual(c.asked, []);
});
