import assert from 'node:assert/strict';
import { after, before, beforeEach, test } from 'node:test';
import { resetWorld, joinWith, startBlobs, world } from './harness.mjs';
import { bars, change, insights } from '../login/insights.js';

const { default: register } = await import('../netlify/functions/register.mjs');
const { default: team } = await import('../netlify/functions/register-team.mjs');
const { default: customer } = await import('../netlify/functions/customer.mjs');
const { CONSENTS } = await import('../netlify/lib/registration.mjs');
const { setStopped } = await import('../netlify/lib/stop.mjs');
const { tidy } = await import('../netlify/functions/register-tidy.mjs');
const { db } = await import('../netlify/lib/store.mjs');

const LIVE = { deploy: { context: 'production' } }, STAGING = { deploy: { context: 'branch-deploy' } };
let store;
let server;
before(async () => { server = await startBlobs(); store = db(LIVE); });
after(() => server.stop());
beforeEach(() => {
  resetWorld(); process.env.GOOGLE_TESTING = '0';
  Object.assign(process.env, { WHATSAPP_TOKEN: 'wa-secret', WHATSAPP_PHONE_ID: '99' });
  delete process.env.META_APP_ID; delete process.env.META_APP_SECRET;
});

function browser(context = LIVE, origin = 'https://vyabix.ai') {
  const jar = {};
  const send = (fn, base) => async (path, body, headers = {}) => {
    const res = await fn(new Request(`${origin}${base}${path}`, {
      method: body ? 'POST' : 'GET', body: body && JSON.stringify(body),
      headers: { origin, cookie: Object.entries(jar).map(([k, v]) => `${k}=${v}`).join('; '), ...headers },
    }), context);
    const set = res.headers.get('set-cookie');
    if (set) { const [k, v] = set.split(';')[0].split('='); jar[k] = v; }
    return { status: res.status, to: res.headers.get('location'), body: (res.headers.get('content-type') || '').includes('json') ? await res.json() : null };
  };
  const raw = send(register, '/api/register/');
  return { jar, raw, reg: async (...a) => joinWith(raw, context, ...a), me: send(customer, '/api/customer/'), team: send(team, '/api/register-team/') };
}
let n = 0;
async function registered(context, phone = `987650${String(1000 + n++)}`) {
  const b = browser(context);
  assert.equal((await b.reg('start', { invite: 'friends', ownerName: 'Priya', phone, businessName: 'Test Bakery', area: 'Coimbatore', gmail: 'shop@gmail.com' })).status, 200);
  return { b, phone };
}
const code = () => world.sent.at(-1).code;
async function loggedIn(phone) {
  const b = browser(); await b.me('code', { phone });
  assert.equal((await b.me('verify', { phone, code: code() })).status, 200); return b;
}

test('a code logs the owner in once, and they can then use a password', async () => {
  const { phone } = await registered(), b = browser();
  assert.equal((await b.me('dashboard')).status, 401);
  assert.equal((await b.me('code', { phone: `+91 ${phone}` })).status, 200);
  assert.equal(world.sent.at(-1).to, `91${phone}`);
  const used = code();
  assert.equal((await b.me('verify', { phone, code: used === '000000' ? '111111' : '000000' })).status, 400);
  assert.deepEqual((await b.me('verify', { phone, code: used })).body, { ok: true, hasPassword: false });
  assert.equal((await browser().me('verify', { phone, code: used })).status, 400, 'a code works once');
  assert.equal((await b.me('dashboard')).status, 200);
  assert.equal((await b.me('password', { password: 'short' })).status, 400);
  assert.equal((await b.me('password', { password: 'blue mango 7' })).status, 200);
  assert.equal((await b.me('dashboard')).status, 200, 'still logged in after setting it');

  const other = browser();
  assert.equal((await other.me('login', { phone, password: 'wrong one' })).status, 401);
  assert.equal((await other.me('dashboard')).status, 401, 'a wrong password never opens the dashboard');
  assert.equal((await other.me('login', { phone, password: 'blue mango 7' })).status, 200);
  assert.equal((await other.me('dashboard')).body.business.name, 'Test Bakery');
  assert.equal((await other.me('password', { password: 'another one 8' })).status, 403, 'a new password needs a fresh code');
  await other.me('logout', {});
  assert.equal((await other.me('dashboard')).status, 401);
  assert.ok(!JSON.stringify(await store.getLogin('password', phone)).includes('mango'));
});

