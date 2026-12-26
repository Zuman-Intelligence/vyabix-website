import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';
import { afterEach, beforeEach, mock, test } from 'node:test';

const { default: status } = await import('../netlify/functions/whatsapp-status.mjs');
const { NEXT } = await import('../netlify/lib/pass-on.mjs');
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
let calls, answer;
const post = (context, data = report) => {
  const body = JSON.stringify(data);
  return status(new Request('https://vyabix.ai/api/whatsapp/status', { method: 'POST', body, headers: { 'x-hub-signature-256': sign(body) } }), context);
};
beforeEach(() => {
  Object.assign(process.env, { META_APP_SECRET: 'app-secret', WHATSAPP_ALLOWED_NUMBERS: `+${OURS}` });
  calls = []; answer = () => new Response('OK');
  mock.method(globalThis, 'fetch', async (url, init) => { calls.push({ url: String(url), ...init }); return answer(); });
  mock.method(console, 'log', () => {}); mock.method(console, 'error', () => {});
});
afterEach(() => { mock.restoreAll(); delete process.env.WHATSAPP_ALLOWED_NUMBERS; });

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
  for (const v of ['', 'all']) { process.env.WHATSAPP_ALLOWED_NUMBERS = v; await post(TEST_SITE); }
  process.env.WHATSAPP_ALLOWED_NUMBERS = '919876503009';
  await post(TEST_SITE);
  assert.equal(calls.length, 0);
});

test('a failure on the other side does not make Meta send the message again', async () => {
  answer = () => new Response('Try again', { status: 500 });
  assert.equal((await post(TEST_SITE)).status, 200);
  answer = () => { throw new TypeError('down'); };
  assert.equal((await post(TEST_SITE)).status, 200);
  assert.equal(calls.length, 2);
});
