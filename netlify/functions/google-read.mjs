// Vyabix: reads one shop's Google Business Profile for our Botminds project. It only reads: nothing on Google can change here.
// It checks the request came from Botminds, uses the sign-in our team made with "Sign in as Vyabix", and saves nothing itself.
// Google lets its content be kept for 30 days at most, so every answer says when Botminds has to delete it.
// Botminds asks for "parts": "reviews" every day, and for everything once a week or just before it suggests a change.
// Of a reviewer only the first name is sent, so a reply can say "Thank you, Priya". Never the full name or the picture.
//
// Settings in Netlify:
//   VYABIX_SEND_KEY, GOOGLE_CLIENT_ID, GOOGLE_CLIENT_SECRET, REGISTER_SECRET   already there for google-out.mjs
//   GOOGLE_READ_PLACES   Place IDs we may read, separated by commas. Add "joined" for every shop whose owner joined and made us manager. Posting has its own list.

import { signedByBotminds } from "./google-out.mjs";
import { accessTokenFrom, listBusinesses, readProfile, readReviewsOnly } from "../lib/google.mjs";
import { allowedShop } from "../lib/our-shops.mjs";
import { db } from "../lib/store.mjs";

export const config = { path: "/google-read", method: "POST" };

const KEEP_DAYS = 30;
const answer = (status, body) => Response.json(body, { status, headers: { "cache-control": "no-store" } });
const line = (v, max) => { const s = String(v ?? "").replace(/\s+/g, " ").trim(); return s.length > max ? s.slice(0, max - 1) + "…" : s; };
const STARS = { ONE: 1, TWO: 2, THREE: 3, FOUR: 4, FIVE: 5 };

const clock = (t) => { const h = t?.hours || 0, m = String(t?.minutes || 0).padStart(2, "0"); return h === 24 ? "midnight" : `${h % 12 || 12}:${m} ${h < 12 ? "AM" : "PM"}`; };
const hours = (periods = []) => periods.filter((p) => p.openDay).map((p) => `${p.openDay[0]}${p.openDay.slice(1).toLowerCase()} ${clock(p.openTime)} to ${clock(p.closeTime)}`).join("; ");

/** The profile in plain words, one line for each part. A part that is empty on Google is left out. */
export function facts(info) {
  if (!info) return {};
  const main = info.categories?.primaryCategory, more = info.categories?.additionalCategories || [];
  const types = new Map([main, ...more].filter(Boolean).flatMap((c) => c.serviceTypes || []).map((t) => [t.serviceTypeId, t.displayName]));
  const services = (info.serviceItems || []).map((s) => s.freeFormServiceItem?.label?.displayName || types.get(s.structuredServiceItem?.serviceTypeId)).filter(Boolean);
  const a = info.storefrontAddress || {};
  const all = {
    name: info.title, "main category": main?.displayName, "additional categories": more.map((c) => c.displayName).filter(Boolean).join("; "),
    description: info.profile?.description, services: [...new Set(services)].join("; "), hours: hours(info.regularHours?.periods),
    phone: info.phoneNumbers?.primaryPhone, website: info.websiteUri,
    address: [...(a.addressLines || []), a.sublocality, a.locality, a.postalCode].filter(Boolean).join(", "),
    "service area": (info.serviceArea?.places?.placeInfos || []).map((p) => p.placeName).filter(Boolean).join("; "),
    verified: info.metadata?.hasVoiceOfMerchant ? "Yes" : "No",
  };
  return Object.fromEntries(Object.entries(all).map(([k, v]) => [k, line(v, 3000)]).filter(([, v]) => v));
}

/** "Priya R" gives "Priya". Initials, titles, shop names and Google's own placeholder give nothing: no name is better than a wrong one. */
export function firstName(reviewer) {
  if (!reviewer || reviewer.isAnonymous) return "";
  const parts = String(reviewer.displayName || "").trim().split(/[\s.]+/).filter((w) => [...w].length > 2);
  const name = parts[0] || "";
  return parts.length <= 3 && /^[\p{L}\p{M}]{3,15}$/u.test(name) && !/^(mrs?|dr|prof|adv|sri|shri|smt|the|google|user|sri|new|hotel|shop|store|stores|traders|company)$/i.test(name) ? name[0].toUpperCase() + name.slice(1).toLowerCase() : "";
}

