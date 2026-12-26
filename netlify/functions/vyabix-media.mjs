// Vyabix: a temporary link to one photo or video that an owner sent us on WhatsApp.
// Put this file in netlify/functions/. It saves nothing: it fetches the file from Meta and passes it straight on.
// Google and WhatsApp can only take a photo or video from a web link, so Botminds makes a signed link that stops working after a while.
//
// Uses the settings already there for WhatsApp: WHATSAPP_TOKEN, WHATSAPP_PHONE_ID, VYABIX_SEND_KEY.

import { createHmac, createHash, timingSafeEqual } from "node:crypto";

export const config = { path: "/vyabix-media/*" };

const MAX = 20 * 1024 * 1024;
const hash = (s) => createHash("sha256").update(String(s)).digest();
const no = (status) => new Response("Not available", { status, headers: { "Cache-Control": "no-store" } });

// /vyabix-media/photo/<Meta media ID>/<works until, in seconds>/<signature>
export function readLink(path, key, now = Date.now()) {
  const m = /^\/vyabix-media\/(photo|video)\/(\d{5,40})\/(\d{10})\/([a-f0-9]{64})$/.exec(path);
  if (!m || !key || key.length < 40) return null;
  const [, kind, id, until, signature] = m, left = Number(until) - now / 1000;
  if (left <= 0 || left > 90000) return null;
  return timingSafeEqual(hash(signature), hash(createHmac("sha256", key).update(`media.${kind}.${id}.${until}`).digest("hex"))) ? { kind, id } : null;
}

export default async (req) => {
  if (req.method !== "GET" && req.method !== "HEAD") return no(405);
  const link = readLink(new URL(req.url).pathname, process.env.VYABIX_SEND_KEY);
  if (!link) return no(404);
  const auth = { Authorization: "Bearer " + (process.env.WHATSAPP_TOKEN || "") };
  const phone = String(process.env.WHATSAPP_PHONE_ID || "").replace(/\D/g, "");
  try {
    const about = await fetch(`https://graph.facebook.com/v27.0/${link.id}?phone_number_id=${phone}`, { headers: auth, redirect: "manual", signal: AbortSignal.timeout(10000) });
    const info = await about.json();
    const type = String(info?.mime_type || "").split(";")[0], size = Number(info?.file_size) || 0;
    // Our key goes only to Meta, and only a photo or video comes out.
    const from = info?.url ? new URL(info.url) : null;
    if (!about.ok || !from) { console.error("Meta has no such file, code", info?.error?.code ?? about.status); return no(404); }
    if (from.protocol !== "https:" || !/(^|\.)(fbsbx\.com|fbcdn\.net|whatsapp\.net|facebook\.com)$/.test(from.hostname)) return no(502);
    if (!type.startsWith(link.kind === "video" ? "video/" : "image/") || size > MAX) return no(415);
    const headers = { "Content-Type": type, "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff", "X-Robots-Tag": "noindex" };
    if (size) headers["Content-Length"] = String(size);
    if (req.method === "HEAD") return new Response(null, { headers });
    const file = await fetch(from, { headers: auth, redirect: "manual", signal: AbortSignal.timeout(50000) });
    if (!file.ok || !file.body) { console.error("Meta did not give the file, code", file.status); return no(502); }
    return new Response(file.body, { headers });
  } catch (e) {
    console.error("The file could not be fetched:", e.name);
    return no(502);
  }
};
