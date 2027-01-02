import assert from 'node:assert/strict';
import { afterEach, beforeEach, mock, test } from 'node:test';

const { hash, publish } = await import('../netlify/lib/meta-post.mjs');
const page = '1000007';
const ask = { id: 'j1', page, to: 'facebook', text: 'New cake today', media: 'https://test.example/photo' };
const insta = { ...ask, id: 'i1', to: 'instagram' };
const owner = { page, token: 'page-secret', instagram: '8' };
const soon = async () => {};
const run = (job, store, most = 1, who = owner) => publish({ ...job, print: hash(JSON.stringify([job.page, job.to, job.text])) }, who, most, store, soon);
const why = (reason) => (e) => { assert.equal(e.why, reason); return true; };

// Keeps things in memory in the way Netlify's store does, with a new etag for every write.
function memory() {
  const all = new Map(); let n = 0;
  const put = (k, v) => all.set(k, { data: structuredClone(v), etag: String(++n) });
  return {
    all,
    getWithMetadata: async (k) => structuredClone(all.get(k)) ?? null,
    set: async (k, v) => { put(k, v); },
    setJSON: async (k, v, o) => {
      if ((o?.onlyIfNew && all.has(k)) || (o?.onlyIfMatch && all.get(k)?.etag !== o.onlyIfMatch)) return { modified: false };
      put(k, v); return { modified: true };
    },
    delete: async (k) => { all.delete(k); },
    list: async ({ prefix }) => ({ blobs: [...all.keys()].filter((k) => k.startsWith(prefix)).map((key) => ({ key })) }),
  };
}
/** Makes the job look as if its last request ended long ago. */
const later = (store) => { for (const [k, v] of store.all) if (k.startsWith('job/')) v.data.at -= 100000; };

let posts, states, says, feed;
const refuse = (code, status = 400) => () => Response.json({ error: { code, message: 'no' } }, { status });
beforeEach(() => {
  posts = []; states = []; says = {}; feed = [];
  mock.method(console, 'error', () => {});
  mock.method(globalThis, 'fetch', async (url, init = {}) => {
    const u = new URL(url), what = u.pathname.split('/').pop();
    assert.equal(u.host, 'graph.facebook.com');
    assert.equal(init.headers.Authorization, 'Bearer page-secret');
    assert.equal(u.search.includes('secret'), false);
    if (init.method === 'POST') {
      posts.push({ path: u.pathname.replace('/v27.0/', ''), body: JSON.parse(init.body) });
      if (says[what]) return says[what]();
      return Response.json(what === 'photos' ? { id: '55', post_id: `${page}_56` } : { id: what === 'media' ? 'draft' : 'live' });
    }
    if (what === 'draft') return Response.json({ status_code: states.shift() || 'FINISHED' });
    if (what === 'published_posts' || what === 'media') return Response.json({ data: feed });
    return Response.json({ permalink_url: 'https://www.facebook.com/x', permalink: 'https://www.instagram.com/p/x/' });
  });
});
afterEach(() => mock.restoreAll());

