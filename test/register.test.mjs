import assert from 'node:assert/strict';
import { after, before, beforeEach, test } from 'node:test';
import { resetWorld, joinWith, startBlobs, world } from './harness.mjs';

const { default: register } = await import('../netlify/functions/register.mjs');
const { default: team } = await import('../netlify/functions/register-team.mjs');
const { readProfile } = await import('../netlify/lib/google.mjs');
const { scoreProfile } = await import('../netlify/lib/score.mjs');
const { buildReport, missingWords } = await import('../netlify/lib/report.mjs');
const { tidy } = await import('../netlify/functions/register-tidy.mjs');
const { CONSENTS, JOIN_POINTS, agreed, agreedNow, describing, DESCRIBE, joined, mayShare, openStep } = await import('../netlify/lib/registration.mjs');
const { saveYes } = await import('../netlify/lib/stop.mjs');
const { teamEmail } = await import('../netlify/lib/invites.mjs');
const { db } = await import('../netlify/lib/store.mjs');

const ORIGIN = 'https://vyabix.ai';
let server;
before(async () => { server = await startBlobs(); });
after(() => server.stop());
beforeEach(() => { resetWorld(); process.env.GOOGLE_TESTING = '1'; delete process.env.META_APP_ID; delete process.env.META_APP_SECRET; });

function browser() {
  const jar = {};
  const send = async (fn, path, body, headers = {}) => {
    const res = await fn(new Request(ORIGIN + path, {
      method: body ? 'POST' : 'GET', body: body && JSON.stringify(body),
      headers: { origin: ORIGIN, cookie: Object.entries(jar).map(([k, v]) => `${k}=${v}`).join('; '), ...headers },
    }), { deploy: { context: 'production' } });
    const set = res.headers.get('set-cookie');
    if (set) { const [k, v] = set.split(';')[0].split('='); jar[k] = v; }
    return { status: res.status, to: res.headers.get('location'), set, body: (res.headers.get('content-type') || '').includes('json') ? await res.json() : null };
  };
  const raw = (a, b, h) => send(register, `/api/register/${a}`, b, h);
  return { jar, reg: async (a, b, h) => joinWith(raw, { deploy: { context: 'production' } }, a, b, h), team: (a, b, h) => send(team, `/api/register-team/${a}`, b, h) };
}

let n = 0;
const who = () => ({ invite: 'friends', ownerName: 'Priya', phone: `98430 1${String(1000 + n++)}`, businessName: 'Test Bakery', area: 'Coimbatore', gmail: 'Shop@gmail.com' });
async function signedUp() { const b = browser(); const r = await b.reg('start', who()); assert.equal(r.status, 200); return b; }
async function teamUser() { const b = browser(); assert.equal((await b.team('login', { key: 'local-team-key' })).status, 200); return b; }
const agree = (b, extra) => b.reg('save', { step: 'agree', data: { agree: true, version: CONSENTS.version, autoReplies: false, ...extra } });
async function googleBack(b) {
  await agree(b);
  const start = await b.reg('google-start');
  return b.reg(`google-callback?code=c&state=${new URL(start.to).searchParams.get('state')}`);
}

test('a friend registers from invite to first score', async () => {
  const t = await teamUser(); await t.team('testers', { list: 'shop@gmail.com' });
  const b = await signedUp();
  assert.equal((await b.reg('google-start')).to, '/register/?at=mine', 'agreeing comes before Google');
  assert.equal((await agree(b, { agree: false })).status, 400);
  assert.equal((await agree(b, { version: 'older' })).status, 400, 'nobody accepts wording they did not see');
  assert.equal((await agree(b)).body.registration.next, 'google');

  const start = new URL((await b.reg('google-start')).to);
  assert.equal(start.searchParams.get('redirect_uri'), `${ORIGIN}/api/register/google-callback`);
  assert.equal(start.searchParams.get('access_type'), 'offline');
  assert.equal(start.searchParams.get('login_hint'), 'shop@gmail.com');
  assert.equal((await googleBack(b)).to, '/register/?at=google');

  let r = (await b.reg('state')).body.registration;
  assert.equal(r.google.status, 'choose');
  assert.equal(r.google.businesses.length, 2, 'a listing seen under two accounts is shown once');
  r = (await b.reg('google-pick', { location: 'locations/11' })).body.registration;
  assert.equal(r.google.status, 'connected');
  assert.equal('businesses' in r.google.business, false, 'the other listings are not kept');
  await b.reg('save', { step: 'details', data: { items: [{ name: 'Cake', price: '650' }, {}], language: 'Tamil', website: 'bakery.example' } });
  await b.reg('save', { step: 'team', data: { approver: '', ideaTime: '9:00 AM' } });
  r = (await b.reg('baseline', {})).body.registration;
  assert.equal(r.next, 'done');
  assert.equal(r.details.website, 'https://bakery.example/');
  assert.equal(r.score.stats.views, 60);
  assert.equal(r.score.stats.calls, 15);
  assert.ok(r.score.score > 0 && r.score.score <= r.score.outOf);
  assert.ok(!JSON.stringify(r).includes('secret'), 'no token reaches the browser');

  const row = (await t.team('list')).body.registrations.find((x) => x.phone === r.phone);
  assert.equal(row.step, 'finished');
  const rec = (await db({ deploy: { context: 'production' } }).get(row.id));
  const [joining, agreement, replies] = rec.consents;
  assert.equal(joining.key, 'joining');
  assert.match(agreement.text, /Botminds, in the United States/);
  assert.equal(agreement.version, CONSENTS.version); assert.ok(agreement.at);
  assert.deepEqual([replies.key, replies.accepted, r.autoReplies], ['autoReplies', false, false], 'automatic replies stay off without a yes');
});

