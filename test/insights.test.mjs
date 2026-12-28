import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';
import { after, before, mock, test } from 'node:test';
import { startBlobs } from './harness.mjs';

const { default: handler, clean } = await import('../netlify/functions/insights-in.mjs');
const { insightsFor } = await import('../netlify/lib/insights.mjs');
const { dashboard } = await import('../netlify/lib/dashboard.mjs');
const { sample } = await import('../login/sample.js');
const { db } = await import('../netlify/lib/store.mjs');
const TEST = { deploy: { context: 'branch-deploy' } }, KEY = 'k'.repeat(48), place = 'ChIJ-test-place', soon = () => new Date(Date.now() + 29 * 864e5).toISOString();
const one = { saw: '40 people searched for glass partitions.', means: 'It is not in your services.', do: 'Add "Glass partition"' };
let server;
before(async () => { server = await startBlobs(); process.env.VYABIX_SEND_KEY = KEY; });
after(() => { delete process.env.VYABIX_SEND_KEY; server.stop(); });
async function send(body, key = KEY) {
  const raw = JSON.stringify(body), at = String(Math.floor(Date.now() / 1000));
  return (await handler(new Request('https://t.example/insights-in', { method: 'POST', body: raw, headers: { 'x-vyabix-time': at, 'x-vyabix-signature': createHmac('sha256', key).update(`${at}.${raw}`).digest('hex') } }), TEST)).status;
}
test('insights from Botminds are kept for their own shop, and an empty list takes them away', async () => {
  const store = db(TEST);
  assert.equal(await send({ place_id: place, delete_by: soon(), insights: [one] }, 'x'.repeat(48)), 401);
  assert.equal(await send({ place_id: place, delete_by: soon(), insights: [one] }), 200);
  assert.deepEqual((await insightsFor(store, place)).list, [one]);
  assert.deepEqual((await insightsFor(store, 'ChIJ-another-shop')).list, []);
  assert.deepEqual((await insightsFor(store, '')).list, []);
  assert.equal(await send({ place_id: place, insights: [] }), 200);
  assert.deepEqual((await insightsFor(store, place)).list, []);
});
test('past the delete date nothing is shown, and nothing is left', async () => {
  const store = db(TEST);
  await send({ place_id: place, delete_by: soon(), insights: [one] });
  assert.deepEqual((await insightsFor(store, place, Date.now() + 30 * 864e5)).list, []);
  assert.deepEqual((await insightsFor(store, place)).list, []);
});
test('refused: too many, too long, links or code, no date, or a date too far away', () => {
  const ok = { place_id: place, delete_by: soon(), insights: [one] };
  assert.ok(clean(ok));
  for (const bad of [{ insights: [one, one, one, one] }, { insights: [{ ...one, do: 'x'.repeat(301) }] }, { insights: [{ ...one, saw: 'See https://x.y' }] }, { insights: [{ ...one, means: '<b>Hello</b>' }] }, { insights: [{ saw: one.saw }] }, { delete_by: '' }, { delete_by: '2030-01-01' }, { place_id: '' }]) assert.equal(clean({ ...ok, ...bad }), null);
});
test('interactions are calls, directions and website visits together, day by day', async () => {
  const store = db(TEST);
  await store.putToken('r9', 'google', { refreshToken: 'x' });
  mock.method(console, 'error', () => {});
  const d = await dashboard(store, { id: 'r9', businessName: 'Test', google: { location: 'locations/11', account: 'accounts/1', title: 'Test' } }, 7);
  mock.restoreAll();
  const m = Object.fromEntries(d.apps[0].metrics.map((x) => [x.key, x]));
  assert.equal(m.actions.value, m.calls.value + m.directions.value + m.websiteClicks.value);
  assert.equal(m.actions.previous, m.calls.previous + m.directions.previous + m.websiteClicks.previous);
  assert.deepEqual(d.insights, { at: '', list: [] });
  const s = Object.fromEntries(sample(28).apps[0].metrics.map((x) => [x.key, x.value]));
  assert.equal(s.actions, s.calls + s.directions + s.websiteClicks);
});
