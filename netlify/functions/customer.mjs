// Everything behind vyabix.ai/login: signing in with a password or a WhatsApp code, and the dashboard. See docs/login.md.
import { recordAbout, tellBotminds } from '../lib/botminds.mjs';
import { PERIODS, dashboard } from '../lib/dashboard.mjs';
import { change, choosePage, disconnect, finishConnecting, photo, remove, socialOf, startConnecting, write } from '../lib/meta-page.mjs';
import { checkCode, checkPassword, delivery, loginVersion, requestCode, savePassword } from '../lib/login.mjs';
import { InputError, changePosts, phone, settingsOf, switchAutoReplies } from '../lib/registration.mjs';
import { cookie, readCookie, sign, verify } from '../lib/security.mjs';
import { isStopped } from '../lib/stop.mjs';
import { knowGoogle } from '../lib/google-app.mjs';
import { db } from '../lib/store.mjs';

const SESSION = 'vyabix_customer', PATH = '/api/customer';
const MONTH = 30 * 86400;
const FRESH = 15 * 60; // seconds after a code in which a new password can be set
// Google and Facebook send owners back to the main site only, so connecting an app always happens there.
const CUSTOMER_HOST = 'customer.vyabix.ai', MAIN_SITE = 'https://vyabix.ai';

export const config = {
  path: '/api/customer/:action',
  rateLimit: { windowLimit: 60, windowSize: 60, aggregateBy: ['ip', 'domain'] },
};

const json = (body, status = 200, headers = {}) => new Response(JSON.stringify(body), {
  status, headers: { 'content-type': 'application/json', 'cache-control': 'no-store', ...headers },
});
const enter = (phone, version, codeAt) => ({ 'set-cookie': cookie(SESSION, sign('customer', { phone, version, codeAt }, MONTH), MONTH, PATH) });
const signIn = () => json({ error: 'Please log in again.', code: 'session' }, 401);

/** The signed-in owner's businesses, the one they are most likely to want first. */
async function mine(store, owner) {
  const rank = (r) => (r.google?.location ? 2 : 0) + (r.completedAt ? 1 : 0);
  return (await store.byPhone(owner)).sort((a, b) => rank(b) - rank(a) || b.createdAt.localeCompare(a.createdAt));
}

const registering = async (store, req) => {
  const id = verify('session', readCookie(req, 'vyabix_reg'))?.id;
  return id ? store.get(id) : null;
};

/**
 * The open registration, if it may set the first password for its number. The number itself isn't proven at that point,
 * so this never replaces a password and never opens a second registration with the same number.
 */
async function firstTime(store, req) {
  const reg = await registering(store, req);
  if (!reg || await loginVersion(store, reg.phone)) return null;
  return (await store.byPhone(reg.phone)).length === 1 ? reg : null;
}

const open = {
  async 'GET start'({ store, req, owner, context }) {
    return json({ signedIn: Boolean(owner), delivery: delivery(context), needsPassword: Boolean(await firstTime(store, req)) });
  },

  // The end of registration: the owner picks a password in the browser that holds the registration.
  async 'POST first-password'({ store, req, body }) {
    const reg = await registering(store, req);
    if (!reg) return json({ error: 'Please open your registration link again.', code: 'session' }, 401);
    if (!(await firstTime(store, req))) return json({ error: 'This number already has a login. Please log in instead.', code: 'exists' }, 409);
    return json({ ok: true }, 200, enter(reg.phone, await savePassword(store, reg.phone, body.password, { first: true })));
  },

  async 'POST login'({ store, body, context }) {
    const who = phone(body.phone);
    const version = await checkPassword(store, who, body.password);
    await recordAbout(store, who, context, ...(version === null ? ['login_failed', { how: 'typed' }, 'wrong_password'] : ['logged_in', { how: 'typed' }]));
    if (version === null) return json({ error: 'That number and password don\'t match.', code: 'password' }, 401);
    return json({ ok: true }, 200, enter(who, version));
  },


  async 'POST code'({ store, body, context }) {
    const how = delivery(context);
    if (how === 'off') return json({ error: 'Login isn\'t open yet. Please message us on WhatsApp.' }, 503);
    const to = phone(body.phone);
    try {
      await requestCode(store, to, how);
    } catch (e) {
      if (e instanceof InputError) throw e;
      console.error('login code', e.message);
      return json({ error: 'We couldn\'t send your code just now. Please try again in a minute.' }, 502);
    }
    return json({ phone: to });
  },

  async 'POST verify'({ store, body, context }) {
    const who = phone(body.phone);
    if (!/^\d{6}$/.test(body.code || '') || !(await checkCode(store, who, body.code))) {
      await recordAbout(store, who, context, 'login_failed', { how: 'whatsapp' }, 'wrong_code');
      throw new InputError('That code isn\'t right, or it has expired. Please check it or ask for a new one.');
    }
    const version = await loginVersion(store, who);
    await recordAbout(store, who, context, 'logged_in', { how: 'whatsapp' });
    return json({ ok: true, hasPassword: version > 0 }, 200, enter(who, version, Math.floor(Date.now() / 1000)));
  },

  // Meta fetches the photo of a post here. The link is signed and works for an hour.
  'GET photo': ({ url }) => photo(url),

  'POST logout': () => json({ ok: true }, 200, { 'set-cookie': cookie(SESSION, '', 0, PATH) }),
};

