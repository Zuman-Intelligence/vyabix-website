import assert from 'node:assert/strict';
import { test } from 'node:test';

const { scoreProfile, gainsOf, descriptionProblem, nameExtra, RULES } = await import('../netlify/lib/score.mjs');

const now = Date.now(), t = (d) => new Date(now - d * 864e5).toISOString();
const info = {
  title: 'Test Interiors', metadata: { hasVoiceOfMerchant: true }, categories: { primaryCategory: {}, additionalCategories: [{}] },
  profile: { description: 'Interior work for homes and offices in Tiruppur.' }, regularHours: { periods: [{}] }, serviceItems: [{}],
  phoneNumbers: { primaryPhone: '1' }, websiteUri: 'https://example.com',
};
const reviews = { averageRating: 5, totalReviewCount: 80, reviews: [{ createTime: t(1), reviewReply: {} }] };
const media = { mediaItems: Array.from({ length: 12 }, () => ({ createTime: t(5) })) };
const posts = { localPosts: Array.from({ length: 9 }, () => ({ createTime: t(5) })) };
const full = { info, reviews, media, posts };

test('rules 1.3: a full, clean profile still scores 81 of 81 and names its rules', () => {
  const r = scoreProfile(full, now);
  assert.deepEqual([r.rules, r.score, r.outOf, r.exact], [RULES, 81, 81, 81]);
});

test('a description counts only when it follows Google rules', () => {
  assert.equal(descriptionProblem('Lead generation in Tiruppur. CALL NOW'), 'call to action');
  assert.equal(descriptionProblem('We offer a money-back guarantee.'), 'offer');
  assert.equal(descriptionProblem('Visit www.shop.in'), 'link');
  assert.equal(descriptionProblem('Ring 90000 12345'), 'link');
  assert.equal(descriptionProblem('Interior work for homes in Tiruppur.'), '');
  // Plain lines are not offers (Siva's review): only real promotions count.
  assert.equal(descriptionProblem('We offer interior design in Tiruppur.'), '');
  assert.equal(descriptionProblem('We guarantee neat work.'), '');
  for (const t of ['20% off this month', 'Diwali offer on paints', 'Free trial for 7 days', 'Discounted rates', 'Offer valid till Sunday']) assert.equal(descriptionProblem(t), 'offer', t);
  const bad = scoreProfile({ ...full, info: { ...info, profile: { description: 'Best leads. CALL NOW' } } }, now);
  assert.ok(bad.exact < 81);
  assert.ok(bad.gaps.some((g) => /does not allow/.test(g)));
});

test('the name counts only without words added to it', () => {
  assert.equal(nameExtra('Sample Studio| Digital Marketing Agency'), 'Digital Marketing Agency');
  assert.equal(nameExtra('Sri Ram - Interiors'), 'Interiors');
  assert.equal(nameExtra('A-One Interiors'), '');
  // After a dash, the shop's own town or area is fine; a "|" never is.
  const at = { locality: 'Tiruppur', administrativeArea: 'Tamil Nadu', addressLines: ['12 Main Road', 'Avinashi'] };
  assert.equal(nameExtra('Sri Murugan Stores - Tiruppur', at), '');
  assert.equal(nameExtra('Sri Murugan Stores - Avinashi, Tiruppur', at), '');
  assert.equal(nameExtra('Sri Murugan Stores - Best Grocery', at), 'Best Grocery');
  assert.equal(nameExtra('Sri Murugan Stores | Tiruppur', at), 'Tiruppur');
  assert.ok(scoreProfile({ ...full, info: { ...info, title: 'Test | Best interiors' } }, now).exact < 81);
});

test('a website link that Botminds found broken counts as no link; without a check it counts as before', () => {
  assert.equal(scoreProfile(full, now).exact, 81);
  const broken = scoreProfile(full, now, { site: 'broken' });
  assert.equal(broken.exact, 70);
  assert.ok(broken.gaps.includes('Your website link does not open properly'));
});

test('gains: what each fix adds, by the same rules, biggest first, and nothing for what is already fine', () => {
  assert.deepEqual(gainsOf(full, now), []);
  const weak = {
    info: { ...info, title: 'Test | Best', profile: { description: 'Leads guaranteed. CALL NOW' }, categories: { primaryCategory: {} } },
    reviews: { averageRating: 5, totalReviewCount: 11, reviews: [{ createTime: t(100), reviewReply: {} }, { createTime: t(120) }] },
    media: { totalMediaItemCount: 27, mediaItems: [{ createTime: t(200) }] },
    posts: { localPosts: [{ createTime: t(1) }] },
  };
  const gains = gainsOf(weak, now, { site: 'broken' });
  const fix = Object.fromEntries(gains.map((g) => [g.fix, g.points]));
  assert.equal(fix.website, 11);
  for (const k of ['description', 'name', 'category', 'review_replies', 'post', 'photo']) assert.ok(fix[k] > 0, k);
  assert.deepEqual(gains.map((g) => g.points), [...gains.map((g) => g.points)].sort((a, b) => b - a));
  // Each gain is real: applying it moves the exact score by that much.
  const before = scoreProfile(weak, now, { site: 'broken' }).exact;
  assert.equal(Math.round((scoreProfile(weak, now).exact - before) * 10) / 10, fix.website);
});

test('nothing to score gives no gains', () => {
  assert.deepEqual(gainsOf({ info: null, reviews: null, media: null, posts: null }, now), []);
});
