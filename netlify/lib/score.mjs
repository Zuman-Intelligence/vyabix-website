// Presence Health Score (trial spec 1.2 §6.1), from the owner's connected Google profile.
//
// The points of a part that is not measured are not spread over the others, so
// the score is out of the parts that were measured: 81 while nearby shops can't
// be read. Each part is saved, so scores can be worked out again later.
const PARTS = {
  profile: [27, 'Your profile details'], reviews: [27, 'Your reviews'], activity: [16, 'Your posts and new photos'],
  nearby: [19, 'Nearby shops'], website: [11, 'Your website link'],
};
const STARS = { ONE: 1, TWO: 2, THREE: 3, FOUR: 4, FIVE: 5 };

// Rules 1.3 (proposed): the score looks at quality, not only at whether something is there.
// A description counts only if it follows Google's rules, the name only without words added to it,
// and the website link only if it opens (when Botminds has checked it).
export const RULES = 'health-1.3';
const LINK = /https?:\/\/|www\.|\S+@\S+\.\w|\+?\d[\d\s-]{8,}\d/i;
const ACTION = /\b(?:call|whatsapp|message|contact|book|order|visit|enquire|dm)\s+(?:us\s+)?(?:now|today|immediately)\b/i;
// Only real promotions: "We offer interior design" or "We guarantee neat work" are plain lines and pass (Siva's review, 31 Dec).
const OFFER = new RegExp([
  'money[\\s-]*back', '\\d+\\s*%\\s*(?:off|discount)', '\\bdiscount(?:s|ed)?\\b', '\\bfree\\s+trial\\b', '\\bfree\\s+\\w+\\s+offer\\b',
  '\\b(?:special|limited|festive|festival|launch|introductory|new\\s+year|diwali|pongal|combo|seasonal)\\s+offers?\\b',
  '\\boffers?\\s+(?:valid|ends?|price|till|until|for\\s+a\\s+limited)\\b',
].join('|'), 'i');

/** What in a description Google does not allow there: '' when nothing. */
export function descriptionProblem(text) {
  if (!text) return '';
  if (LINK.test(text)) return 'link';
  if (ACTION.test(text)) return 'call to action';
  if (OFFER.test(text)) return 'offer';
  return '';
}

const wordsOf = (t) => String(t || '').toLowerCase().match(/[\p{L}\p{N}]+/gu) || [];

/**
 * Words after the business name, like "Shop | Best interiors": '' when none.
 * After a dash, the shop's own town or area from its Google address is not counted, so "Sri Murugan Stores - Tiruppur" passes (Siva's review, 31 Dec).
 */
export function nameExtra(title, address) {
  const text = String(title || '');
  const cut = text.split(/\s*[|\uFF5C]\s*|\s+[-\u2013\u2014]\s+/);
  if (cut.length < 2 || !cut[0].trim()) return '';
  const extra = cut.slice(1).join(' ').trim();
  // A "|" is never part of a real name; only a dash before the shop's own town or area is allowed.
  if (/[|\uFF5C]/.test(text)) return extra;
  const place = new Set([address?.sublocality, address?.locality, address?.administrativeArea, ...(address?.addressLines || [])].flatMap(wordsOf));
  const words = wordsOf(extra);
  return words.length && words.every((w) => place.has(w)) ? '' : extra;
}
const daysAgo = (t, now) => (now - Date.parse(t)) / 864e5;
const upTo = (value, target) => Math.min(1, value / target);

/**
 * quality.site: 'opens' or 'broken' when Botminds has checked the website link; left out, a link counts as it did before.
 */
