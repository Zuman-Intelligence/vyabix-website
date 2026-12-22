import assert from 'node:assert/strict';
import { after, before, beforeEach, test } from 'node:test';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { resetWorld, startBlobs, world } from './harness.mjs';

const { default: agents } = await import('../netlify/functions/agents.mjs');
const { default: approve } = await import('../netlify/functions/approve.mjs');
const { default: team } = await import('../netlify/functions/register-team.mjs');
const { approvalLink } = await import('../netlify/lib/changes.mjs');
const { db } = await import('../netlify/lib/store.mjs');

const ORIGIN = 'https://vyabix.ai', KEY = 'local-agents-key-000000000';
const context = { deploy: { context: 'production' } };
let server, store;
before(async () => { server = await startBlobs(); store = db(context); });
after(() => server.stop());
beforeEach(resetWorld);

async function shop({ allowed = true, expired = false } = {}) {
  const r = await store.create({
    ownerName: 'Priya', phone: '9843012345', gmail: 'shop@gmail.com', businessName: 'Test Bakery', area: 'Coimbatore', done: [],
    consents: [{ key: 'agents', accepted: true }, ...(allowed ? [] : [{ key: 'agents', accepted: false }])],
    google: { location: 'locations/11', title: 'Test Bakery', account: 'accounts/1', expiresAt: expired ? '2020-01-01T00:00:00Z' : null },
  });
  await store.putToken(r.id, 'google', { refreshToken: 'super-secret-refresh' });
  return r.id;
}
async function agent() {
  const client = new Client({ name: 'test', version: '1' });
  await client.connect(new StreamableHTTPClientTransport(new URL(`${ORIGIN}/api/agents/mcp`), {
    requestInit: { headers: { authorization: `Bearer ${KEY}` } }, fetch: (u, o) => agents(new Request(u, o), context),
  }));
  return async (name, args = {}) => {
    const r = await client.callTool({ name, arguments: args });
    const text = r.content[0].text;
    return r.isError ? { error: text } : JSON.parse(text);
  };
}
const open = (link) => approve(new Request(link), context);
const answer = (link, value, origin = ORIGIN) => approve(new Request(link, { method: 'POST', headers: { origin }, body: new URLSearchParams({ answer: value }) }), context);
const everyDay = (list) => Object.fromEntries(['monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday', 'sunday'].map((d) => [d, list]));

test('the door is shut without the key, and off when no key is set', async () => {
  const knock = (headers) => agents(new Request(`${ORIGIN}/api/agents/mcp`, { method: 'POST', headers, body: '{}' }), context);
  assert.equal((await knock({})).status, 401);
  assert.equal((await knock({ authorization: 'Bearer wrong' })).status, 401);
  delete process.env.AGENTS_KEY;
  try { assert.equal((await knock({ authorization: 'Bearer ' })).status, 503); } finally { process.env.AGENTS_KEY = KEY; }
});

test('an agent reads the profile and metrics, and never sees private details', async () => {
  const id = await shop(), call = await agent();
  const list = await call('list_businesses');
  assert.deepEqual(list.find((b) => b.business_id === id), { business_id: id, name: 'Test Bakery', area: 'Coimbatore', google: 'connected' });
  const profile = await call('get_profile', { business_id: id });
  assert.equal(profile.main_category, 'Bakery');
  const metrics = await call('get_metrics', { business_id: id, days: 7 });
  assert.equal(metrics.CALL_CLICKS.reduce((s, d) => s + d.value, 0), 15);
  assert.deepEqual(await call('find_categories', { business_id: id, words: 'cake' }), [{ id: 'categories/gcid:cake_shop', name: 'Cake shop' }]);
  assert.doesNotMatch(JSON.stringify([list, profile, metrics]), /secret|shop@gmail|Priya/);
});

test('a business whose owner has not allowed agents, or took it back, stays out of reach', async () => {
  const id = await shop({ allowed: false }), call = await agent();
  assert.ok(!(await call('list_businesses')).some((b) => b.business_id === id));
  for (const [name, extra] of [['get_profile', {}], ['get_metrics', {}], ['list_changes', {}], ['suggest_phone', { value: '9843099999', reason: 'New number' }]]) {
    assert.match((await call(name, { business_id: id, ...extra })).error, /not allowed agents/);
  }
  assert.match((await call('get_profile', { business_id: await shop({ expired: true }) })).error, /connect again/);
});

