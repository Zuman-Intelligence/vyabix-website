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
