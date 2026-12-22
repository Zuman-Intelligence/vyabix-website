// Presence Health Score (spec v2.4 §6.1), from the owner's connected Google profile.
//
// The spec weights are Profile 25, Reviews 25, Activity 15, Local visibility 20,
// Website and listings 10, Social 5. Local visibility and Social are not measured
// yet, so the score is the share of points earned over the parts that were
// measured. Each part is saved, so scores can be worked out again when the
// missing parts are added.
const STARS = { ONE: 1, TWO: 2, THREE: 3, FOUR: 4, FIVE: 5 };
const daysAgo = (t, now) => (now - Date.parse(t)) / 864e5;
const upTo = (value, target) => Math.min(1, value / target);

export function scoreProfile({ info, reviews, media, posts, performance }, now = Date.now()) {
  const parts = {};
  const facts = { good: [], gaps: [] };
  const photos = media?.mediaItems?.filter((m) => m.mediaFormat !== 'VIDEO') || [];
  const photoCount = media ? Math.max(media.totalMediaItemCount || 0, photos.length) : null;

  if (info) {
    const checks = [
      [5, info.metadata?.hasVoiceOfMerchant, 'Your profile is verified', 'Your Google profile is not verified yet'],
      [3, info.categories?.primaryCategory, null, 'No main category is set'],
      [2, info.categories?.additionalCategories?.length, null, 'Only one category is set. Adding more helps you show up for more searches'],
      [4, info.profile?.description, 'You have a business description', 'There is no business description'],
      [4, info.regularHours?.periods?.length, 'Your opening hours are filled in', 'Opening hours are missing'],
      [2, info.serviceItems?.length, null, 'No services are listed'],
      [2, info.phoneNumbers?.primaryPhone, null, 'There is no phone number'],
    ];
    if (photoCount !== null) checks.push([3, photoCount >= 10, `${photoCount} photos on your profile`, `Only ${photoCount} photo${photoCount === 1 ? '' : 's'} on your profile`]);
    const total = checks.reduce((s, c) => s + c[0], 0);
    const earned = checks.reduce((s, c) => s + (c[1] ? c[0] : 0), 0);
    parts.profile = { weight: 25, points: (25 * earned) / total };
    checks.forEach(([w, ok, good, gap]) => { if (ok && good) facts.good.push([w, good]); if (!ok) facts.gaps.push([w, gap]); });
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
    parts.reviews = { weight: 25, points };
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
    parts.activity = { weight: 15, points: 9 * upTo(recent, 8) + 6 * upTo(fresh, 10) };
    if (recent) facts.good.push([4, `${recent} Google post${recent === 1 ? '' : 's'} in the last 30 days`]);
    else facts.gaps.push([8, 'No Google post in the last 30 days']);
    if (!fresh) facts.gaps.push([5, 'No new photo in the last 3 months']);
  }

  if (info) {
    parts.website = { weight: 10, points: info.websiteUri ? 10 : 0 };
    if (info.websiteUri) facts.good.push([3, 'Your website link is on Google']);
    else facts.gaps.push([6, 'There is no website link on your profile']);
  }

  const measured = Object.values(parts);
  const enough = parts.profile && parts.reviews;
  const top = (list) => list.sort((a, b) => b[0] - a[0]).slice(0, 3).map((f) => f[1]);
  return {
    score: enough ? Math.round((100 * measured.reduce((s, p) => s + p.points, 0)) / measured.reduce((s, p) => s + p.weight, 0)) : null,
    parts: Object.fromEntries(Object.entries(parts).map(([k, p]) => [k, { weight: p.weight, points: Math.round(p.points * 10) / 10 }])),
    good: top(facts.good),
    gaps: top(facts.gaps),
    stats: {
      rating: reviews?.averageRating ?? null, reviews: reviews ? reviews.totalReviewCount || 0 : null, photos: photoCount,
      views: performance?.views ?? null, calls: performance?.calls ?? null,
      directions: performance?.directions ?? null, websiteClicks: performance?.websiteClicks ?? null,
    },
  };
}
