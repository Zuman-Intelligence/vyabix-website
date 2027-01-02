// Facebook and Instagram on the customer's dashboard (/login/#social): connecting, writing a post, changing and deleting it, disconnecting.
// The owner writes the post and presses Publish, so that press is the approval. See docs/login.md.
import { getStore } from '@netlify/blobs';
import sharp from 'sharp';
import { exchangeMetaCode, metaReady, metaSignInUrl } from './meta.mjs';
import { Stop, hash, meta, publish } from './meta-post.mjs';
import { InputError } from './registration.mjs';
import { newId, sign, verify } from './security.mjs';

const MOST = 20; // posts a day on each of the two, all owners together
const KEEP = 20; // how many posts made here we list
const HOUR = 3600;

// Shown above the button that goes to Facebook, and saved word for word with the connection. Change `version` with the wording.
export const META_CONSENT = {
  version: '2027-01-01',
  lead: 'By continuing, I allow Vyabix to:',
  points: [
    'see the Facebook Pages I manage and the Instagram account linked to them',
    'publish, change and delete posts there, only when I ask for it or approve it',
    'read the posts and figures of the Page and Instagram account I choose, and show them on my dashboard',
  ],
  end: 'Vyabix never sees my Facebook password. I can disconnect here at any time.',
};
const consentText = () => [META_CONSENT.lead, ...META_CONSENT.points.map((p) => `- ${p}`), META_CONSENT.end].join('\n');

const callback = (origin) => `${origin}/api/customer/meta-callback`;
const files = () => getStore({ name: 'meta-photo', consistency: 'strong' });
const jobs = () => getStore({ name: 'meta-page', consistency: 'strong' });

const WHY = {
  reconnect: 'Facebook needs you to connect again. Press Disconnect, then connect once more.',
  meta_no_access: 'Facebook didn\'t allow this. Please connect again and allow everything Vyabix asks for.',
  meta_busy: 'Facebook is busy just now. Please try again in a few minutes.',
  meta_refused: 'Facebook or Instagram didn\'t accept this post. Please try another photo or other words.',
  no_instagram: 'Your Facebook Page has no Instagram business account linked to it.',
  daily_limit: 'That was the last post for today. Please try again tomorrow.',
  job_id_used: 'This post was already sent. Please reload the page to write a new one.',
  unclear: 'We didn\'t get a clear answer. Please wait two minutes and press the same button again. It won\'t post twice.',
};
/** Turns a "no" from Meta into words for the owner. */
async function plainly(work) {
  try { return await work(); } catch (e) {
    throw refusal(e);
  }
}
/** No answer in time, or a fault of our own, counts as unclear: the post may be up. */
function refusal(e) {
  if (!(e instanceof Stop)) console.error('meta', e.name, e.message);
  return new InputError(WHY[e.why] || WHY.unclear);
}

/** What the page shows. Never a key. */
export const socialOf = (reg) => ({
  ready: metaReady(), consent: META_CONSENT, page: reg.meta?.page || null,
  pages: reg.meta?.page ? [] : reg.meta?.pages || [], posts: reg.meta?.posts || [],
});

export function startConnecting(reg, origin, version) {
  if (!metaReady()) throw new InputError('Connecting Facebook and Instagram isn\'t open yet.');
  if (version !== META_CONSENT.version) throw new InputError('Our wording has changed. Please reload this page and read it again.');
  return metaSignInUrl({ redirectUri: callback(origin), state: sign('meta-dashboard', { id: reg.id, version, n: newId() }, HOUR) });
}

/** Facebook sends the owner back here. Returns the address to open next, with what went wrong, if anything. `list` holds the businesses of the owner who is logged in. */
export async function finishConnecting(store, list, url) {
  const state = verify('meta-dashboard', url.searchParams.get('state')), reg = list.find((r) => r.id === state?.id);
  const back = (problem) => `/login/?${new URLSearchParams({ ...(reg && { business: reg.id }), ...(problem && { problem }) })}#social`;
  if (!reg) return back('session');
  if (!url.searchParams.get('code')) return back('denied');
  try {
    const pages = await exchangeMetaCode(url.searchParams.get('code'), callback(url.origin));
    if (!pages.length) return back('nopage');
    await store.putToken(reg.id, 'meta', { pages: pages.map((p) => ({ id: p.id, token: p.token })) });
    const shown = pages.map(({ token, ...p }) => p), at = new Date().toISOString();
    await store.update(reg.id, (r) => {
      // Connecting again keeps the Page chosen before, and the list of posts made on it.
      const page = shown.find((p) => p.id === r.meta?.page?.id) || (shown.length === 1 ? shown[0] : null);
      r.meta = { connectedAt: at, pages: shown, page, posts: page && page.id === r.meta?.page?.id ? r.meta.posts || [] : [] };
      r.consents = [...(r.consents || []), { key: 'meta', accepted: true, text: consentText(), version: state.version, language: 'en', channel: 'dashboard', at }];
      r.activeAt = at;
    });
    return back('');
  } catch (e) {
    console.error('meta connect', e.message);
    return back('meta');
  }
}

export const choosePage = (id) => (r) => {
  const page = r.meta?.pages?.find((p) => p.id === id);
  if (!page) throw new InputError('Please pick a Page from the list.');
  if (r.meta.page?.id !== page.id) r.meta.posts = [];
  r.meta.page = page;
};

export async function disconnect(store, reg) {
  await store.dropToken(reg.id, 'meta');
  await store.update(reg.id, (r) => {
    if (r.meta) r.consents = [...(r.consents || []), { key: 'meta', accepted: false, channel: 'dashboard', at: new Date().toISOString() }];
    delete r.meta;
  });
}

