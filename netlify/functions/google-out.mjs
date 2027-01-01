// Vyabix: puts one approved post on a shop's Google Business Profile.
// Put this file in netlify/functions/ next to the WhatsApp files. It uses @netlify/blobs, like whatsapp-out.mjs.
// It checks the request came from our Botminds project, adds Zuman's Google key and passes it to Google.
// It also checks the owner's yes itself (lib/owner-yes.mjs): the shop's own owner tapped Approve on WhatsApp under exactly this caption and
// this picture, in the last 24 hours, hasn't taken it back, hasn't sent STOP and is still signed up. One yes gives one post.
// Otherwise "why" is: not_approved, approval_expired, already_posted (this yes was used by another job) or no_owner (nobody signed up for this shop, or they left).
// Zuman is manager of every shop, so one Google sign-in works for all of them.
//
// It uses the sign-in our team already made with "Sign in as Vyabix" on /register/team/, so there is no second Google key.
// A post may ask for a Call now button: Google calls the phone number of the profile itself, so no number is ever sent.
//
// Settings in Netlify:
//   VYABIX_SEND_KEY, GOOGLE_CLIENT_ID, GOOGLE_CLIENT_SECRET, REGISTER_SECRET   already there for the other files
//   GOOGLE_ALLOWED_PLACES   Place IDs we may post to, separated by commas. Add "joined" for every shop whose owner joined and made us manager (lib/our-shops.mjs).
//   GOOGLE_DAILY_LIMIT      most posts in one day, all shops together. 100 if left out.

import { createHmac, createHash, randomUUID, timingSafeEqual } from "node:crypto";
import { getStore } from "@netlify/blobs";
import { allowedShop } from "../lib/our-shops.mjs";
import { yesForPost, yesStore } from "../lib/owner-yes.mjs";
import { allStopped } from "../lib/stop.mjs";
import { db } from "../lib/store.mjs";

export const config = { path: "/google-out", method: "POST" };

export const V4 = "https://mybusiness.googleapis.com/v4/";
const hash = (s) => createHash("sha256").update(String(s)).digest();
const answer = (status, body) => Response.json(body, { status });
export const need = (env, ...names) => names.every((n) => String(env[n] || "").trim());

export function signedByBotminds(raw, at, signature, key, now = Date.now()) {
  if (!key || key.length < 40 || !/^\d{10}$/.test(at || "") || Math.abs(now / 1000 - Number(at)) > 300) return false;
  return timingSafeEqual(hash(signature || ""), hash(createHmac("sha256", key).update(`${at}.${raw}`).digest("hex")));
}

// Only a photo post, a text post or a video, with a file from our own link or from Google itself.
export function clean(b, site) {
  const id = String(b?.job_id || ""), place = String(b?.place_id || ""), kind = b?.kind, text = String(b?.text || "").trim(), media = String(b?.media || ""), button = b?.button ?? "";
  if (!id || id.length > 200 || !/^[\w-]{10,300}$/.test(place) || !["post", "video"].includes(kind) || text.length > 1500) return null;
  if (media) {
    let u;
    try { u = new URL(media); } catch { return null; }
    const ours = u.host === site && u.pathname.startsWith(`/vyabix-media/${kind === "video" ? "video" : "photo"}/`);
    const googles = kind === "post" && /^lh\d\.googleusercontent\.com$/.test(u.host);
    if (u.protocol !== "https:" || (!ours && !googles)) return null;
  }
  if (kind === "video" ? !media : !text) return null;
  // "button": "call" adds Google's own Call now button. Any other button is refused, never left out silently.
  if (button !== "" && (button !== "call" || kind !== "post")) return null;
  return { id, place, kind, text, media, button, language: /[\u0b80-\u0bff]/.test(text) ? "ta" : "en" };
}

export class Stop extends Error { constructor(why, code) { super(why); this.why = why; this.code = code; } }

let saved = { token: "", until: 0, from: "" };
async function accessToken(env) {
  const from = hash(env.GOOGLE_REFRESH_TOKEN + env.GOOGLE_CLIENT_ID).toString("hex");
  if (saved.from === from && saved.until > Date.now()) return saved.token;
  const res = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST", redirect: "manual", signal: AbortSignal.timeout(10000),
    body: new URLSearchParams({ grant_type: "refresh_token", client_id: env.GOOGLE_CLIENT_ID.trim(), client_secret: env.GOOGLE_CLIENT_SECRET.trim(), refresh_token: env.GOOGLE_REFRESH_TOKEN.trim() }),
  }).catch(() => null);
  const back = await res?.json().catch(() => null);
  if (!back?.access_token) {
    console.error("Google sign-in did not work:", back?.error || "no answer");
    throw new Stop(back?.error ? "google_sign_in" : "google_busy");
  }
  saved = { token: back.access_token, until: Date.now() + (Number(back.expires_in) || 3600) * 1000 - 300000, from };
  return saved.token;
}

