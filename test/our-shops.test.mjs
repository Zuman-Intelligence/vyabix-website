import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { startBlobs } from './harness.mjs';

const { allowedShop } = await import('../netlify/lib/our-shops.mjs');
const { db } = await import('../netlify/lib/store.mjs');
const { setStopped } = await import('../netlify/lib/stop.mjs');
const { CONSENTS } = await import('../netlify/lib/registration.mjs');
const TEST_SITE = { deploy: { context: 'branch-deploy' } }, LIVE = { deploy: { context: 'production' } };
let server, store;
before(async () => { server = await startBlobs(); store = db(TEST_SITE); });
after(() => server.stop());

test('"joined" opens a shop only while its owner agreed, made us manager and has not stopped', async () => {
  const place = 'ChIJ-joined-shop', phone = '9876505001', ok = (list, context = TEST_SITE) => allowedShop(list, store, place, context);
  const reg = await store.create({ phone, google: { placeId: place, location: 'locations/1' } });
  assert.equal(await ok('joined'), false, 'not agreed');
  await store.update(reg.id, (r) => { r.consents = [{ key: 'agreement', accepted: true, version: CONSENTS.version }]; });
  assert.equal(await ok('joined'), false, 'we are not manager');
  await store.update(reg.id, (r) => { r.managed = { location: 'locations/1' }; });
  assert.equal(await ok('joined'), true);
  assert.equal(await ok('ChIJ-other, joined'), true);
  assert.equal(await ok('joined', LIVE), true, 'the live site too, once its setting says so');
  assert.equal(await ok('joined', { deploy: { context: 'deploy-preview' } }), false, 'never a preview');
  for (const list of ['', 'ChIJ-other']) assert.equal(await ok(list), false, 'nothing opens without the word');
  assert.equal(await ok(place), true); assert.equal(await ok('all'), true);
  await setStopped(store, phone, true, 'reply');
  assert.equal(await ok('joined'), false, 'stopped');
  await setStopped(store, phone, false, 'reply', Date.now() + 1000);
  await store.update(reg.id, (r) => { r.closedAt = 'x'; });
  assert.equal(await ok('joined'), false, 'closed');
});