test('no invite, or a wrong one, cannot register but can join the waiting list', async () => {
  const b = browser();
  assert.equal((await b.reg('start', { ...who(), invite: 'nope' })).status, 400);
  assert.equal((await b.reg('state')).body.invited, false);
  const noShop = await b.reg('waitlist', { name: 'Ravi', phone: '9843011111', business: ' ' });
  assert.equal(noShop.status, 400); assert.match(noShop.body.error, /business name/);
  assert.equal((await b.reg('waitlist', { name: 'Ravi', phone: '9843011111', business: 'Ravi Stores' })).status, 200);
});

test('the waiting list asks for the Gmail, greets at once, and the link follows by itself', async () => {
  const STAGING = { deploy: { context: 'branch-deploy' } };
  const store = db({ deploy: { context: 'production' } }), t = await teamUser(); await t.team('testers', { list: '' });
  Object.assign(process.env, { WHATSAPP_TOKEN: 'wt', WHATSAPP_PHONE_ID: '1', WHATSAPP_JOINED_TEMPLATE: 'joined_t', WHATSAPP_READY_TEMPLATE: 'ready_t' }); world.sent.length = 0;
  try {
    const b = browser(), { words } = (await b.reg('state')).body, me = who();
    const form = { name: 'Ravi', phone: me.phone, business: 'Ravi Stores', category: 'Glass work', area: 'Gandhipuram, Coimbatore', words };
    for (const gap of ['category', 'area']) assert.match((await b.reg('waitlist', { ...form, [gap]: ' ', gmail: 'walkin@gmail.com' })).body.error, /kind of shop|area and city/);
    assert.equal((await b.reg('waitlist', { ...form, gmail: 'not an email' })).status, 400);
    assert.equal((await b.reg('waitlist', form)).body.registration, undefined, 'a page opened before is only noted');
    assert.equal(world.sent.length, 0);
    const r = (await b.reg('waitlist', { ...form, gmail: 'walkin@gmail.com' })).body.registration;
    assert.deepEqual([r.next, r.gmail], ['hold', 'walkin@gmail.com']);
    assert.deepEqual([r.category, r.area], ['Glass work', 'Gandhipuram, Coimbatore'], 'the daily ideas need both');
    assert.deepEqual(world.sent.map((m) => m.name), ['joined_t']);
    const list = (await t.team('list')).body, row = list.registrations.find((x) => x.phone === r.phone);
    assert.equal(list.waitlist.some((w) => w.phone === r.phone), false, 'shown once');
    assert.equal((await b.reg('google-start')).to.includes('accounts.google.com'), false, 'nobody signs in before our team lets them in');
    await saveYes(store, r.phone, 1);
    assert.equal((await t.team('ready', { id: row.id })).body.sent, true);
    assert.equal(world.sent.at(-1).name, 'ready_t');
    const { tellOwner } = await import('../netlify/lib/invites.mjs');
    const test = db(STAGING), reg = await test.create({ phone: '9811100001', ownerName: 'A', businessName: 'B' });
    assert.equal(await tellOwner(test, reg, { deploy: { context: 'deploy-preview' } }), false);
    assert.equal(await tellOwner(test, reg, STAGING), true);
    assert.equal(world.sent.at(-1).name, 'vyabix_place_ready_staging');
    for (let i = 10; i < 60; i++) await store.create({ phone: `98000000${i}`, ownerName: 'A', businessName: 'B' });
    const sent = world.sent.length, late = await browser().reg('waitlist', { ...form, phone: who().phone, gmail: 'late@gmail.com' });
    assert.deepEqual([late.status, late.body.registration, world.sent.length], [200, undefined, sent], 'our limit a day');
  } finally { for (const k of ['WHATSAPP_TOKEN', 'WHATSAPP_PHONE_ID', 'WHATSAPP_JOINED_TEMPLATE', 'WHATSAPP_READY_TEMPLATE']) delete process.env[k]; }
});