export async function google(url, env, body, method = body ? "POST" : "GET") {
  const res = await fetch(url, {
    method, redirect: "manual", signal: AbortSignal.timeout(body ? 25000 : 10000),
    headers: { Authorization: "Bearer " + (await accessToken(env)), ...(body && { "Content-Type": "application/json" }) },
    ...(body && { body: JSON.stringify(body) }),
  });
  return { status: res.status, ok: res.ok, back: await res.json().catch(() => null) };
}

export async function read(url, env) {
  let r;
  try { r = await google(url, env); } catch (e) { if (e instanceof Stop) throw e; throw new Stop("google_busy"); }
  if (r.ok) return r.back || {};
  console.error("Google refused to read, code", r.status, r.back?.error?.status || "");
  throw new Stop(r.status === 429 || r.status >= 500 ? "google_busy" : r.status === 404 ? "gone" : "google_no_access", r.status);
}

// Where this shop is in Zuman's Google account: accounts/…/locations/…
export async function shop(place, env, store) {
  const spot = "place/" + hash(place).toString("hex"), known = await store.get(spot);
  if (known) return known;
  const filter = new URLSearchParams({ readMask: "name,metadata", pageSize: "10", filter: `metadata.place_id="${place}"` });
  let next = "";
  do {
    const page = await read("https://mybusinessaccountmanagement.googleapis.com/v1/accounts?pageSize=20" + (next && "&pageToken=" + encodeURIComponent(next)), env);
    for (const a of page.accounts || []) {
      const found = (await read(`https://mybusinessbusinessinformation.googleapis.com/v1/${a.name}/locations?${filter}`, env)).locations || [];
      const hit = found.find((l) => l.metadata?.placeId === place);
      if (hit) { const where = `${a.name}/${hit.name}`; await store.set(spot, where); return where; }
    }
    next = page.nextPageToken || "";
  } while (next);
  throw new Stop("shop_not_managed");
}

const told = (b) => ({ ok: true, name: b.name, state: b.state || "", link: b.searchUrl || "" });

// An earlier try got no clear answer. Look on Google whether it is there before anything is sent again.
async function lookFor(job, where, since, env) {
  const list = await read(`${V4}${where}/${job.kind === "video" ? "media?pageSize=50" : "localPosts?pageSize=20"}`, env);
  const file = job.media && new URL(job.media).pathname.split("/").slice(0, 4).join("/");
  return (list.localPosts || list.mediaItems || []).find((x) => Date.parse(x.createTime) > since - 60000 &&
    (job.kind === "video" ? String(x.sourceUrl || "").includes(file) : String(x.summary || "").trim() === job.text));
}

