// Everything behind vyabix.ai/register. See docs/register.md.
import { SIGN_IN, exchangeCode, googleReady, googleTesting, listBusinesses, signInUrl } from '../lib/google.mjs';
import { exchangeMetaCode, metaReady, metaSignInUrl } from '../lib/meta.mjs';
import { becomeManager, ourAccount, saveOurAccount } from '../lib/manager.mjs';
import { record, recordAbout, tellBotminds, tellWaiting } from '../lib/botminds.mjs';
import { describeReady, hear, listOf } from '../lib/describe.mjs';
import { runCheck } from '../lib/check.mjs';
import { CONSENTS, InputError, aboutShop, agreed, basics, connectExpiry, describing, finishStep, googleStatus, managerConsent, note, ownerView, phone, saves, waiting, DESCRIBE, JOINING, JOIN_VERSION, MANAGER, SOCIAL_STEP, WAITING } from '../lib/registration.mjs';
import { checkCode, delivery, requestCode } from '../lib/login.mjs';
import { NUMBER, askForCode, enroll, sendCodeTo, unproved } from '../lib/enroll.mjs';
import { knowGoogle, learnGoogle } from '../lib/google-app.mjs';
import { greet, needsYes, tellTeam } from '../lib/invites.mjs';
import { cookie, newId, readCookie, safeEqual, sign, verify } from '../lib/security.mjs';
import { db } from '../lib/store.mjs';

const SESSION = 'vyabix_reg', LINK = 'vyabix_link';
const MONTH = 30 * 86400, WEEK = 7 * 86400;

export const config = {
  path: '/api/register/:action',
  rateLimit: { windowLimit: 100, windowSize: 60, aggregateBy: ['ip', 'domain'] },
};

const json = (body, status = 200, headers = {}) => new Response(JSON.stringify(body), {
  status, headers: { 'content-type': 'application/json', 'cache-control': 'no-store', ...headers },
});
const goTo = (url, headers = {}) => new Response(null, { status: 302, headers: { location: url, 'cache-control': 'no-store', 'referrer-policy': 'no-referrer', ...headers } });
const session = (id) => cookie(SESSION, sign('session', { id }, MONTH), MONTH);

// A personal link can be forwarded, so it only names the registration. A WhatsApp code then opens it.
const linked = async (req, store) => {
  const id = verify('opened', readCookie(req, LINK))?.id;
  return id ? store.get(id) : null;
};

const invited = (code) => {
  const codes = (process.env.INVITE_CODES || '').split(',').map((c) => c.trim()).filter(Boolean);
  return Boolean(code) && codes.some((c) => safeEqual(c, code));
};

/** One registration per WhatsApp number: the owner of a number that is already there logs in instead. */
async function refuseTaken(store, phone, ownId) {
  if ((await store.registrations()).some((r) => r.phone === phone && r.id !== ownId)) throw new RegisteredError();
}
class RegisteredError extends Error {}

/** What the owner's page gets. `needsYes`: we asked for a Yes on WhatsApp and it hasn't come. */
const shown = async (store, reg) => ({ ...ownerView(reg, await store.testers()), needsYes: await needsYes(store, reg) });

/** Joins someone: the team is told which Gmail to add, and the WhatsApp chat starts. Nobody gets further before the team lets them in. */
async function join(store, form, url, context) {
  const made = await enroll(store, form, url.origin, context);
  return json({ registration: await shown(store, made) }, 200, { 'set-cookie': session(made.id) });
}

/** A new number first needs the code we send there. */
async function proveNumber({ store, req, context }, entry) {
  const { kept, problem } = await askForCode(store, await unproved(req, store), entry, context);
  return json({ number: numberView(kept, context), problem }, 200, { 'set-cookie': cookie(NUMBER, sign('number', { id: kept.id }, WEEK), WEEK) });
}
const numberView = (u, context) => ({ kind: u.kind, phone: u.phone, ready: Boolean(u.ready), proved: Boolean(u.proved), form: u.details || null, delivery: delivery(context) });

/** What the questions are sent with: the number this browser has proved. Where codes are off, the number in the form counts. */
async function provedNumber({ store, req, context }, typed) {
  const open = await unproved(req, store);
  if (open?.kind === 'join' && open.ready) return open;
  if (delivery(context) === 'off') return { phone: phone(typed) };
  throw new InputError('Please reload this page and start with your WhatsApp number.');
}

