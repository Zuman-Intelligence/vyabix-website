// The team's private list of registrations, at /register/team/.
import { runCheck } from '../lib/check.mjs';
import { SIGN_IN, googleReady, googleTesting, revoke, signInUrl, testUsersUrl } from '../lib/google.mjs';
import { InputError, agreed, autoReplies, email, forgetGoogle, googleStatus, isManaged, itemsOf, needsRenewal, openStep, outOf } from '../lib/registration.mjs';
import { delivery, waitingCodes } from '../lib/login.mjs';
import { quiet } from '../lib/quiet.mjs';
import { ourAccount, stopManaging } from '../lib/manager.mjs';
import { linkToken, needsYes, tellOwner } from '../lib/invites.mjs';
import { enroll, numbersOpen } from '../lib/enroll.mjs';
import { tellBotminds } from '../lib/botminds.mjs';
import { allStopped, allYes, setStopped } from '../lib/stop.mjs';
import { messageOwner, whatsappReady } from '../lib/whatsapp.mjs';
import { cookie, newId, readCookie, safeEqual, sign, verify } from '../lib/security.mjs';
import { knowGoogle } from '../lib/google-app.mjs';
import { db } from '../lib/store.mjs';

const SESSION = 'vyabix_team';

export const config = {
  path: '/api/register-team/:action',
  rateLimit: { windowLimit: 60, windowSize: 60, aggregateBy: ['ip', 'domain'] },
};

const json = (body, status = 200, headers = {}) => new Response(JSON.stringify(body), {
  status, headers: { 'content-type': 'application/json', 'cache-control': 'no-store', ...headers },
});

function row(r, testers, origin, stops, yes) {
  const stuck = quiet(r, testers, { yesAt: yes.get(r.phone), stopped: stops.has(r.phone) });
  const first = r.snapshots?.[0], last = r.snapshots?.at(-1);
  return {
    id: r.id, createdAt: r.createdAt, completedAt: r.completedAt || '',
    ownerName: r.ownerName, phone: r.phone, businessName: r.businessName, area: r.area, gmail: r.gmail,
    step: openStep(r) || 'finished',
    google: googleStatus(r, testers), googleEmail: r.google?.email || '', googleBusiness: r.google?.title || '', placeId: r.google?.placeId || '',
    googleVerified: r.google?.location ? r.google.verified ?? null : null, googleExpires: r.google?.expiresAt || '',
    instagram: r.meta?.page?.instagram?.username || r.social?.instagram || '', facebook: r.meta?.page?.name || r.social?.facebook || '',
    metaConnected: Boolean(r.meta?.page), language: r.details?.language || '', website: r.details?.website || '',
    items: itemsOf(r).map((i) => (i.price ? `${i.name} ₹${i.price}` : i.name)).join(', '),
    approver: r.team?.approver || '', ideaTime: r.team?.ideaTime || '', hasLogo: Boolean(r.logoAt),
    firstScore: first?.score ?? null, firstDay: first?.day || '', score: last?.score ?? null, scoreOutOf: last ? outOf(last) : null, firstOutOf: first ? outOf(first) : null, scoreDay: last?.day || '',
    numberProved: r.numberProved?.how || (yes.has(r.phone) ? 'yes' : ''),
    agreed: agreed(r), autoReplies: autoReplies(r),
    problems: last?.problems || [], stats: last?.stats || null,
    link: `${origin}/api/register/open?t=${linkToken(r.id)}`, readyAt: r.readyAt || '', told: r.told || '',
    renew: needsRenewal(r) && !r.closedAt && !stops.has(r.phone), closedAt: r.closedAt || '', googleKept: Boolean(r.google), managed: isManaged(r),
    quietAt: stuck?.where || '', quietSince: stuck?.since || 0,
    stopped: stops.get(r.phone)?.by || '', yesAt: yes.get(r.phone) || 0, needsYes: Boolean(r.greeted?.includes(r.phone)) && !yes.has(r.phone),
  };
}

