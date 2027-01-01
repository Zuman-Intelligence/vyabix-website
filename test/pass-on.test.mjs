import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';
import { after, afterEach, before, beforeEach, mock, test } from 'node:test';
import { startBlobs } from './harness.mjs';

const { default: status } = await import('../netlify/functions/whatsapp-status.mjs');
const { db } = await import('../netlify/lib/store.mjs');
const { LIVE: LIVE_IN, NEXT, STAGING } = await import('../netlify/lib/pass-on.mjs');
const { JOIN_VERSION, joined } = await import('../netlify/lib/registration.mjs');
const sign = (body) => `sha256=${createHmac('sha256', 'app-secret').update(body).digest('hex')}`;
const TEST_SITE = { deploy: { context: 'branch-deploy' } }, LIVE = { deploy: { context: 'production' } };
const OURS = '919876503001', OWNER = '919876503002';
const report = {
  object: 'whatsapp_business_account',
  entry: [{ id: '1', changes: [
    { field: 'messages', value: {
      messaging_product: 'whatsapp', metadata: { phone_number_id: '99' },
      contacts: [{ wa_id: OWNER, profile: { name: 'Private Name' } }],
      messages: [{ id: 'a', from: OURS, type: 'text', text: { body: 'Hi' } }, { id: 'b', from: OWNER, type: 'text', text: { body: 'private words' } }],
      statuses: [{ id: 'c', status: 'sent', recipient_id: OWNER }, { id: 'd', status: 'read', recipient_id: OURS }],
    } },
    { field: 'messages', value: { metadata: { phone_number_id: '99' }, messages: [{ id: 'e', from: OWNER, type: 'text', text: { body: 'private words' } }] } },
  ] }],
};
const one = (message, id = `m${Math.random()}`) => ({ object: 'whatsapp_business_account', entry: [{ id: '1', changes: [{ field: 'messages', value: {
  metadata: { phone_number_id: '99' }, contacts: [{ wa_id: OURS }], messages: [{ id, from: OURS, timestamp: String(Math.floor(Date.now() / 1000)), ...message }],
} }] }] });
const typed = (body) => ({ type: 'text', text: { body } }), tapped = (text) => ({ type: 'button', button: { text } });
let calls, answer, server, real, store;
before(async () => { server = await startBlobs(); store = db(TEST_SITE); });
after(() => server.stop());
const post = (context, data = report) => {
  const body = JSON.stringify(data);
  return status(new Request('https://vyabix.ai/api/whatsapp/status', { method: 'POST', body, headers: { 'x-hub-signature-256': sign(body) } }), context);
};
beforeEach(() => {
  Object.assign(process.env, { META_APP_SECRET: 'app-secret', WHATSAPP_ALLOWED_NUMBERS: `+${OURS}` });
  calls = []; answer = () => new Response('OK');
  real = globalThis.fetch;
  mock.method(globalThis, 'fetch', async (url, init) => { if (/localhost|127\.0\.0\.1/.test(String(url?.url ?? url))) return real(url, init); calls.push({ url: String(url), ...init }); return answer(); });
  mock.method(console, 'log', () => {}); mock.method(console, 'error', () => {});
});
afterEach(() => { mock.restoreAll(); delete process.env.WHATSAPP_ALLOWED_NUMBERS; delete process.env.BOTMINDS_KEY; delete process.env.WHATSAPP_LIVE_TEST_NUMBERS; });

test('only our test phone is passed on, with a signature the next site accepts', async () => {
  assert.equal((await post(TEST_SITE)).status, 200);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].url, NEXT);
  assert.equal(calls[0].headers['x-hub-signature-256'], sign(calls[0].body));
  const { changes } = JSON.parse(calls[0].body).entry[0];
  assert.equal(changes.length, 1);
  assert.deepEqual([changes[0].value.messages.map((m) => m.id), changes[0].value.statuses.map((s) => s.id)], [['a'], ['d']]);
  assert.equal(changes[0].value.metadata.phone_number_id, '99');
  assert.doesNotMatch(calls[0].body, new RegExp(`${OWNER}|private`, 'i'));
});

test('nothing is passed on from the live site, without the setting, with "all", or when only owners wrote', async () => {
  await post(LIVE);
  for (const v of ['', 'all']) { process.env.WHATSAPP_LIVE_TEST_NUMBERS = v; await post(LIVE); }
  for (const v of ['', 'all']) { process.env.WHATSAPP_ALLOWED_NUMBERS = v; await post(TEST_SITE); }
  process.env.WHATSAPP_ALLOWED_NUMBERS = '919876503009';
  await post(TEST_SITE);
  assert.equal(calls.length, 0);
});