test('five wrong passwords stop the password but not the code; a new password logs others out', async () => {
  const { phone } = await registered();
  const b = await loggedIn(phone); await b.me('password', { password: 'blue mango 7' });
  const x = browser();
  for (let i = 0; i < 5; i++) assert.equal((await x.me('login', { phone, password: `no ${i}` })).status, 401);
  assert.equal((await x.me('login', { phone, password: 'blue mango 7' })).status, 400);
  await store.changeLogin('code', phone, (c) => ({ ...c, sends: [] }));
  const y = await loggedIn(phone);
  assert.equal((await y.me('password', { password: 'green mango 8' })).status, 200);
  assert.equal((await b.me('dashboard')).status, 401);
  assert.equal((await x.me('login', { phone, password: 'green mango 8' })).status, 200);
});

test('five wrong codes use a code up, also when tried at the same moment', async () => {
  const { phone } = await registered(), b = browser();
  await b.me('code', { phone });
  const right = code(), wrong = right === '000000' ? '111111' : '000000';
  for (let i = 0; i < 5; i++) await b.me('verify', { phone, code: wrong });
  assert.equal((await b.me('verify', { phone, code: right })).status, 400);
  assert.equal((await b.me('code', { phone })).status, 400, 'one code a minute');
});

test('a number that is not registered gets the same answers', async () => {
  const { phone } = await registered(), b = browser(), stranger = '9000011111';
  const [a, c] = [await b.me('code', { phone }), await b.me('code', { phone: stranger })];
  assert.deepEqual([c.status, Object.keys(c.body)], [a.status, Object.keys(a.body)]);
  assert.equal(world.sent.length, 1);
  assert.deepEqual((await b.me('code', { phone: stranger })).body, (await b.me('code', { phone })).body);
  assert.deepEqual((await b.me('login', { phone: stranger, password: 'x' })).body, (await b.me('login', { phone, password: 'x' })).body);
});

test('the team can send one ordinary message to a registered owner from a test site only', async () => {
  const send = async (context) => {
    const { phone } = await registered(context), b = browser(context);
    assert.equal((await b.team('test-message', { id: 'x' })).status, 401);
    await b.team('login', { key: 'local-team-key' });
    const { id } = (await b.team('list')).body.registrations.find((r) => r.phone === phone);
    const before = world.sent.length, res = await b.team('test-message', { id });
    return { res, phone, sent: world.sent.slice(before) };
  };
  const { res, phone, sent } = await send(STAGING);
  assert.deepEqual(res.body, { sent: true });
  assert.equal(sent.length, 1);
  assert.match(JSON.stringify(sent[0]), new RegExp(`91${phone}.*vyabix_thank_you`));
  const b = browser(STAGING);
  await b.team('login', { key: 'local-team-key' });
  assert.equal((await b.team('test-message', { phone: '9000044444' })).body.sent, true);
  assert.match(JSON.stringify(world.sent.at(-1)), /919000044444/);
  assert.equal((await b.team('test-message', { phone: '123' })).status, 404);
  const live = await send(LIVE);
  assert.equal(live.res.status, 404);
  assert.equal(live.sent.length, 0);
});

test('without WhatsApp, staging shows codes on the team page and live only takes passwords', async () => {
  delete process.env.WHATSAPP_TOKEN;
  const { phone } = await registered(STAGING), b = browser(STAGING);
  assert.equal((await b.me('start')).body.delivery, 'team');
  assert.equal((await b.me('code', { phone })).status, 200);
  assert.equal(world.sent.length, 0);
  assert.equal((await b.team('list')).status, 401);
  await b.team('login', { key: 'local-team-key' });
  const shown = (await b.team('codes')).body.codes.find((c) => c.phone === phone);
  assert.equal((await b.me('verify', { phone, code: shown.code })).status, 200);
  await b.me('code', { phone: '9000033333' });
  assert.deepEqual((await b.team('codes')).body.codes.map((c) => [c.phone, c.code]), [['9000033333', '']], 'a used code is gone, and an unknown number is pointed out');
  assert.equal((await browser(STAGING).team('codes')).status, 401);
  const live = await registered();
  assert.equal((await live.b.me('start')).body.delivery, 'off');
  assert.equal((await live.b.me('code', { phone: live.phone })).status, 503);
});

