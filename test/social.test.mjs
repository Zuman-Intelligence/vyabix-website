import assert from 'node:assert/strict';
import { after, before, beforeEach, mock, test } from 'node:test';
import sharp from 'sharp';
import { resetWorld, startBlobs, withCode, world } from './harness.mjs';

const { default: customer } = await import('../netlify/functions/customer.mjs');
const { default: register } = await import('../netlify/functions/register.mjs');
const { META_CONSENT } = await import('../netlify/lib/meta-page.mjs');
const { db } = await import('../netlify/lib/store.mjs');

const STAGING = { deploy: { context: 'branch-deploy' } }, origin = 'https://staging.test';
let store, server, n = 0;
before(async () => { server = await startBlobs(); store = db(STAGING); mock.method(console, 'error', () => {}); });
after(() => server.stop());
beforeEach(() => { resetWorld(); Object.assign(process.env, { META_APP_ID: 'm', META_APP_SECRET: 's' }); });

async function owner() {
  const jar = {}, phone = `987651${String(1000 + n++)}`;
  const send = (fn, base) => async (path, body) => {
    const res = await fn(new Request(`${origin}${base}${path}`, { method: body ? 'POST' : 'GET', body: body && JSON.stringify(body), headers: { origin, cookie: Object.entries(jar).map(([k, v]) => `${k}=${v}`).join('; ') } }), STAGING);
    const set = res.headers.get('set-cookie'); if (set) { const [k, v] = set.split(';')[0].split('='); jar[k] = v; }
    const type = res.headers.get('content-type') || '';
    return { status: res.status, to: res.headers.get('location'), body: type.includes('json') ? await res.json() : Buffer.from(await res.arrayBuffer()), type };
  };
  const reg = send(register, '/api/register/'), me = send(customer, '/api/customer/');
  await withCode(await reg('start', { invite: 'friends', ownerName: 'Priya', phone, businessName: 'Test Bakery', area: 'Coimbatore', gmail: 'shop@gmail.com' }), reg, STAGING);
  assert.equal((await me('first-password', { password: 'good-password' })).status, 200);
  const [{ id }] = await store.byPhone(phone);
  const begin = async () => new URL((await me('meta-start', { version: META_CONSENT.version })).body.url).searchParams.get('state');
  const connect = async () => me(`meta-callback?code=c&state=${encodeURIComponent(await begin())}`);
  return { me, id, begin, connect, saved: () => store.get(id) };
}
const picture = async (width, height) => (await sharp({ create: { width, height, channels: 3, background: '#a52' } }).png().toBuffer()).toString('base64');
const post = (more = {}) => ({ id: 'post-number-1', to: 'facebook', text: 'New cake today', photo: '', ...more });

