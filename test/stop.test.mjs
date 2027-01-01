import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';
import { after, before, beforeEach, test } from 'node:test';
import { resetWorld, startBlobs, world } from './harness.mjs';

const { default: status } = await import('../netlify/functions/whatsapp-status.mjs');
const { default: team } = await import('../netlify/functions/register-team.mjs');
const { asked, isStopped } = await import('../netlify/lib/stop.mjs');
const { messageOwner, sendCode } = await import('../netlify/lib/whatsapp.mjs');
const { sign } = await import('../netlify/lib/security.mjs');
const { db } = await import('../netlify/lib/store.mjs');
const LIVE = { deploy: { context: 'production' } };
let server, store;
before(async () => { server = await startBlobs(); store = db(LIVE); });
after(() => server.stop());
beforeEach(() => { resetWorld(); Object.assign(process.env, { META_APP_SECRET: 'app-secret', WHATSAPP_TOKEN: 'wa', WHATSAPP_PHONE_ID: '99' }); });

const reply = (phone, body, timestamp, message = { type: 'text', text: { body } }) => {
  const raw = JSON.stringify({ entry: [{ changes: [{ field: 'messages', value: { messages: [{ from: `91${phone}`, timestamp: String(timestamp), ...message }] } }] }] });
  return status(new Request('https://vyabix.ai/api/whatsapp/status', {
    method: 'POST', body: raw, headers: { 'x-hub-signature-256': `sha256=${createHmac('sha256', 'app-secret').update(raw).digest('hex')}` },
  }), LIVE);
};

test('only a clear STOP counts', () => {
  for (const t of ['STOP', ' stop. ', '"Stop"', 'Unsubscribe', 'opt-out', 'நிறுத்து']) assert.equal(asked(t), 'stop', t);
  for (const t of ["don't stop", 'please stop by the shop', '', undefined]) assert.equal(asked(t), null, t);
  assert.equal(asked('Start'), 'start');
});

test('after STOP nothing we start goes out, but a code they ask for does', async () => {
  const phone = '9876502001';
  assert.equal(await messageOwner(store, phone, 'idea', ['x']), true);
  assert.equal((await reply(phone, 'Stop', 2000)).status, 200);
  assert.equal(await messageOwner(store, phone, 'idea', ['x']), false);
  assert.equal(world.sent.length, 1);
  await sendCode(phone, '123456');
  assert.equal(world.sent.length, 2);
  await reply(phone, 'START', 1000);
  assert.equal(await isStopped(store, phone), true, 'an older message that arrives late changes nothing');
  await reply(phone, 'START', 3000);
  assert.equal(await isStopped(store, phone), false);
  await reply(phone, '', 4000, { type: 'button', button: { text: 'Stop messages' } });
  assert.equal(await isStopped(store, phone), true, 'a Stop button counts too');
});

test('joining starts the chat, and a tap on Yes is kept', async () => {
  const phone = '9876502003';
  process.env.WHATSAPP_JOINED_TEMPLATE = 'joined_t';
  const { greet, tellOwner } = await import('../netlify/lib/invites.mjs');
  const { allYes } = await import('../netlify/lib/stop.mjs');
  let reg = await store.create({ phone, ownerName: 'Priya', businessName: 'Test Bakery' });
  await greet(store, reg, LIVE); reg = await store.get(reg.id); await greet(store, reg, LIVE);
  assert.deepEqual(world.sent.map((m) => [m.to, m.name, m.values]), [[`91${phone}`, 'joined_t', []]], 'once per number');
  await reply('9876502099', 'yes', 5000);
  assert.equal((await allYes(store)).has('9876502099'), false, 'only as an answer to our message');
  process.env.WHATSAPP_READY_TEMPLATE = 'ready_t';
  assert.equal(await tellOwner(store, reg, LIVE), false, 'nothing more goes out before the Yes');
  await store.update(reg.id, (r) => { r.readyAt = 'now'; r.told = ''; r.gmail = 'p@gmail.com'; });
  await reply(phone, '', 6000, { type: 'button', button: { text: 'Yes' } });
  await reply(phone, '', 6500, { type: 'button', button: { text: 'Yes' } });
  assert.deepEqual(world.sent.map((m) => m.name), ['joined_t', 'ready_t'], 'the link follows once');
  delete process.env.WHATSAPP_READY_TEMPLATE;
  assert.equal((await allYes(store)).get(phone), 6_000_000);
  for (const p of ['9876502004', '9876502005', '9876502006']) { reg = await store.update(reg.id, (r) => { r.phone = p; }); await greet(store, reg, LIVE); reg = await store.get(reg.id); }
  assert.equal(world.sent.length, 4, 'three numbers at most');
  world.whatsappFails = true;
  await greet(store, await store.create({ phone: '9876502007', ownerName: 'A', businessName: 'B' }), LIVE);
  delete process.env.WHATSAPP_JOINED_TEMPLATE;
});

