import assert from 'node:assert/strict';
import { after, before, beforeEach, test } from 'node:test';
import { resetWorld, startBlobs, world } from './harness.mjs';

const { default: register } = await import('../netlify/functions/register.mjs');
const { default: team } = await import('../netlify/functions/register-team.mjs');
const { tellOurs } = await import('../netlify/functions/renew-email.mjs');
const { runCheck } = await import('../netlify/lib/check.mjs');
const { ourAccount } = await import('../netlify/lib/manager.mjs');
const { CONSENTS, ownerView } = await import('../netlify/lib/registration.mjs');
const { sign } = await import('../netlify/lib/security.mjs');
const { db } = await import('../netlify/lib/store.mjs');
const O = 'https://vyabix.ai', live = { deploy: { context: 'production' } };
let server, store, n = 0;
before(async () => { server = await startBlobs(); store = db(live); });
after(() => server.stop());
beforeEach(() => { resetWorld(); process.env.GOOGLE_TESTING = '1'; });

const key = `vyabix_team=${sign('team', {}, 60)}`;
const act = (action, data) => team(new Request(`${O}/api/register-team/${action}`, { method: 'POST', body: JSON.stringify(data), headers: { origin: O, cookie: key } }), live);
async function signInOurs(email = 'team@vyabix.test', withCookie = true) {
  world.email = email;
  const start = await team(new Request(`${O}/api/register-team/google`, { headers: { cookie: key } }), live);
  const state = new URL(start.headers.get('location')).searchParams.get('state');
  const res = await register(new Request(`${O}/api/register/google-callback?code=c&state=${encodeURIComponent(state)}`, { headers: withCookie ? { cookie: start.headers.get('set-cookie').split(';')[0] } : {} }), live);
  return res.headers.get('location');
}
async function owner() {
  const reg = await store.create({
    phone: `98765040${String(++n).padStart(2, '0')}`, gmail: 'shop@gmail.com', ownerName: 'Priya', businessName: 'Test Bakery', done: ['agree', 'google'],
    consents: [{ key: 'agreement', accepted: true, version: CONSENTS.version }],
    google: { location: 'locations/11', account: 'accounts/1', title: 'Test Bakery', connectedAt: new Date().toISOString(), expiresAt: new Date(Date.now() + 7 * 864e5).toISOString() },
  });
  await store.putToken(reg.id, 'google', { refreshToken: 'super-secret-refresh' });
  return reg;
}
const make = (reg) => register(new Request(`${O}/api/register/manager`, { method: 'POST', body: '{}', headers: { origin: O, cookie: `vyabix_reg=${sign('session', { id: reg.id }, 60)}` } }), live);

test('our own account signs in only from the browser that started it on the team page', async () => {
  assert.equal((await team(new Request(`${O}/api/register-team/google`), live)).status, 401);
  assert.match(await signInOurs(undefined, false), /google=session/);
  assert.equal(await ourAccount(store), null);
  assert.match(await signInOurs(), /google=ok/);
  assert.equal((await ourAccount(store)).email, 'team@vyabix.test');
});

test('one tap makes us manager, and then only our sign-in counts', async () => {
  await signInOurs();
  const reg = await owner();
  const res = await make(reg);
  assert.equal(res.status, 200, await res.clone().text());
  assert.equal((await res.json()).registration.google.managed, true);
  let saved = await store.get(reg.id);
  assert.deepEqual([saved.managed.account, saved.managed.admin, saved.consents.at(-1).key], ['accounts/2', 'locations/11/admins/9', 'manager']);

  await store.update(reg.id, (r) => { r.google.expiresAt = new Date(Date.now() - 1).toISOString(); });
  saved = await store.get(reg.id);
  assert.deepEqual([ownerView(saved, []).google.status, ownerView(saved, []).google.renew], ['connected', false]);
  world.calls.length = 0;
  assert.equal((await runCheck(store, saved)).problem, '');
  assert.ok(world.calls.some((c) => c.includes('/v4/accounts/2/locations/11/')), 'read through our own account');
  assert.match(await signInOurs('someone@else.test'), /google=other/, 'another account cannot take over');

  world.teamFails = world.refreshFails = true;
  assert.match((await runCheck(store, saved)).problem, /own Google sign-in/);
  assert.equal((await store.get(reg.id)).google.lost, undefined, 'the owner is not blamed');
  assert.equal((await ourAccount(store)).ended, true);
  assert.equal((await act('google-remove', { id: reg.id })).status, 400, 'we cannot leave while signed out');
  world.teamFails = world.refreshFails = false;
  await signInOurs();
  assert.equal((await act('google-remove', { id: reg.id })).status, 200);
  assert.deepEqual([world.manager, (await store.get(reg.id)).managed], ['', undefined]);
});

