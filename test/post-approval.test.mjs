import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';
import { after, afterEach, before, beforeEach, mock, test } from 'node:test';
import { startBlobs } from './harness.mjs';

const { default: out } = await import('../netlify/functions/whatsapp-out.mjs');
const { default: whatsappIn } = await import('../netlify/functions/whatsapp-in.mjs');
const { default: googleOut } = await import('../netlify/functions/google-out.mjs');
const { fileOf, yesForPost, yesStore } = await import('../netlify/lib/owner-yes.mjs');
const { setStopped } = await import('../netlify/lib/stop.mjs');
const { db } = await import('../netlify/lib/store.mjs');

// The whole way, with the real functions: the draft goes out on WhatsApp, Meta brings the owner's tap, Botminds asks for the post.
const SITE = { deploy: { context: 'branch-deploy' } }, KEY = 'k'.repeat(48), META = 'meta-secret';
const CAPTION = 'Glass partitions for a bright office.\n\nVisit us in Tiruppur.';
const link = (id, until = 1900000000, kind = 'photo') => `https://test.example/vyabix-media/${kind}/${id}/${until}/${'a'.repeat(64)}`;
let server, store, posts, google, real, n = 0, phone, place;
before(async () => { server = await startBlobs(); store = db(SITE); await store.putToken('team', 'google', { refreshToken: 'team-refresh' }); });
after(() => server.stop());
beforeEach(async () => {
  n++; phone = `98765${String(10000 + n)}`; place = `ChIJ-approval-${n}`; posts = []; google = 200; real = globalThis.fetch;
  Object.assign(process.env, { VYABIX_SEND_KEY: KEY, META_APP_SECRET: META, WHATSAPP_TOKEN: 'wt', WHATSAPP_PHONE_ID: '99', WHATSAPP_ALLOWED_NUMBERS: 'all', GOOGLE_ALLOWED_PLACES: 'all', BOTMINDS_KEY: 'b' });
  mock.method(console, 'error', () => {});
  let sent = 0;
  mock.method(globalThis, 'fetch', async (url, init = {}) => {
    const u = String(url?.url ?? url);
    if (/localhost|127\.0\.0\.1/.test(u)) return real(url, init);
    if (u.includes('graph.facebook.com')) return Response.json({ messages: [{ id: `wamid.${n}.${++sent}` }] });
    if (u.includes('botminds')) return Response.json({});
    if (u.includes('oauth2')) return Response.json({ access_token: 't', expires_in: 3600 });
    if (u.includes('/v1/accounts?')) return Response.json({ accounts: [{ name: 'accounts/1' }] });
    if (u.includes('/locations?')) return Response.json({ locations: [{ name: 'locations/2', metadata: { placeId: /place_id="([^"]+)"/.exec(new URL(u).searchParams.get('filter'))[1] } }] });
    if (init.method === 'POST') { if (google !== 200) return Response.json({ error: {} }, { status: google }); posts.push(JSON.parse(init.body)); return Response.json({ name: `accounts/1/locations/2/localPosts/${posts.length}`, state: 'LIVE' }); }
    return Response.json({ state: 'LIVE' });
  });
});
afterEach(() => { mock.restoreAll(); for (const k of ['VYABIX_SEND_KEY', 'META_APP_SECRET', 'WHATSAPP_TOKEN', 'WHATSAPP_PHONE_ID', 'WHATSAPP_ALLOWED_NUMBERS', 'GOOGLE_ALLOWED_PLACES', 'BOTMINDS_KEY']) delete process.env[k]; });

const signed = async (fn, path, body) => {
  const raw = JSON.stringify(body), at = String(Math.floor(Date.now() / 1000));
  return (await fn(new Request(`https://test.example${path}`, { method: 'POST', body: raw, headers: { 'x-vyabix-time': at, 'x-vyabix-signature': createHmac('sha256', KEY).update(`${at}.${raw}`).digest('hex') } }), SITE)).json();
};
const join = (more = {}) => store.create({ phone, businessName: 'Shop', ownerName: 'Owner', google: { placeId: place, location: 'locations/2' }, ...more });
const buttons = { buttons: ['Approve', 'Change', 'Skip'].map((title, i) => ({ type: 'reply', reply: { id: `a:${i}`, title } })) };
const draft = (caption, photo, to) => ({ to, type: 'interactive', interactive: { type: 'button', header: { type: 'image', image: { link: link(photo) } }, body: { text: `You were busy today, so I made this.\n\n${caption}\n\nShall I put it on Google?` }, action: buttons } });
const show = (o = {}) => signed(out, '/whatsapp-out', { message_id: `APR-${n}-${Math.random()}`, message: o.message || draft(o.caption ?? CAPTION, o.photo ?? '12345', o.to ?? `91${phone}`), ...(o.post === null ? {} : { post: o.post || { place_id: place, text: o.says ?? CAPTION } }) });
let clock = Math.floor(Date.now() / 1000) - 100;
const tap = async (title, id, from = `91${phone}`, at = ++clock) => {
  const raw = JSON.stringify({ entry: [{ changes: [{ field: 'messages', value: { metadata: { phone_number_id: '99' }, messages: [{ id: `in.${Math.random()}`, from, timestamp: String(at), type: 'interactive', context: { id }, interactive: { button_reply: { title } } }] } }] }] });
  assert.equal((await whatsappIn(new Request('https://test.example/whatsapp-in', { method: 'POST', body: raw, headers: { 'x-hub-signature-256': 'sha256=' + createHmac('sha256', META).update(raw).digest('hex') } }))).status, 200);
};
// The link for Google is made later, so its end time differs from the one the owner saw.
const ask = (o = {}) => signed(googleOut, '/google-out', { job_id: o.job || `job-${n}`, place_id: o.place || place, kind: 'post', text: o.text ?? CAPTION, media: 'media' in o ? o.media : link('12345', 1900009999) });
const approved = async () => { const s = await show(); await tap('Approve', s.id); return s; };

test('the owner approves, and exactly that picture and caption go up, once', async () => {
  await join(); const s = await show(); assert.equal(s.post_kept, true);
  assert.equal((await ask()).why, 'not_approved', 'shown, but no tap yet');
  await tap('Approve', s.id);
  assert.equal((await ask()).ok, true);
  assert.equal((await ask()).ok, true, 'the same job only tells how the post is doing');
  assert.equal((await ask({ job: `other-${n}` })).why, 'already_posted');
  assert.equal(posts.length, 1); assert.equal(posts[0].summary, CAPTION);
});
test('anything the owner did not see is refused', async () => {
  await join(); await approved();
  for (const o of [{ text: 'Other words.' }, { text: 'Visit us in Tiruppur.' }, { text: CAPTION + '!' }, { media: link('99999') }, { media: '' }, { media: 'https://lh3.googleusercontent.com/x' }]) assert.equal((await ask(o)).why, 'not_approved', JSON.stringify(o));
  assert.equal((await ask({ place: 'ChIJ-another-shop' })).why, 'no_owner');
  assert.equal(posts.length, 0);
});
test('a tap from another phone, Change, Skip or a taken back yes is no yes', async () => {
  await join(); let s = await show();
  await tap('Approve', s.id, '919999999999'); assert.equal((await ask()).why, 'not_approved');
  for (const no of ['Change', 'Skip']) { await tap('Approve', s.id); await tap(no, s.id); assert.equal((await ask()).why, 'not_approved', no); }
  await tap('Approve', s.id); s = await show(); await tap('Change', s.id);
  assert.equal((await ask()).why, 'not_approved', 'Change under the reminder counts too');
  assert.equal(posts.length, 0);
});
test('an old tap that Meta delivers again changes nothing', async () => {
  await join(); const s = await show(), at = ++clock;
  await tap('Approve', s.id, undefined, at); await tap('Change', s.id); await tap('Approve', s.id, undefined, at);
  assert.equal((await ask()).why, 'not_approved', 'the old Approve does not come back over the Change');
  const t = await show(), old = clock - 25 * 3600;
  await tap('Approve', t.id, undefined, old);
  assert.equal((await ask()).why, 'not_approved', 'nor does an old yes under another message');
  assert.equal(posts.length, 0);
});
test('a yes that arrives late has only the hours it has left', async () => {
  await join(); const s = await show();
  await tap('Approve', s.id, undefined, clock - 25 * 3600);
  assert.equal((await ask()).why, 'approval_expired');
});
test('a message to someone who is not this shop\'s owner brings no yes', async () => {
  await join(); const s = await show({ to: '919999999999' }); await tap('Approve', s.id, '919999999999');
  assert.equal((await ask()).why, 'not_approved');
});
test('nothing goes up after STOP or once the sign-up is closed', async () => {
  const reg = await join(); await approved();
  await setStopped(store, phone, true, 'owner'); assert.equal((await ask()).why, 'no_owner');
  await setStopped(store, phone, false, 'owner', Date.now() + 1);
  await store.update(reg.id, (r) => { r.closedAt = 'x'; }); assert.equal((await ask()).why, 'no_owner');
  assert.equal(posts.length, 0);
});
test('a yes lasts 24 hours', async () => {
  await join(); await approved();
  const job = { id: 'late', place, kind: 'post', text: CAPTION, media: link('12345') }, check = (hours) => yesForPost(yesStore(), job, [`91${phone}`], () => Date.now() + hours * 36e5).check();
  assert.equal(await check(23.9), ''); assert.equal(await check(24.1), 'approval_expired');
});
test('when Google says no, the yes is still there for another try', async () => {
  await join(); await approved(); google = 400;
  assert.equal((await ask()).why, 'google_refused');
  google = 200; assert.equal((await ask({ job: `again-${n}` })).ok, true); assert.equal(posts.length, 1);
});
test('the same post again needs a new message and a new tap', async () => {
  await join(); await approved(); assert.equal((await ask()).ok, true);
  await approved(); assert.equal((await ask({ job: `second-${n}` })).ok, true); assert.equal(posts.length, 2);
});
test('two jobs at the same moment give one post', async () => {
  await join(); await approved();
  const got = await Promise.all([ask({ job: `a-${n}` }), ask({ job: `b-${n}` })]);
  assert.equal(got.filter((r) => r.ok).length, 1); assert.equal(posts.length, 1);
});
test('a caption that was cut short, or not named, is not kept', async () => {
  await join();
  assert.equal((await show({ caption: CAPTION.slice(0, -5) })).post_kept, false);
  const s = await show({ post: null }); assert.equal('post_kept' in s, false);
  await tap('Approve', s.id); assert.equal((await ask()).why, 'not_approved');
});
test('the approved template and a video count too; a message without Approve does not', async () => {
  await join();
  const template = (name) => ({ to: `91${phone}`, type: 'template', template: { name, components: [{ type: 'header', parameters: [{ type: 'image', image: { link: link('12345') } }] }, { type: 'body', parameters: [{ text: 'Shop' }, { text: CAPTION.replace(/\s+/g, ' ') }] }] } });
  assert.equal((await show({ message: template('vyabix_daily_idea') })).post_kept, false);
  const s = await show({ message: template('vyabix_post_approval') }); assert.equal(s.post_kept, true);
  await tap('Approve', s.id); assert.equal((await ask()).ok, true);
  const plain = draft(CAPTION, '12345', `91${phone}`); plain.interactive.action = { buttons: [{ reply: { title: 'Send photo' } }] };
  assert.equal((await show({ message: plain })).post_kept, false);
  const film = draft(CAPTION, '777', `91${phone}`); film.interactive.header = { type: 'video', video: { link: link('77777', 1900000000, 'video') } };
  const v = await show({ message: film }); await tap('Approve', v.id);
  const job = { id: 'v', place, text: CAPTION, media: link('77777', 1900000001, 'video') };
  assert.equal(await yesForPost(yesStore(), { ...job, kind: 'video' }, [`91${phone}`]).check(), '');
  assert.equal(await yesForPost(yesStore(), { ...job, kind: 'post' }, [`91${phone}`]).check(), 'not_approved');
});
test('the same file is known by its number, not by its link', () => {
  assert.equal(fileOf(link('12345', 1900000000)), fileOf(link('12345', 1900000001).replace('test.example', 'other.example')));
  assert.notEqual(fileOf(link('12345')), fileOf(link('12345', 1900000000, 'video')));
  assert.equal(fileOf(''), '');
});