test('a photo post goes to the Facebook Page', async () => {
  const r = await run(ask, memory());
  assert.deepEqual(r, { ok: true, state: 'PUBLISHED', id: `${page}_56`, link: 'https://www.facebook.com/x' });
  assert.deepEqual(posts, [{ path: `${page}/photos`, body: { url: ask.media, caption: ask.text } }]);
});
test('a post without a picture goes to Facebook as text', async () => {
  await run({ ...ask, media: '' }, memory());
  assert.deepEqual(posts, [{ path: `${page}/feed`, body: { message: ask.text } }]);
});
test('Instagram gets a draft first, which is published when it is ready', async () => {
  states = ['IN_PROGRESS', 'FINISHED'];
  const r = await run(insta, memory());
  assert.deepEqual(r, { ok: true, state: 'PUBLISHED', id: 'live', link: 'https://www.instagram.com/p/x/' });
  assert.deepEqual(posts, [{ path: '8/media', body: { image_url: ask.media, caption: ask.text } }, { path: '8/media_publish', body: { creation_id: 'draft' } }]);
});
test('a slow draft is carried on with, not made again', async () => {
  const store = memory(); states = Array(5).fill('IN_PROGRESS');
  await assert.rejects(run(insta, store), why('processing'));
  assert.equal((await run(insta, store)).ok, true);
  assert.deepEqual(posts.map((p) => p.path), ['8/media', '8/media_publish']);
});
test('the same job is posted once', async () => {
  const store = memory(), first = await run(ask, store);
  assert.deepEqual(await run(ask, store), first);
  assert.equal(posts.length, 1);
});
test('a used id with other words or another place is refused', async () => {
  const store = memory(); await run(ask, store);
  for (const change of [{ text: 'Other' }, { to: 'instagram' }]) await assert.rejects(run({ ...ask, ...change }, store), why('job_id_used'));
  assert.equal(posts.length, 1);
});
test('two requests at the same moment make one post', async () => {
  const store = memory(), r = await Promise.allSettled([run(ask, store), run(ask, store)]);
  assert.deepEqual(r.map((x) => x.status).sort(), ['fulfilled', 'rejected']);
  assert.equal(posts.length, 1);
});
test('no clear answer from Facebook: the post is looked for before it is sent again', async () => {
  const store = memory(); says.photos = refuse(2, 500);
  await assert.rejects(run(ask, store), why('unclear'));
  await assert.rejects(run(ask, store), why('unclear')); // too soon
  assert.equal(posts.length, 1);
  later(store); feed = [{ id: 'found', message: 'New cake  today', created_time: new Date().toISOString(), permalink_url: 'https://www.facebook.com/found' }];
  assert.equal((await run(ask, store)).id, 'found');
  assert.equal(posts.length, 1);
});
test('no clear answer and not on the Page: it is sent again', async () => {
  const store = memory(); says.photos = refuse(2, 500);
  await assert.rejects(run(ask, store), why('unclear'));
  later(store); delete says.photos;
  feed = [{ id: 'old', message: ask.text, created_time: '2020-01-01T00:00:00+0000' }];
  assert.equal((await run(ask, store)).id, `${page}_56`);
});
test('no clear answer from Instagram: a published draft is never published again', async () => {
  const store = memory(); says.media_publish = refuse(2, 500);
  await assert.rejects(run(insta, store), why('unclear'));
  later(store); states = ['PUBLISHED'];
  feed = [{ id: 'live', caption: ask.text, timestamp: new Date().toISOString(), permalink: 'https://www.instagram.com/p/y/' }];
  assert.equal((await run(insta, store)).link, 'https://www.instagram.com/p/y/');
  assert.equal(posts.filter((p) => p.path === '8/media_publish').length, 1);
});
test('after a clear no from Meta nothing is kept, so the job may be tried again', async () => {
  for (const [code, reason] of [[190, 'reconnect'], [200, 'meta_no_access'], [4, 'meta_busy'], [100, 'meta_refused']]) {
    for (const [job, step] of [[ask, 'photos'], [insta, 'media'], [insta, 'media_publish']]) {
      const store = memory(); says = { [step]: refuse(code) };
      await assert.rejects(run(job, store), why(reason));
      assert.equal(store.all.size, 0);
      says = {}; assert.equal((await run(job, store)).ok, true);
    }
  }
});
test('a draft Instagram can\'t use is a clear no', async () => {
  const store = memory(); states = ['ERROR'];
  await assert.rejects(run(insta, store), why('meta_refused'));
  assert.equal(store.all.size, 0);
});
test('the daily limit counts each place by itself, and holds for requests together', async () => {
  const store = memory();
  await run(ask, store); await run(insta, store);
  await assert.rejects(run({ ...ask, id: 'j2' }, store), why('daily_limit'));
  assert.equal((await run(ask, store)).ok, true); // the first job still answers
  const both = memory(); posts = [];
  await Promise.allSettled([run(ask, both), run({ ...ask, id: 'j2' }, both)]);
  assert.ok(posts.length <= 1);
});
test('a Page without Instagram says so', async () => {
  await assert.rejects(run(insta, memory(), 1, { ...owner, instagram: '' }), why('no_instagram'));
  assert.equal(posts.length, 0);
});
