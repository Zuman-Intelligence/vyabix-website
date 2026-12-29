// The detailed report: what to fix, the profile checklist and the words customers searched.
// Everything comes from the owner's own Google sign-in. A part that Google refused is left out.
import { websiteFixes } from './website.mjs';

const DAYS = ['MONDAY', 'TUESDAY', 'WEDNESDAY', 'THURSDAY', 'FRIDAY', 'SATURDAY', 'SUNDAY'];
const LOW = ['ONE', 'TWO', 'THREE'];
const MAX_FIXES = 8;
const daysAgo = (t, now) => (now - Date.parse(t)) / 864e5;
const plural = (n, one, many = `${one}s`) => `${n.toLocaleString('en-IN')} ${n === 1 ? one : many}`;
const dayName = (d) => d[0] + d.slice(1).toLowerCase();

// Words that say nothing about what a shop sells.
const FILLER = new Set('a an and at best by for from good in me my near nearby nearest now number of on open or shop shops store stores the to top with contact phone address timings today'.split(' '));
const words = (s) => String(s || '').toLowerCase().split(/[^\p{L}\p{M}\p{N}]+/u).filter(Boolean);
const same = (a, b) => a === b || a === `${b}s` || b === `${a}s` || a === `${b}es` || b === `${a}es`;

/** Searches with a word that appears nowhere on the profile. `offer` is the search without place names, for the owner to judge. */
export function missingWords(info, searches) {
  const cats = [info.categories?.primaryCategory, ...(info.categories?.additionalCategories || [])].filter(Boolean);
  const types = new Map(cats.flatMap((c) => c.serviceTypes || []).map((t) => [t.serviceTypeId, t.displayName]));
  const services = (info.serviceItems || []).map((s) => s.freeFormServiceItem?.label?.displayName || types.get(s.structuredServiceItem?.serviceTypeId));
  const a = info.storefrontAddress || {};
  const place = words([...(a.addressLines || []), a.sublocality, a.locality, a.administrativeArea].join(' '));
  const known = words([info.title, info.profile?.description, ...cats.map((c) => c.displayName), ...services].join(' '));
  return searches.flatMap((s) => {
    const own = words(s.word).filter((w) => !FILLER.has(w) && !place.includes(w) && !/^\d+$/.test(w));
    return own.some((w) => !known.some((k) => same(k, w))) ? [{ ...s, offer: own.join(' ') }] : [];
  });
}

/** Splits searches into the shop's own name and everything else, so the two can be compared search by search. */
const isName = (info, s) => { const name = words(info?.title); return words(s.word).every((w) => name.includes(w)); };