/** The latest 50, and after them only the ones that still have no reply. */
const worth = (list) => [...list.slice(0, 50), ...list.slice(50).filter((x) => !x.reviewReply)];
const reviewsOf = (r) => r && {
  average: r.averageRating ?? null, total: r.totalReviewCount || 0,
  latest: worth(r.reviews || []).map((x) => ({ id: String(x.reviewId || x.name || "").split("/").at(-1), stars: STARS[x.starRating] || null, text: line(x.comment, 600), at: x.createTime || "", replied: Boolean(x.reviewReply), ...(firstName(x.reviewer) && { first_name: firstName(x.reviewer) }) })),
};
const dates = (now) => ({ ok: true, read_at: new Date(now).toISOString(), delete_by: new Date(now + KEEP_DAYS * 864e5).toISOString() });

export function shape(p, now = Date.now()) {
  const photos = (p.media?.mediaItems || []).filter((m) => m.mediaFormat !== "VIDEO"), newest = photos.map((m) => m.createTime).filter(Boolean).sort().at(-1);
  return {
    ...dates(now), parts: "all",
    facts: facts(p.info),
    // null: Google did not give this part, which is not the same as nothing there.
    reviews: reviewsOf(p.reviews),
    photos: p.media && { total: Math.max(p.media.totalMediaItemCount || 0, photos.length), newest: newest || "" },
    posts: p.posts && (p.posts.localPosts || []).slice(0, 20).map((x) => ({ at: x.createTime || "", text: line(x.summary, 300), state: x.state || "" })),
    last_30_days: p.performance,
    // Google hides small numbers: "under" is then only the upper limit.
    searches: p.searches && p.searches.slice(0, 40).map((s) => ({ words: line(s.word, 120), people: s.people, ...(!s.exact && { under: true }) })),
    missing: Object.keys(p).filter((k) => k !== "problems" && p[k] === null),
  };
}

async function read(place, parts, context) {
  let signIn = "";
  try { signIn = (await db(context).getToken("team", "google"))?.refreshToken || ""; } catch (e) { console.error("Zuman's Google sign-in could not be read:", e.name); }
  if (!signIn) return { ok: false, why: "google_sign_in" };
  let token;
  try { token = await accessTokenFrom(signIn); } catch (e) { return { ok: false, why: e.reason === "invalid_grant" ? "google_sign_in" : "google_busy" }; }
  const shop = (await listBusinesses(token)).find((b) => b.placeId === place);
  if (!shop) return { ok: false, why: "shop_not_managed" };
  if (parts === "reviews") return { ...dates(Date.now()), parts, reviews: reviewsOf(await readReviewsOnly(token, shop)) };
  const profile = await readProfile(token, shop);
  if (profile.problems.length) console.error("google-read, not given:", profile.problems.map((x) => x.split(":")[0]).join(", "));
  // Older reviews may wait for a reply too.
  if (profile.reviews?.nextPageToken) profile.reviews = await readReviewsOnly(token, shop).catch(() => profile.reviews);
  return profile.info ? shape(profile) : { ok: false, why: "google_busy" };
}

export default async (req, context) => {
  const raw = await req.text(), env = process.env;
  if (raw.length > 2000 || !signedByBotminds(raw, req.headers.get("x-vyabix-time"), req.headers.get("x-vyabix-signature"), env.VYABIX_SEND_KEY)) return answer(401, { ok: false, why: "not_allowed" });
  let place = "", parts = "";
  try { const b = JSON.parse(raw); place = String(b.place_id || ""); parts = b.parts ?? "all"; } catch { /* handled below */ }
  if (!/^[\w-]{10,300}$/.test(place) || !["all", "reviews"].includes(parts)) return answer(400, { ok: false, why: "bad_request" });
  const allowed = String(env.GOOGLE_READ_PLACES || "").trim();
  if (!allowed) return answer(503, { ok: false, why: "not_set_up" });
  if (!(await allowedShop(allowed, db(context), place, context))) return answer(403, { ok: false, why: "shop_not_allowed" });
  try { return answer(200, await read(place, parts, context)); } catch (e) {
    console.error("google-read:", e.status || "", e.reason || e.name);
    return answer(200, { ok: false, why: "google_busy" });
  }
};
