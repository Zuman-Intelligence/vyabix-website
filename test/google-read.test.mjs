import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';
import { after, afterEach, before, beforeEach, mock, test } from 'node:test';
import { startBlobs } from './harness.mjs';

const { default: handler, facts } = await import('../netlify/functions/google-read.mjs');
const { db } = await import('../netlify/lib/store.mjs');
const TEST = { deploy: { context: 'branch-deploy' } }, KEY = 'k'.repeat(48), place = 'ChIJ-test-place';
const info = {
  name: 'locations/2', title: 'Test Interiors', categories: { primaryCategory: { displayName: 'Interior designer', serviceTypes: [{ serviceTypeId: 's1', displayName: 'False ceiling' }] }, additionalCategories: [{ displayName: 'Glazier' }] },
  serviceItems: [{ structuredServiceItem: { serviceTypeId: 's1' } }, { freeFormServiceItem: { label: { displayName: 'Glass partition' } } }],
  regularHours: { periods: [{ openDay: 'MONDAY', openTime: { hours: 9, minutes: 30 }, closeTime: { hours: 19 } }] }, metadata: { placeId: place, hasVoiceOfMerchant: true },
};
let server, sent, noMedia;
before(async () => { server = await startBlobs(); });
after(() => server.stop());
beforeEach(async () => {
  Object.assign(process.env, { VYABIX_SEND_KEY: KEY, GOOGLE_READ_PLACES: place });
  await db(TEST).putToken('team', 'google', { refreshToken: 'team-refresh' });
  sent = []; noMedia = false; const real = globalThis.fetch;
  mock.method(console, 'error', () => {});
  mock.method(globalThis, 'fetch', async (url, init = {}) => {
    const u = String(url?.url ?? url);
    if (/localhost/.test(u)) return real(url, init);
    sent.push([init.method || 'GET', u]);
    if (u.includes('oauth2')) return Response.json({ access_token: 't' });
    if (u.includes('/v1/accounts?')) return Response.json({ accounts: [{ name: 'accounts/1' }] });
    if (u.includes('/accounts/1/locations?')) return Response.json({ locations: [info] });
    if (u.includes('/v1/locations/2?')) return Response.json(info);
    if (u.includes('/reviews?')) return Response.json({ averageRating: 4.5, totalReviewCount: 2, reviews: [{ reviewId: 'r1', starRating: 'FIVE', comment: 'Neat  work', createTime: '2026-12-01T00:00:00Z', reviewer: { displayName: 'Secret Person', profilePhotoUrl: 'https://x/p.jpg' } }] });
    if (u.includes('/media?')) return noMedia ? Response.json({ error: { status: 'PERMISSION_DENIED', message: 'no' } }, { status: 403 }) : Response.json({ totalMediaItemCount: 12, mediaItems: [{ mediaFormat: 'PHOTO', createTime: '2026-11-01T00:00:00Z' }] });
    if (u.includes('/localPosts?')) return Response.json({ localPosts: [{ summary: 'Design concept', createTime: '2026-12-28T00:00:00Z', state: 'LIVE' }] });
    if (u.includes('/searchkeywords/')) return Response.json({ searchKeywordsCounts: [{ searchKeyword: 'glass partition tiruppur', insightsValue: { value: '40' } }, { searchKeyword: 'acp work', insightsValue: { threshold: '15' } }] });
    return Response.json({ multiDailyMetricTimeSeries: [] });
  });
});
afterEach(() => { mock.restoreAll(); delete process.env.VYABIX_SEND_KEY; delete process.env.GOOGLE_READ_PLACES; });

async function ask(body = { place_id: place }, key = KEY) {
  const raw = JSON.stringify(body), at = String(Math.floor(Date.now() / 1000));
  const res = await handler(new Request('https://t.example/google-read', { method: 'POST', body: raw, headers: { 'x-vyabix-time': at, 'x-vyabix-signature': createHmac('sha256', key).update(`${at}.${raw}`).digest('hex') } }), TEST);
  return [res.status, await res.json()];
}