async function ownerOf(store, reg) {
  const page = reg.meta?.page;
  if (!metaReady() || !page) throw new InputError('Please connect your Facebook Page first.');
  const token = (await store.getToken(reg.id, 'meta'))?.pages?.find((p) => p.id === page.id)?.token;
  if (!token) throw new InputError(WHY.reconnect);
  return { page: page.id, token, instagram: page.instagram?.id || '' };
}

/** A JPEG that both take: Instagram wants 320 to 1440 wide and a shape between 4:5 and 1.91:1, so a longer photo gets white edges. */
async function forMeta(base64) {
  const raw = Buffer.from(String(base64), 'base64');
  try {
    const { data, info } = await sharp(raw, { limitInputPixels: 5e7 }).rotate().resize(1440, 1440, { fit: 'inside', withoutEnlargement: true }).flatten({ background: '#fff' }).toBuffer({ resolveWithObject: true });
    const width = Math.min(1440, Math.max(info.width, Math.ceil(info.height * 0.8), 320)), height = Math.max(info.height, Math.ceil(width / 1.91));
    return await sharp(data).resize(width, height, { fit: 'contain', background: '#fff' }).toColourspace('srgb').jpeg({ quality: 90 }).toBuffer();
  } catch {
    throw new InputError('We couldn\'t read that photo. Please choose a JPG or PNG.');
  }
}

/** Keeps the photo just long enough for Meta to fetch it, and returns its link. */
async function lend(bytes, origin) {
  const all = files(), now = Date.now();
  for (const { key } of (await all.list()).blobs) if (Number(key.split('-')[0]) < now - 864e5) await all.delete(key);
  const key = `${now}-${newId()}`;
  await all.set(key, new Blob([bytes], { type: 'image/jpeg' }));
  return { key, link: `${origin}/api/customer/photo?t=${sign('meta-photo', { key }, HOUR)}` };
}
export async function photo(url) {
  const key = verify('meta-photo', url.searchParams.get('t'))?.key, hit = key && await files().get(key, { type: 'arrayBuffer' });
  if (!hit) return new Response('Not available', { status: 404, headers: { 'cache-control': 'no-store' } });
  return new Response(hit, { headers: { 'content-type': 'image/jpeg', 'cache-control': 'no-store', 'x-content-type-options': 'nosniff', 'x-robots-tag': 'noindex' } });
}

/** Publishes in one place. The page sends one request for Facebook and one for Instagram. */
export async function write(store, reg, body, origin, pause) {
  const { to } = body, text = String(body.text || '').trim(), id = String(body.id || '');
  if (!/^[\w-]{10,60}$/.test(id) || !['facebook', 'instagram'].includes(to)) throw new InputError('Please reload the page and try again.');
  if (!text) throw new InputError('Please write a few words for the post.');
  if (text.length > 2200) throw new InputError('Please keep the post under 2,200 characters.');
  if (to === 'instagram' && !body.photo) throw new InputError('Instagram needs a photo. Please add one, or publish on Facebook only.');
  if (to === 'instagram' && ((text.match(/#/g) || []).length > 30 || (text.match(/@/g) || []).length > 20)) throw new InputError('Instagram allows 30 hashtags and 20 mentions at most.');
  const owner = await ownerOf(store, reg);
  const lent = body.photo ? await lend(await forMeta(body.photo), origin) : null;
  const job = { id: `${reg.id}/${id}/${to}`, page: owner.page, to, text, media: lent?.link || '', print: hash(JSON.stringify([owner.page, to, text, body.photo ? hash(body.photo) : ''])) };
  let keep = false;
  try {
    const up = await publish(job, owner, MOST, jobs(), pause);
    await store.update(reg.id, (r) => {
      if (r.meta?.page?.id !== owner.page || r.meta.posts?.some((p) => p.id === up.id)) return;
      r.meta.posts = [{ id: up.id, to, text, link: up.link, at: new Date().toISOString() }, ...(r.meta.posts || [])].slice(0, KEEP);
    });
    return { state: 'published', link: up.link };
  } catch (e) {
    // Meta may still be fetching the photo, or come back for it: leave it until it is cleared away the next day.
    keep = !(e instanceof Stop) || ['processing', 'unclear'].includes(e.why);
    if (e.why === 'processing') return { state: 'processing' };
    throw refusal(e);
  } finally {
    if (lent && !keep) await files().delete(lent.key);
  }
}

/** Only Facebook posts that were made here: Meta lets an app change nothing else. */
function made(reg, id) {
  const post = reg.meta?.posts?.find((p) => p.id === id && p.to === 'facebook');
  if (!post) throw new InputError('That post isn\'t in the list any more. Please reload the page.');
  return post;
}
export async function change(store, reg, { id, text: words }) {
  const post = made(reg, id), text = String(words || '').trim(), { token } = await ownerOf(store, reg);
  if (!text || text.length > 2200) throw new InputError('Please write between 1 and 2,200 characters.');
  await plainly(() => meta(post.id, token, { message: text }));
  await store.update(reg.id, (r) => { const p = r.meta?.posts?.find((x) => x.id === id); if (p) p.text = text; });
}
export async function remove(store, reg, { id }) {
  const post = made(reg, id), { token } = await ownerOf(store, reg);
  await plainly(() => meta(post.id, token, null, 10000, 'DELETE').catch((e) => { if (e.code !== 100) throw e; })); // 100: it is already gone
  await store.update(reg.id, (r) => { if (r.meta) r.meta.posts = (r.meta.posts || []).filter((p) => p.id !== id); });
}