/** Without an invite, at most 50 people a day join by themselves, because each one gets a WhatsApp message. */
async function roomToday(store) {
  const since = new Date(Date.now() - 864e5).toISOString();
  const open = (await store.unprovedAll()).filter((u) => u.kind === 'join' && !u.invite && u.at > since).length;
  return open + (await store.registrations()).filter((r) => !r.invite && r.createdAt > since).length < 50;
}

const WRONG_CODE = 'That code isn\'t right, or it has expired. Please check it or ask for a new one.';
/** After the right code: this browser holds the registration from now on. */
async function opened(store, reg, context) {
  await record(store, reg.id, context, 'number_verified');
  const saved = await store.update(reg.id, (r) => { r.activeAt = new Date().toISOString(); r.numberProved ||= { how: 'code', at: r.activeAt }; });
  return json({ registration: await shown(store, saved) }, 200, { 'set-cookie': session(reg.id) });
}

const gets = {
  async state({ url, store, reg, req, context }) {
    const link = await linked(req, store), us = await ourAccount(store), open = await unproved(req, store);
    return json({
      invited: invited(url.searchParams.get('invite')) || invited(reg?.invite) || invited(open?.invite),
      number: open ? numberView(open, context) : null,
      consents: CONSENTS, joining: JOINING, waitingWords: WAITING, words: JOIN_VERSION, waitingList: googleTesting(),
      manager: us && !us.ended ? MANAGER.text : '',
      googleReady: googleReady(), metaReady: metaReady(), socialStep: SOCIAL_STEP, delivery: delivery(context),
      describe: describeReady() ? DESCRIBE : null,
      link: link && link.id !== reg?.id ? { ending: link.phone.slice(-4), delivery: delivery(context) } : null,
      registration: reg ? await shown(store, reg) : null,
    });
  },

  // Personal link from WhatsApp or the team page: opens the same registration on any phone, after a code.
  async open({ url, store, reg, context }) {
    const token = url.searchParams.get('t');
    const signedIn = verify('connect', token)?.id, id = signedIn || verify('link', token)?.id;
    if (!id || !(await store.get(id))) return goTo('/register/?problem=link');
    if (!signedIn) await record(store, id, context, 'link_opened');
    if (!signedIn && reg?.id !== id) return goTo('/register/?at=code', { 'set-cookie': cookie(LINK, sign('opened', { id }, 3600), 3600) });
    // The dashboard sends owners who are logged in here to connect an app.
    const at = ['google', 'social', 'about'].find((s) => s === url.searchParams.get('at')) || 'mine';
    return goTo(`/register/?at=${at}`, { 'set-cookie': session(id) });
  },

  async 'google-start'({ url, reg, store, context }) {
    if (!reg) return goTo('/register/');
    if (!agreed(reg)) return goTo('/register/?at=mine');
    if (!googleReady() || googleStatus(reg, await store.testers()) === 'waiting') return goTo('/register/?at=google');
    await record(store, reg.id, context, 'link_opened', { how: 'screen: Google sign-in page' });
    return goTo(signInUrl({
      redirectUri: `${url.origin}/api/register/google-callback`,
      state: sign('google', { id: reg.id, n: newId() }, SIGN_IN),
      email: reg.gmail, chooseAccount: url.searchParams.has('choose'),
    }));
  },

  async 'google-callback'({ url, reg, store, req, context }) {
    // A late one goes back to the team page too, never into the registration this browser has open.
    if (verify('google-team', url.searchParams.get('state'), true)) return ourSignIn({ url, store, req, context });
    const WHY = { session: 'session_ended', denied: 'cancelled', scope: 'permission_left_off', google: 'google_error' };
    const back = async (problem) => {
      const step = problem === 'nobusiness' ? 'no_listing' : problem === 'denied' ? 'google_signin_cancelled' : problem ? 'google_signin_failed' : 'google_signed_in';
      await record(store, reg?.id, context, step, {}, WHY[problem]);
      return goTo(`/register/?at=google${problem ? `&problem=${problem}` : ''}`);
    };
    if (!reg || verify('google', url.searchParams.get('state'))?.id !== reg.id) return back('session');
    if (url.searchParams.get('error')) return back('denied');
    try {
      const got = await exchangeCode(url.searchParams.get('code'), `${url.origin}/api/register/google-callback`);
      if (!got.scope.includes('business.manage') || !got.refreshToken) return back('scope');
      await learnGoogle(store, got.endsIn, context);
      const businesses = await listBusinesses(got.accessToken);
      await store.putToken(reg.id, 'google', { refreshToken: got.refreshToken });
      await store.update(reg.id, (r) => {
        r.activeAt = new Date().toISOString();
        // Signing in again after the 7 days keeps the business that was picked before.
        const before = businesses.find((b) => b.location === r.google?.location);
        const pick = before || (businesses.length === 1 ? businesses[0] : null);
        r.google = { email: got.email, sub: got.sub, connectedAt: new Date().toISOString(), expiresAt: connectExpiry(got.endsIn), ...(pick || { businesses }) };
        if (pick) finishStep(r, 'google');
      });
      return back(businesses.length ? '' : 'nobusiness');
    } catch (e) {
      console.error('google-callback', e.status || '', e.reason || '', e.message);
      return back('google');
    }
  },

  async 'meta-start'({ url, reg }) {
    if (!reg || !metaReady()) return goTo('/register/?at=social');
    return goTo(metaSignInUrl({ redirectUri: `${url.origin}/api/register/meta-callback`, state: sign('meta', { id: reg.id, n: newId() }, SIGN_IN) }));
  },

  async 'meta-callback'({ url, reg, store, context }) {
    const back = async (problem) => {
      const why = { session: 'session_ended', denied: 'cancelled', nopage: 'no_page', meta: 'facebook_error' }[problem];
      await record(store, reg?.id, context, problem ? 'facebook_failed' : 'facebook_connected', {}, why);
      return goTo(`/register/?at=social${problem ? `&problem=${problem}` : ''}`);
    };
    if (!reg || verify('meta', url.searchParams.get('state'))?.id !== reg.id) return back('session');
    if (!url.searchParams.get('code')) return back('denied');
    try {
      const pages = await exchangeMetaCode(url.searchParams.get('code'), `${url.origin}/api/register/meta-callback`);
      if (!pages.length) return back('nopage');
      await store.putToken(reg.id, 'meta', { pages: pages.map((p) => ({ id: p.id, token: p.token })) });
      const shown = pages.map(({ token, ...p }) => p);
      await store.update(reg.id, (r) => { r.activeAt = new Date().toISOString(); r.meta = { connectedAt: new Date().toISOString(), pages: shown, page: shown.length === 1 ? shown[0] : null }; });
      return back('');
    } catch (e) {
      console.error('meta-callback', e.message);
      return back('meta');
    }
  },
};

