// A local Blobs server plus stand-ins for Google and Meta, used by the tests and `npm run dev`.
import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setEnvironmentContext } from '@netlify/blobs';
import { BlobsServer } from '@netlify/blobs/server';

Object.assign(process.env, {
  REGISTER_SECRET: 'local-secret-for-tests-only-000', TEAM_KEY: 'local-team-key', INVITE_CODES: 'friends',
  GOOGLE_CLIENT_ID: 'gid', GOOGLE_CLIENT_SECRET: 'gsecret', GOOGLE_TESTING: '1',
});

export async function startBlobs() {
  const server = new BlobsServer({ directory: await mkdtemp(join(tmpdir(), 'blobs-')), token: 'local' });
  const { port } = await server.start();
  const url = `http://localhost:${port}`;
  setEnvironmentContext({ apiURL: url, edgeURL: url, uncachedEdgeURL: url, siteID: 'local', token: 'local' });
  return server;
}

const ago = (days) => new Date(Date.now() - days * 864e5).toISOString();
const idToken = (email) => `x.${Buffer.from(JSON.stringify({ email, sub: `id-${email}` })).toString('base64url')}.x`;
const bakery = {
  name: 'locations/11', title: 'Test Bakery', websiteUri: 'https://bakery.example/', storefrontAddress: { sublocality: 'RS Puram', locality: 'Coimbatore' },
  categories: { primaryCategory: { displayName: 'Bakery' } }, phoneNumbers: { primaryPhone: '098430 12345' },
  regularHours: { periods: [{}] }, metadata: { hasVoiceOfMerchant: true },
};

/** Change these in a test to act out different answers. */
export const world = {};
export function resetWorld() {
  Object.assign(world, {
    email: 'shop@gmail.com', scope: 'openid https://www.googleapis.com/auth/business.manage', refreshFails: false, refreshError: 'invalid_grant', reviewsFail: false, v4Off: false,
    locations: [bakery, { ...bakery, name: 'locations/12', title: 'Test Bakery Express', metadata: {} }], calls: [], sent: [], posts: null, reachFails: false, whatsappFails: false,
    // Vyabix's own account signs in as team@vyabix.test and gets its own tokens.
    endsIn: 0, ownWordsFail: false, manager: '', managerFails: 0, inviteSlow: 0, inviteAgain: 409, meta: [], metaPages: null, metaFails: 0,
    // OpenAI, when an owner describes the business: what it hears, the list it makes, and what it was asked.
    asked: [], noHints: false, describeFails: false, said: 'Naanga interior and exterior fit-out panrom. Glass partition square feet 450 rupees.',
    list: { kind: 'Interior and exterior fit-out company', question: '', items: ['Office interior fit-out', 'False ceiling', 'Glass partition', 'ACP cladding', 'Home interiors', 'Car parking sheds'].map((name) => ({ name, price: name === 'Glass partition' ? '₹450' : '' })) },
  });
}
resetWorld();