test('when Google no longer limits our app, the waiting list ends by itself and everyone on it gets their link', async () => {
  const store = db({ deploy: { context: 'production' } }), t = await teamUser(); await t.team('testers', { list: 'shop@gmail.com' });
  const before = process.env.GOOGLE_TESTING; delete process.env.GOOGLE_TESTING;
  Object.assign(process.env, { WHATSAPP_TOKEN: 'wt', WHATSAPP_PHONE_ID: '1', WHATSAPP_JOINED_TEMPLATE: 'joined_t', WHATSAPP_READY_TEMPLATE: 'ready_t' });
  const waits = async () => (await browser().reg('state')).body.waitingList;
  try {
    const early = async (gmail, yes) => { const b = browser(), me = who(); const r = (await b.reg('start', { ...me, gmail })).body.registration; if (yes) await saveYes(store, r.phone, 1); return r.phone; };
    const said = await early('said@gmail.com', true), silent = await early('silent@gmail.com', false);
    world.endsIn = 0; await googleBack(await signedUp());
    assert.equal(await waits(), true, 'no end date proves nothing before we have seen one');
    world.endsIn = 604799; await googleBack(await signedUp());
    assert.equal(await waits(), true);
    world.sent.length = 0; world.endsIn = 0; await googleBack(await signedUp());
    assert.equal(await waits(), false);
    const links = world.sent.filter((m) => m.name === 'ready_t').map((m) => m.to);
    assert.equal(links.includes(`91${said}`), true); assert.equal(links.includes(`91${silent}`), false, 'not before the Yes');
    const next = browser(), r = (await next.reg('start', { ...who(), gmail: 'new@gmail.com' })).body.registration;
    assert.equal(r.next, 'agree', 'a new owner goes straight on');
    assert.equal(world.sent.at(-1).name, 'joined_t', 'and is still asked for the Yes');
    process.env.GOOGLE_TESTING = '1'; assert.equal(await waits(), true, 'a setting overrides it'); delete process.env.GOOGLE_TESTING;
    const id = process.env.GOOGLE_CLIENT_ID; process.env.GOOGLE_CLIENT_ID = 'another'; assert.equal(await waits(), true, 'another Google project starts again'); process.env.GOOGLE_CLIENT_ID = id;
    world.endsIn = 604799; await googleBack(await signedUp()); assert.equal(await waits(), true, 'back in Testing');
  } finally {
    world.endsIn = 0; await store.setSetting('google-app', null); process.env.GOOGLE_TESTING = before; await browser().reg('state');
    for (const k of ['WHATSAPP_TOKEN', 'WHATSAPP_PHONE_ID', 'WHATSAPP_JOINED_TEMPLATE', 'WHATSAPP_READY_TEMPLATE']) delete process.env[k];
  }
});

test('which screen is open is kept once, and only known screens', async () => {
  const store = db({ deploy: { context: 'production' } }), b = await signedUp(), phone = (await b.reg('state')).body.registration.phone;
  assert.equal((await browser().reg('seen', { screen: 'google' })).status, 401);
  for (const screen of ['agree', 'agree', 'google', 'constructor', '<b>', undefined]) assert.equal((await b.reg('seen', { screen })).status, 200);
  const kept = (await store.byPhone(phone))[0].noted.filter((x) => x.step === 'link_opened').map((x) => x.details.how);
  assert.deepEqual(kept, ['screen: what you get', 'screen: connect Google']);
});

test('Google sign-in waits until the Gmail is on the test user list', async () => {
  const t = await teamUser(); await t.team('testers', { list: 'other@gmail.com' });
  const b = await signedUp(); await agree(b);
  assert.equal((await b.reg('google-start')).to, '/register/?at=google');
  assert.equal((await b.reg('state')).body.registration.google.status, 'waiting');
  process.env.GOOGLE_TESTING = '0';
  assert.equal((await b.reg('state')).body.registration.google.status, 'ready');
});

test('a Google answer for one person is refused in another browser', async () => {
  const t = await teamUser(); await t.team('testers', { list: 'shop@gmail.com' });
  const a = await signedUp(), b = await signedUp(); await agree(a);
  const state = new URL((await a.reg('google-start')).to).searchParams.get('state');
  assert.match((await b.reg(`google-callback?code=c&state=${state}`)).to, /problem=session/);
  assert.match((await a.reg('google-callback?error=access_denied&state=' + state)).to, /problem=denied/);
  world.scope = 'openid';
  assert.match((await googleBack(a)).to, /problem=scope/);
  assert.equal((await a.reg('state')).body.registration.google.status, 'ready');
});

test('access that ended asks for a reconnect, and reconnecting keeps the business', async () => {
  const t = await teamUser(); await t.team('testers', { list: 'shop@gmail.com' });
  const b = await signedUp();
  await googleBack(b); await b.reg('google-pick', { location: 'locations/12' });
  world.refreshFails = true;
  const phone = (await b.reg('state')).body.registration.phone;
  const id = (await t.team('list')).body.registrations.find((r) => r.phone === phone).id;
  assert.match((await t.team('check', { id })).body.problem, /ended/);
  assert.equal((await b.reg('state')).body.registration.google.status, 'expired');
  world.refreshFails = false;
  await googleBack(b);
  const g = (await b.reg('state')).body.registration.google;
  assert.equal(g.status, 'connected'); assert.equal(g.business.location, 'locations/12');
});

