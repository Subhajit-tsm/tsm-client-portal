// Organic Facebook Page + Instagram data -> api_organic_* tables (migration 0018).
// Every Page the Business Manager can see (owned + client Pages) and each Page's linked Instagram
// business account. Everything is fetched except accounts marked lost (directly or through a lost client).
// Meta keeps renaming and retiring organic metrics, so metrics are asked for in one call and, if Meta rejects
// the list, one at a time: a retired metric is skipped and logged instead of failing the whole account.
import { addDays, commentRows, dayIn, daysToRead, flattenDaily, igAdValues, igPicture, lifetimeValues, pageAdDays, pool, postAdViews, rangeFor, totalValues, windows, logId } from './lib.mjs';

const PAGE_DAILY = [
  'page_follows', 'page_daily_follows_unique', 'page_daily_unfollows_unique',
  'page_media_view', // page_impressions(_unique) retired by Meta: rejected in the 17 Dec 2026 dry run 'page_total_media_view_unique',
  'page_post_engagements', 'page_views_total', 'page_video_views',
];
const IG_SERIES = ['reach', 'follower_count'];                       // period=day time series
const IG_TOTALS = ['views', 'accounts_engaged', 'total_interactions', 'likes', 'comments', 'shares', 'saves',
  'profile_views', 'profile_links_taps', 'website_clicks'];          // metric_type=total_value, one day at a time
// Meta counts ads in these totals. The ad part is saved beside each one as '<metric>_ads', so the portal can show organic alone.
const IG_WITH_ADS = ['views', 'total_interactions'];
const FB_POST = ['post_impressions_unique', 'post_media_view', 'post_total_media_view_unique', 'post_clicks',
  'post_reactions_by_type_total', 'post_video_views'];
const IG_MEDIA = ['reach', 'views', 'likes', 'comments', 'shares', 'saved', 'total_interactions'];
const IG_FEED_EXTRA = ['follows']; // new followers a post brought; Meta serves it for feed posts, not for Reels
const IG_REELS_EXTRA = ['ig_reels_avg_watch_time', 'ig_reels_video_view_total_time'];

const TZ = 'Asia/Kolkata';
const bad = new Set(); // 'scope:metric' Meta rejected in this run (logged once at the end)
// Declared at module level: the per-account fetch starts before the helper functions inside syncOrganic are reached.
const failCount = new Map();
const FAIL_LIMIT = 20;
const firstError = new Map(); // 'scope:metric' -> Meta's first rejection message, to see why a metric is refused
const markBad = (scope, m, sticky, msg = '') => {
  if (msg && !firstError.has(`${scope}:${m}`)) firstError.set(`${scope}:${m}`, msg);
  if (!sticky || /2108006/.test(msg)) return;
  const n = (failCount.get(`${scope}:${m}`) ?? 0) + 1;
  failCount.set(`${scope}:${m}`, n);
  if (n >= FAIL_LIMIT) bad.add(`${scope}:${m}`);
};

