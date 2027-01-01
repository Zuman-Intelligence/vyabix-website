import assert from 'node:assert/strict';
import { afterEach, beforeEach, mock, test } from 'node:test';

const { clean, reply } = await import('../netlify/functions/google-reply.mjs');
const { draftIn, noteShown, noteTaps } = await import('../netlify/lib/owner-yes.mjs');
const { CONSENTS } = await import('../netlify/lib/registration.mjs');
const place = 'ChIJ-reply-place', ask = { place_id: place, review_id: 'AbC_123', text: 'Thank you for your kind words.' };
const env = { GOOGLE_CLIENT_ID: 'id-r', GOOGLE_CLIENT_SECRET: 'secret', GOOGLE_REFRESH_TOKEN: 'refresh-r' };
const memory = () => { const all = new Map(); return { all, get: async (k) => all.get(k) ?? null, set: async (k, v) => { all.set(k, v); }, setJSON: async (k, v) => { all.set(k, v); }, list: async ({ prefix }) => ({ blobs: [...all.keys()].filter((k) => k.startsWith(prefix)).map((key) => ({ key })) }) }; };
// The owner's phone, the message that showed them the reply, and their tap, as whatsapp-out and whatsapp-in see them.
const PHONE = '9876500001', shown = (words = ask.text, to = `91${PHONE}`) => ({ to, type: 'interactive', interactive: { type: 'button', body: { text: `Reply 1 of 5, to learn your style.\n\nNew 5-star review:\n"Good work"\n\nMy reply:\n"${words}"\n\nShall I post it?` } } });
const tap = (text, from = `91${PHONE}`, reply_to = 'wamid.1') => [{ kind: 'message', type: 'button', text, from_number: from, reply_to }];
const yes = async (words) => { const t = memory(); await noteShown(t, 'APR-RV-AbC_123-v1', 'wamid.1', shown(words)); await noteTaps(t, tap('Approve')); return t; };
const consent = (key, accepted) => ({ key, accepted, version: CONSENTS.version });
const owner = (auto) => ({ phone: PHONE, consents: [consent('agreement', true), consent('autoReplies', auto)] });
let there, code, sent, stars;
beforeEach(() => {
  there = ''; code = 200; sent = []; stars = 'FIVE';
  mock.method(console, 'error', () => {});
  mock.method(globalThis, 'fetch', async (url, init = {}) => {
    const u = String(url);
    if (u.includes('oauth2')) return Response.json({ access_token: 't', expires_in: 3600 });
    if (u.includes('/v1/accounts?')) return Response.json({ accounts: [{ name: 'accounts/1' }] });
    if (u.includes('/locations?')) return Response.json({ locations: [{ name: 'locations/2', metadata: { placeId: place } }] });
    if (init.method === 'PUT') { sent.push([u, JSON.parse(init.body)]); if (code === 200) there = JSON.parse(init.body).comment; return Response.json(code === 200 ? { comment: there } : { error: {} }, { status: code }); }
    return Response.json({ reviewId: 'AbC_123', starRating: stars, ...(there && { reviewReply: { comment: there } }) });
  });
});
afterEach(() => mock.restoreAll());

test('a reply goes up once, however often it is asked for', async () => {
  const store = memory(), taps = await yes();
  assert.deepEqual(await reply(clean(ask), env, store, [owner(false)], taps), { ok: true, state: 'LIVE', by: 'owner' });
  assert.deepEqual(await reply(clean(ask), env, store, [owner(false)], taps), { ok: true, state: 'LIVE' });
  assert.deepEqual(sent, [['https://mybusiness.googleapis.com/v4/accounts/1/locations/2/reviews/AbC_123/reply', { comment: ask.text }]]);
});
test('a reply that is already there is never written over', async () => {
  there = 'The owner answered this one.';
  assert.deepEqual(await reply(clean(ask), env, memory(), [owner(true)], await yes()), { ok: false, why: 'already_replied' });
  assert.equal(sent.length, 0);
});
test('what Google refuses is named', async () => {
  for (const [c, why] of [[403, 'google_no_access'], [404, 'gone'], [429, 'google_busy'], [500, 'unclear'], [400, 'google_refused']]) {
    code = c; await assert.rejects(reply(clean(ask), env, memory(), [owner(true)], memory()), (e) => e.why === why);
  }
});
test('refused before Google: links, phone numbers, nothing to say, too long, a strange review name', () => {
  for (const bad of [{ text: 'See www.x.in' }, { text: 'Call 98765 43210' }, { text: ' ' }, { text: 'நன்றி '.repeat(300) }, { review_id: '../x' }, { place_id: '' }]) assert.equal(clean({ ...ask, ...bad }), null);
  assert.ok(clean({ ...ask, text: 'உங்கள் வார்த்தைகளுக்கு நன்றி.' }));
});

