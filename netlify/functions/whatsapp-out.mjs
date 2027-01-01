// Vyabix: sends one WhatsApp message that Botminds has already decided on.
// Put this file in netlify/functions/ next to whatsapp-in.mjs, and run: npm install @netlify/blobs
// It decides nothing. It checks the request came from our Botminds project, adds the WhatsApp key and passes it to Meta.
//
// A Google post that waits for the owner's Approve also brings "post": { "place_id": the shop, "text": exactly the caption for Google },
// next to "message_id" and "message". The picture is read from the message itself. Without "post" the yes can't be kept, and google-out
// refuses the post. The answer then says "post_kept": true, or false when that caption doesn't stand complete in the message.
//
// Settings in Netlify (mark the first two as secret; type them straight in, never share them in chat or email):
//   WHATSAPP_TOKEN            permanent access token from Meta (system user, whatsapp_business_messaging)
//   VYABIX_SEND_KEY           any random text of 40+ letters; the same text goes into Botminds
//   WHATSAPP_PHONE_ID         phone number ID of the Vyabix WhatsApp number (already used by whatsapp-in)
//   WHATSAPP_ALLOWED_NUMBERS  numbers that may get messages, with country code, separated by commas. "all" when we go live.
//                             Owners who joined on this site and confirmed their number may too, without being on this list (lib/joined.mjs).
//   WHATSAPP_DAILY_LIMIT      most messages in one day. 300 if left out.

import { createHmac, createHash, timingSafeEqual } from "node:crypto";
import { getStore } from "@netlify/blobs";
import { notePost, noteShown, yesStore } from "../lib/owner-yes.mjs";
import { hasJoined } from "../lib/joined.mjs";
import { db } from "../lib/store.mjs";

export const config = { path: "/whatsapp-out", method: "POST" };

const TYPES = ["text", "image", "interactive", "template"];
const hash = (s) => createHash("sha256").update(String(s)).digest();
const digits = (s) => String(s || "").replace(/\D/g, "");
const answer = (status, body) => Response.json(body, { status });

export function signedByBotminds(raw, at, signature, key, now = Date.now()) {
  if (!key || key.length < 40 || !/^\d{10}$/.test(at || "") || Math.abs(now / 1000 - Number(at)) > 300) return false;
  return timingSafeEqual(hash(signature || ""), hash(createHmac("sha256", key).update(`${at}.${raw}`).digest("hex")));
}

// Only these kinds of message, and only their known fields, can go to Meta.
export function clean(m) {
  const to = digits(m?.to), type = m?.type, inner = m?.[type];
  if (!TYPES.includes(type) || !inner || typeof inner !== "object" || to.length < 11 || to.length > 15) return null;
  if (type === "template" && !/^vyabix_[a-z0-9_]+$/.test(inner.name || "")) return null;
  if (type === "interactive" && inner.type !== "button") return null;
  return { messaging_product: "whatsapp", recipient_type: "individual", to, type, [type]: inner };
}

export async function send(raw, env, store, call = fetch, shown = async () => {}) {
  let id, message, post;
  try {
    const body = JSON.parse(raw);
    id = String(body.message_id || "");
    message = clean(body.message);
    post = body.post && typeof body.post === "object" ? body.post : null;
  } catch { /* handled below */ }
  if (!id || id.length > 200 || !message) return answer(400, { ok: false, why: "bad_message" });
  const phone = digits(env.WHATSAPP_PHONE_ID), token = env.WHATSAPP_TOKEN || "", allowed = (env.WHATSAPP_ALLOWED_NUMBERS || "").trim();
  if (!token || !phone || !allowed) return answer(503, { ok: false, why: "not_set_up" });
  if (allowed.toLowerCase() !== "all" && !allowed.split(",").map(digits).includes(message.to)) return answer(403, { ok: false, why: "number_not_allowed" });

  // Each message has one place in our list. If Botminds asks twice, the second request gets the first result and nothing is sent again.
  const spot = "msg/" + hash(id).toString("hex");
  const before = await store.get(spot, { type: "json" });
  if (before) return before.id ? answer(200, { ok: true, id: before.id, repeat: true }) : answer(409, { ok: false, why: "unclear" });
  const day = `day/${new Date().toISOString().slice(0, 10)}/`, limit = Number(env.WHATSAPP_DAILY_LIMIT) || 300;
  if ((await store.list({ prefix: day })).blobs.length >= limit) return answer(429, { ok: false, why: "daily_limit" });
  const { modified } = await store.setJSON(spot, { state: "sending" }, { onlyIfNew: true });
  if (!modified) return answer(409, { ok: false, why: "unclear" });

  let res, back;
  try {
    res = await call(`https://graph.facebook.com/v27.0/${phone}/messages`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: "Bearer " + token },
      body: JSON.stringify(message),
      redirect: "manual",
      signal: AbortSignal.timeout(12000),
    });
    back = await res.json();
  } catch (e) {
    // It may have gone out. The place stays taken, so it is never sent twice.
    console.error("No clear answer from Meta:", e.name);
    return answer(502, { ok: false, why: "unclear" });
  }
  const sent = back?.messages?.[0]?.id;
  if (res.ok && sent) {
    // The third one remembers which review reply or post the owner was shown, for google-reply.mjs and google-out.mjs. If it fails, that one is simply not posted.
    const [, , kept] = await Promise.allSettled([store.setJSON(spot, { id: sent }), store.set(day + hash(id).toString("hex"), "1"), shown(id, sent, message, post)]);
    return answer(200, { ok: true, id: sent, ...(post && { post_kept: kept.value === true }) });
  }
  if (res.status >= 500 || !back?.error) return answer(502, { ok: false, why: "unclear" });
  // Meta said no, so nothing went out and the same message may be tried again later.
  await store.delete(spot);
  console.error("Meta refused the message, code", back.error.code);
  return answer(200, { ok: false, why: "meta", code: back.error.code });
}

/** The settings, with this message's owner added to our own numbers when they joined. If that can't be looked up, only our own numbers count. */
export async function withOwner(raw, env, context) {
  const listed = (env.WHATSAPP_ALLOWED_NUMBERS || "").trim();
  if (listed.toLowerCase() === "all") return env;
  try {
    const to = digits(JSON.parse(raw)?.message?.to);
    if (!listed.split(",").map(digits).includes(to) && await hasJoined(db(context), to, context)) return { ...env, WHATSAPP_ALLOWED_NUMBERS: [listed, to].filter(Boolean).join(",") };
  } catch (e) { console.error("The owner could not be looked up:", e.name); }
  return env;
}

export default async (req, context) => {
  const raw = await req.text();
  if (raw.length > 20000 || !signedByBotminds(raw, req.headers.get("x-vyabix-time"), req.headers.get("x-vyabix-signature"), process.env.VYABIX_SEND_KEY)) {
    return answer(401, { ok: false, why: "not_allowed" });
  }
  return send(raw, await withOwner(raw, process.env, context), getStore({ name: "whatsapp-out", consistency: "strong" }), fetch, (id, sent, message, post) => (post ? notePost(yesStore(), sent, message, post) : noteShown(yesStore(), id, sent, message)));
};
