// Vyabix: Botminds asks here for a finished post image, and asks again with the same job_id until it is ready.
// It decides nothing about the post. The OpenAI key and the WhatsApp key stay on this website; Botminds never sees them.
//
// Settings in Netlify:
//   VYABIX_SEND_KEY, WHATSAPP_TOKEN, WHATSAPP_PHONE_ID   already there for the other files
//   OPENAI_API_KEY        OpenAI key of Zuman, with credit on the account. Without it, photos are used as they are, unchecked.
//   IMAGE_MODEL           optional: the model that draws. gpt-image-2.6-sunburst if left out.
//   IMAGE_QUALITY         optional: low, medium or high. high if left out.
//   IMAGE_DAILY_LIMIT     most images in one day, all shops together. 100 if left out.
//   IMAGE_CHECK_MODEL     optional: the OpenAI model that looks at photos. gpt-6-luna if left out.
//
// A finished image comes back as two files: media_id, tall, for WhatsApp, Instagram and Facebook; and media_id_google, wide and without
// a phone number, the only one that may go to Google. Without media_id_google there is no picture for Google.
//
// "fixes": optional, D5's photo fixes (crop, straighten, brighten, fix colour, sharpen, reduce noise, clean the background, remove clutter).
// Every finished image is checked before it is sent (the validator): "check" in the answer says what passed. When the check fails,
// the answer is state NOT_PASSED with why "check_failed", nothing is sent, and Botminds uses the owner's own photo.
// "changed" lists only what was really done to the photo; "refused" lists the tries that were thrown out, and why.
//
// "label": "concept" in the brief writes "Design concept" on both pictures. Use it for every picture that is a design and not finished work.
//
// "photos": optional, 2 to 10 photos that were sent together, in their order, with "photo" as one of them. They become one picture ("made": "collage"),
// at most 6 on it. They are only trimmed at the edges and touched up in light and colour, never redrawn by AI; crop and straighten are not done.
// "left_out" in the answer lists the photos that are not on it: [{ id, why }].
//
// Videos go the same way. "look_video" only says what a video shows; "video" improves the owner's own video; "slides" makes one from 1 to 5 photos.
// Their "plan" says how: speed (auto, normal), sound (music, keep, none), mood (calm, lively, festive) and shape (wide, tall; for slides only).
// VIDEO_DAILY_LIMIT: most finished videos in one day, all shops together. 40 if left out.
//
// Only a small note about each job is kept here (state and WhatsApp's file number), never a photo.
import { createHash, createHmac, timingSafeEqual } from "node:crypto";
import { getStore } from "@netlify/blobs";
import { cleanBrief } from "../lib/poster.mjs";

export const config = { path: "/image-out", method: "POST" };
export const FIXES = ["crop", "straighten", "brighten", "fix colour", "sharpen", "reduce noise", "clean the background", "remove clutter"];

const hash = (s) => createHash("sha256").update(String(s)).digest();
const answer = (status, body) => Response.json(body, { status, headers: { "Cache-Control": "no-store" } });
export const GIVE_UP = 10 * 60 * 1000; // a job that has said nothing for this long has died