export function buildReport({ info, reviews, media, posts, searches, site, rows = [] }, now = Date.now()) {
  const fixes = [];
  const add = (weight, what, why, fix) => fixes.push({ weight, what, why, fix });
  const photos = media?.mediaItems?.filter((m) => m.mediaFormat !== 'VIDEO') || [];
  const photoCount = media ? Math.max(media.totalMediaItemCount || 0, photos.length) : null;
  let listing = [];
  const found = searches || [];
  // Rare searches have no exact number and can add up, so this only compares the biggest search of each kind.
  const byName = found.find((s) => s.exact && isName(info, s)), others = found.filter((s) => !isName(info, s)), byOther = others.find((s) => s.exact) || others[0];
  const nameOnly = Boolean(info && byName && byName.people >= 10 && (!byOther || !byOther.exact || byOther.people * 2 <= byName.people));
  const tiles = [];

  if (info) {
    const open = new Set((info.regularHours?.periods || []).map((p) => p.openDay));
    listing = [
      ['Name', info.title], ['Verified', info.metadata?.hasVoiceOfMerchant], ['Main category', info.categories?.primaryCategory],
      ['Description', info.profile?.description], ['Services', info.serviceItems?.length], ['Opening hours', open.size],
      ['Phone', info.phoneNumbers?.primaryPhone], ['Website', info.websiteUri],
      ['Address or service area', info.storefrontAddress || info.serviceArea],
      ...(media ? [['10 or more photos', photoCount >= 10], ['Logo', photos.some((m) => ['LOGO', 'PROFILE'].includes(m.locationAssociation?.category))],
        ['Cover photo', photos.some((m) => m.locationAssociation?.category === 'COVER')]] : []),
    ].map(([name, ok]) => [name, Boolean(ok)]);

    if (nameOnly) {
      const sells = [info.categories?.primaryCategory, ...(info.categories?.additionalCategories || [])].map((c) => c?.displayName).filter(Boolean).slice(0, 3);
      const rest = !byOther ? 'Google saw no other search.' : byOther.exact ? `The biggest other search, "${byOther.word}", brought ${plural(byOther.people, 'person', 'people')}.` : `No other search brought ${byOther.people} people or more.`;
      add(10, 'No single service brings you many people yet', `Last month ${plural(byName.people, 'person', 'people')} searched "${byName.word}". ${rest}`,
        `plans your posts and services around what you sell${sells.length ? `: ${sells.join(', ')}` : ''}.`);
    }
    if (!info.metadata?.hasVoiceOfMerchant) add(10, 'Your profile isn\'t verified', 'Google shows verified shops more often, and nobody can post for you until this is done.', 'guides you through Google\'s check.');
    if (!open.size) add(8, 'Your opening hours are missing', 'Customers can\'t tell if you are open before they come.', 'adds your hours once you confirm them.');
    else if (open.size < 7 && !open.has(undefined)) {
      const closed = DAYS.filter((d) => !open.has(d)).map(dayName);
      if (closed.length <= 2) add(1, `Google shows you as closed on ${closed.join(' and ')}`, 'If that is right, there is nothing to do.', 'corrects your hours if you are open then.');
    }
    if (!info.phoneNumbers?.primaryPhone) add(8, 'There is no phone number', 'Customers can\'t call you from Google.', 'adds the number you give us.');
    if (!info.profile?.description) add(5, 'There is no business description', 'It tells customers and Google what you do.', 'writes one for you to approve.');
    if (!info.serviceItems?.length) add(5, 'No services are listed', 'Customers can\'t see what you offer.', 'adds the services you really offer, after you check the list.');
    if (!info.websiteUri) add(4, 'There is no website link', 'Customers who want to know more have nowhere to go.', 'adds your website or a page you already have.');
  }

  if (reviews) {
    const list = reviews.reviews || [], count = reviews.totalReviewCount || 0;
    const waiting = list.filter((r) => !r.reviewReply), low = waiting.filter((r) => LOW.includes(r.starRating)).length;
    const fresh = list.filter((r) => daysAgo(r.createTime, now) <= 90).length;
    if (count) {
      tiles.push([String(waiting.length), `of your latest ${plural(list.length, 'review')} without a reply`, waiting.length ? 'bad' : 'ok']);
      tiles.push([String(fresh), `new ${fresh === 1 ? 'review' : 'reviews'} in the last 3 months`, fresh >= 6 ? 'ok' : fresh ? 'warn' : 'bad']);
    }
    if (waiting.length) {
      add(low ? 9 : 7, `${plural(waiting.length, 'review')} ${waiting.length === 1 ? 'has' : 'have'} no reply`,
        `That is out of your latest ${list.length}.${low ? ` ${low === 1 ? 'One of them has' : `${low} of them have`} 3 stars or fewer, and new customers notice those.` : ' Google says helpful replies can help you stand out.'}`,
        'drafts each reply. You approve it before it goes out.');
    }
    if (!count) add(9, 'You have no Google reviews yet', 'Google looks at how many reviews you have and how good they are.', 'gives you a review link and a message to send your customers.');
    else if (fresh < 6) add(7, fresh ? `Only ${plural(fresh, 'new review')} in 3 months` : 'No new review in 3 months', `You have ${plural(count, 'review')} in all. New ones show customers that your shop is busy today.`, 'gives you a review link and a message to send your customers.');
  }

  if (posts && !(posts.localPosts || []).some((p) => daysAgo(p.createTime, now) <= 30)) {
    add(6, 'No Google post in the last 30 days', 'Posts show offers and news to people who find you.', 'sends you one post idea a day. You reply with a photo and tap Approve.');
  }
  if (media) {
    const newest = photos.length ? Math.floor(Math.min(...photos.map((p) => daysAgo(p.createTime, now)))) : null;
    if (photoCount < 10) add(5, photoCount ? `Only ${plural(photoCount, 'photo')} on your profile` : 'There are no photos on your profile', 'Photos show customers what you offer before they visit.', 'asks you for one photo a day on WhatsApp.');
    else if (newest > 90) add(5, `Your newest photo is ${Math.floor(newest / 30)} months old`, 'Fresh photos show customers what you sell today.', 'asks you for one photo a day on WhatsApp.');
  }

  const people = (s) => (s.exact ? plural(s.people, 'person', 'people') : `Under ${s.people}`);
  if (info) {
    for (const s of missingWords(info, found).filter((x) => x.exact).slice(0, 2)) {
      add(6, `Your profile doesn't mention "${s.offer}"`, `${people(s)} searched "${s.word}" last month and saw your shop.`, 'adds it to your services, only if you really offer it.');
    }
  }

  fixes.push(...websiteFixes(site, rows));
  fixes.sort((a, b) => b.weight - a.weight);
  const have = listing.filter((l) => l[1]).length;
  if (listing.length) tiles.push([`${have} of ${listing.length}`, 'profile details filled in', have === listing.length ? 'ok' : have / listing.length >= 0.7 ? 'warn' : 'bad']);
  const real = fixes.filter((f) => f.weight > 1).length;
  return {
    headline: nameOnly ? 'Your name brings people in. No single service does yet.' : real ? `${fixes[0].what}.` : listing.length ? 'Your profile is in good shape.' : '',
    tiles,
    fixes: fixes.slice(0, MAX_FIXES).map(({ weight, ...f }) => ({ ...f, level: weight >= 7 ? 'high' : weight >= 4 ? 'mid' : 'low' })),
    listing,
    // Google and the website side by side, for the owner to check.
    ...(site && { website: { state: site.state, address: site.address || '', opens: site.opens ?? null, secure: site.secure ?? null, mobile: site.mobile ?? null, rows } }),
    // The word, how many people, a number for the bar, and whether it is the shop's own name.
    words: found.slice(0, 6).map((s) => [s.word, people(s), s.people, isName(info, s)]),
    moreWords: Math.max(0, found.length - 6),
  };
}
