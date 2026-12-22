// Everything behind vyabix.ai/register. See docs/register.md.
import { exchangeCode, googleReady, listBusinesses, signInUrl } from '../lib/google.mjs';
import { exchangeMetaCode, metaReady, metaSignInUrl } from '../lib/meta.mjs';
import { runCheck } from '../lib/check.mjs';
import { findPlaces, placesReady } from '../lib/places.mjs';
import { CONSENTS, InputError, basics, clearPick, connectExpiry, finishStep, googleStatus, ownerView, phone, saves } from '../lib/registration.mjs';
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

const gets = {
  async state({ url, store, reg }) {
    return json({
      invited: Boolean(reg) || invited(url.searchParams.get('invite')),
      consents: CONSENTS.items,
      googleReady: googleReady(), metaReady: metaReady(), placesReady: placesReady(),
      registration: reg ? ownerView(reg, await store.testers()) : null,
    });
  },

  // Personal link from the team page: opens the same registration on any phone.
  async open({ url, store }) {
    const id = verify('link', url.searchParams.get('t'))?.id;
    if (!id || !(await store.get(id))) return goTo('/register/?problem=link');
    return goTo('/register/', { 'set-cookie': session(id) });
  },

  async 'google-start'({ url, reg, store }) {
    if (!reg) return goTo('/register/');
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
        const pick = clearPick(r, businesses);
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
  async start({ body, store }) {
    if (!invited(body.invite)) throw new InputError('This link needs a valid invite. Please ask us for a new one.');
    const reg = await store.create({ ...basics(body), invite: String(body.invite), done: [] });
    return json({ registration: ownerView(reg, await store.testers()) }, 200, { 'set-cookie': session(reg.id) });
  },

  // Each search costs money after Google's free quota, so only invited or registered people can use it.
  async find({ body, reg }) {
    if (!reg && !invited(body.invite)) throw new InputError('This link needs a valid invite. Please ask us for a new one.');
    const name = String(body.name || '').trim().slice(0, 120), area = String(body.area || '').trim().slice(0, 120);
    if (name.length < 3) throw new InputError('Please type your business name first.');
    const sorry = 'The search isn\'t working right now. Please carry on without it.';
    if (!placesReady()) return json({ error: sorry }, 503);
    try {
      return json({ places: await findPlaces([name, area].filter(Boolean).join(', ')) });
    } catch (e) {
      console.error('find', e.message);
      return json({ error: sorry }, 503);
    }
  },

  async waitlist({ body, store }) {
    const name = String(body.name || '').trim().slice(0, 80);
    if (!name) throw new InputError('Please enter your name.');
    await store.addWaitlist({ name, phone: phone(body.phone), business: String(body.business || '').trim().slice(0, 120), at: new Date().toISOString() });
    return json({ ok: true });
  },

  async save({ body, reg, store }) {
    const check = Object.hasOwn(saves, body.step) && saves[body.step];
    if (!check) throw new InputError('Unknown step.');
    const change = check(body.data || {});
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
    if (!reg && !['start', 'waitlist', 'find'].includes(action)) return json({ error: 'Please open your registration link again.', code: 'session' }, 401);
    const body = await req.json().catch(() => ({}));
    return await posts[action]({ body, store, reg });
  } catch (e) {
    if (e instanceof InputError) return json({ error: e.message }, 400);
    console.error('register', action, e);
    return json({ error: 'Something went wrong on our side. Please try again in a minute.' }, 500);
  }
}