export async function syncOrganic({ db, graph, graphOne, BM, MODE, DRY_RUN, CONCURRENCY, RANGE = '', REREAD = false }) {
  const yesterday = addDays(dayIn(TZ), -1);
  const backfill = MODE === 'backfill';
  // Window: backfill and a manual run's chosen range (the same presets as ads) both reach back; a normal run keeps 7 days.
  // Meta only serves about 2 years of Page / Instagram daily insights, so that part is capped at 729 days; posts have no such limit.
  const DEEP = addDays(yesterday, -729);
  let dStart = addDays(yesterday, -6), dStop = yesterday, postsSince = addDays(yesterday, -29);
  if (backfill) { dStart = DEEP; postsSince = '2010-01-01'; }
  else if (RANGE) {
    const [s, e] = rangeFor(RANGE, yesterday);
    dStart = s < DEEP ? DEEP : s; dStop = e;
    postsSince = RANGE === 'lifetime' ? '2010-01-01' : s < postsSince ? s : postsSince;
  }
  const longRange = backfill || (Date.parse(dStop) - Date.parse(dStart)) / 864e5 > 31; // IG per-day totals only for short ranges

  // 1. Discover Pages and their Instagram accounts. Page tokens come from the system user's own access.
  let listErrors = 0;
  const [owned, client] = await Promise.all([
    graph(`${BM}/owned_pages`, { fields: 'id,name' }).catch((e) => { listErrors++; console.error(`owned_pages: ${e.message}`); return []; }),
    graph(`${BM}/client_pages`, { fields: 'id,name' }).catch((e) => { listErrors++; console.error(`client_pages: ${e.message}`); return []; }),
  ]);
  const pages = [...new Map([...owned, ...client].map((p) => [p.id, p])).values()];
  if (!pages.length || listErrors === 2) { console.error('organic: Meta gave no Page list, nothing was read'); return 1; } // never a green run that read nothing
  const detail = await pool(pages, CONCURRENCY, (p) => graphOne(p.id, {
    fields: 'id,name,access_token,followers_count,instagram_business_account{id,username,followers_count}',
  }));
  const objects = []; // {platform, object_id, name, page_id, token, followers}
  detail.forEach((d, i) => {
    if (!d.ok) { objects.push({ platform: 'facebook', object_id: pages[i].id, name: pages[i].name, error: d.error.message }); return; }
    const p = d.value;
    objects.push({ platform: 'facebook', object_id: p.id, name: p.name, page_id: p.id, token: p.access_token, followers: p.followers_count ?? null,
      error: p.access_token ? null : 'no Page access token (assign this Page to the system user)' });
    const ig = p.instagram_business_account;
    if (ig) objects.push({ platform: 'instagram', object_id: ig.id, name: ig.username ? `@${ig.username}` : ig.id, page_id: p.id,
      token: p.access_token, followers: ig.followers_count ?? null, error: p.access_token ? null : 'no Page access token' });
  });
  console.log(`organic: ${pages.length} Page(s), ${objects.filter((o) => o.platform === 'instagram').length} Instagram account(s)`);

  // 2. Catalog.
  const key = (o) => `${o.platform}:${o.object_id}`;
  if (db) {
    const { error: e0 } = await db.from('api_organic_accounts').select('*', { count: 'exact', head: true });
    if (e0) { console.log(`organic skipped: ${e0.message} (migration 0018 not applied?)`); return 0; }
    const now = new Date().toISOString();
    const rows = objects.map((o) => ({
      platform: o.platform, object_id: o.object_id, name: o.name, page_id: o.page_id ?? null,
      followers: o.followers ?? null, synced_at: now, last_error: o.error ?? null,
    }));
    const { error } = await db.from('api_organic_accounts').upsert(rows, { onConflict: 'platform,object_id' });
    if (error) throw error;
  }

  // Everything is fetched except accounts marked lost, directly or through a lost client.
  const lost = new Set();
  if (db) {
    const [os, ln, cs] = await Promise.all([
      db.from('organic_status').select('platform, object_id'),
      db.from('organic_links').select('platform, object_id, client_id'),
      db.from('client_status').select('client_id').eq('status', 'lost'),
    ]);
    const bad = os.error || ln.error || cs.error;
    if (bad) throw bad; // without the lists, lost accounts would be fetched
    for (const r of os.data ?? []) lost.add(`${r.platform}:${r.object_id}`);
    const lostClients = new Set((cs.data ?? []).map((r) => r.client_id));
    for (const r of ln.data ?? []) if (lostClients.has(r.client_id)) lost.add(`${r.platform}:${r.object_id}`);
  }
  const todo = objects.filter((o) => o.token && !lost.has(key(o)));
  console.log(`organic: ${todo.length} to fetch, ${lost.size} lost (not fetched), ${objects.filter((o) => o.error).length} without access`);

  // Skip what is already stored: only the days before the first stored day, and the last 7 days (data is revised), are read again.
  const coverage = async (o) => {
    if (!db) return { from: null, to: null };
    const q = (asc) => db.from('api_organic_daily').select('date').eq('platform', o.platform).eq('object_id', o.object_id).order('date', { ascending: asc }).limit(1);
    const [lo, hi] = await Promise.all([q(true), q(false)]);
    return { from: lo.data?.[0]?.date ?? null, to: hi.data?.[0]?.date ?? null };
  };
  const missing = (start, stop, cov) => {
    if (!cov.from || REREAD) return [[start, stop]]; // REREAD: replace what is stored, e.g. after a date fix
    const out = [];
    if (start < cov.from) out.push([start, addDays(cov.from, -1) < stop ? addDays(cov.from, -1) : stop]);
    const s2 = addDays(cov.to, -6) > start ? addDays(cov.to, -6) : start;
    if (s2 <= stop) out.push([s2, stop]);
    return out;
  };
  // Posts already stored with their insights, older than 30 days, are not read again (their numbers no longer move).
  // A Facebook post without its ad part is read again when it is inside the chosen range, because the portal shows posts without ads.
  const INSIGHT_KEYS = ['reach', 'views', 'post_media_view', 'post_impressions_unique'];
  const storedDone = async (o) => {
    const done = new Map(); // post id -> its comments were read
    if (!db) return done;
    const cutoff = new Date(Date.now() - 30 * 864e5).toISOString();
    for (let from = 0; ; from += 1000) {
      const { data, error } = await db.from('api_organic_posts').select(`post_id,created_at,metrics${comments ? ',comment_list' : ''}`).eq('platform', o.platform).eq('object_id', o.object_id).range(from, from + 999);
      if (error || !data?.length) break;
      for (const r of data) if (r.created_at < cutoff && INSIGHT_KEYS.some((k) => r.metrics && k in r.metrics) && !('post_media_view' in r.metrics && !('post_media_view_ads' in r.metrics))) done.set(r.post_id, r.comment_list != null && !(r.comment_list.length === 0 && r.metrics.comments > 0)); // Meta sent nothing for a post that has comments: ask again
      if (data.length < 1000) break;
    }
    return done;
  };

  // 3. Fetch each account.
  const postsDenied = [];
  const igMarks = new Map(); // dry run only: what the date on an Instagram value means
  const seen = new Map(); // dry run only: checks counted over all accounts, never names or numbers of one account
  const note = (k) => { if (DRY_RUN) seen.set(k, (seen.get(k) ?? 0) + 1); };
  // Post pictures need migration 0029. Before it, posts are saved without them.
  const pictures = !db || !(await db.from('api_organic_posts').select('picture').limit(1)).error;
  // Comments need migration 0032.
  const comments = !db || !(await db.from('api_organic_posts').select('comment_list').limit(1)).error;
  const commentsMissed = new Map(); // Meta's message -> number of posts
  const fbTalk = { posts: 0, empty: 0, tried: 0, helped: 0 }; // Facebook posts with comments, and how many came back without any
  if (comments) { // names of permissions only, never the token or the app
    const have = await graph('me/permissions').then((l) => new Set(l.filter((x) => x.status === 'granted').map((x) => x.permission)), () => null);
    console.log(`organic: comment permissions: ${!have?.size ? 'Meta did not list them' : ['pages_read_engagement', 'pages_read_user_content', 'instagram_manage_comments'].map((x) => `${x} ${have.has(x) ? 'yes' : 'NO'}`).join(', ')}`);
  }
  const results = await pool(todo, CONCURRENCY, async (o) => {
    const t0 = Date.now();
    const daily = [];
    for (const [s, e] of missing(dStart, dStop, await coverage(o))) {
      daily.push(...(o.platform === 'facebook' ? await pageDaily(o, s, e) : await igDaily(o, s, e)));
    }
    if (o.platform === 'instagram' && !longRange) daily.push(...await igTotalDays(o, dStart, dStop));
    const done = await storedDone(o);
    const since = postsSince; // post metrics still grow for ~30 days, so a normal run re-reads the last 30
    // Posts need extra permission (pages_read_user_content). Without it, keep the daily metrics and skip posts.
    let posts = [];
    try { posts = o.platform === 'facebook' ? await fbPosts(o, since, done) : await igMedia(o, since, done); }
    catch (e) {
      if (!(e.code === 10 || (e.code >= 200 && e.code < 300))) throw e;
      postsDenied.push(`${o.platform} ${logId(o.object_id)}`);
      if (db) await db.from('api_organic_accounts').update({ last_error: `posts: ${e.message}` }).eq('platform', o.platform).eq('object_id', o.object_id);
    }
    const uniq = (rows, k) => [...new Map(rows.map((r) => [k(r), r])).values()];
    daily.splice(0, daily.length, ...uniq(daily, (r) => `${r.date}|${r.metric}`));
    posts.splice(0, posts.length, ...uniq(posts, (r) => r.post_id));
    if (db) {
      for (let i = 0; i < daily.length; i += 1000) {
        const { error } = await db.from('api_organic_daily').upsert(daily.slice(i, i + 1000), { onConflict: 'platform,object_id,date,metric' });
        if (error) throw error;
      }
      for (let i = 0; i < posts.length; i += 500) {
        const { error } = await db.from('api_organic_posts').upsert(posts.slice(i, i + 500), { onConflict: 'platform,post_id' });
        if (error) throw error;
      }
    }
    if (comments) await saveComments(o, posts);
    console.log(`${o.platform} ${logId(o.object_id)}: ${daily.length} daily values, ${posts.length} posts, ${Math.round((Date.now() - t0) / 1000)} s`);
  });
  // No permission on one account (Meta 10 / 200-299) is that account's state, not a failed run.
  let failed = 0, noAccess = 0;
  for (const [i, r] of results.entries()) {
    if (r.ok) continue;
    const o = todo[i], perm = r.error.code === 10 || (r.error.code >= 200 && r.error.code < 300);
    if (perm) noAccess++; else failed++;
    console.error(`${o.platform} ${logId(o.object_id)}: ${perm ? 'no access: ' : ''}${r.error.message}`);
    if (db) await db.from('api_organic_accounts').update({ last_error: r.error.message }).eq('platform', o.platform).eq('object_id', o.object_id);
  }
  for (const [k, n] of igMarks) console.log(`  instagram date check: ${k}: ${n} account(s)`);
  for (const [k, n] of [...seen].sort()) console.log(`  check: ${k}: ${n}`);
  if (noAccess) console.log(`organic: ${noAccess} account(s) without permission (shown as No access in the portal)`);
  if (postsDenied.length) console.log(`organic: posts skipped for ${postsDenied.length} account(s), token lacks pages_read_user_content: ${postsDenied.join(', ')}`);
  for (const [msg, n] of commentsMissed) console.log(`organic: comments not read for ${n} post(s): ${msg}`);
  if (fbTalk.posts) console.log(`organic: Facebook comments: ${fbTalk.posts} post(s) have some, ${fbTalk.empty} came back empty; asked ${fbTalk.tried} of those another way, ${fbTalk.helped} then had comments`);
  if (bad.size) console.log(`organic metrics Meta rejected (retired or not valid here): ${[...bad].join(', ')}`);
  const sample = new Map(); // one message per scope is enough to see the reason
  for (const [k, msg] of firstError) { const sc = k.split(':').slice(0, -1).join(':'); if (!sample.has(sc)) sample.set(sc, `${k}: ${msg}`); }
  for (const m of sample.values()) console.log(`  first Meta message for ${m}`);

  // scope: which kind of object the metrics are for ('page', 'ig', 'fbpost', 'igmedia:REELS'...), so a metric
  // that is invalid for one kind (e.g. a story) is not dropped for the others.
  // sticky=false (date windows): a rejection only affects that call. An old window can fail for a metric that works
  // for recent days, and one such failure must not switch the metric off for every later account and window.
  // Per-post metrics are dropped for the rest of the run only after FAIL_LIMIT different posts were rejected.
  async function insights(scope, path, metrics, params, token, sticky = true) {
    const ok = metrics.filter((m) => !bad.has(`${scope}:${m}`));
    if (!ok.length) return [];
    try {
      return (await graphOne(`${path}/insights`, { metric: ok.join(','), ...params }, token)).data ?? [];
    } catch (e) {
      if (e.code !== 100 || ok.length === 1) { if (e.code === 100) markBad(scope, ok[0], sticky, e.message); else throw e; return []; }
      const each = await Promise.all(ok.map((m) => graphOne(`${path}/insights`, { metric: m, ...params }, token)
        .then((r) => r.data ?? []).catch((err) => { if (err.code === 100) { markBad(scope, m, sticky, err.message); return []; } throw err; })));
      return each.flat();
    }
  }

  async function pageDaily(o, start, stop) {
    const out = [];
    for (const [s, e] of windows(start, stop, 90)) { // Page insights allow at most 93 days per call
      const data = await insights('page', o.object_id, PAGE_DAILY, { period: 'day', since: s, until: addDays(e, 1) }, o.token);
      for (const r of flattenDaily(data)) if (r.date >= s && r.date <= e) out.push({ platform: 'facebook', object_id: o.object_id, ...r });
      const split = await insights('page_ads', o.object_id, ['page_media_view'], { period: 'day', breakdown: 'is_from_ads', since: s, until: addDays(e, 1) }, o.token, false);
      const ads = new Map(pageAdDays(split).map((r) => [r.date, r.value]));
      for (const r of out.filter((x) => x.metric === 'page_media_view' && x.date >= s && x.date <= e)) {
        const v = ads.get(r.date) ?? (r.value === 0 ? 0 : undefined);
        note(`page day, ad part ${v === undefined ? 'unknown' : v > r.value ? 'ABOVE the total' : 'inside the total'}`);
        if (v !== undefined) out.push({ platform: 'facebook', object_id: o.object_id, date: r.date, metric: 'page_media_view_ads', value: Math.min(v, r.value) });
      }
      if (DRY_RUN) for (const m of split) for (const v of (m.values ?? []).slice(0, 1)) note(`page split keys ${Object.keys(v).sort().join('+')}, value is ${typeof v.value}`);
    }
    return out;
  }

  async function igDaily(o, start, stop) {
    const out = [];
    const floor = addDays(yesterday, -700); // Meta: IG metrics data is available for the last 2 years only
    if (start < floor) start = floor;
    for (const [s, e] of windows(start, stop, 30)) { // IG allows at most 30 days per call
      // follower_count is only served for the last 30 days, so older windows ask for reach alone.
      const series = e >= addDays(yesterday, -29) ? IG_SERIES : IG_SERIES.filter((m) => m !== 'follower_count');
      const data = await insights('ig', o.object_id, series, { period: 'day', since: s, until: addDays(e, 1) }, o.token, false);
      // Dry run: which day does a mark mean? Ask Meta for the reach of one single day, and see which mark carries that number.
      if (DRY_RUN) {
        const D = addDays(e, -3), marks = new Map((data.find((m) => m.name === 'reach')?.values ?? []).map((v) => [v.end_time?.slice(0, 10), v.value]));
        const one = totalValues(await insights('ig', o.object_id, ['reach'], { period: 'day', metric_type: 'total_value', since: D, until: addDays(D, 1) }, o.token, false)).reach;
        const same = marks.get(D), next = marks.get(addDays(D, 1));
        const k = !one || same === next ? 'cannot tell' : one === same ? 'the mark is the day itself' : one === next ? 'the mark is the day after' : 'neither';
        igMarks.set(k, (igMarks.get(k) ?? 0) + 1);
      }
      // Instagram marks a value with its own day, unlike Pages, which mark the day after. Proven by the dry run of 22 Dec 2026:
      // the reach Meta gives for one single day carried that day's mark on all 64 accounts that could be compared, none disagreed.
      // Stepping back a day stored reach early and lost every 30th day.
      for (const r of flattenDaily(data, 0)) if (r.date >= s && r.date <= e) out.push({ platform: 'instagram', object_id: o.object_id, ...r });
    }
    return out;
  }

  // Views and interactions come as one number per call, so one call per day. Missing days are looked up for these numbers
  // on their own: reach goes back two years, and going by reach left every older gap here unfilled.
  async function igTotalDays(o, start, stop) {
    let stored = new Set();
    if (db) {
      const { data, error } = await db.from('api_organic_daily').select('date').eq('platform', 'instagram').eq('object_id', o.object_id)
        .eq('metric', `${IG_WITH_ADS[0]}_ads`).gte('date', start).lte('date', stop).limit(1000);
      if (error) throw error;
      stored = new Set((data ?? []).map((r) => r.date));
    }
    const out = [];
    for (const d of DRY_RUN ? [stop] : daysToRead(start, stop, stored)) {
      const vals = totalValues(await insights('ig', o.object_id, IG_TOTALS, { period: 'day', metric_type: 'total_value', since: d, until: addDays(d, 1) }, o.token, false));
      for (const [metric, value] of Object.entries(vals)) out.push({ platform: 'instagram', object_id: o.object_id, date: d, metric, value });
      const split = await insights('ig_ads', o.object_id, IG_WITH_ADS, { period: 'day', metric_type: 'total_value', breakdown: 'media_product_type', since: d, until: addDays(d, 1) }, o.token, false);
      const ads = igAdValues(split);
      for (const m of IG_WITH_ADS) {
        if (vals[m] === undefined) continue;
        note(`instagram ${m}, ad part ${ads[m] === undefined ? 'unknown' : ads[m] > vals[m] ? 'ABOVE the total' : ads[m] > 0 ? 'inside the total' : 'zero'}`);
        if (ads[m] !== undefined) out.push({ platform: 'instagram', object_id: o.object_id, date: d, metric: `${m}_ads`, value: Math.min(ads[m], vals[m]) });
      }
    }
    return out;
  }

  // Meta sometimes answers "reduce the amount of data" for a big account: retry with smaller pages.
  async function pagedGraph(path, params) {
    const tooBig = (e) => e.code === 1 && /reduce the amount/i.test(e.message);
    for (const limit of ['100', '25', '10']) {
      try { return await graph(path, { ...params, limit }); }
      catch (e) { if (!tooBig(e)) throw e; }
    }
    // Still too big (a huge media history): read it one year at a time.
    const out = [];
    for (let y = new Date(params.since ?? '2010-01-01').getUTCFullYear(); y <= new Date().getUTCFullYear(); y++) {
      out.push(...await graph(path, { ...params, limit: '10', since: `${y}-01-01`, until: `${y + 1}-01-01` }));
    }
    return out;
  }

  // Meta's picture addresses stop working after some days, so every run that lists a post saves its new address,
  // also for older posts whose numbers are not read again.
  async function savePictures(o, list) {
    const rows = list.filter(([, , picture]) => picture).map(([post_id, created_at, picture]) => ({ platform: o.platform, post_id, object_id: o.object_id, created_at, picture }));
    if (!db || !pictures) return;
    for (let i = 0; i < rows.length; i += 500) {
      const { error } = await db.from('api_organic_posts').upsert(rows.slice(i, i + 500), { onConflict: 'platform,post_id' });
      if (error) throw error;
    }
  }

  // What people wrote: the newest 50 per post, answers left out. A post whose comments cannot be read keeps the saved ones,
  // and never fails the run. After "no permission" the rest of this account is not asked.
  // Posts whose numbers are not read again still get their comments once, when a longer range is chosen.
  async function saveOldComments(o, all, done, of) {
    if (comments) await saveComments(o, all.filter((p) => done.get(p.id) === false).map((p) => ({ post_id: p.id, created_at: of(p)[0], metrics: { comments: of(p)[1] ?? 0 } })));
  }
  async function saveComments(o, posts) {
    const params = o.platform === 'facebook' ? { fields: 'message,created_time,from{name}', order: 'reverse_chronological', limit: '50' } : { fields: 'text,timestamp,username', limit: '50' };
    let denied = null;
    const ask = async (p, params) => commentRows((await graphOne(`${p.post_id}/comments`, params, o.token).catch((e) => {
      if (e.code === 10 || (e.code >= 200 && e.code < 300)) denied = e;
      throw e;
    })).data);
    const read = await pool(posts, 4, async (p) => {
      if (denied) throw denied;
      let list = p.metrics.comments ? await ask(p, params) : [];
      if (o.platform === 'facebook' && p.metrics.comments) {
        fbTalk.posts++;
        if (!list.length) {
          fbTalk.empty++;
          if (fbTalk.tried < 10 || fbTalk.helped) { // ten tries show whether the question or the access is the problem
            fbTalk.tried++;
            list = await ask(p, { fields: 'message,created_time', filter: 'stream', limit: '50' });
            if (list.length) fbTalk.helped++;
          }
        }
      }
      if (p.metrics.comments) note(`${o.platform} comments: ${list.length ? `read, ${list.some((c) => c.by) ? 'with' : 'without'} names, ${list.some((c) => c.text) ? 'with' : 'without'} text` : 'Meta sent an empty list'}`);
      return { platform: o.platform, post_id: p.post_id, object_id: o.object_id, created_at: p.created_at, comment_list: list };
    });
    for (const r of read) if (!r.ok) commentsMissed.set(r.error.message, (commentsMissed.get(r.error.message) ?? 0) + 1);
    const rows = read.filter((r) => r.ok).map((r) => r.value);
    if (!db) return;
    for (let i = 0; i < rows.length; i += 500) {
      const { error } = await db.from('api_organic_posts').upsert(rows.slice(i, i + 500), { onConflict: 'platform,post_id' });
      if (error) throw error;
    }
  }

  // Dry run only: would a browser on the portal be allowed to show these pictures?
  async function checkPictures(platform, urls) {
    if (!DRY_RUN) return;
    for (const u of urls) note(`${platform} post ${u ? 'has a picture' : 'without a picture'}`);
    const u = urls.find(Boolean);
    if (!u) return;
    const r = await fetch(u, { headers: { Referer: 'https://tsm-client-portal.subhajit-ghosh.workers.dev/' } }).catch(() => null);
    const left = parseInt(new URL(u).searchParams.get('oe') ?? '', 16) - Date.now() / 1000;
    note(`${platform} picture answers ${r?.status ?? 'nothing'}, ${r?.headers.get('content-type')}, resource policy ${r?.headers.get('cross-origin-resource-policy')}, works for ${left > 0 ? `${Math.floor(left / 86400)} more days` : 'an unknown time'}`);
  }

  async function fbPosts(o, since, done = new Map()) {
    const all = (await pagedGraph(`${o.object_id}/posts`, {
      fields: 'id,created_time,message,permalink_url,full_picture,status_type,shares,comments.summary(true).limit(0),reactions.summary(true).limit(0)',
      since, access_token: o.token, // Page posts allow at most 100 per page of results
    }));
    await savePictures(o, all.filter((p) => done.has(p.id)).map((p) => [p.id, p.created_time, p.full_picture]));
    await saveOldComments(o, all, done, (p) => [p.created_time, p.comments?.summary?.total_count]);
    const posts = all.filter((p) => !done.has(p.id));
    await checkPictures('facebook', posts.map((p) => p.full_picture));
    const rows = await pool(posts, 4, async (p) => {
      const m = lifetimeValues(await insights('fbpost', p.id, FB_POST, { period: 'lifetime' }, o.token));
      // Facebook counts boosts in a post's views. The ad part is saved beside it. Instagram's post numbers never include ads.
      if (m.post_media_view === 0) m.post_media_view_ads = 0;
      else if (m.post_media_view > 0) {
        const split = await insights('fbpost_ads', p.id, ['post_media_view'], { period: 'lifetime', breakdown: 'is_from_ads' }, o.token);
        const ads = postAdViews(split);
        if (ads !== undefined) m.post_media_view_ads = Math.min(ads, m.post_media_view);
        note(`facebook post, ad part ${ads === undefined ? `unknown (${split.length} metrics, keys ${Object.keys(split[0]?.values?.[0] ?? split[0] ?? {}).sort().join('+')})` : ads > m.post_media_view ? 'ABOVE the total' : ads > 0 ? 'inside the total' : 'zero'}`);
      }
      m.shares = p.shares?.count ?? 0;
      m.comments = p.comments?.summary?.total_count ?? 0;
      m.reactions = p.reactions?.summary?.total_count ?? 0;
      return { platform: 'facebook', post_id: p.id, object_id: o.object_id, created_at: p.created_time, media_type: p.status_type ?? null,
        permalink: p.permalink_url ?? null, caption: p.message ?? null, ...(pictures && { picture: p.full_picture ?? null }), metrics: m, synced_at: new Date().toISOString() };
    });
    return rows.filter((r) => r.ok).map((r) => r.value);
  }

  async function igMedia(o, since, done = new Map()) {
    const all = (await pagedGraph(`${o.object_id}/media`, {
      fields: 'id,caption,media_type,media_product_type,timestamp,permalink,like_count,comments_count,media_url,thumbnail_url',
      since, access_token: o.token,
    }));
    await savePictures(o, all.filter((p) => done.has(p.id)).map((p) => [p.id, p.timestamp, igPicture(p)]));
    await saveOldComments(o, all, done, (p) => [p.timestamp, p.comments_count]);
    const media = all.filter((p) => !done.has(p.id));
    await checkPictures('instagram', media.map(igPicture));
    const rows = await pool(media, 4, async (p) => {
      const reels = p.media_product_type === 'REELS';
      const m = lifetimeValues(await insights(`igmedia:${reels ? 'REELS' : p.media_type}`, p.id, [...IG_MEDIA, ...(reels ? IG_REELS_EXTRA : IG_FEED_EXTRA)], {}, o.token));
      m.likes ??= p.like_count ?? 0;
      m.comments ??= p.comments_count ?? 0;
      return { platform: 'instagram', post_id: p.id, object_id: o.object_id, created_at: p.timestamp,
        media_type: reels ? 'REELS' : p.media_type, permalink: p.permalink ?? null, caption: p.caption ?? null, ...(pictures && { picture: igPicture(p) }),
        metrics: m, synced_at: new Date().toISOString() };
    });
    return rows.filter((r) => r.ok).map((r) => r.value);
  }

  return failed;
}