const signedIn = {
  async 'POST password'({ store, body, owner, session }) {
    if (!(session.codeAt > Date.now() / 1000 - FRESH)) return json({ error: 'Please confirm your number with a new code first.', code: 'fresh' }, 403);
    return json({ ok: true }, 200, enter(owner, await savePassword(store, owner, body.password)));
  },

  async 'GET dashboard'({ store, url, list, reg }) {
    const days = Number(url.searchParams.get('days'));
    return json({ ...await dashboard(store, reg, PERIODS.includes(days) ? days : 28), businesses: list.map((r) => ({ id: r.id, name: r.businessName })) });
  },

  async 'POST auto-replies'({ store, body, reg, context }) {
    await store.update(reg.id, switchAutoReplies(body));
    await tellBotminds(store, reg.id, context);
    return json({ ok: true });
  },

  async 'GET settings'({ store, owner, reg }) {
    return json({ business: { id: reg.id, name: reg.businessName }, phone: owner, stopped: await isStopped(store, owner), ...settingsOf(reg) });
  },

  async 'POST posts'({ store, body, reg, context }) {
    await store.update(reg.id, changePosts(body));
    await tellBotminds(store, reg.id, context);
    return json({ ok: true });
  },

  // Facebook and Instagram, at /login/#social. Each change answers with what the page shows next.
  'GET social': ({ reg }) => json(socialOf(reg)),
  'POST meta-start': ({ url, body, reg }) => json({ url: startConnecting(reg, url.origin, body.version) }),
  async 'GET meta-callback'({ store, url, list }) {
    return new Response(null, { status: 302, headers: { location: await finishConnecting(store, list, url), 'cache-control': 'no-store' } });
  },
  async 'POST meta-page'({ store, body, reg }) { return json(socialOf(await store.update(reg.id, choosePage(body.page)))); },
  async 'POST meta-disconnect'({ store, reg }) { await disconnect(store, reg); return json(socialOf(await store.get(reg.id))); },
  async 'POST meta-post'({ store, url, body, reg }) { return json(await write(store, reg, body, url.origin)); },
  async 'POST meta-change'({ store, body, reg }) { await change(store, reg, body); return json(socialOf(await store.get(reg.id))); },
  async 'POST meta-delete'({ store, body, reg }) { await remove(store, reg, body); return json(socialOf(await store.get(reg.id))); },

  // Connecting Google happens on the registration page, so this opens the owner's own registration there.
  'GET connect'({ url, reg }) {
    const site = url.hostname === CUSTOMER_HOST ? MAIN_SITE : url.origin;
    const at = reg.completedAt ? `&at=${['google', 'about'].find((a) => a === url.searchParams.get('app')) || 'social'}` : '';
    const location = `${site}/api/register/open?t=${sign('connect', { id: reg.id }, 120)}${at}`;
    return new Response(null, { status: 302, headers: { location, 'cache-control': 'no-store', 'referrer-policy': 'no-referrer' } });
  },
};

export default async function handler(req, context) {
  const url = new URL(req.url);
  const action = `${req.method} ${url.pathname.split('/').filter(Boolean).pop()}`;
  try {
    if (req.method === 'POST' && req.headers.get('origin') !== url.origin) return json({ error: 'Not allowed' }, 403);
    const store = db(context);
    await knowGoogle(store);
    const session = verify('customer', readCookie(req, SESSION));
    // Setting a new password signs out every other phone and computer.
    const owner = session && session.version === await loginVersion(store, session.phone) ? session.phone : null;
    const body = req.method === 'POST' ? await req.json().catch(() => ({})) : null;
    if (Object.hasOwn(open, action)) return await open[action]({ store, req, url, body, owner, context });
    if (!Object.hasOwn(signedIn, action)) return json({ error: 'Not found' }, 404);
    if (!owner) return signIn();
    const list = await mine(store, owner);
    const asked = url.searchParams.get('business');
    const found = list.find((r) => r.id === asked);
    // A change never falls back to another business.
    if (req.method === 'POST' && asked && !found) return json({ error: 'Not found' }, 404);
    const reg = found || list[0];
    return reg ? await signedIn[action]({ store, url, body, owner, session, list, reg, context }) : signIn();
  } catch (e) {
    if (e instanceof InputError) return json({ error: e.message }, 400);
    console.error('customer', action, e);
    return json({ error: 'Something went wrong on our side. Please try again in a minute.' }, 500);
  }
}