test('a personal link opens the registration on another phone', async () => {
  const t = await teamUser(); const b = await signedUp();
  const phone = (await b.reg('state')).body.registration.phone;
  const link = (await t.team('list')).body.registrations.find((r) => r.phone === phone).link;
  const other = browser();
  const open = link.split('/api/register/')[1];
  Object.assign(process.env, { WHATSAPP_TOKEN: 'wa', WHATSAPP_PHONE_ID: '99' });
  assert.equal((await b.reg(open)).to, '/register/?at=mine', 'no code where it is already open');
  assert.equal((await other.reg(open)).to, '/register/?at=code');
  assert.equal((await other.reg('state')).body.registration, null);
  assert.equal((await other.reg('link-code', {})).status, 200);
  assert.equal((await other.reg('link-verify', { code: world.sent.at(-1).code })).body.registration.phone, phone);
  assert.equal((await other.reg('state')).body.link, null);
  delete process.env.WHATSAPP_TOKEN; delete process.env.WHATSAPP_PHONE_ID;
  assert.match((await other.reg('open?t=abc.def')).to, /problem=link/);
});

test('Facebook connects a Page and its Instagram without exposing tokens', async () => {
  Object.assign(process.env, { META_APP_ID: 'm', META_APP_SECRET: 's' });
  const b = await signedUp();
  const state = new URL((await b.reg('meta-start')).to).searchParams.get('state');
  assert.equal((await b.reg(`meta-callback?code=c&state=${state}`)).to, '/register/?at=social');
  const r = (await b.reg('state')).body.registration;
  assert.equal(r.meta.page.instagram.username, 'testbakery');
  assert.ok(!JSON.stringify(r).includes('secret'));
});

test('requests from other sites, and without a session, are refused', async () => {
  const b = await signedUp();
  assert.equal((await b.reg('save', { step: 'team', data: {} }, { origin: 'https://evil.example' })).status, 403);
  assert.equal((await browser().reg('save', { step: 'team', data: {} })).status, 401);
  assert.equal((await browser().team('list')).status, 401);
  assert.equal((await browser().team('login', { key: 'wrong' })).status, 401);
  // A friend's session must not open the team page.
  const c = browser(); c.jar.vyabix_team = b.jar.vyabix_reg;
  assert.equal((await c.team('list')).status, 401);
  assert.equal((await b.reg('constructor')).status, 404);
  assert.equal((await b.reg('save', { step: 'constructor', data: {} })).status, 400);
});

test('bad answers are explained', async () => {
  const b = browser();
  for (const [change, words] of [[{ phone: '12345' }, /mobile/], [{ gmail: 'shop' }, /email/], [{ ownerName: ' ' }, /name/]]) {
    const r = await b.reg('start', { ...who(), ...change });
    assert.equal(r.status, 400); assert.match(r.body.error, words);
  }
  const s = await signedUp();
  assert.equal((await s.reg('logo', { type: 'image/png', data: Buffer.from('<svg>').toString('base64') })).status, 400);
  assert.equal((await s.reg('logo', { type: 'image/svg+xml', data: 'aaaa' })).status, 400);
});

test('a number that is already registered is sent to log in', async () => {
  const mine = who();
  const first = browser();
  assert.equal((await first.reg('start', mine)).status, 200);
  const again = browser();
  for (const [action, body] of [['start', { ...mine, phone: `+91 ${mine.phone}` }], ['waitlist', { name: 'Priya', phone: mine.phone, business: 'Test Bakery' }]]) {
    const r = await again.reg(action, body);
    assert.equal(r.status, 409); assert.equal(r.body.code, 'registered'); assert.match(r.body.error, /already registered/);
    assert.equal(r.set, null, 'the number alone never opens the registration');
  }
  const other = await signedUp();
  assert.equal((await other.reg('save', { step: 'basics', data: mine })).status, 409, 'cannot switch to a taken number');
  assert.equal((await first.reg('save', { step: 'basics', data: { ...mine, area: 'Tiruppur' } })).status, 200, 'the owner can still edit');
});

test('a browser with a registration can start another one, with its own invite', async () => {
  const b = await signedUp();
  const { invite, ...next } = who();
  const old = (await b.reg('state')).body.registration.phone;
  const r = await b.reg('start', next);
  assert.equal(r.status, 200);
  assert.notEqual(r.body.registration.phone, old);
  assert.equal((await browser().reg('start', { ...next, phone: '9843019876' })).status, 400, 'a new browser still needs the invite');
});

