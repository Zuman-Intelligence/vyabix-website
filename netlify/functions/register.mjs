// Everything behind vyabix.ai/register. See docs/register.md.
import { exchangeCode, googleReady, listBusinesses, signInUrl } from '../lib/google.mjs';
import { exchangeMetaCode, metaReady, metaSignInUrl } from '../lib/meta.mjs';
import { runCheck } from '../lib/check.mjs';
import { CONSENTS, InputError, agreed, basics, connectExpiry, finishStep, googleStatus, ownerView, saves, waiting } from '../lib/registration.mjs';
import { cookie, newId, readCookie, safeEqual, sign, verify } from '../lib/security.mjs';
import { db } from '../lib/store.mjs';

const SESSION = 'vyabix_reg';
const MONTH = 30 * 86400;

export const config = {
  path: '/api/register/:action',
  rateLimit: { windowLimit: 100, windowSize: 60, aggregateBy: ['ip', 'domain'] },
};

const json = (body, status = 200, headers = {}) => new Response(JSON.stringify(body), {
  status, headers: { 'content-type': 'application/json', 'cache-control': 'no-store', ...headers },
});
const goTo = (url, headers = {}) => new Response(null, { status: 302, headers: { location: url, 'cache-control': 'no-store', 'referrer-policy': 'no-referrer', ...headers } });
const session = (id) => cookie(SESSION, sign('session', { id }, MONTH), MONTH);

const invited = (code) => {
  const codes = (process.env.INVITE_CODES || '').split(',').map((c) => c.trim()).filter(Boolean);
  return Boolean(code) && codes.some((c) => safeEqual(c, code));
};

/** One registration per WhatsApp number: the owner of a number that is already there logs in instead. */
async function refuseTaken(store, phone, ownId) {
  if ((await store.registrations()).some((r) => r.phone === phone && r.id !== ownId)) throw new RegisteredError();
}
class RegisteredError extends Error {}

