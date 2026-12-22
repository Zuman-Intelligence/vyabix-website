// A local Blobs server plus stand-ins for Google and Meta, used by the tests and `npm run dev`.
import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setEnvironmentContext } from '@netlify/blobs';
import { BlobsServer } from '@netlify/blobs/server';

Object.assign(process.env, {
  REGISTER_SECRET: 'local-secret-for-tests-only-000', TEAM_KEY: 'local-team-key', INVITE_CODES: 'friends',
  GOOGLE_CLIENT_ID: 'gid', GOOGLE_CLIENT_SECRET: 'gsecret', GOOGLE_TESTING: '1', GOOGLE_PLACES_KEY: 'places-secret',
});

export async function startBlobs() {
  const server = new BlobsServer({ directory: await mkdtemp(join(tmpdir(), 'blobs-')), token: 'local' });
  const { port } = await server.start();
  const url = `http://localhost:${port}`;
  setEnvironmentContext({ apiURL: url, edgeURL: url, uncachedEdgeURL: url, siteID: 'local', token: 'local' });
  return server;
}

const ago = (days) => new Date(Date.now() - days * 864e5).toISOString();
const idToken = (email) => `x.${Buffer.from(JSON.stringify({ email, sub: '42' })).toString('base64url')}.x`;
const bakery = {
  name: 'locations/11', title: 'Test Bakery', websiteUri: 'https://bakery.example/', storefrontAddress: { sublocality: 'RS Puram', locality: 'Coimbatore' },
  categories: { primaryCategory: { displayName: 'Bakery' } }, phoneNumbers: { primaryPhone: '098430 12345' },
  regularHours: { periods: [{}] }, metadata: { hasVoiceOfMerchant: true, placeId: 'ChIJ-test-bakery' },
};

/** Change these in a test to act out different answers. */
export const world = {};
export function resetWorld() {
  Object.assign(world, {
    email: 'shop@gmail.com', scope: 'openid https://www.googleapis.com/auth/business.manage', refreshFails: false, reviewsFail: false, v4Off: false, placesFail: false,
    locations: [bakery, { ...bakery, name: 'locations/12', title: 'Test Bakery Express', metadata: {} }], calls: [],
  });
}
resetWorld();

function reply(url, body) {
  const u = new URL(url), p = u.pathname;
  if (u.host === 'oauth2.googleapis.com') {
    if (body.get('grant_type') === 'refresh_token' && world.refreshFails) return [400, { error: 'invalid_grant' }];
    return [200, { access_token: 'at', refresh_token: 'super-secret-refresh', scope: world.scope, id_token: idToken(world.email) }];
  }
  if (u.host === 'mybusinessaccountmanagement.googleapis.com') return [200, { accounts: [{ name: 'accounts/1' }, { name: 'accounts/2' }] }];
  if (u.host === 'mybusinessbusinessinformation.googleapis.com') return [200, p.endsWith('/locations') ? { locations: world.locations } : bakery];
  if (u.host === 'businessprofileperformance.googleapis.com') {
    return [200, { multiDailyMetricTimeSeries: [{ dailyMetricTimeSeries: u.searchParams.getAll('dailyMetrics').map((m) => ({ dailyMetric: m, timeSeries: { datedValues: [{ value: '10' }, {}, { value: '5' }] } })) }] }];
  }
  if (u.host === 'places.googleapis.com') {
    if (world.placesFail) return [403, { error: { status: 'PERMISSION_DENIED', message: 'Billing is off' } }];
    const { input } = JSON.parse(body);
    const place = (placeId, name, where) => ({ placePrediction: { placeId, structuredFormat: { mainText: { text: name }, secondaryText: { text: where } } } });
    return [200, /bakery/i.test(input) ? { suggestions: [place('ChIJ-test-bakery', 'Test Bakery', 'DB Road, RS Puram, Coimbatore, Tamil Nadu'), place('ChIJ-other-bakery', 'Test Bakery and Sweets', 'Gandhipuram, Coimbatore, Tamil Nadu')] } : {}];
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
  if (p.endsWith('/media')) return [200, { totalMediaItemCount: 38, mediaItems: [{ mediaFormat: 'PHOTO', createTime: ago(20) }] }];
  if (p.endsWith('/localPosts')) return [200, {}];
  if (p.endsWith('/oauth/access_token')) return [200, { access_token: 'meta-secret' }];
  if (p.endsWith('/me/accounts')) return [200, { data: [{ id: '7', name: 'Test Page', access_token: 'page-secret', instagram_business_account: { id: '8', username: 'testbakery', followers_count: 820 } }] }];
  return [404, { error: { message: `No stand-in for ${url}` } }];
}

const realFetch = globalThis.fetch;
globalThis.fetch = async (input, options = {}) => {
  const url = String(input.url || input);
  if (/^https?:\/\/localhost/.test(url)) return realFetch(input, options);
  world.calls.push(url);
  const [status, body] = reply(url, options.body);
  return Response.json(body, { status });
};