test('connecting asks Facebook, and keeps the key apart and the consent word for word', async () => {
  const o = await owner();
  assert.equal((await o.me('meta-start', { version: 'old' })).status, 400);
  const { url } = (await o.me('meta-start', { version: META_CONSENT.version })).body;
  assert.equal(new URL(url).searchParams.get('redirect_uri'), `${origin}/api/customer/meta-callback`);
  assert.equal((await o.connect()).to, `/login/?business=${o.id}#social`);
  const reg = await o.saved(), consent = reg.consents.at(-1);
  assert.equal(JSON.stringify(reg).includes('page-secret'), false);
  assert.equal(consent.key, 'meta'); assert.ok(META_CONSENT.points.every((p) => consent.text.includes(p)));
  const seen = (await o.me('social')).body;
  assert.equal(seen.page.name, 'Test Page'); assert.equal(JSON.stringify(seen).includes('secret'), false);
});
test('another owner\'s sign-in, a cancelled one and one without Pages connect nothing', async () => {
  const a = await owner(), b = await owner();
  assert.match((await b.me(`meta-callback?code=c&state=${encodeURIComponent(await a.begin())}`)).to, /problem=session/);
  assert.match((await a.me(`meta-callback?error=x&state=${encodeURIComponent(await a.begin())}`)).to, /problem=denied/);
  world.metaPages = []; assert.match((await a.connect()).to, /problem=nopage/);
  assert.equal((await a.saved()).meta, undefined); assert.equal((await b.saved()).meta, undefined);
});
test('with more than one Page, the owner picks one of their own', async () => {
  const o = await owner(); world.metaPages = ['7', '9'].map((id) => ({ id, name: `Page ${id}`, access_token: `key-${id}` }));
  await o.connect();
  assert.equal((await o.me('social')).body.pages.length, 2);
  assert.equal((await o.me('meta-post', post())).status, 400);
  assert.equal((await o.me('meta-page', { page: '5' })).status, 400);
  assert.equal((await o.me('meta-page', { page: '9' })).body.page.name, 'Page 9');
});
test('a post goes up once, shows in the list, and can be changed and deleted', async () => {
  const o = await owner(); await o.connect();
  assert.deepEqual((await o.me('meta-post', post())).body, { state: 'published', link: 'https://www.facebook.com/made' });
  await o.me('meta-post', post());
  assert.deepEqual(world.meta, [{ method: 'POST', path: '7/feed', body: { message: 'New cake today' } }]);
  const [{ id }] = (await o.me('social')).body.posts;
  assert.equal((await o.me('meta-change', { id, text: 'New cake tomorrow' })).body.posts[0].text, 'New cake tomorrow');
  assert.deepEqual((await o.me('meta-delete', { id })).body.posts, []);
  assert.deepEqual(world.meta.slice(1).map((m) => [m.method, m.path]), [['POST', id], ['DELETE', id]]);
  assert.equal((await o.me('meta-delete', { id })).status, 400);
});
test('Instagram gets a JPEG in a shape it takes, from a link that stops working', async () => {
  const o = await owner(); await o.connect();
  assert.equal((await o.me('meta-post', post({ to: 'instagram' }))).status, 400);
  let seen; const real = globalThis.fetch;
  globalThis.fetch = async (url, init) => { // look at the photo at the moment Meta would
    if (String(url).endsWith('/8/media') && init.method === 'POST') seen = { link: JSON.parse(init.body).image_url, ...(await o.me(JSON.parse(init.body).image_url.split('/api/customer/')[1])) };
    return real(url, init);
  };
  try {
    for (const [i, [w, h]] of [[600, 2000], [3000, 500], [200, 200], [1080, 1350]].entries()) {
      assert.equal((await o.me('meta-post', post({ id: `picture-no-${i}`, to: 'instagram', photo: await picture(w, h) }))).body.state, 'published');
      const m = await sharp(seen.body).metadata(), shape = m.width / m.height;
      assert.equal(seen.type, 'image/jpeg'); assert.equal(m.format, 'jpeg');
      assert.ok(m.width >= 320 && m.width <= 1440 && shape >= 0.8 && shape <= 1.91, `${w}x${h} became ${m.width}x${m.height}`);
    }
  } finally { globalThis.fetch = real; }
  assert.equal((await o.me(seen.link.split('/api/customer/')[1])).status, 404, 'the photo is gone once it is published');
  assert.equal((await o.me('photo?t=made-up')).status, 404);
  assert.equal((await o.me('meta-post', post({ id: 'not-a-photo', to: 'instagram', photo: 'aGVsbG8=' }))).status, 400);
});
test('a no from Meta is told in plain words, and the post can be tried again', async () => {
  const o = await owner(); await o.connect(); world.metaFails = 190;
  const r = await o.me('meta-post', post());
  assert.equal(r.status, 400); assert.match(r.body.error, /connect again/);
  world.metaFails = 0; assert.equal((await o.me('meta-post', post())).body.state, 'published');
});
test('disconnecting deletes the key and everything about the Page', async () => {
  const o = await owner(); await o.connect(); await o.me('meta-post', post());
  assert.equal((await o.me('meta-disconnect', {})).body.page, null);
  assert.equal(await store.getToken(o.id, 'meta'), null);
  const reg = await o.saved(); assert.equal(reg.meta, undefined); assert.equal(reg.consents.at(-1).accepted, false);
  assert.equal((await o.me('meta-post', post({ id: 'post-number-2' }))).status, 400);
});
test('closed until the Meta settings are there', async () => {
  const o = await owner(); delete process.env.META_APP_ID;
  assert.equal((await o.me('social')).body.ready, false);
  assert.equal((await o.me('meta-start', { version: META_CONSENT.version })).status, 400);
});

test('Facebook and Instagram can use a Meta app of their own, and never mix two apps', async () => {
  const o = await owner(), begin = () => o.me('meta-start', { version: META_CONSENT.version });
  try {
    process.env.META_SOCIAL_APP_ID = 'own';
    assert.equal((await begin()).status, 400);
    process.env.META_SOCIAL_APP_SECRET = 'own-secret';
    assert.equal(new URL((await begin()).body.url).searchParams.get('client_id'), 'own');
  } finally { delete process.env.META_SOCIAL_APP_ID; delete process.env.META_SOCIAL_APP_SECRET; }
});