/** `yes` is the owner's approval of this job, from yesForPost. */
export async function publish(job, env, store, yes) {
  const spot = "job/" + hash(job.id).toString("hex"), before = await store.getWithMetadata(spot, { type: "json" });
  if (before?.data?.name) {
    // Already on Google: say how it is doing now.
    if (job.kind === "video") return told(before.data);
    return told({ ...before.data, ...(await read(V4 + before.data.name, env)) });
  }
  const where = await shop(job.place, env, store);
  if (before) {
    if (Date.now() - before.data.at < 90000) throw new Stop("unclear");
    const there = await lookFor(job, where, before.data.at, env);
    if (there) { await store.setJSON(spot, { name: there.name, link: there.searchUrl || "" }); return told(there); }
  }
  // Only now: a post that is already up can still be looked up after its approval has run out.
  const no = await yes.check();
  if (no) throw new Stop(no);
  const day = `day/${new Date().toISOString().slice(0, 10)}/`;
  if ((await store.list({ prefix: day })).blobs.length >= (Number(env.GOOGLE_DAILY_LIMIT) || 100)) throw new Stop("daily_limit");
  await accessToken(env); // a sign-in problem shows up here, before the job is marked as being sent
  const undo = await yes.claim();
  if (!undo) throw new Stop("already_posted");
  // One try at a time: only the first request gets this place.
  const mine = { at: Date.now(), by: randomUUID() };
  const { modified } = await store.setJSON(spot, mine, before ? { onlyIfMatch: before.etag } : { onlyIfNew: true });
  if (!modified) throw new Stop("unclear");
  // Look again after a moment: a public post must never go up twice, even if two requests came at the same instant.
  await new Promise((done) => setTimeout(done, 500));
  if ((await store.get(spot, { type: "json" }))?.by !== mine.by) throw new Stop("unclear");
  // The same for two jobs that want to use one yes.
  if (!(await yes.holds())) { await store.delete(spot); throw new Stop("already_posted"); }
  const body = job.kind === "video"
    ? { mediaFormat: "VIDEO", locationAssociation: { category: "ADDITIONAL" }, sourceUrl: job.media, ...(job.text && { description: job.text }) }
    : { languageCode: job.language, summary: job.text, topicType: "STANDARD", ...(job.button === "call" && { callToAction: { actionType: "CALL" } }), ...(job.media && { media: [{ mediaFormat: "PHOTO", sourceUrl: job.media }] }) };
  let r;
  try { r = await google(`${V4}${where}/${job.kind === "video" ? "media" : "localPosts"}`, env, body); } catch (e) {
    console.error("No clear answer from Google:", e.name);
    throw new Stop("unclear");
  }
  if (r.ok && r.back?.name) {
    await Promise.allSettled([store.setJSON(spot, { name: r.back.name, link: r.back.searchUrl || "" }), store.set(day + hash(job.id).toString("hex"), "1")]);
    return told(r.back);
  }
  if (r.ok || r.status >= 500) throw new Stop("unclear");
  // Google said no, so nothing went up and the same job may be tried again later.
  await Promise.all([store.delete(spot), undo()]);
  if (r.status === 404) await store.delete("place/" + hash(job.place).toString("hex"));
  const reason = r.back?.error?.details?.flatMap((d) => d.errorDetails || []).map((d) => String(d.message || "")).join("; ") || r.back?.error?.message || "";
  console.error("Google refused the post, code", r.status, reason.slice(0, 200));
  throw new Stop(r.status === 429 ? "google_busy" : r.status === 401 || r.status === 403 ? "google_no_access" : "google_refused", r.status);
}

// Zuman's own sign-in, kept encrypted by the website. Empty when nobody has signed in yet or REGISTER_SECRET is a different one.
export async function zumanSignIn(context) {
  try {
    return (await db(context).getToken("team", "google"))?.refreshToken || "";
  } catch (e) {
    console.error("Zuman's Google sign-in could not be read:", e.name);
    return "";
  }
}

export default async (req, context) => {
  const raw = await req.text(), env = { ...process.env };
  if (raw.length > 20000 || !signedByBotminds(raw, req.headers.get("x-vyabix-time"), req.headers.get("x-vyabix-signature"), env.VYABIX_SEND_KEY)) return answer(401, { ok: false, why: "not_allowed" });
  let job = null;
  try { job = clean(JSON.parse(raw), new URL(req.url).host); } catch { /* handled below */ }
  if (!job) return answer(400, { ok: false, why: "bad_request" });
  if (!need(env, "GOOGLE_CLIENT_ID", "GOOGLE_CLIENT_SECRET", "GOOGLE_ALLOWED_PLACES")) return answer(503, { ok: false, why: "not_set_up" });
  if (!(await allowedShop(env.GOOGLE_ALLOWED_PLACES, db(context), job.place, context))) return answer(403, { ok: false, why: "shop_not_allowed" });
  env.GOOGLE_REFRESH_TOKEN = await zumanSignIn(context);
  if (!env.GOOGLE_REFRESH_TOKEN) return answer(200, { ok: false, why: "google_sign_in" });
  try {
    const people = db(context), stopped = await allStopped(people);
    const owners = (await people.registrations()).filter((r) => r.google?.placeId === job.place && r.phone && !r.closedAt && !stopped.has(r.phone));
    return answer(200, await publish(job, env, getStore({ name: "google-out", consistency: "strong" }), yesForPost(yesStore(), job, owners.map((r) => `91${r.phone}`))));
  } catch (e) {
    if (!(e instanceof Stop)) console.error("Unexpected:", e.name);
    return answer(200, { ok: false, why: e.why || "unclear", ...(e.code && { code: e.code }) });
  }
};