// Vyabix's own account comes back through the same address, because Google only knows this one.
// Only the browser that started it from the team page has the cookie.
async function ourSignIn({ url, store, req, context }) {
  const back = (result) => goTo(`/register/team/?google=${encodeURIComponent(result)}`);
  const n = verify('google-team', url.searchParams.get('state'))?.n;
  if (!n || verify('google-team', readCookie(req, 'vyabix_team_google'))?.n !== n) return back('session');
  if (url.searchParams.get('error')) return back('denied');
  try {
    const got = await exchangeCode(url.searchParams.get('code'), `${url.origin}/api/register/google-callback`);
    if (!got.scope.includes('business.manage') || !got.refreshToken) return back('scope');
    await learnGoogle(store, got.endsIn, context);
    await saveOurAccount(store, { ...got, expiresAt: connectExpiry(got.endsIn) });
    return back('ok');
  } catch (e) {
    if (e instanceof InputError) return back('other');
    console.error('google-team', e.status || '', e.reason || '', e.message);
    return back('google');
  }
}

const LOGO_TYPES = { 'image/png': [0x89, 0x50, 0x4e, 0x47], 'image/jpeg': [0xff, 0xd8, 0xff] };

// The names our team and Botminds see. "seen" says which screen an owner has open, so whoever helps them knows where they are.
const SCREENS = { hold: 'waiting list', agree: 'what you get', google: 'connect Google', social: 'Instagram and Facebook', about: 'what the business does', details: 'shop details', team: 'approvals and idea time', study: 'score' };

