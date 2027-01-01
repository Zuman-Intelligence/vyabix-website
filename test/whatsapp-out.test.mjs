import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';
import { after, afterEach, before, beforeEach, mock, test } from 'node:test';
import { startBlobs } from './harness.mjs';

const { default: out } = await import('../netlify/functions/whatsapp-out.mjs');
const { db } = await import('../netlify/lib/store.mjs');
const { saveYes } = await import('../netlify/lib/stop.mjs');
const TEST_SITE = { deploy: { context: 'branch-deploy' } }, LIVE = { deploy: { context: 'production' } }, KEY = 'k'.repeat(48), OURS = '919876504001';
let server, store, sent, real, n = 0;
before(async () => { server = await startBlobs(); store = db(TEST_SITE); });
after(() => server.stop());
beforeEach(() => {
  Object.assign(process.env, { VYABIX_SEND_KEY: KEY, WHATSAPP_TOKEN: 'wt', WHATSAPP_PHONE_ID: '99', WHATSAPP_ALLOWED_NUMBERS: OURS });
  sent = []; real = globalThis.fetch;
  mock.method(globalThis, 'fetch', async (url, init) => {
    if (/localhost|127\.0\.0\.1/.test(String(url?.url ?? url))) return real(url, init);
    sent.push(JSON.parse(init.body).to); return Response.json({ messages: [{ id: `wamid.${sent.length}` }] });
  });
});
afterEach(() => { mock.restoreAll(); for (const k of ['VYABIX_SEND_KEY', 'WHATSAPP_TOKEN', 'WHATSAPP_PHONE_ID', 'WHATSAPP_ALLOWED_NUMBERS']) delete process.env[k]; });
const say = async (to, context = TEST_SITE) => {
  const raw = JSON.stringify({ message_id: `m${n++}`, message: { to, type: 'text', text: { body: 'Hi' } } }), at = String(Math.floor(Date.now() / 1000));
  const res = await out(new Request('https://test.example/whatsapp-out', { method: 'POST', body: raw, headers: { 'x-vyabix-time': at, 'x-vyabix-signature': createHmac('sha256', KEY).update(`${at}.${raw}`).digest('hex') } }), context);
  return (await res.json()).why || 'sent';
};

test('our own numbers and owners who joined get messages; strangers and unconfirmed numbers do not', async () => {
  const phone = '9876504002', to = `91${phone}`;
  assert.equal(await say(OURS), 'sent');
  assert.equal(await say(to), 'number_not_allowed', 'a stranger');
  const reg = await store.create({ phone, businessName: 'New', ownerName: 'New', greeted: [phone] });
  assert.equal(await say(to), 'number_not_allowed', 'the number is not confirmed yet');
  await saveYes(store, phone, 1);
  assert.equal(await say(to), 'sent');
  assert.equal(await say(to, LIVE), 'number_not_allowed', 'joined on the test site, not on the live one');
  await store.update(reg.id, (r) => { r.closedAt = 'x'; });
  assert.equal(await say(to), 'number_not_allowed', 'closed');
  assert.deepEqual(sent, [OURS, to]);
});