function reply(url, body, { method = 'GET', headers } = {}) {
  const u = new URL(url), p = u.pathname;
  if (u.host === 'oauth2.googleapis.com') {
    if (body.get('grant_type') === 'refresh_token' && world.refreshFails) return [400, { error: world.refreshError }];
    if (body.get('refresh_token') === 'team-refresh' && world.teamFails) return [400, { error: world.refreshError }];
    const us = body.get('refresh_token') === 'team-refresh' || (body.has('code') && world.email === 'team@vyabix.test');
    return [200, { access_token: us ? 'team-at' : 'at', refresh_token: us ? 'team-refresh' : 'super-secret-refresh', scope: world.scope, id_token: idToken(world.email), ...(world.endsIn && { refresh_token_expires_in: world.endsIn }) }];
  }
  if (u.host === 'api.openai.com') {
    world.asked.push({ path: p, body: typeof body === 'string' ? JSON.parse(body) : body });
    if (world.describeFails) return [500, { error: { code: 'server_error' } }];
    if (p.endsWith('/transcriptions')) return world.noHints && body.has('languages[]') ? [400, { error: { code: 'invalid_value' } }] : [200, { text: world.said }];
    return [200, { status: 'completed', output: [{ type: 'message', content: [{ type: 'output_text', text: JSON.stringify(world.list) }] }] }];
  }
  const us = headers?.authorization === 'Bearer team-at';
  if (u.host === 'mybusinessaccountmanagement.googleapis.com' && /admins|invitations/.test(p)) {
    if (method === 'DELETE') { world.manager = ''; return [200, {}]; }
    if (p.endsWith(':accept')) { world.manager = 'yes'; return [200, {}]; }
    if (us && p === '/v1/accounts/1/invitations' && world.manager === 'invited' && world.inviteSlow-- > 0) return [200, {}];
    if (method === 'GET' && p.endsWith('/admins')) return [200, world.manager ? { admins: [{ name: `${p.slice(4)}/9`, admin: 'team@vyabix.test', pendingInvitation: world.manager === 'invited' }] } : {}];
    if (p.endsWith('/invitations')) return [200, us && world.manager === 'invited' && p.startsWith('/v1/accounts/1/') ? { invitations: [{ name: 'accounts/1/invitations/5', role: 'MANAGER', targetLocation: { locationName: bakery.title } }] } : {}];
    if (world.managerFails) return [world.managerFails, { error: { status: 'PERMISSION_DENIED', message: 'no' } }];
    if (world.manager) return [world.inviteAgain, { error: { status: 'ALREADY_EXISTS', message: 'again' } }];
    world.manager = 'invited';
    return [200, { name: `${p.slice(4)}/9`, pendingInvitation: true }];
  }
  if (u.host === 'mybusinessbusinessinformation.googleapis.com' && us && p.endsWith('/locations')) return [200, world.manager === 'yes' ? { locations: [bakery] } : {}];
  if (u.host === 'mybusinessaccountmanagement.googleapis.com') return [200, { accounts: [{ name: 'accounts/1' }, { name: 'accounts/2' }] }];
  if (u.host === 'mybusinessbusinessinformation.googleapis.com') return [200, p.endsWith('/locations') ? { locations: world.locations } : bakery];
  if (u.host === 'businessprofileperformance.googleapis.com') {
    if (p.endsWith('/searchkeywords/impressions/monthly')) {
      return [200, { searchKeywordsCounts: [{ searchKeyword: 'eggless cake', insightsValue: { threshold: '15' } }, { searchKeyword: 'bakery near me', insightsValue: { value: '310' } }, { searchKeyword: 'birthday cakes rs puram', insightsValue: { value: '120' } }] }];
    }
    const day = (end) => Date.UTC(...['year', 'month', 'day'].map((k) => u.searchParams.get(`dailyRange.${end}.${k}`) - (k === 'month')));
    const span = (day('end_date') - day('start_date')) / 864e5 + 1;
    // The dashboard asks for longer ranges and needs dates. Google has nothing yet for the last two days.
    if (span !== 30) {
      const datedValues = Array.from({ length: span }, (_, i) => {
        const d = new Date(day('start_date') + i * 864e5);
        return { date: { year: d.getUTCFullYear(), month: d.getUTCMonth() + 1, day: d.getUTCDate() }, ...(i < span - 2 ? { value: '3' } : {}) };
      });
      return [200, { multiDailyMetricTimeSeries: [{ dailyMetricTimeSeries: u.searchParams.getAll('dailyMetrics').map((m) => ({ dailyMetric: m, timeSeries: { datedValues } })) }] }];
    }
    return [200, { multiDailyMetricTimeSeries: [{ dailyMetricTimeSeries: u.searchParams.getAll('dailyMetrics').map((m) => ({ dailyMetric: m, timeSeries: { datedValues: [{ value: '10' }, {}, { value: '5' }] } })) }] }];
  }
  if (u.host === 'mybusiness.googleapis.com' && world.v4Off) return [403, { error: { status: 'PERMISSION_DENIED', message: 'v4 is not enabled' } }];
  if (u.host === 'businessprofilereviews.googleapis.com' && !world.reviewsFail) {
    if (p.endsWith('/reviewSummary')) return [200, { averageRating: 4.6, reviewCount: 212 }];
    return [200, { reviews: [{ starRating: 5, createTime: ago(3), reviewReply: {} }, { starRating: 2, createTime: ago(9) }], totalSize: 212 }];
  }
  if (p.endsWith('/reviews')) {
    if (world.reviewsFail) return [403, { error: { status: 'PERMISSION_DENIED', message: 'API not enabled' } }];
    return [200, { averageRating: 4.6, totalReviewCount: 212, reviews: [{ starRating: 'FIVE', createTime: ago(3), reviewReply: {} }, { starRating: 'TWO', createTime: ago(9) }] }];
  }
  if (p.endsWith('/media') && u.host !== 'graph.facebook.com') return [200, { totalMediaItemCount: 38, mediaItems: [{ mediaFormat: 'PHOTO', createTime: ago(20) }] }];
  if (p.endsWith('/localPosts')) return [200, world.posts ? { localPosts: world.posts } : {}];
  // Publishing on Facebook and Instagram: `world.meta` keeps what was asked, `world.metaPages` the Pages the owner allowed.
  if (u.host === 'graph.facebook.com' && method !== 'GET' && !p.endsWith('/messages')) {
    const path = p.replace(/^\/v[\d.]+\//, ''); world.meta.push({ method, path, body: body ? JSON.parse(body) : null });
    if (world.metaFails) return [400, { error: { code: world.metaFails, message: 'no' } }];
    return [200, method === 'DELETE' ? { success: true } : path.endsWith('/photos') ? { id: '70', post_id: `7_${world.meta.length}` } : { id: path.endsWith('/feed') ? `7_${world.meta.length}` : path.endsWith('/media') ? '800' : '801' }];
  }
  if (p.endsWith('/800')) return [200, { status_code: 'FINISHED' }];
  if (/\/(7_\d+|801)$/.test(p)) return [200, { permalink_url: 'https://www.facebook.com/made', permalink: 'https://www.instagram.com/p/made/' }];
  if (p.endsWith('/me/accounts') && world.metaPages) return [200, { data: world.metaPages }];
  if (p.endsWith('/oauth/access_token')) return [200, { access_token: 'meta-secret' }];
  if (p.endsWith('/me/accounts')) return [200, { data: [{ id: '7', name: 'Test Page', access_token: 'page-secret', instagram_business_account: { id: '8', username: 'testbakery', followers_count: 820 } }] }];
  if (p.endsWith('/messages')) {
    if (world.whatsappFails) return [400, { error: { code: 1, message: 'refused' } }];
    const { to, template, interactive } = JSON.parse(body);
    if (interactive) { if (world.ownWordsFail) return [400, { error: { code: 131047, message: 'too late' } }]; world.sent.push({ to, name: 'link', text: interactive.body.text, url: interactive.action.parameters.url }); return [200, {}]; }
    const texts = template.components.map((c) => c.parameters.map((x) => x.text));
    world.sent.push({ to, code: texts[0]?.[0], name: template.name, values: texts[0] || [], button: texts[1]?.[0] }); return [200, {}]; }
  if (p.endsWith('/8/insights')) return world.reachFails ? [400, { error: { message: 'no' } }] : [200, { data: [{ name: 'reach', values: [{ value: 40, end_time: ago(1) }] }] }];
  if (p.endsWith('/8/media')) return [200, { data: [{ id: 'm1', caption: 'New cake', timestamp: ago(2), like_count: 12, comments_count: 3, permalink: 'https://www.instagram.com/p/x/' }] }];
  if (p.endsWith('/8')) return [200, { username: 'testbakery', followers_count: 830 }];
  if (p.endsWith('/7/published_posts')) return [200, { data: [{ message: 'Open today', created_time: ago(1), permalink_url: 'https://www.facebook.com/x' }] }];
  if (p.endsWith('/7')) return [200, { name: 'Test Page', followers_count: 410 }];
  return [404, { error: { message: `No stand-in for ${url}` } }];
}

const realFetch = globalThis.fetch;
globalThis.fetch = async (input, options = {}) => {
  const url = String(input.url || input);
  if (/^https?:\/\/localhost/.test(url)) return realFetch(input, options);
  world.calls.push(url);
  const [status, body] = reply(url, options.body, options);
  return Response.json(body, { status });
};

/** Confirms the number first, as the page does, then sends the form. */
export async function joinWith(post, context, action, body, headers) {
  if (action === 'start' || action === 'waitlist') {
    const res = await post('number-start', { phone: body.phone, invite: body.invite, words: body.words }, headers);
    if (res.status !== 200) return res;
    await withCode(res, post, context);
  }
  return withCode(await post(action, body, headers), post, context);
}

/** Types the code for a number that was just sent, so that tests about what comes after can start from a registration. */
export async function withCode(res, post, context) {
  const phone = res.body?.number?.phone;
  if (!phone || res.body.number.ready) return res;
  const { db } = await import('../netlify/lib/store.mjs'), { decrypt } = await import('../netlify/lib/security.mjs');
  const store = db(context), { code } = await store.getLogin('code', phone);
  const at = world.sent.findLastIndex((m) => m.to === `91${phone}` && m.code === decrypt(code));
  if (at >= 0) world.sent.splice(at, 1);
  const done = await post('number-verify', { code: decrypt(code) });
  await store.dropLogin('code', phone);
  return done;
}