const posts = {
  /** Once for each screen. Only that it was opened: never what is typed there. */
  async seen({ body, reg, store }) {
    const how = Object.hasOwn(SCREENS, body.screen) && `screen: ${SCREENS[body.screen]}`;
    if (how && !(reg.noted || []).some((n) => n.details?.how === how)) await store.update(reg.id, (r) => note(r, 'link_opened', { how }));
    return json({ ok: true });
  },

  // The first thing we ask. The other questions come after the right code.
  async 'number-start'({ body, reg, store, req, context }) {
    const to = phone(body.phone), open = await unproved(req, store);
    await refuseTaken(store, to);
    if (open?.kind === 'join' && open.ready && open.phone === to) return json({ number: numberView(open, context), problem: '' });
    // A browser that finished one registration can start another without the invite link.
    const invite = [body.invite, reg?.invite, open?.invite].find(invited), full = !invite && !(await roomToday(store));
    return proveNumber({ store, req, context }, {
      kind: 'join', phone: to, words: body.words, ...(invite && { invite: String(invite) }),
      // Nothing is sent when codes are off, or after the most people we message in a day. Those only leave their details.
      ...((full || delivery(context) === 'off') && { ready: true, proved: '', full }),
    });
  },

  async start({ body, reg, store, req, url, context }) {
    const invite = [body.invite, reg?.invite, (await unproved(req, store))?.invite].find(invited);
    if (!invite) throw new InputError('This link needs a valid invite. Please ask us for a new one.');
    const open = await provedNumber({ store, req, context }, body.phone);
    const details = basics({ ...body, phone: open.phone });
    aboutShop(body);
    await refuseTaken(store, details.phone);
    const answer = await join(store, { ...open, details: { ...details, invite: String(invite) }, words: open.words ?? body.words }, url, context);
    if (open.id) await store.dropUnproved(open.id);
    return answer;
  },

  async 'link-code'({ store, req, context }) {
    const how = delivery(context), reg = await linked(req, store);
    if (!reg) throw new InputError('Please open your personal link again.');
    if (how === 'off') throw new InputError('We can\'t send codes right now. Please message us on WhatsApp.');
    try {
      await requestCode(store, reg.phone, how);
    } catch (e) {
      if (e instanceof InputError) throw e;
      console.error('link code', e.message);
      await record(store, reg.id, context, 'code_failed', { how: 'whatsapp' }, 'not_sent');
      throw new InputError('We couldn\'t send your code just now. Please try again in a minute.');
    }
    await record(store, reg.id, context, 'code_sent', { how });
    return json({ ok: true });
  },

  // "Already joined? Continue here": the way back without the personal link. The answer is the same for every number.
  async 'find-code'({ body, store, context }) {
    const how = delivery(context), to = phone(body.phone);
    if (how === 'off') throw new InputError('We can\'t send codes right now. Please message us on WhatsApp.');
    await requestCode(store, to, how, context || {});
    await recordAbout(store, to, context, 'code_sent', { how });
    return json({ ok: true });
  },

  async 'find-verify'({ body, store, context }) {
    const from = phone(body.phone);
    if (!/^\d{6}$/.test(body.code || '') || !(await checkCode(store, from, body.code))) {
      await recordAbout(store, from, context, 'code_failed', {}, 'wrong_code');
      throw new InputError(WRONG_CODE);
    }
    const all = (await store.byPhone(from)).sort((a, b) => b.createdAt.localeCompare(a.createdAt));
    const reg = all.find((r) => !r.completedAt) || all[0];
    if (!reg) throw new InputError(WRONG_CODE);
    return opened(store, reg, context);
  },

  async 'link-verify'({ body, store, req, context }) {
    const reg = await linked(req, store);
    if (!reg) throw new InputError('Please open your personal link again.');
    if (!/^\d{6}$/.test(body.code || '') || !(await checkCode(store, reg.phone, body.code))) {
      await record(store, reg.id, context, 'code_failed', {}, 'wrong_code');
      throw new InputError(WRONG_CODE);
    }
    return opened(store, reg, context);
  },

  async 'number-code'({ store, req, context }) {
    const open = await unproved(req, store);
    if (!open || open.ready) throw new InputError('Please type your number again.');
    const problem = await sendCodeTo(store, open, context, true);
    if (problem) throw new InputError(problem);
    return json({ ok: true });
  },

  async 'number-verify'({ body, reg, store, req, url, context }) {
    const open = await unproved(req, store);
    if (!open) throw new InputError('Please type your number again.');
    if (open.kind === 'change' && open.regId !== reg?.id) throw new InputError('Please open your registration link again.');
    await refuseTaken(store, open.phone, open.regId);
    if (!open.ready && (!/^\d{6}$/.test(body.code || '') || !(await checkCode(store, open.phone, body.code)))) throw new InputError(WRONG_CODE);
    if (open.kind === 'change') {
      const answer = await saveBasics({ reg, store, url, context }, open.details, true);
      await store.dropUnproved(open.id);
      return answer;
    }
    const kept = { ...open, ready: true, proved: open.proved ?? 'code' };
    await store.putUnproved(kept);
    return json({ number: numberView(kept, context) });
  },

  // Without an invite. With the Gmail, it is a registration that waits for our team. Pages opened before we asked for it, and more than our limit a day, are only noted.
  async waitlist({ body, store, req, url, context }) {
    aboutShop(body);
    const open = body.gmail !== undefined && await provedNumber({ store, req, context }, body.phone), number = open ? open.phone : body.phone;
    const entry = { ...waiting({ ...body, phone: number }), at: new Date().toISOString(), ...(!open?.proved && { unproved: true }) };
    const details = open && basics({ ownerName: body.name, phone: number, businessName: body.business, category: body.category, area: body.area, gmail: body.gmail });
    await refuseTaken(store, entry.phone);
    const words = open?.words ?? body.words;
    if (details && !open.full && words === JOIN_VERSION && (open.id || await roomToday(store))) {
      const answer = await join(store, { ...open, details, words }, url, context);
      if (open.id) await store.dropUnproved(open.id);
      return answer;
    }
    await store.addWaitlist(entry);
    await tellWaiting(store, entry, context);
    if (open?.id) await store.dropUnproved(open.id);
    return json({ ok: true });
  },

  async save({ body, reg, store, req, url, context }) {
    const check = Object.hasOwn(saves, body.step) && saves[body.step];
    if (!check) throw new InputError('Unknown step.');
    if (body.step === 'basics') {
      aboutShop(body.data || {});
      const details = basics(body.data || {});
      await refuseTaken(store, details.phone, reg.id);
      // A new number is saved only after its code.
      if (details.phone !== reg.phone && delivery(context) !== 'off') return proveNumber({ store, req, context }, { kind: 'change', regId: reg.id, phone: details.phone, details });
      const open = await unproved(req, store);
      if (open?.regId === reg.id) await store.dropUnproved(open.id);
      return saveBasics({ reg, store, url, context }, details);
    }
    const change = check(body.data || {});
    return changed(store, reg, (r) => {
      change(r);
      if (body.step !== 'about') finishStep(r, body.step);
      // "I agree", the details and the end are told from the registration itself.
      const step = body.step === 'google' && !r.google?.location ? 'google_skipped' : { social: 'social_saved', details: 'details_saved', team: 'approver_saved' }[body.step];
      if (step) note(r, step);
    });
  },

  // What the business does, spoken or typed. Only the answer goes back: nothing is saved until the owner confirms it.
  async hear({ body, reg, store }) {
    if (!describeReady()) throw new InputError('Recording isn\'t switched on yet. Please type it.');
    await store.update(reg.id, describing(body.version));
    return json({ said: await hear(body.sound) });
  },
  async describe({ body, reg, store }) {
    if (!describeReady()) throw new InputError('This isn\'t switched on yet. Please add your services yourself below.');
    await store.update(reg.id, describing(body.version));
    return json(await listOf(body.said));
  },

  async logo({ body, reg, store }) {
    const type = body.type;
    const bytes = Buffer.from(String(body.data || ''), 'base64');
    if (!LOGO_TYPES[type]?.every((b, i) => bytes[i] === b) || bytes.length > 1_500_000) throw new InputError('Please choose a PNG or JPG picture.');
    await store.putLogo(reg.id, bytes, type);
    return changed(store, reg, (r) => { r.logoAt = new Date().toISOString(); });
  },

  async 'google-pick'({ body, reg, store }) {
    const pick = reg.google?.businesses?.find((b) => b.location === body.location);
    if (!pick) throw new InputError('Please pick a business from the list.');
    return changed(store, reg, (r) => { Object.assign(r.google, pick); delete r.google.businesses; finishStep(r, 'google'); });
  },

  async manager({ reg, store, context }) {
    if (!agreed(reg)) throw new InputError('Please agree first.');
    if (googleStatus(reg, await store.testers()) !== 'connected') throw new InputError('Please connect Google first.');
    let done;
    try { done = await becomeManager(store, reg, managerConsent()); } catch (e) {
      await record(store, reg.id, context, 'manager_access_failed', {}, e instanceof InputError ? 'not_possible' : 'google_error');
      if (e instanceof InputError) throw e;
      console.error('manager', e.status || '', e.reason || '', e.message);
      throw new InputError('Google didn\'t accept this yet. Please try again, or continue and we\'ll help you on WhatsApp.');
    }
    if (!done) await record(store, reg.id, context, 'manager_access_failed', {}, 'google_slow');
    if (!done) throw new InputError('Google is still working on it. Please try again in a minute, or continue and do it later.');
    return changed(store, reg, () => {});
  },

  async 'meta-pick'({ body, reg, store }) {
    const page = reg.meta?.pages?.find((p) => p.id === body.page);
    if (!page) throw new InputError('Please pick a Page from the list.');
    return changed(store, reg, (r) => { r.meta.page = page; });
  },

  async baseline({ reg, store }) {
    const connected = googleStatus(reg, await store.testers()) === 'connected', result = connected && await runCheck(store, reg);
    return changed(store, reg, (r) => {
      finishStep(r, 'baseline');
      // Only that the check was shown, or could not be made. The score and Google's figures stay here.
      if (connected) note(r, 'check_shown', {}, result.reg?.snapshots?.at(-1)?.score == null ? 'not_read' : '');
    });
  },
};