export function signed(raw, at, signature, key, now = Date.now()) {
  if (!key || key.length < 40 || !/^\d{10}$/.test(at || "") || Math.abs(now / 1000 - Number(at)) > 300) return false;
  return timingSafeEqual(hash(signature || ""), hash(createHmac("sha256", key).update(`${at}.${raw}`).digest("hex")));
}
export function clean(b) {
  const id = String(b?.job_id || ""), kind = b?.kind, look = b?.look ?? "natural", brief = cleanBrief(b?.brief), trade = String(b?.trade || "").replace(/[^\p{L}\p{M}\p{N} &,-]/gu, " ").trim().slice(0, 60);
  const file = (v) => /^\d{5,40}$/.test(String(v || ""));
  // "look" only describes a photo; it needs no design.
  if (kind === "look") return id && id.length <= 200 && file(b.photo) ? { id, kind, trade, photo: String(b.photo) } : null;
  if (kind === "look_video") return id && id.length <= 200 && file(b.video) ? { id, kind, trade, video: String(b.video) } : null;
  if (kind === "video" || kind === "slides") {
    const p = b.plan || {}, plan = { speed: p.speed ?? "auto", sound: p.sound ?? "music", mood: p.mood ?? "calm", shape: p.shape ?? "wide" }, photos = (Array.isArray(b.photos) ? b.photos : []).map(String);
    if (!id || id.length > 200 || !["auto", "normal"].includes(plan.speed) || !["music", "keep", "none"].includes(plan.sound) || !["calm", "lively", "festive"].includes(plan.mood) || !["wide", "tall"].includes(plan.shape)) return null;
    if (kind === "video" ? !file(b.video) : !photos.length || photos.length > 5 || !photos.every(file)) return null;
    return { id, kind, trade, plan, ...(kind === "video" ? { video: String(b.video) } : { photos }) };
  }
  if (!id || id.length > 200 || !brief || !["photo", "poster"].includes(kind) || !["natural", "evening", "tidy", "none"].includes(look)) return null;
  if (kind === "photo" ? !file(b.photo) : !trade) return null;
  // A logo sent on WhatsApp, or the one the owner added at sign-up ("site:" and the sign-up's own ID).
  if (b.logo && !file(b.logo) && !/^site:[\w-]{6,80}$/.test(String(b.logo))) return null;
  // Photos sent together become one collage. "photo" stays the first of them.
  let photos = [];
  if (kind === "photo" && b.photos !== undefined) {
    photos = Array.isArray(b.photos) ? [...new Set(b.photos.map(String))] : [""];
    if (!photos.length || photos.length > 10 || !photos.every(file) || !photos.includes(String(b.photo))) return null;
  }
  // D5's photo fixes: only the known ones, at most 4. Crop and straighten are done by our program, the rest by the AI edit.
  const fixes = [...new Set((Array.isArray(b.fixes) ? b.fixes : []).map((f) => String(f).toLowerCase().trim()).filter((f) => FIXES.includes(f)))].slice(0, 4);
  return { id, kind, look, brief, trade, photo: String(b.photo || ""), logo: String(b.logo || ""), ...(photos.length > 1 && { photos }), ...(fixes.length && { fixes }) };
}
export const isVideo = (job) => ["look_video", "video", "slides"].includes(job?.kind);
export const store = () => getStore({ name: "image-out", consistency: "strong" });
export const keyOf = (job) => "job/" + hash(job.id).toString("hex");

export default async (req) => {
  const raw = await req.text(), env = process.env;
  if (raw.length > 20000 || !signed(raw, req.headers.get("x-vyabix-time"), req.headers.get("x-vyabix-signature"), env.VYABIX_SEND_KEY)) return answer(401, { ok: false, why: "not_allowed" });
  let job = null;
  try { job = clean(JSON.parse(raw)); } catch { /* handled below */ }
  if (!job) return answer(400, { ok: false, why: "bad_request" });
  if (![env.WHATSAPP_TOKEN, env.WHATSAPP_PHONE_ID].every((v) => String(v || "").trim())) return answer(503, { ok: false, why: "not_set_up" });
  const s = store(), key = keyOf(job), print = hash(JSON.stringify(job)).toString("hex");
  try {
    const now = Date.now(), old = await s.getWithMetadata(key, { type: "json" }), was = old?.data;
    // The same job_id always means the same image: a changed request needs a new job_id.
    if (was && was.print !== print) return answer(409, { ok: false, why: "job_id_used" });
    if (was?.state === "WORKING" && now - was.at < GIVE_UP) return answer(200, { ok: true, state: "WORKING" });
    if (was && was.state !== "WORKING" && !was.later) { const { print: _, starts, at, ...said } = was; return answer(200, said); }
    if ((was?.starts || 0) >= 3) return answer(200, { ok: false, why: was.why || "gave_up" });
    if (!was) {
      const film = job.kind === "video" || job.kind === "slides", day = `${film ? "video-day" : "day"}/${new Date(now).toISOString().slice(0, 10)}/`, { blobs } = await s.list({ prefix: day });
      if (blobs.length >= (film ? Number(env.VIDEO_DAILY_LIMIT) || 40 : Number(env.IMAGE_DAILY_LIMIT) || 100)) return answer(200, { ok: false, why: "daily_limit" });
      await s.set(day + key.slice(4), "1");
    }
    const note = { state: "WORKING", at: now, starts: (was?.starts || 0) + 1, print };
    const { modified } = await s.setJSON(key, note, old ? { onlyIfMatch: old.etag } : { onlyIfNew: true });
    if (modified) {
      const went = await fetch(new URL(isVideo(job) ? "/video-work" : "/image-work", req.url), { method: "POST", body: raw, headers: { "content-type": "application/json", "x-vyabix-time": req.headers.get("x-vyabix-time"), "x-vyabix-signature": req.headers.get("x-vyabix-signature") }, redirect: "manual", signal: AbortSignal.timeout(10000) }).catch(() => null);
      if (!went?.ok) { await s.setJSON(key, { ...note, state: "FAILED", ok: false, why: "did_not_start", later: true }); return answer(200, { ok: false, why: "did_not_start" }); }
    }
    return answer(200, { ok: true, state: "WORKING" });
  } catch (e) { console.error("Unexpected:", e.name); return answer(200, { ok: false, why: "unclear" }); }
};