test('the first password can be picked at the end of registration, but never replaced there', async () => {
  const { b, phone } = await registered();
  assert.equal((await browser().me('first-password', { password: 'blue mango 7' })).status, 401);
  assert.equal((await b.me('start')).body.needsPassword, true);
  assert.equal((await b.me('first-password', { password: '123' })).status, 400);
  assert.equal((await b.me('first-password', { password: 'blue mango 7' })).status, 200);
  assert.equal((await b.me('dashboard')).status, 200);
  assert.equal((await b.me('start')).body.needsPassword, false);
  assert.equal((await b.me('first-password', { password: 'green mango 8' })).status, 409);
  const twice = await registered();
  await store.create({ phone: twice.phone, businessName: 'Someone else', done: [] });
  assert.equal((await twice.b.me('first-password', { password: 'blue mango 7' })).status, 409, 'not when another registration has the number');
  assert.equal((await browser().me('login', { phone, password: 'blue mango 7' }, { origin: 'https://evil.example' })).status, 403);
});

test('owners see only their own business, and connecting opens it on the main site', async () => {
  const a = await registered(), z = await registered();
  const mine = await loggedIn(a.phone), other = await store.byPhone(z.phone);
  const d = (await mine.me(`dashboard?business=${other[0].id}`)).body;
  assert.notEqual(d.business.id, other[0].id);
  assert.equal(d.businesses.length, 1);
  assert.equal(d.finished, false);
  assert.deepEqual(d.apps.map((x) => x.status), ['connect', 'soon', 'soon']);

  const sub = browser(LIVE, 'https://customer.vyabix.ai');
  await store.changeLogin('code', a.phone, (c) => ({ ...c, sends: [] }));
  await sub.me('code', { phone: a.phone }); await sub.me('verify', { phone: a.phone, code: code() });
  await store.update(d.business.id, (r) => { r.completedAt = new Date().toISOString(); });
  const to = new URL((await sub.me('connect?app=google')).to);
  assert.equal(to.origin, 'https://vyabix.ai');
  const main = browser();
  assert.equal((await main.reg(to.pathname.split('/').pop() + to.search)).to, '/register/?at=google');
  assert.equal((await main.reg('state')).body.registration.phone, a.phone);
});

test('owners change their settings, and each review reply choice is kept', async () => {
  const { b, phone } = await registered(), me = await loggedIn(phone);
  const now = async () => (await me.me('settings')).body;
  let s = await now();
  assert.deepEqual([s.phone, s.stopped, s.autoReplies, s.posts], [phone, false, null, null], 'nothing to switch before "I agree"');
  assert.equal((await me.me('auto-replies', { on: true, version: CONSENTS.version })).status, 400);
  assert.equal((await me.me('posts', { language: 'Tamil', ideaTime: '9:00 AM' })).status, 400);

  await b.reg('save', { step: 'agree', data: { agree: true, version: CONSENTS.version, autoReplies: true } });
  assert.deepEqual((await now()).autoReplies, { on: true, text: CONSENTS.autoReplies, version: CONSENTS.version });
  assert.equal((await me.me('auto-replies', {})).status, 400);
  assert.equal((await me.me('auto-replies', { on: false })).status, 200);
  assert.equal((await now()).autoReplies.on, false);
  assert.equal((await b.reg('state')).body.registration.autoReplies, false);
  assert.equal((await me.me('auto-replies', { on: true, version: 'old' })).status, 400, 'on needs the wording in use now');
  assert.equal((await me.me('auto-replies', { on: true, version: CONSENTS.version })).status, 200);
  const [r] = await store.byPhone(phone);
  assert.deepEqual(r.consents.filter((c) => c.key === 'autoReplies').map((c) => [c.accepted, c.channel]), [[true, 'register page'], [false, 'settings page'], [true, 'settings page']]);

  await store.update(r.id, (x) => { x.details = { items: [], language: 'English', website: 'https://a.in/' }; x.team = { approver: '9876500000', ideaTime: '7:30 AM' }; });
  assert.equal((await me.me('posts', { language: 'French', ideaTime: '9:00 AM' })).status, 400);
  assert.equal((await me.me('posts', { language: 'Tamil', ideaTime: '9:00 AM' })).status, 200);
  const after = await store.get(r.id);
  assert.deepEqual([after.details, after.team], [{ items: [], language: 'Tamil', website: 'https://a.in/' }, { approver: '9876500000', ideaTime: '9:00 AM' }], 'the rest stays');

  await setStopped(store, phone, true, 'reply', 1000);
  assert.equal((await now()).stopped, true);
  await setStopped(store, phone, false, 'reply', 2000);
  assert.equal((await now()).stopped, false);
});