test("Meta's own text and signature go on unchanged when everything is from our test phone", async () => {
  const spaced = JSON.stringify(one(typed('வணக்கம் 🙏')), null, 1);
  await status(new Request('https://vyabix.ai/api/whatsapp/status', { method: 'POST', body: spaced, headers: { 'x-hub-signature-256': sign(spaced) } }), TEST_SITE);
  assert.equal(calls[0].body, spaced);
  assert.equal(calls[0].headers['x-hub-signature-256'], sign(spaced));
});

test('when Botminds could not save it, Meta is asked to repeat; a refusal is not repeated', async () => {
  answer = () => new Response('Try again', { status: 500 });
  assert.equal((await post(TEST_SITE)).status, 500);
  answer = () => { throw new TypeError('down'); };
  assert.equal((await post(TEST_SITE)).status, 500);
  answer = () => new Response('Not allowed', { status: 401 });
  assert.equal((await post(TEST_SITE)).status, 200);
  assert.equal(calls.length, 3);
});

test('a repeated message is passed on again but not acted on twice', async () => {
  const phone = OURS.slice(2), start = one(typed('START'), 'start-1');
  const reg = await store.create({ phone, businessName: 'Test', ownerName: 'Test', closedAt: 'x' });
  answer = () => new Response('Try again', { status: 500 });
  assert.equal((await post(TEST_SITE, start)).status, 500);
  assert.equal((await store.get(reg.id)).closedAt, undefined);
  await store.update(reg.id, (r) => { r.closedAt = 'later'; });
  answer = () => new Response('OK');
  assert.equal((await post(TEST_SITE, start)).status, 200);
  assert.equal((await store.get(reg.id)).closedAt, 'later');
  assert.equal(calls.length, 2);
  await post(TEST_SITE, one(typed('Stop')));
  assert.equal(calls.length, 3, 'STOP is always passed on');
});

test('the first typed Yes of a sign-up stays with us; a tapped or later one is passed on', async () => {
  const phone = OURS.slice(2);
  await post(TEST_SITE, one(typed('Yes')));
  assert.equal(calls.length, 1, 'nobody was asked by us');
  await store.create({ phone, businessName: 'Test', ownerName: 'Test', greeted: [phone] });
  const first = one(typed('Yes'));
  await post(TEST_SITE, first); await post(TEST_SITE, first);
  assert.equal(calls.length, 1);
  await post(TEST_SITE, one(typed('Yes')));
  await post(TEST_SITE, one(tapped('Yes')));
  assert.equal(calls.length, 3);
});

test('several test phones can share the setting', async () => {
  const other = '919876503003';
  process.env.WHATSAPP_ALLOWED_NUMBERS = `${OURS}, ${other}`;
  const both = one(typed('Hi'), 'both-1');
  both.entry[0].changes[0].value.messages.push({ id: 'both-2', from: other, ...typed('Hi') }, { id: 'both-3', from: OWNER, ...typed('private words') });
  assert.equal((await post(TEST_SITE, both)).status, 200);
  assert.deepEqual(JSON.parse(calls[0].body).entry[0].changes[0].value.messages.map((m) => m.id), ['both-1', 'both-2']);
});

