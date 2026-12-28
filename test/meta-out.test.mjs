import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';
import { afterEach, beforeEach, mock, test } from 'node:test';

const { default: handler, clean, ownerOf, publish } = await import('../netlify/functions/meta-out.mjs');
const site = 'test.example', page = '1000007';
const link = (photo, mark = 'a') => `https://${site}/vyabix-media/photo/${photo}/1800000000/${mark.repeat(64)}`;
const ask = { job_id: 'j1', page_id: page, to: 'facebook', text: 'New cake today', media: link('12345') };
const insta = { ...ask, job_id: 'i1', to: 'instagram' };
const owner = { page, token: 'page-secret', instagram: '8' };
const env = { META_DAILY_LIMIT: '1' };
const soon = async () => {};
const run = (job, store, e = env, who = owner) => publish(clean(job, site), who, e, store, soon);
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
test('the same job is posted once, also with a newly signed photo link', async () => {
  const store = memory(), first = await run(ask, store);
  assert.deepEqual(await run({ ...ask, media: link('12345', 'b') }, store), first);
  assert.equal(posts.length, 1);
});
test('a used job_id with other words, photo or place is refused', async () => {
  const store = memory(); await run(ask, store);
  for (const change of [{ text: 'Other' }, { media: link('99999') }, { to: 'instagram' }]) await assert.rejects(run({ ...ask, ...change }, store), why('job_id_used'));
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
  await assert.rejects(run({ ...ask, job_id: 'j2' }, store), why('daily_limit'));
  assert.equal((await run(ask, store)).ok, true); // the first job still answers
  const both = memory(); posts = [];
  await Promise.allSettled([run(ask, both), run({ ...ask, job_id: 'j2' }, both)]);
  assert.ok(posts.length <= 1);
});
test('the limit is 1 when left out, and 0 or nonsense means none', async () => {
  const store = memory(); await run(ask, store, {});
  await assert.rejects(run({ ...ask, job_id: 'j2' }, store, {}), why('daily_limit'));
  for (const META_DAILY_LIMIT of ['0', 'many']) await assert.rejects(run(ask, memory(), { META_DAILY_LIMIT }), why('daily_limit'));
});
test('a Page without Instagram says so', async () => {
  await assert.rejects(run(insta, memory(), env, { ...owner, instagram: '' }), why('no_instagram'));
  assert.equal(posts.length, 0);
});
test('requests that are not right are refused', () => {
  for (const bad of [{ job_id: '' }, { page_id: 'me' }, { to: 'x' }, { text: ' ' }, { text: 'x'.repeat(2201) }, { media: 'https://other.example/a.jpg' }, { media: link('12345').replace('photo', 'video') }, { media: link('12345').replace('https', 'http') }]) assert.equal(clean({ ...ask, ...bad }, site), null);
  for (const bad of [{ media: '' }, { text: '#a '.repeat(31) }, { text: '@a '.repeat(21) }]) assert.equal(clean({ ...insta, ...bad }, site), null);
  assert.ok(clean(ask, site) && clean(insta, site));
});
test('the key comes from the newest connection, never from an owner who stopped', async () => {
  const reg = (id, at) => ({ id, phone: `+${id}`, meta: { connectedAt: at, page: { id: page, instagram: { id: '8' } } } });
  const site = (stopped, token = 'page-secret') => ({
    registrations: async () => [reg('old', '2026-12-01'), reg('new', '2026-12-20'), { id: 'none', phone: '+1' }],
    getLogin: async (kind, phone) => (kind === 'stop' && phone === stopped ? { stopped: true } : null),
    getToken: async (id) => (id === 'new' && token ? { pages: [{ id: page, token }] } : null),
  });
  assert.deepEqual(await ownerOf(page, site()), owner);
  await assert.rejects(ownerOf(page, site('+new')), why('owner_stopped'));
  await assert.rejects(ownerOf(page, site('', '')), why('reconnect'));
  await assert.rejects(ownerOf('1000008', site()), why('page_not_connected'));
});
test('off until a Page is allowed, and only for signed requests', async () => {
  const key = 'k'.repeat(40), raw = JSON.stringify(ask), at = String(Math.floor(Date.now() / 1000));
  const send = async (signature) => { const r = await handler(new Request(`https://${site}/meta-out`, { method: 'POST', body: raw, headers: { 'x-vyabix-time': at, 'x-vyabix-signature': signature } })); return [r.status, (await r.json()).why]; };
  const good = createHmac('sha256', key).update(`${at}.${raw}`).digest('hex');
  process.env.VYABIX_SEND_KEY = key; delete process.env.META_ALLOWED_PAGES;
  try {
    assert.deepEqual(await send('0'.repeat(64)), [401, 'not_allowed']);
    assert.deepEqual(await send(good), [503, 'not_set_up']);
    for (const other of ['1000008', 'all']) { process.env.META_ALLOWED_PAGES = other; assert.deepEqual(await send(good), [403, 'page_not_allowed']); }
  } finally { delete process.env.VYABIX_SEND_KEY; delete process.env.META_ALLOWED_PAGES; }
  assert.equal(posts.length, 0);
});
