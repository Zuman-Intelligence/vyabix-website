import assert from 'node:assert/strict';
import { afterEach, beforeEach, mock, test } from 'node:test';

const { clean, reply } = await import('../netlify/functions/google-reply.mjs');
const place = 'ChIJ-reply-place', ask = { place_id: place, review_id: 'AbC_123', text: 'Thank you for your kind words.' };
const env = { GOOGLE_CLIENT_ID: 'id-r', GOOGLE_CLIENT_SECRET: 'secret', GOOGLE_REFRESH_TOKEN: 'refresh-r' };
const memory = () => { const all = new Map(); return { get: async (k) => all.get(k) ?? null, set: async (k, v) => { all.set(k, v); } }; };
let there, code, sent;
beforeEach(() => {
  there = ''; code = 200; sent = [];
  mock.method(console, 'error', () => {});
  mock.method(globalThis, 'fetch', async (url, init = {}) => {
    const u = String(url);
    if (u.includes('oauth2')) return Response.json({ access_token: 't', expires_in: 3600 });
    if (u.includes('/v1/accounts?')) return Response.json({ accounts: [{ name: 'accounts/1' }] });
    if (u.includes('/locations?')) return Response.json({ locations: [{ name: 'locations/2', metadata: { placeId: place } }] });
    if (init.method === 'PUT') { sent.push([u, JSON.parse(init.body)]); if (code === 200) there = JSON.parse(init.body).comment; return Response.json(code === 200 ? { comment: there } : { error: {} }, { status: code }); }
    return Response.json({ reviewId: 'AbC_123', ...(there && { reviewReply: { comment: there } }) });
  });
});
afterEach(() => mock.restoreAll());

test('a reply goes up once, however often it is asked for', async () => {
  const store = memory();
  assert.deepEqual(await reply(clean(ask), env, store), { ok: true, state: 'LIVE' });
  assert.deepEqual(await reply(clean(ask), env, store), { ok: true, state: 'LIVE' });
  assert.deepEqual(sent, [['https://mybusiness.googleapis.com/v4/accounts/1/locations/2/reviews/AbC_123/reply', { comment: ask.text }]]);
});
test('a reply that is already there is never written over', async () => {
  there = 'The owner answered this one.';
  assert.deepEqual(await reply(clean(ask), env, memory()), { ok: false, why: 'already_replied' });
  assert.equal(sent.length, 0);
});
test('what Google refuses is named', async () => {
  for (const [c, why] of [[403, 'google_no_access'], [404, 'gone'], [429, 'google_busy'], [500, 'unclear'], [400, 'google_refused']]) {
    code = c; await assert.rejects(reply(clean(ask), env, memory()), (e) => e.why === why);
  }
});
test('refused before Google: links, phone numbers, nothing to say, too long, a strange review name', () => {
  for (const bad of [{ text: 'See www.x.in' }, { text: 'Call 98765 43210' }, { text: ' ' }, { text: 'நன்றி '.repeat(300) }, { review_id: '../x' }, { place_id: '' }]) assert.equal(clean({ ...ask, ...bad }), null);
  assert.ok(clean({ ...ask, text: 'உங்கள் வார்த்தைகளுக்கு நன்றி.' }));
});