export function scoreProfile({ info, reviews, media, posts, performance }, now = Date.now(), quality = {}) {
  const parts = {};
  const facts = { good: [], gaps: [] };
  const photos = media?.mediaItems?.filter((m) => m.mediaFormat !== 'VIDEO') || [];
  const photoCount = media ? Math.max(media.totalMediaItemCount || 0, photos.length) : null;

  if (info) {
    const checks = [
      [5, info.metadata?.hasVoiceOfMerchant, 'Your profile is verified', 'Your Google profile is not verified yet'],
      [3, info.categories?.primaryCategory, null, 'No main category is set'],
      [2, info.categories?.additionalCategories?.length, null, null],
      [4, info.profile?.description && !descriptionProblem(info.profile.description), 'You have a business description',
        info.profile?.description ? 'Your description has an offer, a link or a call to action, which Google does not allow there' : 'There is no business description'],
      [4, info.regularHours?.periods?.length, 'Your opening hours are filled in', 'Opening hours are missing'],
      [2, info.serviceItems?.length, null, 'No services are listed'],
      [2, info.phoneNumbers?.primaryPhone, null, 'There is no phone number'],
    ];
    if (info.title) checks.push([2, !nameExtra(info.title, info.storefrontAddress), null, 'Your Google name has words added to the business name']);
    if (photoCount !== null) checks.push([3, photoCount >= 10, `${photoCount} photos on your profile`, `Only ${photoCount} photo${photoCount === 1 ? '' : 's'} on your profile`]);
    const total = checks.reduce((s, c) => s + c[0], 0);
    const earned = checks.reduce((s, c) => s + (c[1] ? c[0] : 0), 0);
    parts.profile = earned / total;
    checks.forEach(([w, ok, good, gap]) => { if (ok && good) facts.good.push([w, good]); if (!ok && gap) facts.gaps.push([w, gap]); });
  }

  if (reviews) {
    const list = reviews.reviews || [];
    const count = reviews.totalReviewCount || 0;
    const rating = reviews.averageRating || (list.length ? list.reduce((s, r) => s + (STARS[r.starRating] || 0), 0) / list.length : 0);
    const newest = list.length ? Math.min(...list.map((r) => daysAgo(r.createTime, now))) : Infinity;
    const unanswered = list.filter((r) => !r.reviewReply).length;
    const replied = list.length ? 1 - unanswered / list.length : 0;
    const points = count
      ? 8 * Math.max(0, Math.min(1, (rating - 3) / 1.7)) + 6 * upTo(count, 50) + (newest <= 30 ? 5 : newest <= 90 ? 3 : 0) + 6 * replied
      : 0;
    parts.reviews = points / 25;
    if (!count) facts.gaps.push([9, 'You have no Google reviews yet']);
    else {
      if (rating >= 4.2) facts.good.push([8, `${rating.toFixed(1)} rating from ${count} review${count === 1 ? '' : 's'}`]);
      if (unanswered) facts.gaps.push([7, `${unanswered} of your last ${list.length} review${list.length === 1 ? '' : 's'} ${unanswered === 1 ? 'has' : 'have'} no reply`]);
      else facts.good.push([7, 'Every recent review has a reply']);
      if (newest > 90) facts.gaps.push([5, 'No new review in the last 3 months']);
    }
  }

  // Activity needs both answers: with only one, half of it would look like zero.
  if (posts && media) {
    const recent = (posts.localPosts || []).filter((p) => daysAgo(p.createTime, now) <= 30).length;
    const fresh = photos.filter((m) => daysAgo(m.createTime, now) <= 90).length;
    parts.activity = (9 * upTo(recent, 8) + 6 * upTo(fresh, 10)) / 15;
    if (recent) facts.good.push([4, `${recent} Google post${recent === 1 ? '' : 's'} in the last 30 days`]);
    else facts.gaps.push([8, 'No Google post in the last 30 days']);
    if (!fresh) facts.gaps.push([5, 'No new photo in the last 3 months']);
  }

  if (info) {
    const opens = info.websiteUri && quality.site !== 'broken';
    parts.website = opens ? 1 : 0;
    if (opens) facts.good.push([3, 'Your website link is on Google']);
    else facts.gaps.push([6, info.websiteUri ? 'Your website link does not open properly' : 'There is no website link on your profile']);
  }

  const measured = Object.keys(parts);
  const enough = 'profile' in parts && 'reviews' in parts;
  const top = (list) => list.sort((a, b) => b[0] - a[0]).slice(0, 3).map((f) => f[1]);
  const exact = enough ? measured.reduce((s, k) => s + PARTS[k][0] * parts[k], 0) : null;
  return {
    rules: RULES,
    score: exact === null ? null : Math.round(exact),
    exact: exact === null ? null : Math.round(exact * 10) / 10,
    outOf: measured.reduce((s, k) => s + PARTS[k][0], 0),
    unmeasured: Object.keys(PARTS).filter((k) => !(k in parts)).map((k) => ({ name: PARTS[k][1], points: PARTS[k][0] })),
    parts: Object.fromEntries(measured.map((k) => [k, { weight: PARTS[k][0], points: Math.round(PARTS[k][0] * parts[k] * 10) / 10 }])),
    good: top(facts.good),
    gaps: top(facts.gaps),
    stats: {
      rating: reviews?.averageRating ?? null, reviews: reviews ? reviews.totalReviewCount || 0 : null, photos: photoCount,
      views: performance?.views ?? null, calls: performance?.calls ?? null,
      directions: performance?.directions ?? null, websiteClicks: performance?.websiteClicks ?? null,
    },
  };
}

/**
 * What each fix would add to the score, worked out with the same rules: only fixes that add points, the biggest first.
 * Botminds shows the owner these points, and shows a fix that adds none as a Google rule instead.
 */
export function gainsOf(profile, now = Date.now(), quality = {}) {
  const base = scoreProfile(profile, now, quality).exact;
  if (base === null || !profile.info) return [];
  const at = new Date(now).toISOString(), info = profile.info;
  const fixes = {
    description: () => { if (descriptionProblem(info.profile?.description) || !info.profile?.description) return { info: { ...info, profile: { ...info.profile, description: 'A clear description.' } } }; },
    name: () => { if (nameExtra(info.title, info.storefrontAddress)) return { info: { ...info, title: 'Name' } }; },
    website: () => { if (!info.websiteUri) return { info: { ...info, websiteUri: 'https://example.com' } }; if (quality.site === 'broken') return { quality: { ...quality, site: 'opens' } }; },
    category: () => { if (!info.categories?.additionalCategories?.length) return { info: { ...info, categories: { ...info.categories, additionalCategories: [{}] } } }; },
    review_replies: () => { const list = profile.reviews?.reviews || []; if (list.some((r) => !r.reviewReply)) return { reviews: { ...profile.reviews, reviews: list.map((r) => ({ ...r, reviewReply: r.reviewReply || {} })) } }; },
    post: () => { if (profile.posts) return { posts: { ...profile.posts, localPosts: [{ createTime: at }, ...(profile.posts.localPosts || [])] } }; },
    photo: () => { if (profile.media) return { media: { ...profile.media, totalMediaItemCount: (profile.media.totalMediaItemCount || 0) + 1, mediaItems: [{ mediaFormat: 'PHOTO', createTime: at }, ...(profile.media.mediaItems || [])] } }; },
  };
  const out = [];
  for (const [fix, change] of Object.entries(fixes)) {
    const c = change();
    if (!c) continue;
    const { quality: q, ...parts } = c;
    const after = scoreProfile({ ...profile, ...parts }, now, q || quality).exact;
    const points = Math.round((after - base) * 10) / 10;
    if (points > 0) out.push({ fix, points });
  }
  return out.sort((a, b) => b.points - a.points);
}