test('an owner who joined and confirmed the number is passed on without being on our list', async () => {
  process.env.WHATSAPP_ALLOWED_NUMBERS = OURS; process.env.BOTMINDS_KEY = 'bm-secret';
  const from = '919876503050', phone = from.slice(2), told = [joined(JOIN_VERSION)];
  const say = async (message) => { const d = one(message); d.entry[0].changes[0].value.messages[0].from = from; const was = calls.length; await post(TEST_SITE, d); return calls.slice(was).filter((c) => c.url === NEXT).length; };
  assert.equal(await say(typed('Hi')), 0, 'a stranger');
  const reg = await store.create({ phone, businessName: 'New', ownerName: 'New', greeted: [phone] });
  assert.equal(await say(typed('Hi')), 0, 'joined, but the number is not confirmed');
  assert.equal(await say(tapped('Yes')), 0, 'not told about Botminds');
  await store.update(reg.id, (r) => { r.consents = told; });
  assert.equal(await say(typed('Hi')), 1);
  assert.equal(await say(typed('STOP')), 1, 'Botminds hears a STOP too');
  await store.update(reg.id, (r) => { r.closedAt = 'x'; });
  assert.equal(await say(typed('Hi')), 0, 'the registration was closed');
  const next = '919876503051', two = await store.create({ phone: next.slice(2), businessName: 'B', ownerName: 'B', consents: told });
  const { hasJoined } = await import('../netlify/lib/joined.mjs');
  assert.equal(await hasJoined(store, next, TEST_SITE), false);
  await store.update(two.id, (r) => { r.noted = [{ n: 1, step: 'number_verified' }]; });
  assert.equal(await hasJoined(store, next, TEST_SITE), true, 'the WhatsApp code is proof too');
  assert.equal(await hasJoined(store, next, LIVE), true);
  assert.equal(await hasJoined(store, next, { deploy: { context: 'deploy-preview' } }), false, 'never a preview');
  const { BOTMINDS_KEY } = process.env; delete process.env.BOTMINDS_KEY; await store.update(reg.id, (r) => { delete r.closedAt; });
  assert.equal(await say(typed('Hi')), 0, 'off without the Botminds key'); process.env.BOTMINDS_KEY = BOTMINDS_KEY;
});

test('the live site hands only its own list of test phones to staging, which accepts them and hands them on', async () => {
  process.env.WHATSAPP_LIVE_TEST_NUMBERS = `+${OURS}`; process.env.WHATSAPP_ALLOWED_NUMBERS = `${OURS},${OWNER}`;
  const live = db(LIVE), test = db(TEST_SITE), phone = OURS.slice(2);
  assert.equal((await post(LIVE)).status, 200);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].url, STAGING);
  assert.doesNotMatch(calls[0].body, new RegExp(`${OWNER}|private`, 'i'));
  // What the live site sends is a real report for staging: a STOP counts on both, and still reaches Botminds.
  calls = [];
  await post(LIVE, one(typed('Stop')));
  const { url, body, headers } = calls[0];
  assert.equal((await status(new Request(url, { method: 'POST', body, headers }), TEST_SITE)).status, 200);
  assert.equal(calls[1].url, NEXT);
  assert.equal(calls[1].body, body);
  for (const s of [live, test]) assert.equal((await s.getLogin('stop', phone)).stopped, true);
  // Staging being down makes Meta repeat it, as before.
  answer = () => new Response('Try again', { status: 500 });
  assert.equal((await post(LIVE, one(typed('Hi')))).status, 500);
  // A real owner's message never leaves the live site, even when staging is down.
  calls = [];
  const theirs = one(typed('STOP')); theirs.entry[0].changes[0].value.messages[0].from = OWNER;
  assert.equal((await post(LIVE, theirs)).status, 200);
  assert.equal(calls.length, 0);
});

test('the live site hands owners who joined there to its own Botminds step, and our listed phones only to staging', async () => {
  process.env.WHATSAPP_LIVE_TEST_NUMBERS = OURS;
  const live = db(LIVE), owner = '919876503060', only = '919876503061', told = [joined(JOIN_VERSION)], noted = [{ n: 1, step: 'number_verified' }];
  for (const phone of [owner, OURS]) await live.create({ phone: phone.slice(2), businessName: 'L', ownerName: 'L', consents: told, noted });
  await store.create({ phone: only.slice(2), businessName: 'T', ownerName: 'T', consents: told, noted });
  const report = one(typed('from us'), 'live-1');
  const { messages } = report.entry[0].changes[0].value;
  messages.push({ id: 'live-2', from: owner, ...typed('from the owner') }, { id: 'live-3', from: only, ...typed('joined on the test site only') });
  await post(LIVE, report);
  assert.deepEqual(calls.map((c) => c.url), [STAGING], 'off until the Botminds key is set for the live site');
  process.env.BOTMINDS_KEY = 'bm-secret'; calls = [];
  await post(LIVE, report);
  const ids = Object.fromEntries(calls.map((c) => [c.url, JSON.parse(c.body).entry[0].changes[0].value.messages.map((m) => m.id)]));
  assert.deepEqual(ids, { [STAGING]: ['live-1'], [LIVE_IN]: ['live-2'] });
  for (const c of calls) assert.equal(c.headers['x-hub-signature-256'], sign(c.body));
  // If either could not take it, Meta sends the whole report again.
  answer = () => (calls.at(-1).url === LIVE_IN ? new Response('Try again', { status: 500 }) : new Response('OK'));
  assert.equal((await post(LIVE, report)).status, 500);
});