const actions = {
  async 'GET list'({ store, url, context }) {
    const [us, regs, testers, waitlist, stops, yes] = await Promise.all([ourAccount(store), store.registrations(), store.testers(), store.waitlist(), allStopped(store), allYes(store)]);
    regs.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
    waitlist.sort((a, b) => b.at.localeCompare(a.at));
    const known = new Set(regs.map((r) => r.phone));
    const numbers = (await numbersOpen(store, regs)).map(({ id, at, phone, details: d }) => ({ id, at, phone, ownerName: d.ownerName, businessName: d.businessName, gmail: d.gmail }));
    return json({ numbers, testSite: context?.deploy?.context !== 'production', testing: googleTesting(), googleReady: googleReady(), testUsersUrl: testUsersUrl(), manager: us && { email: us.email, expiresAt: us.expiresAt, ended: us.ended, renew: us.renew }, testers, waitlist: waitlist.filter((w) => !known.has(w.phone)), registrations: regs.map((r) => row(r, testers, url.origin, stops, yes)) });
  },
  // Signs in Vyabix's own Google account, which becomes manager of the listings.
  async 'GET google'({ store, url }) {
    const state = sign('google-team', { n: newId() }, SIGN_IN), us = await ourAccount(store);
    const to = signInUrl({ redirectUri: `${url.origin}/api/register/google-callback`, state, email: us?.email, chooseAccount: !us });
    return new Response(null, { status: 302, headers: { location: to, 'cache-control': 'no-store', 'set-cookie': cookie('vyabix_team_google', state, SIGN_IN, '/api/register') } });
  },
  // The page asks again every few seconds, so a new code shows up by itself.
  async 'GET codes'({ store, context }) {
    return json({ here: delivery(context) === 'team', codes: await waitingCodes(store) });
  },
  async 'GET logo'({ store, url }) {
    const hit = await store.getLogo(url.searchParams.get('id'));
    if (!hit) return json({ error: 'No logo' }, 404);
    return new Response(hit.data, { headers: { 'content-type': hit.metadata.type, 'cache-control': 'private, no-store', 'x-content-type-options': 'nosniff' } });
  },
  async 'POST testers'({ store, body }) {
    const list = [...new Set(String(body.list || '').split(/[\s,;]+/).filter(Boolean).map(email))];
    if (list.length > 100) throw new InputError('Google allows 100 test users at most.');
    await store.setTesters(list);
    return json({ testers: list });
  },
  // One of us has spoken to them and the number is right, but the code never came.
  async 'POST number-ok'({ store, body, url, context }) {
    const u = await store.getUnproved(String(body.id));
    if (!u || u.kind !== 'join' || u.joinedAs) return json({ error: 'Not found' }, 404);
    if ((await store.byPhone(u.phone)).length) throw new InputError('This number is already registered.');
    const made = await enroll(store, { ...u, proved: 'team' }, url.origin, context);
    await store.putUnproved({ ...u, joinedAs: made.id });
    return json({ ok: true });
  },
  // The Gmail is in Google's list now, so the owner can come back and sign in.
  async 'POST ready'({ store, body, context }) {
    const reg = await store.get(String(body.id));
    if (!reg) return json({ error: 'Not found' }, 404);
    const testers = await store.testers();
    if (!testers.includes(reg.gmail)) {
      if (testers.length >= 100) throw new InputError('Google allows 100 test users at most.');
      await store.setTesters([...testers, reg.gmail]);
    }
    const sent = await tellOwner(store, reg, context);
    await store.update(reg.id, (r) => { r.readyAt = new Date().toISOString(); r.told = sent ? 'whatsapp' : ''; r.toldAt = sent ? r.readyAt : ''; });
    await tellBotminds(store, reg.id, context);
    return json({ sent, needsYes: await needsYes(store, reg) });
  },
  // They told one of us, for example by phone. A later STOP or START reply still counts.
  async 'POST stop'({ store, body, context }) {
    const reg = await store.get(String(body.id));
    if (!reg) return json({ error: 'Not found' }, 404);
    await setStopped(store, reg.phone, body.stopped === true, 'team');
    if (body.stopped !== true && reg.closedAt) await store.update(reg.id, (r) => { delete r.closedAt; });
    await tellBotminds(store, reg.id, context);
    return json({ ok: true });
  },
  // For people who leave. Google wants our access gone within 7 business days.
  async 'POST google-remove'({ store, body }) {
    const reg = await store.get(String(body.id));
    if (!reg) return json({ error: 'Not found' }, 404);
    await stopManaging(store, reg);
    const token = await store.getToken(reg.id, 'google');
    if (token) await revoke(token.refreshToken);
    await store.dropToken(reg.id, 'google');
    await store.update(reg.id, forgetGoogle);
    return json({ ok: true });
  },
  // Test sites only: one ordinary approved message to a registered owner, or to a phone of our own, to see whether anything from our number arrives. No button on the page.
  async 'POST test-message'({ store, body, context }) {
    if (context?.deploy?.context === 'production' || !whatsappReady()) return json({ error: 'Not available here' }, 404);
    const phone = /^\d{10}$/.test(body.phone || '') ? body.phone : (await store.get(String(body.id)))?.phone;
    if (!phone) return json({ error: 'Not found' }, 404);
    try {
      return json({ sent: await messageOwner(store, phone, 'vyabix_thank_you', []) });
    } catch (e) { return json({ sent: false, problem: e.message }); }
  },
  // Test sites only: the same number and Gmail can then join again from the beginning. Google's own list is not touched.
  async 'POST start-over'({ store, body, context }) {
    if (context?.deploy?.context === 'production') return json({ error: 'Not available here' }, 404);
    const reg = await store.get(String(body.id));
    if (!reg) return json({ error: 'Not found' }, 404);
    await tellBotminds(store, reg.id, context, { leaving: true });
    const moved = await store.setAside(reg);
    await store.setTesters((await store.testers()).filter((t) => t !== reg.gmail));
    return json({ ok: true, moved: moved.map((key) => key.split('/')[0]) });
  },
  // Someone sent the message by hand from their own WhatsApp.
  async 'POST told'({ store, body, context }) {
    const saved = await store.update(String(body.id), (r) => { r.told = 'by hand'; r.toldAt = new Date().toISOString(); });
    await tellBotminds(store, saved?.id, context);
    return saved ? json({ ok: true }) : json({ error: 'Not found' }, 404);
  },
  async 'POST check'({ store, body }) {
    const reg = await store.get(String(body.id));
    if (!reg) return json({ error: 'Not found' }, 404);
    const { reg: saved, problem } = await runCheck(store, reg);
    return json({ score: saved.snapshots?.at(-1)?.score ?? null, problem: problem || '' });
  },
};