const gets = {
  async state({ url, store, reg }) {
    return json({
      invited: invited(url.searchParams.get('invite')) || invited(reg?.invite),
      consents: CONSENTS,
      googleReady: googleReady(), metaReady: metaReady(),
      registration: reg ? ownerView(reg, await store.testers()) : null,
    });
  },

  // Personal link from the team page: opens the same registration on any phone.
  async open({ url, store }) {
    const id = verify('link', url.searchParams.get('t'))?.id;
    if (!id || !(await store.get(id))) return goTo('/register/?problem=link');
    // The dashboard sends owners here to connect an app.
    const at = ['google', 'social'].find((s) => s === url.searchParams.get('at')) || 'mine';
    return goTo(`/register/?at=${at}`, { 'set-cookie': session(id) });
  },

  async 'google-start'({ url, reg, store }) {
    if (!reg) return goTo('/register/');
    if (!agreed(reg)) return goTo('/register/?at=mine');
    if (!googleReady() || googleStatus(reg, await store.testers()) === 'waiting') return goTo('/register/?at=google');
    return goTo(signInUrl({
      redirectUri: `${url.origin}/api/register/google-callback`,
      state: sign('google', { id: reg.id, n: newId() }, 900),
      email: reg.gmail, chooseAccount: url.searchParams.has('choose'),
    }));
  },

  async 'google-callback'({ url, reg, store }) {
    const back = (problem) => goTo(`/register/?at=google${problem ? `&problem=${problem}` : ''}`);
    if (!reg || verify('google', url.searchParams.get('state'))?.id !== reg.id) return back('session');
    if (url.searchParams.get('error')) return back('denied');
    try {
      const got = await exchangeCode(url.searchParams.get('code'), `${url.origin}/api/register/google-callback`);
      if (!got.scope.includes('business.manage') || !got.refreshToken) return back('scope');
      const businesses = await listBusinesses(got.accessToken);
      await store.putToken(reg.id, 'google', { refreshToken: got.refreshToken });
      await store.update(reg.id, (r) => {
        // Signing in again after the 7 days keeps the business that was picked before.
        const before = businesses.find((b) => b.location === r.google?.location);
        const pick = before || (businesses.length === 1 ? businesses[0] : null);
        r.google = { email: got.email, sub: got.sub, connectedAt: new Date().toISOString(), expiresAt: connectExpiry(), ...(pick || { businesses }) };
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
    return goTo(metaSignInUrl({ redirectUri: `${url.origin}/api/register/meta-callback`, state: sign('meta', { id: reg.id, n: newId() }, 900) }));
  },

  async 'meta-callback'({ url, reg, store }) {
    const back = (problem) => goTo(`/register/?at=social${problem ? `&problem=${problem}` : ''}`);
    if (!reg || verify('meta', url.searchParams.get('state'))?.id !== reg.id) return back('session');
    if (!url.searchParams.get('code')) return back('denied');
    try {
      const pages = await exchangeMetaCode(url.searchParams.get('code'), `${url.origin}/api/register/meta-callback`);
      if (!pages.length) return back('nopage');
      await store.putToken(reg.id, 'meta', { pages: pages.map((p) => ({ id: p.id, token: p.token })) });
      const shown = pages.map(({ token, ...p }) => p);
      await store.update(reg.id, (r) => { r.meta = { connectedAt: new Date().toISOString(), pages: shown, page: shown.length === 1 ? shown[0] : null }; });
      return back('');
    } catch (e) {
      console.error('meta-callback', e.message);
      return back('meta');
    }
  },
};

const LOGO_TYPES = { 'image/png': [0x89, 0x50, 0x4e, 0x47], 'image/jpeg': [0xff, 0xd8, 0xff] };

const posts = {
  async start({ body, reg, store }) {
    // A browser that finished one registration can start another without the invite link.
    const invite = invited(body.invite) ? body.invite : reg?.invite;
    if (!invited(invite)) throw new InputError('This link needs a valid invite. Please ask us for a new one.');
    const details = basics(body);
    await refuseTaken(store, details.phone);
    const made = await store.create({ ...details, invite: String(invite), done: [] });
    return json({ registration: ownerView(made, await store.testers()) }, 200, { 'set-cookie': session(made.id) });
  },

  async waitlist({ body, store }) {
    const entry = waiting(body);
    await refuseTaken(store, entry.phone);
    await store.addWaitlist({ ...entry, at: new Date().toISOString() });
    return json({ ok: true });
  },

  async save({ body, reg, store }) {
    const check = Object.hasOwn(saves, body.step) && saves[body.step];
    if (!check) throw new InputError('Unknown step.');
    const change = check(body.data || {});
    if (body.step === 'basics') await refuseTaken(store, basics(body.data || {}).phone, reg.id);
    return changed(store, reg, (r) => { change(r); if (body.step !== 'basics') finishStep(r, body.step); });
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

  async 'meta-pick'({ body, reg, store }) {
    const page = reg.meta?.pages?.find((p) => p.id === body.page);
    if (!page) throw new InputError('Please pick a Page from the list.');
    return changed(store, reg, (r) => { r.meta.page = page; });
  },

  async baseline({ reg, store }) {
    if (googleStatus(reg, await store.testers()) === 'connected') await runCheck(store, reg);
    return changed(store, reg, (r) => finishStep(r, 'baseline'));
  },
};

async function changed(store, reg, change) {
  const saved = await store.update(reg.id, change);
  return json({ registration: ownerView(saved, await store.testers()) });
}

export default async function handler(req, context) {
  const url = new URL(req.url);
  const action = url.pathname.split('/').filter(Boolean).pop();
  try {
    const routes = req.method === 'GET' ? gets : req.method === 'POST' ? posts : {};
    if (!Object.hasOwn(routes, action)) return json({ error: 'Not found' }, 404);
    const store = db(context);
    const id = verify('session', readCookie(req, SESSION))?.id;
    const reg = id ? await store.get(id) : null;
    if (req.method === 'GET') return await gets[action]({ url, store, reg });

    if (req.headers.get('origin') !== url.origin) return json({ error: 'Not allowed' }, 403);
    if (!reg && action !== 'start' && action !== 'waitlist') return json({ error: 'Please open your registration link again.', code: 'session' }, 401);
    const body = await req.json().catch(() => ({}));
    return await posts[action]({ body, store, reg });
  } catch (e) {
    if (e instanceof InputError) return json({ error: e.message }, 400);
    if (e instanceof RegisteredError) return json({ error: 'This number is already registered. Please log in.', code: 'registered' }, 409);
    console.error('register', action, e);
    return json({ error: 'Something went wrong on our side. Please try again in a minute.' }, 500);
  }
}
