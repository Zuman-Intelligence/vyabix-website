// Vyabix: puts one reply under one Google review. Botminds decides which: automatic for 3 to 5 stars when the owner chose that,
// otherwise only after the owner approved this exact text.
// It never writes over a reply that is already there, whoever wrote it, so asking twice is safe.
// Same signature, sign-in and list of shops (GOOGLE_ALLOWED_PLACES) as google-out.mjs. No new setting.

import { getStore } from "@netlify/blobs";
import { Stop, V4, google, need, read, shop, signedByBotminds, zumanSignIn } from "./google-out.mjs";

export const config = { path: "/google-reply", method: "POST" };

const answer = (status, body) => Response.json(body, { status });
const same = (a, b) => String(a || "").replace(/\s+/g, " ").trim() === String(b || "").replace(/\s+/g, " ").trim();

export function clean(b) {
  const place = String(b?.place_id || ""), review = String(b?.review_id || ""), text = String(b?.text || "").trim();
  // Google takes 4096 bytes. A Tamil letter needs three, so this counts bytes. Links and phone numbers don't belong in a reply.
  if (!/^[\w-]{10,300}$/.test(place) || !/^[\w-]{5,300}$/.test(review) || text.length < 2 || Buffer.byteLength(text) > 4000 || /https?:|www\.|\d[\d\s-]{8,}\d/i.test(text)) return null;
  return { place, review, text };
}

export async function reply(job, env, store) {
  const spot = `${V4}${await shop(job.place, env, store)}/reviews/${job.review}`;
  const now = (await read(spot, env)).reviewReply?.comment;
  if (now) return same(now, job.text) ? { ok: true, state: "LIVE" } : { ok: false, why: "already_replied" };
  let r;
  try { r = await google(`${spot}/reply`, env, { comment: job.text }, "PUT"); } catch (e) {
    if (e instanceof Stop) throw e;
    throw new Stop("unclear");
  }
  if (r.ok) return { ok: true, state: "LIVE" };
  console.error("Google refused the reply, code", r.status, r.back?.error?.status || "");
  throw new Stop(r.status >= 500 ? "unclear" : r.status === 429 ? "google_busy" : r.status === 401 || r.status === 403 ? "google_no_access" : r.status === 404 ? "gone" : "google_refused", r.status);
}

export default async (req, context) => {
  const raw = await req.text(), env = { ...process.env };
  if (raw.length > 20000 || !signedByBotminds(raw, req.headers.get("x-vyabix-time"), req.headers.get("x-vyabix-signature"), env.VYABIX_SEND_KEY)) return answer(401, { ok: false, why: "not_allowed" });
  let job = null;
  try { job = clean(JSON.parse(raw)); } catch { /* handled below */ }
  if (!job) return answer(400, { ok: false, why: "bad_request" });
  if (!need(env, "GOOGLE_CLIENT_ID", "GOOGLE_CLIENT_SECRET", "GOOGLE_ALLOWED_PLACES")) return answer(503, { ok: false, why: "not_set_up" });
  const allowed = env.GOOGLE_ALLOWED_PLACES.trim();
  if (allowed.toLowerCase() !== "all" && !allowed.split(",").map((p) => p.trim()).includes(job.place)) return answer(403, { ok: false, why: "shop_not_allowed" });
  env.GOOGLE_REFRESH_TOKEN = await zumanSignIn(context);
  if (!env.GOOGLE_REFRESH_TOKEN) return answer(200, { ok: false, why: "google_sign_in" });
  try { return answer(200, await reply(job, env, getStore({ name: "google-out", consistency: "strong" }))); } catch (e) {
    if (!(e instanceof Stop)) console.error("Unexpected:", e.name);
    return answer(200, { ok: false, why: e.why || "unclear", ...(e.code && { code: e.code }) });
  }
};