test('automatic review replies have their own record, and new wording must be accepted again', async () => {
  const store = db({ deploy: { context: 'production' } }), t = await teamUser(), b = await signedUp();
  assert.equal((await agree(b, { autoReplies: undefined })).status, 400, 'they have to choose');
  let r = (await agree(b, { autoReplies: true })).body.registration;
  assert.deepEqual([r.agreed, r.autoReplies], [true, true]);
  r = (await agree(b)).body.registration;
  assert.equal(r.autoReplies, false, 'the latest answer counts');
  await agree(b, { autoReplies: true });
  const row = async () => (await t.team('list')).body.registrations.find((x) => x.phone === r.phone);
  const { id } = await row();
  await store.update(id, (x) => { x.consents = x.consents.map((c) => ({ ...c, version: '2026-12-22' })); });
  r = (await b.reg('state')).body.registration;
  assert.deepEqual([r.next, r.agreed, r.autoReplies], ['agree', false, false]);
  assert.equal((await row()).agreed, false);
  assert.equal((await b.reg('google-start')).to, '/register/?at=mine');
});

test('a friend waits until the team has added the Gmail, then gets the way back', async () => {
  const store = db({ deploy: { context: 'production' } }), t = await teamUser(); await t.team('testers', { list: '' });
  Object.assign(process.env, { WHATSAPP_TOKEN: 'wt', WHATSAPP_PHONE_ID: '1', WHATSAPP_READY_TEMPLATE: 'ready_t', WHATSAPP_JOINED_TEMPLATE: 'joined_t', SMTP_HOST: '127.0.0.1', SMTP_PORT: '1', SMTP_USER: 'team@example.com', SMTP_PASS: 'x', TEAM_EMAILS: 'a@example.com, b@example.com' });
  try {
    const b = browser(), me = who();
    let r = (await b.reg('start', { ...me, gmail: 'new@gmail.com' })).body.registration;
    assert.equal(r.next, 'hold'); assert.equal(r.needsYes, true);
    assert.deepEqual(world.sent.map((m) => m.name), ['joined_t']);
    await b.reg('save', { step: 'basics', data: { ...me, gmail: 'new@gmail.com', ownerName: 'Priya S' } });
    const row = (await t.team('list')).body.registrations.find((x) => x.phone === r.phone);
    assert.equal(row.google, 'waiting');
    assert.equal(row.needsYes, true);
    await saveYes(store, r.phone, 1);
    assert.equal((await b.reg('state')).body.registration.needsYes, false, 'the page stops asking for the Yes');
    assert.equal((await t.team('ready', { id: row.id })).body.sent, true);
    const last = world.sent.at(-1);
    assert.deepEqual([last.to, last.name, last.values], [`91${r.phone}`, 'ready_t', ['Priya S']]);
    const phone = browser();
    assert.equal((await phone.reg(`open?t=${last.button}`)).to, '/register/?at=code');
    const before = (await phone.reg('state')).body;
    assert.equal(before.registration, null, 'the link alone shows nothing');
    assert.deepEqual(before.link, { ending: r.phone.slice(-4), delivery: 'whatsapp' });
    assert.equal((await phone.reg('link-verify', { code: '000000' })).status, 400);
    assert.equal((await phone.reg('link-code', {})).status, 200);
    const code = world.sent.at(-1).code;
    assert.equal((await browser().reg('link-verify', { code })).status, 400, 'a code without the link opens nothing');
    r = (await phone.reg('link-verify', { code })).body.registration;
    assert.equal(r.gmail, 'new@gmail.com');
    assert.equal(r.next, 'agree');
    assert.deepEqual((await store.testers()), ['new@gmail.com']);
    world.whatsappFails = true;
    const c = await browser().reg('start', { ...who(), gmail: 'two@gmail.com' });
    assert.equal(c.status, 200, 'a failed alert never stops a registration');
    const two = (await t.team('list')).body.registrations.find((x) => x.phone === c.body.registration.phone);
    assert.equal((await t.team('ready', { id: two.id })).body.sent, false, 'the page then offers the message by hand');
  } finally { for (const k of ['WHATSAPP_TOKEN', 'WHATSAPP_PHONE_ID', 'WHATSAPP_READY_TEMPLATE', 'WHATSAPP_JOINED_TEMPLATE', 'SMTP_HOST', 'SMTP_PORT', 'SMTP_USER', 'SMTP_PASS', 'TEAM_EMAILS']) delete process.env[k]; }
});

