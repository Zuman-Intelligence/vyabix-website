import assert from 'node:assert/strict';
import { after, afterEach, before, beforeEach, mock, test } from 'node:test';
import { startBlobs } from './harness.mjs';

const { INBOX, ownerId, reached, tellBotminds, tellBotmindsAbout } = await import('../netlify/lib/botminds.mjs');
const { basics, changePosts, finishStep, saves, switchAutoReplies, CONSENTS } = await import('../netlify/lib/registration.mjs');
const { setStopped } = await import('../netlify/lib/stop.mjs');
const { db } = await import('../netlify/lib/store.mjs');
const TEST_SITE = { deploy: { context: 'branch-deploy' } }, LIVE = { deploy: { context: 'production' } };

let server, store, rows, status, real, n = 0, phone;
before(async () => { server = await startBlobs(); store = db(TEST_SITE); });
after(() => server.stop());
beforeEach(() => {
  phone = `98765031${10 + n++}`;
  Object.assign(process.env, { WHATSAPP_ALLOWED_NUMBERS: `91${phone}`, BOTMINDS_KEY: 'bm-secret' });
  rows = []; status = 200; real = globalThis.fetch;
  mock.method(globalThis, 'fetch', async (url, init) => {
    if (/localhost|127\.0\.0\.1/.test(String(url?.url ?? url))) return real(url, init);
    assert.equal(String(url), INBOX);
    assert.equal(init.headers['x-api-key'], 'bm-secret');
    if (status === 200) rows.push(...JSON.parse(init.body).rows);
    return new Response('{}', { status });
  });
  mock.method(console, 'log', () => {}); mock.method(console, 'error', () => {});
});
afterEach(() => { mock.restoreAll(); delete process.env.WHATSAPP_ALLOWED_NUMBERS; delete process.env.BOTMINDS_KEY; });

const join = () => store.create({ ...basics({ ownerName: 'Priya', phone, businessName: 'Typed Name', area: 'Tiruppur', gmail: 'a@gmail.com' }), done: [], consents: [] });
const agree = (r) => { saves.agree({ agree: true, version: CONSENTS.version, autoReplies: true })(r); finishStep(r, 'agree'); };
const google = (r) => { r.google = { location: 'locations/1', placeId: 'P1', title: 'Google Title', verified: true, connectedAt: '2026-12-26T14:45:00.000Z' }; finishStep(r, 'google'); };
const steps = () => rows.splice(0).map((r) => r.step);
const tell = (reg, context = TEST_SITE, more) => tellBotminds(store, reg.id, context, more);

test('nothing goes before "I agree", from the live site, without a key, or for another number', async () => {
  const reg = await join();
  await tell(reg);
  await store.update(reg.id, agree);
  await tell(reg, LIVE);
  process.env.WHATSAPP_ALLOWED_NUMBERS = 'all'; await tell(reg);
  process.env.WHATSAPP_ALLOWED_NUMBERS = '919876599999'; await tell(reg);
  process.env.WHATSAPP_ALLOWED_NUMBERS = `91${phone}`; delete process.env.BOTMINDS_KEY; await tell(reg);
  assert.deepEqual(rows, []);
});

test('each step goes once, in the agreed layout, without Google\'s own information', async () => {
  const reg = await join();
  await store.update(reg.id, agree); await tell(reg); await tell(reg);
  assert.deepEqual(rows.map((r) => r.step), ['waitlist_joined', 'agreed']);
  assert.deepEqual(Object.keys(rows[0]), ['event_id', 'owner_id', 'step', 'happened_at', 'result', 'details']);
  assert.match(rows[0].happened_at, /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\+05:30$/);
  assert.equal(JSON.parse(rows[0].details).whatsapp_number, `91${phone}`);
  assert.deepEqual(JSON.parse(rows[1].details), { consent_version: CONSENTS.version, auto_reply: true });
  steps();
  await store.update(reg.id, google); await tell(reg);
  assert.equal(rows[0].happened_at, '2026-12-26T20:15:00+05:30');
  assert.doesNotMatch(JSON.stringify(rows), /Google Title|verified/);
  assert.deepEqual(steps(), ['business_selected']);
  await store.update(reg.id, (r) => { r.managed = { location: 'locations/1', at: new Date().toISOString() }; }); await tell(reg);
  assert.deepEqual(steps(), ['manager_access_confirmed']);
  await store.update(reg.id, (r) => { r.details = { language: 'Tamil' }; r.team = { ideaTime: '7:30 AM' }; ['social', 'details', 'team', 'baseline'].forEach((s) => finishStep(r, s)); });
  await tell(reg);
  assert.equal(JSON.parse(rows[0].details).language, 'Tamil');
  assert.deepEqual(steps(), ['agreed', 'profile_done', 'setup_finished']);
  await store.update(reg.id, switchAutoReplies({ on: false })); await store.update(reg.id, changePosts({ language: 'Tamil', ideaTime: '9:00 AM' })); await tell(reg);
  assert.equal(JSON.parse(rows[0].details).auto_reply, false);
  assert.deepEqual(steps(), ['agreed', 'profile_done']);
});