test('without a yes nothing goes up, whatever Botminds says', async () => {
  const no = { ok: false, why: 'not_approved' }, go = (o, t, a = ask) => reply(clean(a), env, memory(), o, t);
  assert.deepEqual(await go([owner(false)], memory()), no);                                        // never shown
  const seen = memory(); await noteShown(seen, 'APR-RV-AbC_123-v1', 'wamid.1', shown()); assert.deepEqual(await go([owner(false)], seen), no); // shown, no tap
  assert.deepEqual(await go([owner(false)], await yes(), { ...ask, text: 'Other words.' }), no);    // not these words
  assert.deepEqual(await go([owner(false)], await yes(), { ...ask, text: 'Good work' }), no);       // the customer's words are not the reply
  assert.deepEqual(await go([owner(false)], await yes(), { ...ask, review_id: 'Other_9' }), no);    // not this review
  assert.deepEqual(await go([], await yes()), no);                                                  // no sign-up for this shop
  assert.deepEqual(await go([{ ...owner(false), phone: '9876500002' }], await yes()), no);          // someone else's phone
  const back = await yes(); await noteTaps(back, tap('Change')); assert.deepEqual(await go([owner(false)], back), no); // took it back
  const other = memory(); await noteShown(other, 'APR-RV-AbC_123-v1', 'wamid.1', shown()); await noteTaps(other, tap('Approve', '919999999999')); assert.deepEqual(await go([owner(false)], other), no);
  assert.equal(sent.length, 0);
});
test('automatic only when the owner chose it, and never under 3 stars by Google\'s own count', async () => {
  for (const [s, ok] of [['ONE', false], ['TWO', false], ['THREE', true], ['FIVE', true], [undefined, false]]) {
    stars = s; there = '';
    const got = await reply(clean(ask), env, memory(), [owner(true)], memory());
    assert.deepEqual(got, ok ? { ok: true, state: 'LIVE', by: 'automatic' } : { ok: false, why: 'not_approved' });
  }
  stars = 'ONE'; there = ''; assert.equal((await reply(clean(ask), env, memory(), [owner(false)], await yes())).by, 'owner'); // the owner may approve any
});
test('never automatic after STOP or once the sign-up is closed', async () => {
  stars = 'FIVE'; there = '';
  const no = { ok: false, why: 'not_approved' };
  assert.deepEqual(await reply(clean(ask), env, memory(), [owner(true)], memory(), new Map([[owner(true).phone, { by: 'owner' }]])), no);
  assert.deepEqual(await reply(clean(ask), env, memory(), [{ ...owner(true), closedAt: '2026-12-30T00:00:00Z' }], memory()), no);
  assert.equal(sent.length, 0);
});
test('the daily limit is its own', async () => {
  const store = memory(); for (let i = 0; i < 2; i++) await store.set(`reply-day/${new Date().toISOString().slice(0, 10)}/r${i}`, '1');
  assert.deepEqual(await reply(clean(ask), { ...env, GOOGLE_REPLY_DAILY_LIMIT: '2', GOOGLE_DAILY_LIMIT: '99' }, store, [owner(true)], memory()), { ok: false, why: 'daily_limit' });
  assert.equal(sent.length, 0);
});
test('the draft is read from the free message and from the approved template', () => {
  assert.equal(draftIn(shown('உங்களுக்கு  நன்றி.')), 'உங்களுக்கு நன்றி.');
  assert.equal(draftIn({ type: 'template', template: { name: 'vyabix_review_alert', components: [{ type: 'body', parameters: [{ text: '5' }, { text: 'Shop' }, { text: 'a customer' }, { text: 'Good' }, { text: 'Thank you.' }] }] } }), 'Thank you.');
  assert.equal(draftIn({ type: 'template', template: { name: 'vyabix_post_approval', components: [] } }), '');
  assert.equal(draftIn({ type: 'text', text: { body: '"x"' } }), '');
});
test('nothing readable is kept', async () => {
  const t = await yes(), all = JSON.stringify([...t.all]);
  for (const word of [PHONE, 'Thank', 'AbC_123', 'wamid']) assert.ok(!all.includes(word), word);
});
