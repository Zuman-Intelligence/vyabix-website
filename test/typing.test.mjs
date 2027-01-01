import assert from 'node:assert/strict';
import { test } from 'node:test';
import { showTyping } from '../netlify/functions/whatsapp-in.mjs';

const env = { WHATSAPP_PHONE_ID: '123', WHATSAPP_TOKEN: 'secret-token', WHATSAPP_ALLOWED_NUMBERS: '919800000000, 919800000001' };
const now = Date.now();
const msg = (more = {}) => ({ kind: 'message', type: 'text', text: 'hi', from_number: '919800000000', wa_message_id: 'wamid.1', happened_at: new Date(now - 2000).toISOString(), ...more });
async function run(rows, more = {}, call) {
  const calls = [];
  const shown = await showTyping(rows, { ...env, ...more }, call || (async (url, o) => { calls.push([url, JSON.parse(o.body)]); return { ok: true }; }), now);
  return { shown, calls };
}

test('a new message shows typing, for the newest message only', async () => {
  const { shown, calls } = await run([msg(), msg({ wa_message_id: 'wamid.2' }), { kind: 'status', wa_message_id: 'x' }]);
  assert.equal(shown, true);
  assert.deepEqual(calls, [['https://graph.facebook.com/v27.0/123/messages', { messaging_product: 'whatsapp', status: 'read', message_id: 'wamid.2', typing_indicator: { type: 'text' } }]]);
});

test('no typing where no answer comes or we may not write', async () => {
  for (const [row, more] of [[msg({ text: 'STOP' })], [msg({ text: 'Start' })], [msg({ type: 'reaction' })], [msg({ from_number: '919999999999' })],
    [msg({ happened_at: new Date(now - 120000).toISOString() })], [{ ...msg(), kind: 'status' }], [msg(), { WHATSAPP_ALLOWED_NUMBERS: '' }], [msg(), { WHATSAPP_TOKEN: '' }]]) {
    const { shown, calls } = await run([row], more);
    assert.deepEqual([shown, calls.length], [false, 0], JSON.stringify(row));
  }
});

test('a problem at Meta never stops the message', async () => {
  assert.equal((await run([msg()], {}, async () => { throw new Error('down'); })).shown, false);
  assert.equal((await run([msg()], {}, async () => ({ ok: false }))).shown, false);
});