test('the whole profile in plain words, with a delete date and without who wrote a review', async () => {
  const [status, r] = await ask();
  assert.equal(status, 200);
  assert.deepEqual(r.facts, { name: 'Test Interiors', 'main category': 'Interior designer', 'additional categories': 'Glazier', services: 'False ceiling; Glass partition', hours: 'Monday 9:30 AM to 7:00 PM', verified: 'Yes' });
  assert.deepEqual(r.reviews.latest, [{ id: 'r1', stars: 5, text: 'Neat work', at: '2026-12-01T00:00:00Z', replied: false }]);
  assert.equal(Math.round((Date.parse(r.delete_by) - Date.parse(r.read_at)) / 864e5), 30);
  assert.deepEqual(r.searches, [{ words: 'glass partition tiruppur', people: 40 }, { words: 'acp work', people: 15, under: true }]);
  assert.doesNotMatch(JSON.stringify(r), /Secret|p\.jpg|refresh/);
  // It only reads: the one POST is Google's own sign-in.
  assert.deepEqual([...new Set(sent.filter(([m]) => m !== 'GET').map(([, u]) => new URL(u).host))], ['oauth2.googleapis.com']);
});
test('every day: only the reviews are asked for', async () => {
  const [, r] = await ask({ place_id: place, parts: 'reviews' });
  assert.equal(r.parts, 'reviews'); assert.equal(r.reviews.latest.length, 1); assert.equal('facts' in r, false);
  assert.equal(sent.some(([, u]) => /media|localPosts|performance/.test(u)), false);
  assert.equal((await ask({ place_id: place, parts: 'photos' }))[1].why, 'bad_request');
});
test('a part Google does not give is named, not shown as empty', async () => {
  noMedia = true;
  const [, r] = await ask();
  assert.equal(r.photos, null); assert.deepEqual(r.missing, ['media']);
});
test('refused: a wrong key, another shop, no list of shops, and a shop we do not manage', async () => {
  assert.equal((await ask(undefined, 'x'.repeat(48)))[0], 401);
  assert.equal((await ask({ place_id: 'ChIJ-another-shop' }))[1].why, 'shop_not_allowed');
  process.env.GOOGLE_READ_PLACES = 'all';
  assert.equal((await ask({ place_id: 'ChIJ-another-shop' }))[1].why, 'shop_not_managed');
  delete process.env.GOOGLE_READ_PLACES;
  assert.equal((await ask())[1].why, 'not_set_up');
});
test('without our sign-in nothing is read', async () => {
  await db(TEST).dropToken('team', 'google');
  assert.deepEqual((await ask())[1], { ok: false, why: 'google_sign_in' });
});
test('nothing on the profile gives no facts', () => { assert.deepEqual(facts(null), {}); assert.deepEqual(facts({}), { verified: 'No' }); });
test('a full read gives the health score and what each fix would add, by the same rules as sign-up', async () => {
  const [, r] = await ask();
  assert.equal(r.score.rules, 'health-1.3');
  assert.equal(typeof r.score.score, 'number');
  assert.ok(Array.isArray(r.score.gains) && r.score.gains.every((g) => g.points > 0));
  assert.deepEqual(Object.keys(r.score).sort(), ['gains', 'gaps', 'good', 'out_of', 'parts', 'rules', 'score']);
});
test('Botminds may say whether the website opens; anything else is refused', async () => {
  info.websiteUri = 'https://parked.example';
  try {
    const [, opens] = await ask({ place_id: place, site: 'opens' });
    const [, broken] = await ask({ place_id: place, site: 'broken' });
    assert.ok(broken.score.score < opens.score.score);
    assert.ok(broken.score.gains.some((g) => g.fix === 'website'));
    assert.equal((await ask({ place_id: place, site: 'maybe' }))[1].why, 'bad_request');
  } finally { delete info.websiteUri; }
});