test('a suggestion changes Google only after the owner approves, and only once', async () => {
  const id = await shop(), call = await agent();
  const week = { ...everyDay([{ open: '09:00', close: '18:00' }]), saturday: [{ open: '18:00', close: '01:00' }], sunday: [] };
  const s = await call('suggest_hours', { business_id: id, value: week, reason: 'You <b>close</b> at 6' });
  assert.equal(s.status, 'waiting');
  assert.doesNotMatch(JSON.stringify(s), /approve\?t=/, 'the agent cannot approve its own change');
  const link = approvalLink(ORIGIN, id, s.change_id);
  const html = await (await open(link)).text();
  assert.match(html, /Sunday: closed/); assert.doesNotMatch(html, /<b>close/);
  assert.equal(world.patches.length, 0, 'opening the page changes nothing');
  assert.equal((await answer(link, 'approve', 'https://evil.example')).status, 403);
  // One after the other: the local Blobs server doesn't enforce onlyIfMatch for writes at the same moment.
  assert.match(await (await answer(link, 'approve')).text(), /This change is done/);
  await answer(link, 'approve');
  assert.equal(world.patches.length, 1);
  assert.equal(world.patches[0].mask, 'regularHours');
  assert.deepEqual(world.patches[0].body.regularHours.periods.at(-1), { openDay: 'SATURDAY', openTime: { hours: 18, minutes: 0 }, closeDay: 'SUNDAY', closeTime: { hours: 1, minutes: 0 } });
  assert.equal((await call('list_changes', { business_id: id }))[0].status, 'done');
});

test('declined, replaced, refused and tampered changes', async () => {
  const id = await shop(), call = await agent();
  const first = await call('suggest_phone', { business_id: id, value: '9843011111', reason: 'New number' });
  const second = await call('suggest_phone', { business_id: id, value: '9843022222', reason: 'Newer number' });
  assert.match(await (await answer(approvalLink(ORIGIN, id, first.change_id), 'approve')).text(), /newer suggestion/);
  await answer(approvalLink(ORIGIN, id, second.change_id), 'decline');
  assert.equal(world.patches.length, 0);
  const third = await call('suggest_website', { business_id: id, value: 'https://new.example/', reason: 'New site' });
  world.patchFails = true;
  assert.equal((await answer(approvalLink(ORIGIN, id, third.change_id), 'approve')).status, 502);
  assert.deepEqual((await call('list_changes', { business_id: id })).map((c) => c.status), ['replaced', 'declined', 'failed']);
  assert.equal((await open(`${ORIGIN}/api/approve?t=abc.def`)).status, 404);
});

test('changing the category or phone keeps the other categories and numbers', async () => {
  const id = await shop(), call = await agent();
  for (const [name, value] of [['suggest_category', { id: 'categories/gcid:cake_shop', name: 'Cake shop' }], ['suggest_phone', '98430 11111']]) {
    const s = await call(name, { business_id: id, value, reason: 'Fits better' });
    assert.equal((await answer(approvalLink(ORIGIN, id, s.change_id), 'approve')).status, 200);
  }
  assert.deepEqual(world.patches.map((p) => p.body), [
    { categories: { primaryCategory: { name: 'categories/gcid:cake_shop' }, additionalCategories: [{ name: 'categories/gcid:cafe' }] } },
    { phoneNumbers: { primaryPhone: '+91 9843011111', additionalPhones: ['0422 555555'] } },
  ]);
});

test('bad suggestions are refused', async () => {
  const id = await shop(), call = await agent();
  const bad = [['suggest_hours', everyDay([{ open: '9am', close: '18:00' }])], ['suggest_hours', everyDay([{ open: '09:00', close: '14:00' }, { open: '13:00', close: '18:00' }])],
    ['suggest_hours', everyDay([])], ['suggest_website', 'javascript:alert(1)'], ['suggest_category', { id: '../x', name: 'x' }], ['suggest_phone', '123']];
  for (const [name, value] of bad) assert.ok((await call(name, { business_id: id, value, reason: 'Because' })).error, `${name} ${JSON.stringify(value).slice(0, 60)}`);
});

test('the team page shows waiting changes with their approval link', async () => {
  const id = await shop(), call = await agent();
  await call('suggest_description', { business_id: id, value: 'Fresh cakes daily.', reason: 'It is empty' });
  const ask = (path, headers, body) => team(new Request(`${ORIGIN}/api/register-team/${path}`, { method: body ? 'POST' : 'GET', headers: { origin: ORIGIN, ...headers }, body }), context);
  const cookie = (await ask('login', {}, JSON.stringify({ key: 'local-team-key' }))).headers.get('set-cookie').split(';')[0];
  const row = (await (await ask('list', { cookie })).json()).registrations.find((r) => r.id === id);
  assert.equal(row.changes[0].text, 'Fresh cakes daily.');
  assert.equal((await open(row.changes[0].link)).status, 200);
});
