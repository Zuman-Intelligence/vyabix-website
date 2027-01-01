import assert from 'node:assert/strict';
import { after, before, beforeEach, test } from 'node:test';
import { resetWorld, startBlobs, world } from './harness.mjs';

const { quiet, reminder } = await import('../netlify/lib/quiet.mjs');
const { alertQuiet, remindQuiet } = await import('../netlify/functions/quiet-people.mjs');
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
  assert.equal(at({ done: ['agree', 'google'] }), 'Logo and prices', 'the Instagram and Facebook screen is out for now');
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

test('reminders fall on days 1, 3 and 7, then every 4 days until day 30', () => {
  const sentOn = [];
  const reg = { ...base, done: ['agree'], activeAt: ago(0) };
  for (let h = 0; h < 40 * 24; h++) {
    const due = reminder(reg, [], {}, NOW + h * 36e5);
    if (due) { sentOn.push(h / 24); reg.reminded = due; }
  }
  assert.deepEqual(sentOn, [1, 3, 7, 11, 15, 19, 23, 27]);
  assert.equal(reminder({ ...base, greeted: [base.phone] }, ['p@gmail.com'], {}, NOW), null, 'no Yes yet');
  assert.equal(reminder({ ...base, closedAt: ago(1) }, ['p@gmail.com'], {}, NOW), null);
});

test('a Stop tap under a reminder closes the registration; the team removes Google access', async () => {
  const { default: status } = await import('../netlify/functions/whatsapp-status.mjs');
  const { default: team } = await import('../netlify/functions/register-team.mjs');
  const { createHmac } = await import('node:crypto');
  const { sign } = await import('../netlify/lib/security.mjs');
  const live = { deploy: { context: 'production' } };
  Object.assign(process.env, { WHATSAPP_TOKEN: 'wa', WHATSAPP_PHONE_ID: '99', WHATSAPP_REMINDER_TEMPLATE: 'early_t', WHATSAPP_CONTINUE_TEMPLATE: 'late_t', META_APP_SECRET: 's' });
  const { id, phone } = await store.create({ ...base, phone: '9876503009', done: ['agree', 'google'], activeAt: ago(8), google: { email: 'p@gmail.com', location: 'locations/1', title: 'Test Bakery' }, snapshots: [{ day: '2026-12-16', at: ago(8), score: 70, stats: {} }] });
  await store.putToken(id, 'google', { refreshToken: 'r' });
  await remindQuiet(store, NOW);
  await remindQuiet(store, NOW);
  const mine = world.sent.filter((m) => m.to === `91${phone}`);
  assert.deepEqual(mine.map((m) => [m.name, m.values]), [['late_t', ['Priya', 'Test Bakery']]]);
  assert.ok(mine[0].button);
  const other = await store.create({ ...base, phone: '9876503010', done: ['agree'], activeAt: ago(1) });
  await remindQuiet(store, NOW);
  assert.deepEqual(world.sent.filter((m) => m.to === `91${other.phone}`).map((m) => [m.name, m.values]), [['early_t', ['Test Bakery']]]);
  const body = JSON.stringify({ entry: [{ changes: [{ value: { messages: [{ from: `91${phone}`, timestamp: String(NOW / 1000), button: { text: 'Stop' } }] } }] }] });
  await status(new Request('https://vyabix.ai/api/whatsapp/status', { method: 'POST', body, headers: { 'x-hub-signature-256': `sha256=${createHmac('sha256', 's').update(body).digest('hex')}` } }), live);
  assert.ok((await store.get(id)).closedAt);
  assert.ok(await store.getToken(id, 'google'), 'nothing is deleted by itself');
  const act = (action, data) => team(new Request(`https://vyabix.ai/api/register-team/${action}`, { method: 'POST', body: JSON.stringify(data), headers: { origin: 'https://vyabix.ai', cookie: `vyabix_team=${sign('team', {}, 60)}` } }), live);
  assert.equal((await act('google-remove', { id })).status, 200);
  const after = await store.get(id);
  assert.deepEqual([after.google, after.snapshots, await store.getToken(id, 'google')], [undefined, [{ day: '2026-12-16', at: ago(8), score: 70 }], null]);
  assert.ok(world.calls.some((c) => String(c.url || c).includes('/revoke')));
  await act('stop', { id, stopped: false });
  assert.equal((await store.get(id)).closedAt, undefined);
  for (const k of ['WHATSAPP_TOKEN', 'WHATSAPP_PHONE_ID', 'WHATSAPP_REMINDER_TEMPLATE', 'WHATSAPP_CONTINUE_TEMPLATE', 'META_APP_SECRET']) delete process.env[k];
});

test('the team gets one email per sign-in that ends within two days', async () => {
  const { tellRenewals } = await import('../netlify/functions/renew-email.mjs');
  const { ownerView } = await import('../netlify/lib/registration.mjs');
  const google = (days) => ({ location: 'locations/1', connectedAt: ago(7 - days), expiresAt: ago(-days) });
  const soon = await store.create({ ...base, phone: '9876503020', businessName: 'Soon Shop', google: google(1.5) });
  await store.create({ ...base, phone: '9876503021', businessName: 'Later Shop', google: google(5) });
  const mails = [], send = async (m) => mails.push(m);
  assert.equal(await tellRenewals(store, async () => false, NOW), 0, 'a failed email is tried again');
  assert.equal(await tellRenewals(store, send, NOW), 1);
  assert.equal(await tellRenewals(store, send, NOW), 0);
  assert.match(mails[0].text, /Soon Shop/);
  assert.doesNotMatch(mails[0].text, /Later Shop/);
  await store.update(soon.id, (r) => { r.google = google(0.5); });
  assert.equal(await tellRenewals(store, send, NOW), 1);
  const done = { ...base, consents: [], done: ['agree', 'google', 'social', 'details', 'team', 'baseline'], google: { ...google(0), expiresAt: new Date(Date.now() + 864e5).toISOString() } };
  assert.equal(ownerView(done, []).google.renew, true);
});