/** The owner's own details. `proved`: a new number, after its code. */
async function saveBasics({ reg, store, url, context }, details, proved = false) {
  const answer = await changed(store, reg, (r) => {
    if (proved) r.numberProved = { how: 'code', at: new Date().toISOString() };
    else if (r.phone !== details.phone) delete r.numberProved;
    Object.assign(r, details);
  });
  const now = await store.get(reg.id);
  if (googleStatus(now, await store.testers()) !== 'waiting') return answer;
  if (now.gmail !== reg.gmail) await tellTeam(now, url.origin, context);
  await greet(store, now, context); // only if the number is new
  return json({ registration: await shown(store, now) });
}

async function changed(store, reg, change) {
  const saved = await store.update(reg.id, (r) => { change(r); r.activeAt = new Date().toISOString(); });
  return json({ registration: await shown(store, saved) });
}

export default async function handler(req, context) {
  const url = new URL(req.url);
  const action = url.pathname.split('/').filter(Boolean).pop();
  try {
    const routes = req.method === 'GET' ? gets : req.method === 'POST' ? posts : {};
    if (!Object.hasOwn(routes, action)) return json({ error: 'Not found' }, 404);
    const store = db(context);
    await knowGoogle(store);
    const id = verify('session', readCookie(req, SESSION))?.id;
    const reg = id ? await store.get(id) : null;
    const told = async (answer) => { await tellBotminds(store, reg?.id, context); return answer; };
    if (req.method === 'GET') return await told(await gets[action]({ url, store, reg, req, context }));

    if (req.headers.get('origin') !== url.origin) return json({ error: 'Not allowed' }, 403);
    if (!reg && !['start', 'waitlist', 'link-code', 'link-verify', 'find-code', 'find-verify', 'number-start', 'number-code', 'number-verify'].includes(action)) return json({ error: 'Please open your registration link again.', code: 'session' }, 401);
    const body = await req.json().catch(() => ({}));
    return await told(await posts[action]({ body, store, reg, req, url, context }));
  } catch (e) {
    if (e instanceof InputError) return json({ error: e.message }, 400);
    if (e instanceof RegisteredError) return json({ error: 'This number is already registered. Please log in.', code: 'registered' }, 409);
    console.error('register', action, e);
    return json({ error: 'Something went wrong on our side. Please try again in a minute.' }, 500);
  }
}