test('settings need a login, and never touch another owner\'s business', async () => {
  const a = await registered(), z = await registered(), me = await loggedIn(a.phone), [other] = await store.byPhone(z.phone);
  for (const [path, body] of [['settings'], ['auto-replies', { on: false }], ['posts', { language: 'Tamil', ideaTime: '9:00 AM' }]]) {
    assert.equal((await browser().me(path, body)).status, 401, path);
    if (body) assert.equal((await me.me(`${path}?business=${other.id}`, body)).status, 404, path);
  }
  assert.notEqual((await me.me(`settings?business=${other.id}`)).body.business.id, other.id);
});

async function connected() {
  const { phone } = await registered(), b = await loggedIn(phone), [reg] = await store.byPhone(phone);
  await store.putToken(reg.id, 'google', { refreshToken: 'super-secret-refresh' });
  await store.putToken(reg.id, 'meta', { pages: [{ id: '7', token: 'page-secret' }] });
  await store.update(reg.id, (r) => {
    r.google = { email: 'shop@gmail.com', account: 'accounts/1', location: 'locations/11', title: 'Test Bakery', connectedAt: new Date().toISOString() };
    r.meta = { page: { id: '7', name: 'Test Page', instagram: { id: '8', username: 'testbakery' } } };
  });
  return { b, id: reg.id };
}

test('the dashboard reads Google, Instagram and Facebook live and saves none of it', async () => {
  const { b, id } = await connected();
  const at = (d) => new Date(Date.now() - d * 864e5).toISOString();
  world.posts = [{ createTime: at(1), summary: 'Cake', state: 'LIVE' }, { createTime: at(5), state: 'REJECTED' }, { createTime: at(40) }];
  const before = await store.get(id);
  const d = (await b.me('dashboard?days=28')).body;
  assert.deepEqual(await store.get(id), before);
  const [g, ig, fb] = d.apps, of = (a, k) => a.metrics.find((m) => m.key === k);
  assert.deepEqual([g.status, ig.status, fb.status], ['connected', 'connected', 'connected']);
  assert.equal(of(g, 'calls').value, 84); assert.equal(of(g, 'calls').previous, 84);
  assert.equal(of(g, 'views').value, 336, 'four kinds of views added up');
  assert.equal(of(g, 'calls').series.length, 28);
  assert.equal(of(g, 'calls').series.at(-1)[0], g.upTo);
  assert.deepEqual([of(g, 'posts').value, of(g, 'posts').previous], [1, 1]);
  assert.deepEqual([of(g, 'reviews').value, of(g, 'reviews').previous], [2, null], 'older reviews were left out, so no comparison');
  assert.deepEqual(of(g, 'reviews').facts, { total: 212, average: 4.6, read: 2, waiting: 1, low: 1 });
  assert.equal(of(ig, 'reactions').value, 15); assert.equal(of(ig, 'reach').value, 40); assert.equal(ig.followers, 830);
  assert.equal(of(fb, 'posts').value, 1);
  assert.ok(!JSON.stringify(d).includes('secret'));

  world.reachFails = true; world.v4Off = true; world.reviewsFail = true;
  const part = (await b.me('dashboard?days=7')).body;
  assert.deepEqual(part.apps[0].missing, ['posts', 'reviews']);
  assert.deepEqual(part.apps[1].missing, ['reach']);
  world.refreshFails = true;
  assert.equal((await b.me('dashboard')).body.apps[0].status, 'reconnect');
});

