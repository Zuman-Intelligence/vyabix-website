// Vyabix: puts one reply under one Google review. Botminds decides which: automatic for 3 to 5 stars when the owner chose that,
// otherwise only after the owner approved this exact text.
// It never writes over a reply that is already there, whoever wrote it, so asking twice is safe.
// This website checks that itself and doesn't take Botminds' word for it:
//   either the owner tapped Approve on WhatsApp under exactly this text for exactly this review (lib/owner-yes.mjs),
//   or the owner chose automatic replies on our site, and Google itself says the review has 3 stars or more.
//
// Settings in Netlify, separate from the ones for posts:
//   VYABIX_SEND_KEY, GOOGLE_CLIENT_ID, GOOGLE_CLIENT_SECRET, REGISTER_SECRET   already there for google-out.mjs
//   GOOGLE_REPLY_PLACES        Place IDs whose reviews we may answer, separated by commas. Left out: none. "all" when we go live.
//   GOOGLE_REPLY_DAILY_LIMIT   most replies in one day, all shops together. 20 if left out.

import { getStore } from "@netlify/blobs";
import { Stop, V4, google, need, read, shop, signedByBotminds, zumanSignIn } from "./google-out.mjs";
import { ownerSaidYes, yesStore } from "../lib/owner-yes.mjs";
import { autoReplies } from "../lib/registration.mjs";
import { allStopped } from "../lib/stop.mjs";
import { db } from "../lib/store.mjs";

export const config = { path: "/google-reply", method: "POST" };

const answer = (status, body) => Response.json(body, { status });
const same = (a, b) => String(a || "").replace(/\s+/g, " ").trim() === String(b || "").replace(/\s+/g, " ").trim();

export function clean(b) {
  const place = String(b?.place_id || ""), review = String(b?.review_id || ""), text = String(b?.text || "").trim();
  // Google takes 4096 bytes. A Tamil letter needs three, so this counts bytes. Links and phone numbers don't belong in a reply.
  if (!/^[\w-]{10,300}$/.test(place) || !/^[\w-]{5,300}$/.test(review) || text.length < 2 || Buffer.byteLength(text) > 4000 || /https?:|www\.|\d[\d\s-]{8,}\d/i.test(text)) return null;
  return { place, review, text };
}

const STARS = { ONE: 1, TWO: 2, THREE: 3, FOUR: 4, FIVE: 5 };

/**
 * Who allowed this reply: "owner" (tapped Approve under it), "automatic" (their own choice, 3 stars or more) or nobody.
 * Never automatic once an owner of the shop has sent STOP or their sign-up is closed (Siva's review, 31 Dec).
 */
export async function allowedBy(job, stars, owners, taps, stopped = new Map()) {
  for (const r of owners) if (await ownerSaidYes(taps, `91${r.phone}`, job.review, job.text)) return "owner";
  const still = (r) => autoReplies(r) && !r.closedAt && !stopped.has(r.phone);
  return stars >= 3 && owners.length && owners.every(still) ? "automatic" : "";
}

export async function reply(job, env, store, owners, taps, stopped = new Map()) {
  const spot = `${V4}${await shop(job.place, env, store)}/reviews/${job.review}`;
  const review = await read(spot, env), now = review.reviewReply?.comment;
  if (now) return same(now, job.text) ? { ok: true, state: "LIVE" } : { ok: false, why: "already_replied" };
  const by = await allowedBy(job, STARS[review.starRating] || 0, owners, taps, stopped);
  if (!by) return { ok: false, why: "not_approved" };
  const day = `reply-day/${new Date().toISOString().slice(0, 10)}/`;
  if ((await store.list({ prefix: day })).blobs.length >= (Number(env.GOOGLE_REPLY_DAILY_LIMIT) || 20)) return { ok: false, why: "daily_limit" };
  let r;
  try { r = await google(`${spot}/reply`, env, { comment: job.text }, "PUT"); } catch (e) {
    if (e instanceof Stop) throw e;
    throw new Stop("unclear");
  }
  if (r.ok) {
    await store.set(day + job.review, "1").catch((e) => console.error("The day's count was not saved:", e.name));
    return { ok: true, state: "LIVE", by };
  }
  console.error("Google refused the reply, code", r.status, r.back?.error?.status || "");
  throw new Stop(r.status >= 500 ? "unclear" : r.status === 429 ? "google_busy" : r.status === 401 || r.status === 403 ? "google_no_access" : r.status === 404 ? "gone" : "google_refused", r.status);
}

export default async (req, context) => {
  const raw = await req.text(), env = { ...process.env };
  if (raw.length > 20000 || !signedByBotminds(raw, req.headers.get("x-vyabix-time"), req.headers.get("x-vyabix-signature"), env.VYABIX_SEND_KEY)) return answer(401, { ok: false, why: "not_allowed" });
  let job = null;
  try { job = clean(JSON.parse(raw)); } catch { /* handled below */ }
  if (!job) return answer(400, { ok: false, why: "bad_request" });
  if (!need(env, "GOOGLE_CLIENT_ID", "GOOGLE_CLIENT_SECRET", "GOOGLE_REPLY_PLACES")) return answer(503, { ok: false, why: "not_set_up" });
  const allowed = env.GOOGLE_REPLY_PLACES.trim();
  if (allowed.toLowerCase() !== "all" && !allowed.split(",").map((p) => p.trim()).includes(job.place)) return answer(403, { ok: false, why: "shop_not_allowed" });
  env.GOOGLE_REFRESH_TOKEN = await zumanSignIn(context);
  if (!env.GOOGLE_REFRESH_TOKEN) return answer(200, { ok: false, why: "google_sign_in" });
  try {
    // The shop's own sign-ups on this site: their phone is the only one whose Approve counts, and their choice about automatic replies.
    const people = db(context);
    const owners = (await people.registrations()).filter((r) => r.google?.placeId === job.place && r.phone);
    return answer(200, await reply(job, env, getStore({ name: "google-out", consistency: "strong" }), owners, yesStore(), await allStopped(people)));
  } catch (e) {
    if (!(e instanceof Stop)) console.error("Unexpected:", e.name);
    return answer(200, { ok: false, why: e.why || "unclear", ...(e.code && { code: e.code }) });
  }
};
