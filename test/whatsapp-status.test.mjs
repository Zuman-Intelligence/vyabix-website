import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';
import { beforeEach, mock, test } from 'node:test';

const { default: status, VERIFY } = await import('../netlify/functions/whatsapp-status.mjs');
const URL_ = 'https://vyabix.ai/api/whatsapp/status';
const post = (body, secret = 'app-secret') => status(new Request(URL_, {
  method: 'POST', body, headers: { 'x-hub-signature-256': `sha256=${createHmac('sha256', secret).update(body).digest('hex')}` },
}));
beforeEach(() => { process.env.META_APP_SECRET = 'app-secret'; });

test('Meta can confirm the address, and nobody else gets an echo', async () => {
  const ask = (token) => status(new Request(`${URL_}?hub.mode=subscribe&hub.verify_token=${token}&hub.challenge=12345`));
  assert.equal(await (await ask(VERIFY)).text(), '12345');
  assert.equal((await ask('wrong')).status, 403);
});

test('the log says why a message failed, without the number or what customers write', async () => {
  const error = mock.method(console, 'error', () => {}), log = mock.method(console, 'log', () => {});
  const value = {
    statuses: [{ id: 'wamid.1', status: 'failed', recipient_id: '919876501000', errors: [{ code: 131026, title: 'Message undeliverable' }] }],
    messages: [{ from: '919876501000', text: { body: 'private words' } }],
  };
  const res = await post(JSON.stringify({ entry: [{ changes: [{ field: 'messages', value }] }] }));
  const said = JSON.stringify([...error.mock.calls, ...log.mock.calls].map((c) => c.arguments));
  mock.restoreAll();
  assert.equal(res.status, 200);
  assert.match(said, /failed.*wamid\.1.*131026/);
  assert.doesNotMatch(said, /919876501000|private words/);
});

test('calls that Meta did not sign are refused', async () => {
  assert.equal((await post('{}', 'other')).status, 403);
  delete process.env.META_APP_SECRET;
  assert.equal((await post('{}')).status, 403);
});

test('confirming the address also links the WhatsApp account, and a refusal by Meta does not block it', async () => {
  const saved = { token: process.env.WHATSAPP_TOKEN, id: process.env.WHATSAPP_PHONE_ID };
  Object.assign(process.env, { WHATSAPP_TOKEN: 'wa-secret', WHATSAPP_PHONE_ID: '99' });
  const calls = [];
  let answer = { success: true, health_status: { can_send_message: 'BLOCKED', entities: [{ entity_type: 'WABA', can_send_message: 'BLOCKED', errors: [{ error_code: 141006, error_description: 'No payment', possible_solution: 'Add a card' }] }] } };
  mock.method(globalThis, 'fetch', async (url, init) => { calls.push([init.method, String(url)]); return Response.json(answer, { status: answer.success ? 200 : 400 }); });
  const log = mock.method(console, 'log', () => {});
  const ask = async () => (await status(new Request(`${URL_}?hub.verify_token=${VERIFY}&hub.challenge=12345`))).text();
  assert.equal(await ask(), '12345');
  answer = { error: { code: 10, message: 'No permission' } };
  assert.equal(await ask(), '12345');
  const said = JSON.stringify(log.mock.calls.map((c) => c.arguments));
  mock.restoreAll();
  for (const [k, v] of [['WHATSAPP_TOKEN', saved.token], ['WHATSAPP_PHONE_ID', saved.id]]) if (v === undefined) delete process.env[k]; else process.env[k] = v;
  assert.match(calls[0].join(' '), /^POST .*\/\d+\/subscribed_apps$/);
  assert.match(said, /whatsapp health.*BLOCKED \| WABA BLOCKED \| \(141006\) No payment Add a card/);
  assert.match(said, /linked.*not linked: \(10\) No permission/);
});