test('the team email names the Gmail, and the test site says so', () => {
  const reg = { ownerName: 'Priya', businessName: 'Test Bakery', gmail: 'new@gmail.com', phone: '9843010000' };
  const live = teamEmail(reg, ORIGIN, true);
  assert.equal(live.subject, 'Add new@gmail.com to Google: Test Bakery');
  assert.match(live.text, /\nnew@gmail\.com\n[\s\S]*https:\/\/vyabix\.ai\/register\/team\//);
  assert.match(teamEmail(reg, ORIGIN, false).subject, /^\[Test site\]/);
});

test('the link to Google\'s list follows the project of the client ID', async () => {
  const before = process.env.GOOGLE_CLIENT_ID, t = browser();
  const reg = { ownerName: 'Priya', businessName: 'Test Bakery', gmail: 'new@gmail.com', phone: '9843010000' };
  try {
    process.env.GOOGLE_CLIENT_ID = '123456-abc.apps.googleusercontent.com';
    const link = 'https://console.cloud.google.com/auth/audience?project=123456';
    assert.ok(teamEmail(reg, ORIGIN, true).text.includes(`${link}\n`));
    await t.team('login', { key: 'local-team-key' });
    assert.equal((await t.team('list')).body.testUsersUrl, link);
  } finally { process.env.GOOGLE_CLIENT_ID = before; }
});

test('test deploys do not share data with the live site', async () => {
  const live = db({ deploy: { context: 'production' } }), staging = db({ deploy: { context: 'branch-deploy' } });
  const r = await staging.create({ phone: '9' });
  assert.equal(await live.get(r.id), null);
  await staging.putToken(r.id, 'google', { refreshToken: 'abc' });
  assert.deepEqual(await staging.getToken(r.id, 'google'), { refreshToken: 'abc' });
});

test('score: what Google refuses is left out, never counted as zero', () => {
  const now = Date.now(), t = (d) => new Date(now - d * 864e5).toISOString();
  const info = { metadata: { hasVoiceOfMerchant: true }, categories: { primaryCategory: {}, additionalCategories: [{}] }, profile: { description: 'x' }, regularHours: { periods: [{}] }, serviceItems: [{}], phoneNumbers: { primaryPhone: '1' }, websiteUri: 'x' };
  const reviews = { averageRating: 5, totalReviewCount: 80, reviews: [{ createTime: t(1), reviewReply: {} }] };
  const media = { mediaItems: Array.from({ length: 12 }, () => ({ createTime: t(5) })) };
  const posts = { localPosts: Array.from({ length: 9 }, () => ({ createTime: t(5) })) };
  const full = scoreProfile({ info, reviews, media, posts });
  assert.deepEqual([full.score, full.outOf, full.unmeasured], [81, 81, [{ name: 'Nearby shops', points: 19 }]]);
  const noPosts = scoreProfile({ info, reviews, media, posts: null });
  assert.deepEqual([noPosts.score, noPosts.outOf, noPosts.unmeasured.map((u) => u.points)], [65, 65, [16, 19]]);
  assert.equal(scoreProfile({ info, reviews: null, media, posts }).score, null);
  assert.equal(scoreProfile({ info: {}, reviews: {}, media: {}, posts: {} }).score, 0);
});

test('without the v4 API, reviews come from the newer Reviews API in the same shape', async () => {
  resetWorld();
  const which = { account: 'accounts/1', location: 'locations/11' };
  const before = await readProfile('at', which);
  world.v4Off = true;
  const after = await readProfile('at', which);
  assert.equal(after.reviews.totalReviewCount, before.reviews.totalReviewCount);
  assert.equal(after.reviews.averageRating, before.reviews.averageRating);
  assert.deepEqual(after.reviews.reviews.map((r) => r.starRating), ['FIVE', 'TWO']);
  assert.equal(after.media, null);
  assert.equal(typeof scoreProfile(after).score, 'number');
  world.reviewsFail = true;
  assert.equal((await readProfile('at', which)).reviews, null);
  resetWorld();
});

test('Google content is removed after 30 days, but the IDs and the score stay', async () => {
  const store = db({ deploy: { context: 'deploy-preview' } });
  const at = new Date().toISOString(), later = Date.now() + 31 * 864e5;
  const google = { email: 'a@gmail.com', connectedAt: at, account: 'accounts/1', location: 'locations/11', placeId: 'p', title: 'Shop', phone: '1' };
  const snapshots = [{ day: '2026-01-01', at, score: 70, outOf: 81, good: ['x'], gaps: [], stats: { views: 9 }, parts: {}, problems: [] }];
  const picked = await store.create({ google, snapshots });
  const undecided = await store.create({ google: { email: 'b@gmail.com', connectedAt: at, businesses: [{ title: 'Shop' }] } });
  assert.equal(await tidy(store), 0);
  assert.equal(await tidy(store, later), 2);
  assert.equal(await tidy(store, later), 0);
  const kept = await store.get(picked.id);
  assert.deepEqual(kept.google, { email: 'a@gmail.com', connectedAt: at, account: 'accounts/1', location: 'locations/11', placeId: 'p' });
  assert.deepEqual(kept.snapshots, [{ day: '2026-01-01', at, score: 70, outOf: 81 }]);
  assert.equal((await store.get(undecided.id)).google, undefined);
});

test('report: plain fixes, most important first, from the owner\'s own profile', async () => {
  const profile = await readProfile('at', { account: 'accounts/1', location: 'locations/11' });
  const asked = new URL(world.calls.find((c) => c.includes('searchkeywords')));
  const last = new Date(Date.now() + 5.5 * 36e5); last.setUTCDate(1); last.setUTCMonth(last.getUTCMonth() - 1);
  assert.equal(asked.searchParams.get('monthlyRange.start_month.month'), String(last.getUTCMonth() + 1));
  assert.equal(asked.searchParams.get('monthlyRange.end_month.year'), String(last.getUTCFullYear()));
  const r = buildReport(profile);
  assert.equal(r.fixes[0].what, '1 review has no reply');
  assert.match(r.fixes[0].why, /One of them has 3 stars or fewer/);
  assert.ok(r.fixes.some((f) => f.what === 'Your profile doesn\'t mention "birthday cakes"' && f.why.startsWith('120 people')));
  assert.ok(!r.fixes.some((f) => /bakery near me|eggless/.test(f.what)), 'a word already on the profile, or a hidden number, is not a fix');
  assert.ok(r.fixes.length <= 6);
  assert.deepEqual(r.words, [['bakery near me', '310 people', 310, false], ['birthday cakes rs puram', '120 people', 120, false], ['eggless cake', 'Under 15', 15, false]]);
  assert.deepEqual(r.listing.find((l) => l[0] === 'Description'), ['Description', false]);
});

test('report: parts Google refused are left out, and nothing is made up', () => {
  assert.deepEqual(buildReport({ info: null, reviews: null, media: null, posts: null, searches: null }), { headline: '', tiles: [], fixes: [], listing: [], words: [], moreWords: 0 });
  const r = buildReport({ info: { title: 'A', regularHours: { periods: ['MONDAY', 'TUESDAY', 'WEDNESDAY', 'THURSDAY', 'FRIDAY', 'SATURDAY'].map((openDay) => ({ openDay })) } }, reviews: null, media: null, posts: null, searches: null });
  assert.ok(!r.fixes.some((f) => /review|photo|post/.test(f.what)));
  assert.ok(!r.listing.some((l) => /photo|Logo/.test(l[0])));
});

test('report: services by type name and Tamil words count as mentioned', () => {
  const info = { title: 'ரவி பேக்கரி', categories: { primaryCategory: { displayName: 'Bakery', serviceTypes: [{ serviceTypeId: 'job_type_id:cake', displayName: 'Birthday cakes' }] } }, serviceItems: [{ structuredServiceItem: { serviceTypeId: 'job_type_id:cake' } }, { freeFormServiceItem: { label: { displayName: 'Puffs' } } }] };
  const s = (word) => ({ word, exact: true, people: 20 });
  assert.deepEqual(missingWords(info, [s('birthday cake'), s('puff shop near me'), s('பேக்கரி'), s('pizza'), s('near me')]).map((x) => x.word), ['pizza']);
});

test('report: says so when only the shop\'s name brings people in, without adding up rare searches', () => {
  const info = { title: 'Universal Associates', categories: { primaryCategory: { displayName: 'Interior designer' } }, metadata: { hasVoiceOfMerchant: true } };
  const searches = [{ word: 'universal associates', exact: true, people: 48 }, { word: 'universal', exact: true, people: 29 }, { word: 'false ceiling tirupur', exact: false, people: 15 }];
  const r = buildReport({ info, reviews: { totalReviewCount: 1, reviews: [{ starRating: 'FIVE', createTime: '2020-01-01T00:00:00Z', reviewReply: {} }] }, media: null, posts: null, searches });
  assert.match(r.headline, /Your name brings people in/);
  assert.match(r.fixes[0].why, /48 people searched "universal associates".*No other search brought 15 people or more/);
  assert.deepEqual(r.words.map((w) => w[3]), [true, true, false]);
  assert.equal(r.fixes[0].level, 'high');
  assert.match(r.fixes[0].fix, /Interior designer/);
  assert.deepEqual(r.tiles[1], ['0', 'new reviews in the last 3 months', 'bad']);
  const busy = buildReport({ info, reviews: null, media: null, posts: null, searches: [...searches, { word: 'interior designer near me', exact: true, people: 400 }] });
  assert.doesNotMatch(busy.headline, /Your name brings/);
});

test('"Continue here" opens the registration after a code, and answers the same for every number', async () => {
  Object.assign(process.env, { WHATSAPP_TOKEN: 't', WHATSAPP_PHONE_ID: '1' });
  try {
    const owner = who();
    await browser().reg('start', owner);
    const other = browser(), stranger = '9000000001', sent = world.sent.length;
    const known = await other.reg('find-code', { phone: owner.phone }), unknown = await other.reg('find-code', { phone: stranger });
    assert.deepEqual([known.status, known.body], [unknown.status, unknown.body]);
    assert.equal(world.sent.length, sent + 1, 'only the registered number gets a code');
    const code = world.sent.at(-1).code;
    const wrong = await other.reg('find-verify', { phone: owner.phone, code: code === '000000' ? '111111' : '000000' }), none = await other.reg('find-verify', { phone: stranger, code });
    assert.deepEqual([wrong.status, wrong.body], [none.status, none.body]);
    assert.equal((await other.reg('state')).body.registration, null);
    assert.equal((await other.reg('find-verify', { phone: owner.phone, code })).body.registration.phone, owner.phone.replace(/\D/g, ''));
    assert.equal((await other.reg('state')).body.registration.phone, owner.phone.replace(/\D/g, ''), 'this browser now carries on');
    const again = [await other.reg('find-code', { phone: owner.phone }), await other.reg('find-code', { phone: stranger })];
    assert.deepEqual([again[0].status, again[0].body], [again[1].status, again[1].body]);
    world.whatsappFails = true;
    const third = who();
    await browser().reg('start', third);
    assert.equal((await other.reg('find-code', { phone: third.phone })).status, 200, 'a failure at WhatsApp does not give the number away');
  } finally { delete process.env.WHATSAPP_TOKEN; delete process.env.WHATSAPP_PHONE_ID; }
});

test('register page: every part has its own name, so nothing lands on another screen', async () => {
  const html = await (await import('node:fs/promises')).readFile(new URL('../register/index.html', import.meta.url), 'utf8');
  const ids = [...html.matchAll(/ id="([^"]+)"/g)].map((m) => m[1]);
  assert.deepEqual(ids.filter((x, i) => ids.indexOf(x) !== i), []);
});

test('the Instagram and Facebook screen is out for now, and nobody gets stuck on it', async () => {
  const t = await teamUser(); await t.team('testers', { list: 'shop@gmail.com' });
  const b = await signedUp(); await agree(b);
  assert.equal((await b.reg('state')).body.socialStep, false);
  let r = (await b.reg('save', { step: 'google', data: {} })).body.registration;
  assert.equal(r.next, 'details', 'someone who stopped on that screen carries on with the shop details');
  // A page that was open since before the change can still save it.
  r = (await b.reg('save', { step: 'social', data: { instagram: 'testbakery' } })).body.registration;
  assert.equal(r.social.instagram, 'testbakery');
  assert.equal(r.next, 'details');
  // Once the screen is back, only people who haven't finished see it.
  const steps = ['agree', 'google', 'social', 'details'], done = ['agree', 'google', 'details'];
  assert.equal(openStep({ done }, steps), 'social');
  assert.equal(openStep({ done, completedAt: '2027-01-01T00:00:00Z' }, steps), undefined);
});

test('the page behind the line says every point that is saved as agreed, word for word', async () => {
  const page = await (await import('node:fs/promises')).readFile(new URL('../agree/index.html', import.meta.url), 'utf8');
  for (const words of [...CONSENTS.agreement.points, ...JOIN_POINTS, CONSENTS.autoReplies]) assert.ok(page.includes(words), words);
  const b = await signedUp(), { consents, joining } = (await b.reg('state')).body;
  for (const line of [consents.agreement.line, joining]) assert.match(line, /agree to the \[terms and conditions of Vyabix\]\(\/agree\/\)/);
  assert.match(joining, /WhatsApp messages from Vyabix/, 'WhatsApp wants this said with our name');
});

test('owners who accepted the 31 December wording carry on, and are still told about OpenAI before they record', () => {
  const before = { consents: [{ key: 'agreement', accepted: true, version: '2026-12-31' }] }, now = { consents: [{ key: 'agreement', accepted: true, version: CONSENTS.version }] };
  assert.deepEqual([agreed(before), agreedNow(before), agreed(now), agreedNow(now)], [true, false, true, true]);
  assert.equal(agreed({ consents: [{ key: 'agreement', accepted: true, version: '2026-12-24' }] }), false);
  for (const r of [before, now]) describing(DESCRIBE.version)(r);
  assert.deepEqual([before, now].map((r) => r.consents.length), [2, 1]);
  assert.deepEqual(['2026-12-28', CONSENTS.version, undefined].map((v) => mayShare({ consents: [joined(v)] })), [true, true, false]);
});

test('the Tamil page has every part of the English one, and both lines link to it', async () => {
  const { readFile } = await import('node:fs/promises');
  const [en, ta] = await Promise.all(['../agree/index.html', '../agree/ta/index.html'].map((f) => readFile(new URL(f, import.meta.url), 'utf8')));
  const shape = (page) => page.slice(page.indexOf('<h1>')).split('<h2>').map((part) => [part.split('<li>').length, part.split('<p').length, (part.match(/href="[^"]+"/g) || []).join()]);
  assert.deepEqual(shape(ta), shape(en));
  for (const fact of ['Botminds', 'OpenAI', 'STOP', '48', '30', '90', '2027']) assert.ok(ta.includes(fact), fact);
  const { consents, joining } = (await (await signedUp()).reg('state')).body;
  for (const line of [consents.agreement.line, joining]) assert.ok(line.includes('](/agree/ta/)'));
});
