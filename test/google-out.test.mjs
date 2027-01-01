import assert from 'node:assert/strict';
import { afterEach, beforeEach, mock, test } from 'node:test';

const { clean, publish } = await import('../netlify/functions/google-out.mjs');
const site = 'test.example', place = 'ChIJ-test-place';
const ask = { job_id: 'j1', place_id: place, kind: 'post', text: 'Design concept', media: `https://${site}/vyabix-media/photo/12345/1800000000/${'a'.repeat(64)}` };
// The owner's approval has its own tests in post-approval.test.mjs; here it is always there.
const YES = { check: async () => '', claim: async () => async () => {}, holds: async () => true };
const env = { GOOGLE_CLIENT_ID: 'id', GOOGLE_CLIENT_SECRET: 'secret', GOOGLE_REFRESH_TOKEN: 'refresh', GOOGLE_DAILY_LIMIT: '1' };

// Keeps things in memory in the way Netlify's store does.
function memory() {
  const all = new Map();
  return {
    get: async (k) => all.get(k) ?? null,
    getWithMetadata: async (k) => (all.has(k) ? { data: all.get(k), etag: 'e' } : null),
    set: async (k, v) => { all.set(k, v); },
    setJSON: async (k, v, o) => (o?.onlyIfNew && all.has(k) ? { modified: false } : (all.set(k, v), { modified: true })),
    delete: async (k) => { all.delete(k); },
    list: async ({ prefix }) => ({ blobs: [...all.keys()].filter((k) => k.startsWith(prefix)) }),
  };
}
let posts;
beforeEach(() => {
  posts = [];
  mock.method(globalThis, 'fetch', async (url, init = {}) => {
    const u = String(url);
    if (u.includes('oauth2')) return Response.json({ access_token: 't', expires_in: 3600 });
    if (u.includes('/v1/accounts?')) return Response.json({ accounts: [{ name: 'accounts/1' }] });
    if (u.includes('/locations?')) return Response.json({ locations: [{ name: 'locations/2', metadata: { placeId: place } }] });
    if (init.method === 'POST') { posts.push({ url: u, body: JSON.parse(init.body) }); return Response.json({ name: `accounts/1/locations/2/localPosts/${posts.length}`, state: 'PROCESSING' }); }
    return Response.json({});
  });
});
afterEach(() => mock.restoreAll());

test('a post with "button": "call" gets the Call now button, without a link or a number', async () => {
  const r = await publish(clean({ ...ask, button: 'call' }, site), env, memory(), YES);
  assert.equal(r.ok, true);
  assert.equal(posts[0].url, 'https://mybusiness.googleapis.com/v4/accounts/1/locations/2/localPosts');
  assert.deepEqual(posts[0].body, { languageCode: 'en', summary: 'Design concept', topicType: 'STANDARD', callToAction: { actionType: 'CALL' }, media: [{ mediaFormat: 'PHOTO', sourceUrl: ask.media }] });
});
test('a post without a button is sent as before', async () => {
  await publish(clean(ask, site), env, memory(), YES);
  assert.equal('callToAction' in posts[0].body, false);
});
test('any other button is refused', () => {
  for (const button of ['CALL', 'book', true, {}, ['call']]) assert.equal(clean({ ...ask, button }, site), null);
  assert.equal(clean({ ...ask, kind: 'video', media: ask.media.replace('photo', 'video'), button: 'call' }, site), null);
});
test('with a daily limit of 1, a second post is refused', async () => {
  const store = memory();
  await publish(clean(ask, site), env, store, YES);
  await assert.rejects(publish(clean({ ...ask, job_id: 'j2' }, site), env, store, YES), (e) => e.why === 'daily_limit');
  assert.equal(posts.length, 1);
});
