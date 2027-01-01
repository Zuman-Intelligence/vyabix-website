// Vyabix: receives WhatsApp messages from Meta and passes them to Botminds.
// Put this file in netlify/functions/ on staging. It sends owners no messages and decides nothing.
//
// Settings in Netlify (mark the first three as secret; type them straight in, never share them in chat or email):
//   META_APP_SECRET          App secret of the WhatsApp app (Meta > App settings > Basic)
//   WHATSAPP_VERIFY_TOKEN    any random text of 24+ letters; the same text goes into Meta's "Verify token" box
//   BOTMINDS_KEY             the Botminds key
//   WHATSAPP_PHONE_ID        phone number ID of the Vyabix WhatsApp number (not secret)
// Optional, already set for whatsapp-out: WHATSAPP_TOKEN and WHATSAPP_ALLOWED_NUMBERS. With both, the owner sees "typing..." at once.
//
// In Meta > WhatsApp > Configuration: Callback URL = https://<site>/whatsapp-in , subscribe to "messages".

import { createHash, createHmac, timingSafeEqual } from "node:crypto";
import { noteTaps, yesStore } from "../lib/owner-yes.mjs";
import { asked } from "../lib/stop.mjs";

const BASE = process.env.BOTMINDS_BASE || "https://qdev.botminds.ai/api/runtime/v1";
const TABLE = "b5ab3f7c77144efda54c4d509f49f179"; // WhatsApp Inbox

export const config = { path: "/whatsapp-in" };

const hash = (s) => createHash("sha256").update(String(s)).digest();
const same = (a, b) => timingSafeEqual(hash(a), hash(b));
const time = (s) => (Number(s) > 0 ? new Date(Number(s) * 1000) : new Date()).toISOString();

export function signedByMeta(raw, header, secret) {
  return Boolean(secret) && same(header || "", "sha256=" + createHmac("sha256", secret).update(raw).digest("hex"));
}

// Only the fields Botminds needs; everything else Meta sends is dropped here.
export function rowsFrom(body, phoneId) {
  const rows = [];
  for (const entry of body?.entry || []) {
    for (const change of entry?.changes || []) {
      const v = change?.value;
      if (change?.field !== "messages" || !v || (phoneId && v.metadata?.phone_number_id !== phoneId)) continue;
      for (const m of v.messages || []) {
        const media = m.image || m.video || m.audio || m.document || m.sticker;
        const tap = m.interactive?.button_reply || m.interactive?.list_reply;
        const text = m.text?.body ?? tap?.title ?? m.button?.text ?? media?.caption ?? "";
        rows.push({
          event_id: "M-" + m.id, kind: "message", wa_message_id: m.id, from_number: String(m.from || ""),
          type: tap || m.button ? "button" : String(m.type || "unknown"), text: String(text).slice(0, 4000),
          media_id: media?.id || "", media_type: media?.mime_type || "", reply_to: m.context?.id || "",
          status: "", error_code: "", happened_at: time(m.timestamp),
        });
      }
      for (const s of v.statuses || []) {
        rows.push({
          event_id: `S-${s.id}-${s.status}`, kind: "status", wa_message_id: s.id, from_number: "", type: "", text: "",
          media_id: "", media_type: "", reply_to: "", status: String(s.status || ""),
          error_code: String(s.errors?.[0]?.code || ""), happened_at: time(s.timestamp),
        });
      }
    }
  }
  return rows;
}

// Blue ticks and "typing..." on the owner's phone, until our answer comes or 25 seconds are over. Only for a message that is new and gets
// an answer: not for reactions, STOP or START, a number we may not write to, or an old message that Meta delivers again.
export async function showTyping(rows, env, call = fetch, now = Date.now()) {
  const phone = String(env.WHATSAPP_PHONE_ID || "").replace(/\D/g, ""), token = env.WHATSAPP_TOKEN || "";
  const allowed = (env.WHATSAPP_ALLOWED_NUMBERS || "").trim();
  const m = rows.filter((r) => r.kind === "message").at(-1);
  if (!m || !phone || !token || !allowed || ["reaction", "system", "unsupported"].includes(m.type)) return false;
  if (["stop", "start"].includes(asked(m.text)) || now - Date.parse(m.happened_at) > 60000) return false;
  if (allowed.toLowerCase() !== "all" && !allowed.split(",").some((n) => n.replace(/\D/g, "") === m.from_number)) return false;
  try {
    const res = await call(`https://graph.facebook.com/v27.0/${phone}/messages`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: "Bearer " + token },
      body: JSON.stringify({ messaging_product: "whatsapp", status: "read", message_id: m.wa_message_id, typing_indicator: { type: "text" } }),
      redirect: "manual",
      signal: AbortSignal.timeout(3000),
    });
    return res.ok;
  } catch {
    return false; // Only a nicety: the message itself is already saved.
  }
}

export default async (req) => {
  const url = new URL(req.url);
  if (req.method === "GET") {
    const token = process.env.WHATSAPP_VERIFY_TOKEN || "";
    const ok = token.length >= 24 && url.searchParams.get("hub.mode") === "subscribe" && same(url.searchParams.get("hub.verify_token") || "", token);
    return ok ? new Response(url.searchParams.get("hub.challenge") || "", { headers: { "Content-Type": "text/plain" } }) : new Response("Not allowed", { status: 403 });
  }
  if (req.method !== "POST") return new Response("Not allowed", { status: 405 });
  const raw = Buffer.from(await req.arrayBuffer());
  if (!signedByMeta(raw, req.headers.get("x-hub-signature-256"), process.env.META_APP_SECRET)) return new Response("Not allowed", { status: 401 });

  let rows;
  try {
    rows = rowsFrom(JSON.parse(raw.toString("utf8")), process.env.WHATSAPP_PHONE_ID);
  } catch {
    return new Response("Unreadable", { status: 400 });
  }
  if (!rows.length) return new Response("OK");
  // Our own proof of an owner's tap, for google-reply.mjs and google-out.mjs. Without it a review reply or a post doesn't go up, so a failure here never stops the message.
  try { await noteTaps(yesStore(), rows); } catch (e) { console.error("The tap was not noted:", e.name); }
  try {
    const res = await fetch(`${BASE}/collections/${TABLE}/rows/upsert`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-API-Key": process.env.BOTMINDS_KEY || "" },
      body: JSON.stringify({ rows }),
      redirect: "manual",
      signal: AbortSignal.timeout(8000),
    });
    if (res.ok) {
      await showTyping(rows, process.env);
      return new Response("OK");
    }
    console.error("Botminds did not accept the message, code", res.status);
  } catch (e) {
    console.error("Botminds could not be reached:", e.name);
  }
  // Not saved: a 500 makes Meta send it again later. Repeats stay one record because event_id is the key.
  return new Response("Try again", { status: 500 });
};
