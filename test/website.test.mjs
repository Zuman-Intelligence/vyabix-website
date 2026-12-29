import assert from 'node:assert/strict';
import { beforeEach, test } from 'node:test';
import { resetWorld, world } from './harness.mjs';
const { crossCheck, isPublic, readWebsite, samePlace, ten, websiteFixes } = await import('../netlify/lib/website.mjs');
const { scoreProfile } = await import('../netlify/lib/score.mjs');
const { buildReport } = await import('../netlify/lib/report.mjs');
beforeEach(resetWorld);

const info = {
  title: 'Test Bakery', websiteUri: 'https://bakery.example/', phoneNumbers: { primaryPhone: '098430 12345' }, regularHours: { periods: [{ openDay: 'MONDAY' }] },
  storefrontAddress: { addressLines: ['12 DB Road'], sublocality: 'RS Puram', locality: 'Coimbatore', postalCode: '641002' },
};
const states = (rows) => Object.fromEntries(rows.map((r) => [r.name, r.state]));
const both = async (typed) => { const site = await readWebsite('https://bakery.example/'); return { site, rows: crossCheck(info, site, typed) }; };
const code = (c) => Object.assign(new Error(c), { code: c });

test('website: what is the same as Google, what differs and what is not there', async () => {
  const { site, rows } = await both({ instagram: 'testbakery', facebook: '' });
  assert.deepEqual([site.state, site.opens, site.secure, site.mobile, site.pages], ['ok', true, true, true, 2]);
  assert.deepEqual(states(rows), { 'Phone number': 'same', Address: 'same', 'Opening hours': 'missing', Instagram: 'broken' });
  world.site['/'] = world.site['/'].replace('+919843012345', '+919000011111').replace('<h1>', '<a href="https://instagram.com/other_shop/">x</a><h1>');
  world.site['/contact.html'] = '<p>88 Trichy Road, Singanallur,<br>Coimbatore, Tamil Nadu - 641005</p><p>Monday to Saturday 9 am to 8 pm</p>';
  const now = await both({ instagram: '@testbakery' });
  assert.deepEqual(states(now.rows), { 'Phone number': 'different', Address: 'different', 'Opening hours': 'good', Instagram: 'different' });
  const fixes = websiteFixes(now.site, now.rows);
  assert.equal(fixes[0].what, 'The phone number on your website is different from Google');
  assert.ok(fixes.every((f) => f.you && f.what && f.why && f.fix));
});

test('website: what we could not find out is never told as a problem', async () => {
  const quiet = async (answer) => { world.site['/'] = answer; const x = await both({ instagram: 'testbakery' }); return [x.site.state, x.rows.length, websiteFixes(x.site, x.rows).length]; };
  assert.deepEqual(await quiet({ status: 403 }), ['unknown', 0, 0], 'the site keeps programs out');
  assert.deepEqual(await quiet(code('ETIMEDOUT')), ['unknown', 0, 0]);
  assert.deepEqual(await quiet({ status: 301, to: 'http://169.254.169.254/latest' }), ['unknown', 0, 0], 'it leaves the shop\'s own address');
  assert.deepEqual(await quiet({ status: 302, to: 'https://bakery.example/' }), ['unknown', 0, 0], 'it goes round in circles');
  assert.deepEqual(await quiet('<html><head><meta name="viewport"></head><body><div id="root"></div></body></html>'), ['ok', 0, 0], 'the page is built by a script');
  assert.equal((await readWebsite('https://www.facebook.com/testbakery')).state, 'other');
  assert.equal((await readWebsite('http://127.0.0.1/')).state, 'unknown');
  assert.equal((await readWebsite('')).state, 'none');
});

test('website: a site that is down or not secure is told', async () => {
  world.site['/'] = code('ENOTFOUND');
  const down = await both(); assert.equal(down.site.state, 'down'); assert.equal(websiteFixes(down.site, down.rows)[0].level ?? websiteFixes(down.site, down.rows)[0].weight, 10);
  world.site['/'] = code('CERT_HAS_EXPIRED');
  const old = await both(); assert.deepEqual(websiteFixes(old.site, old.rows).map((f) => f.what), ['Your website isn\'t secure']);
});

test('website: only public addresses are opened', () => {
  for (const ip of ['10.1.2.3', '127.0.0.1', '169.254.169.254', '192.168.1.1', '172.20.0.1', '100.64.0.1', '0.0.0.0', '::1', 'fd00::1', 'fe80::1', '::ffff:127.0.0.1', '2002:7f00:1::']) assert.equal(isPublic(ip), false, ip);
  for (const ip of ['8.8.8.8', '172.15.0.1', '2606:4700::1111']) assert.equal(isPublic(ip), true, ip);
});

test('website: phone numbers and addresses are compared by what they mean', () => {
  assert.deepEqual(['+91 98430 12345', '098430-12345', '91 9843012345', '0422 2345678', '12345'].map(ten), ['9843012345', '9843012345', '9843012345', '4222345678', '']);
  assert.ok(samePlace('NO 148 D7, TTP Mill Main Road, Velampalayam, Tiruppur, 641652', '148 D7 TTP Mill Main Rd, 15 Velampalayam, Tiruppur - 641 652', 'Tiruppur') >= 0.5);
  assert.ok(samePlace('12 DB Road, RS Puram, Coimbatore', '88 Trichy Road, Singanallur, Coimbatore', 'Coimbatore') < 0.5);
});

test('score: the website\'s 11 points are earned by the website itself', async () => {
  const points = (site, rows) => { const s = scoreProfile({ info, reviews: { totalReviewCount: 0 }, site, rows }); return [s.parts.website.points, s.parts.website.weight, s.unmeasured.find((u) => u.name === 'Your website')?.points]; };
  const { site, rows } = await both();
  assert.deepEqual(points(site, rows), [11, 11, undefined]);
  assert.deepEqual(points({ ...site, mobile: false }, rows), [9, 11, undefined]);
  assert.deepEqual(points({ state: 'down' }, []), [3, 11, undefined]);
  assert.deepEqual(points({ state: 'unknown' }, []), [3, 3, 8], 'not seen: not counted, and shown as not measured');
  assert.deepEqual(points(undefined, []), [11, 11, undefined], 'as before without a website check');
  const none = scoreProfile({ info: { ...info, websiteUri: '' }, reviews: { totalReviewCount: 0 }, site: { state: 'none' }, rows: [] });
  assert.deepEqual([none.parts.website.points, none.parts.website.weight], [0, 11]);
  const report = buildReport({ info, site, rows });
  assert.equal(report.website.rows.length, 4);
  assert.ok(report.fixes.some((f) => f.you));
});