test('what the owner typed about the shop goes along, without the logo picture', async () => {
  const reg = await join();
  await store.update(reg.id, agree); await store.update(reg.id, google);
  await store.update(reg.id, (r) => { r.managed = { location: 'locations/1', at: new Date().toISOString() }; r.logoAt = 'x'; r.team = { ideaTime: '7:30 AM' };
    r.details = { language: 'Tamil + English', website: 'https://a.in', items: [{ name: 'ACP cladding', price: '350' }, { name: 'Glass work', price: '' }] }; ['social', 'details', 'team', 'baseline'].forEach((s) => finishStep(r, s)); });
  await tell(reg);
  assert.deepEqual(JSON.parse(rows.find((r) => r.step === 'profile_done').details), { place_id: 'P1', idea_time: '7:30 AM', items: [{ name: 'ACP cladding', price: '350' }, { name: 'Glass work' }], website: 'https://a.in', logo: `site:${reg.id}` });
});

test('what Botminds could not save goes again under the same ID', async () => {
  const reg = await join(), ids = [];
  await store.update(reg.id, agree);
  status = 500; await tell(reg);
  status = 200; await tell(reg); ids.push(...rows.map((r) => r.event_id));
  await store.dropLogin('botminds', phone); rows = []; await tell(reg);
  assert.deepEqual(rows.map((r) => r.event_id), ids);
});

test('STOP, START and signing up again', async () => {
  const reg = await join(), seen = new Set();
  await setStopped(store, phone, true, 'reply'); await tellBotmindsAbout(store, phone, TEST_SITE);
  assert.deepEqual(steps(), [], 'Botminds never heard of them');
  await setStopped(store, phone, false, 'reply');
  const note = () => { for (const r of rows) { assert.ok(!seen.has(r.event_id)); seen.add(r.event_id); assert.equal(r.owner_id, ownerId(phone)); } return steps(); };
  await store.update(reg.id, agree); await tell(reg);
  assert.deepEqual(note(), ['waitlist_joined', 'agreed']);
  await setStopped(store, phone, true, 'reply'); await tellBotmindsAbout(store, phone, TEST_SITE); await tell(reg);
  assert.equal(rows[0].details, '{"scope":"all"}');
  assert.deepEqual(note(), ['stop_received']);
  await setStopped(store, phone, false, 'reply'); await tellBotmindsAbout(store, phone, TEST_SITE);
  assert.deepEqual(note(), ['start_received', 'waitlist_joined', 'agreed']);
  await tell(reg, TEST_SITE, { leaving: true }); await store.setAside(await store.get(reg.id));
  assert.deepEqual(note(), ['stop_received']);
  const next = await join(); await tell(next);
  assert.deepEqual(note(), []);
  await store.update(next.id, agree); await tell(next);
  assert.deepEqual(note(), ['start_received', 'waitlist_joined', 'agreed']);
  assert.deepEqual(reached(await store.get(next.id)).map(([s]) => s), ['waitlist_joined', 'agreed']);
});

test('the pages themselves send the steps, and an owner carries on when Botminds is down', async () => {
  const { default: register } = await import('../netlify/functions/register.mjs');
  const { default: customer } = await import('../netlify/functions/customer.mjs');
  const { sign } = await import('../netlify/lib/security.mjs');
  const { loginVersion } = await import('../netlify/lib/login.mjs');
  const reg = await join(), origin = 'https://staging.example';
  const post = (fn, path, cookie, body) => fn(new Request(origin + path, { method: 'POST', body: JSON.stringify(body), headers: { origin, cookie } }), TEST_SITE);
  status = 500;
  const mine = `vyabix_reg=${sign('session', { id: reg.id }, 60)}`;
  assert.equal((await post(register, '/api/register/save', mine, { step: 'agree', data: { agree: true, version: CONSENTS.version, autoReplies: true } })).status, 200);
  assert.deepEqual(steps(), []);
  status = 200;
  await register(new Request(`${origin}/api/register/state`, { headers: { cookie: mine } }), TEST_SITE);
  assert.deepEqual(steps(), ['waitlist_joined', 'agreed']);
  const login = `vyabix_customer=${sign('customer', { phone, version: await loginVersion(store, phone) }, 60)}`;
  assert.equal((await post(customer, '/api/customer/auto-replies', login, { on: false })).status, 200);
  assert.deepEqual(steps(), ['agreed']);
});
