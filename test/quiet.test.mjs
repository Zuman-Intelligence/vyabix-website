import assert from 'node:assert/strict';
import { after, before, beforeEach, test } from 'node:test';
import { resetWorld, startBlobs, world } from './harness.mjs';

const { quiet } = await import('../netlify/lib/quiet.mjs');
const { alertQuiet } = await import('../netlify/functions/quiet-alert.mjs');
const { setStopped } = await import('../netlify/lib/stop.mjs');
const { db } = await import('../netlify/lib/store.mjs');
const NOW = Date.parse('2026-12-24T06:00:00Z'), ago = (days) => new Date(NOW - days * 864e5).toISOString();
const base = { phone: '9876503001', gmail: 'p@gmail.com', ownerName: 'Priya', businessName: 'Test Bakery', createdAt: ago(5), done: [] };
const at = (change, extra) => quiet({ ...base, ...change }, ['p@gmail.com'], extra, NOW)?.where ?? null;
let server, store;
before(async () => { server = await startBlobs(); store = db({ deploy: { context: 'production' } }); });
after(() => server.stop());
beforeEach(() => { resetWorld(); process.env.GOOGLE_TESTING = '1'; });

test('two days without a step counts as quiet, and names the step', () => {
  assert.equal(at({ done: ['agree'], activeAt: ago(2) }), 'Google sign-in');
  assert.equal(at({ done: ['agree'], activeAt: ago(1.9) }), null);
  assert.equal(at({ done: ['agree', 'google'] }), 'Instagram and Facebook');
  assert.equal(at({ completedAt: ago(3) }), null);
  assert.equal(at({ done: ['agree'] }, { stopped: true }), null);
});

test('waiting for our team is not their silence, but a missing Yes is', () => {
  assert.equal(at({ gmail: 'new@gmail.com' }), null);
  assert.equal(at({ readyAt: ago(4), told: '' }), null, 'nobody has sent their link');
  const asked = { gmail: 'new@gmail.com', greeted: [base.phone] };
  assert.equal(at(asked), 'Tapping Yes on WhatsApp');
  assert.equal(at(asked, { yesAt: NOW - 4 * 864e5 }), null);
  assert.equal(at({ readyAt: ago(4), told: 'whatsapp', toldAt: ago(1) }), null, 'the clock starts when they get the link');
  assert.equal(at({ readyAt: ago(4), told: 'whatsapp', toldAt: ago(3) }), 'Agreeing to the terms');
});

test('one alert per stop, and again only after they acted', async () => {
  Object.assign(process.env, { WHATSAPP_TOKEN: 'wa', WHATSAPP_PHONE_ID: '99', WHATSAPP_QUIET_TEMPLATE: 'quiet_t', ALERT_PHONE: '+91 98765 03999' });
  await store.setTesters(['p@gmail.com']);
  const { id } = await store.create({ ...base, done: ['agree'], activeAt: ago(3) });
  const gone = await store.create({ ...base, phone: '9876503002', done: ['agree'], activeAt: ago(3) });
  await setStopped(store, gone.phone, true, 'reply');
  world.whatsappFails = true;
  assert.equal(await alertQuiet(store, NOW), 0);
  world.whatsappFails = false;
  assert.equal(await alertQuiet(store, NOW), 1, 'a failed alert is tried again');
  assert.deepEqual([world.sent[0].to, world.sent[0].values], ['919876503999', ['Priya', 'Test Bakery', 'Google sign-in']]);
  assert.equal(await alertQuiet(store, NOW + 36e5), 0);
  await store.update(id, (r) => { r.activeAt = ago(0); });
  assert.equal(await alertQuiet(store, NOW + 864e5), 0);
  assert.equal(await alertQuiet(store, NOW + 2 * 864e5), 1);
  for (const k of ['WHATSAPP_TOKEN', 'WHATSAPP_PHONE_ID', 'WHATSAPP_QUIET_TEMPLATE', 'ALERT_PHONE']) delete process.env[k];
});