export default async function handler(req, context) {
  const url = new URL(req.url);
  const action = url.pathname.split('/').filter(Boolean).pop();
  try {
    if (req.method === 'POST' && req.headers.get('origin') !== url.origin) return json({ error: 'Not allowed' }, 403);
    const body = req.method === 'POST' ? await req.json().catch(() => ({})) : null;
    if (req.method === 'POST' && action === 'login') {
      const key = process.env.TEAM_KEY || '';
      if (key.length < 12) return json({ error: 'TEAM_KEY is not set in Netlify, or is shorter than 12 characters.' }, 503);
      if (!safeEqual(key, body.key || '')) return json({ error: 'That key is not right.' }, 401);
      return json({ ok: true }, 200, { 'set-cookie': cookie(SESSION, sign('team', {}, 43200), 43200, '/api/register-team') });
    }
    if (!verify('team', readCookie(req, SESSION))) return json({ error: 'Please sign in.' }, 401);
    const run = Object.hasOwn(actions, `${req.method} ${action}`) && actions[`${req.method} ${action}`];
    const store = db(context);
    if (run) await knowGoogle(store);
    return run ? await run({ store, url, body, context }) : json({ error: 'Not found' }, 404);
  } catch (e) {
    if (e instanceof InputError) return json({ error: e.message }, 400);
    console.error('register-team', action, e);
    return json({ error: 'Something went wrong. Please try again.' }, 500);
  }
}