test('without the setting, only the staging site sends the joined message', async () => {
  const { greet } = await import('../netlify/lib/invites.mjs');
  const reg = await store.create({ phone: '9876502008', ownerName: 'A', businessName: 'B' });
  await greet(store, reg, LIVE);
  await greet(store, reg, { deploy: { context: 'deploy-preview' } });
  assert.equal(world.sent.length, 0);
  await greet(store, reg, { deploy: { context: 'branch-deploy' } });
  assert.deepEqual(world.sent.map((m) => m.name), ['vyabix_waitlist_welcome']);
});

test('soon after the Yes, the personal link goes out in our own words, without a template', async () => {
  const { tellOwner } = await import('../netlify/lib/invites.mjs');
  const { saveYes, setStopped } = await import('../netlify/lib/stop.mjs');
  const STAGING = { deploy: { context: 'branch-deploy' } }, shop = db(STAGING), phone = '9876502044';
  const reg = await shop.create({ phone, ownerName: 'Priya', businessName: 'Test Bakery', greeted: [phone] });
  assert.equal(await tellOwner(shop, reg, STAGING), false, 'not before the Yes');
  await saveYes(shop, phone, Date.now() - 36e5);
  assert.equal(await tellOwner(shop, reg, STAGING), true);
  assert.equal(world.sent.length, 1);
  assert.match(world.sent[0].text, /^Hi Priya, your Vyabix place is ready/);
  assert.match(world.sent[0].url, /^https:\/\/staging--vyabix\.netlify\.app\/api\/register\/open\?t=.{20,}/);
  world.ownWordsFail = true;
  assert.equal(await tellOwner(shop, reg, STAGING), true);
  assert.equal(world.sent.at(-1).name, 'vyabix_place_ready_staging', 'the template is the second try');
  world.ownWordsFail = false; world.sent.length = 0;
  await setStopped(shop, phone, true, 'reply');
  assert.equal(await tellOwner(shop, reg, STAGING), false); assert.equal(world.sent.length, 0, 'never after a STOP');
});

test('the team can stop messages for someone who told them by phone', async () => {
  const reg = await store.create({ phone: '9876502002', ownerName: 'Priya', businessName: 'Test Bakery', gmail: 'p@gmail.com' });
  const call = async (path, body) => (await team(new Request(`https://vyabix.ai/api/register-team/${path}`, {
    method: body ? 'POST' : 'GET', body: body && JSON.stringify(body), headers: { origin: 'https://vyabix.ai', cookie: `vyabix_team=${sign('team', {}, 60)}` },
  }), LIVE)).json();
  const shown = async () => (await call('list')).registrations.find((r) => r.id === reg.id).stopped;
  assert.equal(await shown(), '');
  await call('stop', { id: reg.id, stopped: true });
  assert.equal(await shown(), 'team');
  process.env.WHATSAPP_READY_TEMPLATE = 'ready_t';
  assert.equal((await call('ready', { id: reg.id })).sent, false);
  delete process.env.WHATSAPP_READY_TEMPLATE;
  assert.equal(world.sent.length, 0);
  await call('stop', { id: reg.id, stopped: false });
  assert.equal(await shown(), '');
});