test('after a change of Google project, old sign-ins count as ended and a new one works', async () => {
  await signInOurs();
  const ours = await owner(), theirs = await owner();
  assert.equal((await make(ours)).status, 200);
  world.teamFails = world.refreshFails = true;

  world.refreshError = 'invalid_client';
  await assert.rejects(runCheck(store, await store.get(theirs.id)), 'a wrong secret is our mistake, not an ended sign-in');
  assert.equal((await store.get(theirs.id)).google.lost, undefined);
  await assert.rejects(runCheck(store, await store.get(ours.id)));
  assert.equal((await ourAccount(store)).ended, false);

  world.refreshError = 'unauthorized_client';
  assert.match((await runCheck(store, await store.get(theirs.id))).problem, /access has ended/);
  assert.equal((await store.get(theirs.id)).google.lost, true, 'the owner is asked to sign in again');
  assert.match((await runCheck(store, await store.get(ours.id))).problem, /own Google sign-in/);
  assert.equal((await ourAccount(store)).ended, true, 'the team page asks us to sign in again');

  world.teamFails = world.refreshFails = false;
  assert.match(await signInOurs(), /google=ok/);
  assert.equal((await runCheck(store, await store.get(ours.id))).problem, '');
});

test('a manager cannot add a manager, and the owner is told why', async () => {
  await signInOurs();
  world.managerFails = 403;
  const reg = await owner(), res = await make(reg);
  assert.equal(res.status, 400);
  assert.match((await res.json()).error, /owner/);
  assert.equal((await store.get(reg.id)).managed, undefined);
});

test('a slow invitation is waited for, and a second tap finds the first one', async () => {
  await signInOurs();
  world.inviteSlow = 1;
  assert.equal((await make(await owner())).status, 200, 'Google showed it on the second look');

  Object.assign(world, { manager: '', inviteSlow: 99, inviteAgain: 400 });
  const reg = await owner(), first = await make(reg), second = await make(reg);
  assert.deepEqual([first.status, second.status], [400, 400]);
  assert.match((await second.json()).error, /still working/, 'being invited already is not an error');
  world.inviteSlow = 0;
  assert.equal((await make(reg)).status, 200);
  assert.equal((await store.get(reg.id)).managerAsked, undefined);
});

test('accepting Google\'s email by hand is picked up by the next check, but only for someone who asked', async () => {
  await signInOurs();
  world.inviteSlow = 99;
  const reg = await owner(), quiet = await owner();
  await make(reg);
  world.manager = 'yes';
  for (const r of [reg, quiet]) await runCheck(store, await store.get(r.id));
  const saved = await store.get(reg.id);
  assert.deepEqual([saved.managed.location, saved.consents.at(-1).key], ['locations/11', 'manager']);
  assert.equal((await store.get(quiet.id)).managed, undefined);
});

test('the team is warned two days before our sign-in ends', async () => {
  await signInOurs();
  const mails = [], send = async (m) => mails.push(m);
  assert.equal(await tellOurs(store, send), false);
  assert.equal(await tellOurs(store, send, Date.now() + 5.5 * 864e5), true);
  assert.equal(await tellOurs(store, send, Date.now() + 8 * 864e5), true);
  assert.match(mails[0].subject, /renew/i);
  assert.match(mails[1].subject, /URGENT/);
});

test('a team sign-in that took too long goes back to the team page, not into the registration open in that browser', async () => {
  const reg = await owner(), late = sign('google-team', { n: 'x' }, -5);
  const res = await register(new Request(`${O}/api/register/google-callback?code=c&state=${encodeURIComponent(late)}`, { headers: { cookie: `vyabix_reg=${sign('session', { id: reg.id }, 60)}; vyabix_team_google=${late}` } }), live);
  assert.equal(res.headers.get('location'), '/register/team/?google=session');
  assert.deepEqual((await store.get(reg.id)).google, reg.google);
});