test('insights say only what the numbers show', () => {
  const series = (list) => list.map((v, i) => [new Date(Date.UTC(2026, 10, 1 + i)).toISOString().slice(0, 10), v]); // 1 Nov 2026 is a Sunday
  const total = (l) => l.reduce((a, b) => a + b, 0);
  const m = (list, previous, key = 'views') => ({ key, series: series(list), value: total(list), previous });
  const busy = Array.from({ length: 28 }, (_, i) => (i % 7 === 0 ? 30 : 10));
  assert.match(change(m(busy, 200), 28), /^Up 80% from the 4 weeks before$/);
  assert.match(change(m([1, 2, 0, 0, 0, 0, 0], 1), 7), /^Up 2 from the 7 days before$/);
  assert.equal(change(m([1], null), 7), '');
  assert.ok(insights(m(busy, 200), 28).some((x) => x.title === 'Sundays are your busiest'));
  assert.ok(insights(m([1, 2, 0, 0, 0, 0, 0], 1), 7).some((x) => x.title === 'Too few to show a pattern'));
  assert.ok(insights(m([0, 0, 0, 0, 0, 0, 0], 0), 7).some((x) => x.title === 'Nothing in this period'));
  assert.ok(insights(m([1, 0, 0, 0, 0, 0, 1], 0, 'posts'), 7).some((x) => x.title === '5 days without a post'));
  const weeks = bars(series(Array(84).fill(1)));
  assert.deepEqual([weeks.length, weeks[0].n, weeks[0].label], [12, 7, '1 Nov to 7 Nov']);
});

test('the daily tidy removes old codes and old wrong-password counts, never passwords', async () => {
  const { phone } = await registered(), b = await loggedIn(phone);
  await b.me('password', { password: 'blue mango 7' });
  await b.me('login', { phone: '9000022222', password: 'x' });
  await tidy(store, Date.now() + 2 * 864e5);
  assert.equal(await store.getLogin('code', phone), null);
  assert.equal(await store.getLogin('password', '9000022222'), null);
  assert.ok((await store.getLogin('password', phone)).hash);
});

test('on a test site the team can clear a number so it joins again from the beginning', async () => {
  const { phone, b } = await registered(STAGING), other = await registered(STAGING);
  assert.equal((await b.team('start-over', { id: 'x' })).status, 401);
  await b.team('login', { key: 'local-team-key' });
  const rows = async () => (await b.team('list')).body.registrations;
  const { id } = (await rows()).find((r) => r.phone === phone);
  await b.team('stop', { id, stopped: true });
  const { status, body } = await b.team('start-over', { id });
  assert.equal(status, 200);
  for (const kind of ['reg', 'stop']) assert.ok(body.moved.includes(kind), kind);
  assert.ok(!(await rows()).some((r) => r.phone === phone));
  assert.ok((await rows()).some((r) => r.phone === other.phone), 'others stay');
  assert.equal((await b.team('start-over', { id })).status, 404);
  const again = await registered(STAGING, phone);
  assert.equal(again.phone, phone);
  assert.equal((await rows()).find((r) => r.phone === phone).stopped, '');

  const live = await registered(LIVE);
  await live.b.team('login', { key: 'local-team-key' });
  const { testSite, registrations } = (await live.b.team('list')).body;
  assert.equal(testSite, false);
  assert.equal((await live.b.team('start-over', { id: registrations.find((r) => r.phone === live.phone).id })).status, 404);
  assert.ok((await live.b.team('list')).body.registrations.some((r) => r.phone === live.phone));
});

test('the number comes first, and the questions open only after its code', async () => {
  delete process.env.WHATSAPP_ALLOWED_NUMBERS;
  const form = (phone) => ({ invite: 'friends', ownerName: 'Priya', phone, businessName: 'Test Bakery', area: 'Erode', category: 'Bakery', gmail: `p${phone}@gmail.com` });
  const b = browser(), wrong = '9876512340', right = '9876512341', regs = async () => (await store.registrations()).filter((r) => [wrong, right].includes(r.phone));
  const number = (phone, who = b) => who.raw('number-start', { phone, invite: 'friends', words: '2026-12-28' });
  for (const bad of ['98765', '1234567890', '98765123401']) assert.equal((await number(bad)).status, 400);
  assert.match((await b.raw('start', form(wrong))).body.error, /start with your WhatsApp number/);
  let r = await number(wrong);
  assert.deepEqual([r.status, r.body.number.phone, r.body.number.ready, r.body.problem], [200, wrong, false, '']);
  assert.equal(world.sent.at(-1).to, `91${wrong}`);
  assert.equal((await b.raw('start', form(wrong))).status, 400, 'no questions before the code');
  assert.equal((await b.raw('state')).body.number.phone, wrong, 'a reload keeps the number');
  const first = code(), sends = world.sent.length;
  assert.equal((await number(wrong)).body.problem, '', 'typing it twice');
  assert.equal(world.sent.length, sends, 'does not send a second code');
  assert.match((await b.raw('number-code', {})).body.error, /wait a minute/);
  // The number was wrong: another one needs its own code.
  r = await number(right);
  assert.equal(world.sent.at(-1).to, `91${right}`);
  if (first !== code()) assert.equal((await b.raw('number-verify', { code: first })).status, 400, 'the code of the old number');
  assert.equal((await browser().raw('number-verify', { code: code() })).status, 400, 'another browser cannot finish it');
  r = await b.raw('number-verify', { code: code() });
  assert.deepEqual([r.status, r.body.registration, r.body.number.ready], [200, undefined, true]);
  assert.equal((await regs()).length, 0, 'not registered before the questions');
  assert.equal((await b.raw('state')).body.number.ready, true, 'a reload goes on with the questions');
  assert.equal((await b.raw('start', { ...form(right), category: '' })).status, 400);
  // The number they proved counts, whatever the form says.
  r = await b.raw('start', form(wrong));
  assert.deepEqual([r.status, r.body.registration.phone, r.body.registration.category], [200, right, 'Bakery']);
  const [made] = await regs();
  assert.deepEqual([(await regs()).length, made.numberProved.how, made.consents[0].key, made.consents[0].version], [1, 'code', 'joining', '2026-12-28']);
  assert.equal((await b.raw('state')).body.number, null);
  // Changing it later needs a code too.
  const next = '9876512342';
  assert.equal((await b.raw('save', { step: 'basics', data: form(next) })).body.number.kind, 'change');
  assert.equal((await store.get(made.id)).phone, right);
  assert.equal((await b.raw('number-verify', { code: code() })).body.registration.phone, next);
});

test('someone who stops at the code or after it is not lost', async () => {
  const b = browser(), t = browser(), number = (phone, who = b) => who.raw('number-start', { phone, words: '2026-12-28' });
  const mine = ['9876512350', '9876512353', '9876512354'];
  world.whatsappFails = true;
  const r = await number('9876512350');
  world.whatsappFails = false;
  assert.equal(r.status, 200); assert.match(r.body.problem, /couldn't send the code/);
  await t.team('login', { key: 'local-team-key' });
  const open = async () => (await t.team('list')).body.numbers.filter((u) => mine.includes(u.phone));
  assert.deepEqual((await open()).map((u) => [u.phone, u.proved]), [['9876512350', false]]);
  const { alertNumbers } = await import('../netlify/lib/enroll.mjs');
  assert.equal(await alertNumbers(store, {}, Date.now()), 0, 'not in the first half hour');
  for (const p of ['9876512351', '9876512352']) assert.equal((await number(p)).body.problem, '');
  const sends = world.sent.length;
  assert.match((await number('9876512353')).body.problem, /several numbers/);
  assert.equal(world.sent.length, sends, 'a fourth number gets no message');
  const [u] = await open();
  assert.equal(u.phone, '9876512353');
  assert.equal((await browser().team('number-ok', { id: u.id })).status, 401);
  assert.equal((await t.team('number-ok', { id: u.id })).status, 200);
  assert.equal((await t.team('number-ok', { id: u.id })).status, 404, 'once');
  assert.equal((await b.raw('state')).body.number.ready, true, 'their browser goes on to the questions');
  const made = (await b.raw('waitlist', { name: 'Ravi', business: 'Ravi Stores', category: 'Grocery', area: 'Karur', gmail: 'ravi77@gmail.com', words: '2026-12-28' })).body.registration;
  assert.equal(made.phone, '9876512353');
  assert.equal((await store.get(made.id ?? (await store.byPhone('9876512353'))[0].id)).numberProved.how, 'team');
  assert.equal((await open()).length, 0);
  // Right code, then no answers.
  const c = browser();
  await number('9876512354', c); await c.raw('number-verify', { code: code() });
  assert.deepEqual((await open()).map((x) => [x.phone, x.proved]), [['9876512354', true]]);
  const { tidy } = await import('../netlify/functions/register-tidy.mjs');
  await tidy(store, Date.now() + 31 * 864e5);
  assert.equal((await store.unprovedAll()).length, 0);
});
