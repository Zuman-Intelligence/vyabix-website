// Vyabix: our website's own proof that an owner approved one exact review reply.
// Both sides of the chat pass through this website: whatsapp-out sends the draft, whatsapp-in gets the owner's tap from Meta, signed by Meta.
// So google-reply can check the yes here and doesn't have to take Botminds' word for it.
// Only scrambled fingerprints are kept: no phone number, no review and no reply can be read from this store.

import { createHash } from "node:crypto";
import { getStore } from "@netlify/blobs";

const DAYS = 8 * 864e5;
const print = (s) => createHash("sha256").update(String(s)).digest("hex");
const plain = (s) => String(s ?? "").replace(/\s+/g, " ").trim();
const digits = (s) => String(s || "").replace(/\D/g, "");
export const yesStore = () => getStore({ name: "owner-yes", consistency: "strong" });

/** The reply as the owner saw it. The free message puts it in quotes as its last quoted part; the template has it as its last blank. */
export function draftIn(message) {
  if (message?.type === "template") {
    const { name, components = [] } = message.template || {};
    if (name !== "vyabix_review_alert") return "";
    return plain(components.find((c) => c.type === "body")?.parameters?.at(-1)?.text);
  }
  if (message?.type !== "interactive") return "";
  const parts = String(message.interactive?.body?.text || "").split("\n\n").map((p) => p.split("\n").slice(1).join("\n").trim());
  return plain(parts.findLast((p) => p.length > 2 && p.startsWith('"') && p.endsWith('"'))?.slice(1, -1));
}

/** After a draft reply went out on WhatsApp: remember which review, which exact words and which phone. */
export async function noteShown(store, messageId, sentId, message, now = Date.now()) {
  const review = /^APR-RV-(.+?)-v\d+(?:-\w+)?$/.exec(String(messageId))?.[1], draft = review && draftIn(message);
  if (!draft || /^(?:BACKLOG|MODE)-/.test(review)) return false;
  await store.setJSON(`shown/${print(review)}/${print(draft)}/${print(sentId)}`, { to: print(digits(message.to)), at: now });
  return true;
}

/** Every button tap under one of our messages. A later tap on the same message replaces the earlier one, so Change after Approve takes the yes back. */
export async function noteTaps(store, rows, now = Date.now()) {
  for (const r of rows.filter((x) => x.kind === "message" && x.type === "button" && x.reply_to)) {
    await store.setJSON(`tap/${print(r.reply_to)}`, { from: print(digits(r.from_number)), yes: plain(r.text).toLowerCase() === "approve", at: now });
  }
}

/** Did the owner with this phone tap Approve under exactly this reply to exactly this review, in the last days? */
export async function ownerSaidYes(store, phone, review, text, now = Date.now()) {
  const who = print(digits(phone)), { blobs } = await store.list({ prefix: `shown/${print(review)}/${print(plain(text))}/` });
  for (const { key } of blobs) {
    const shown = await store.get(key, { type: "json" }), tap = await store.get(`tap/${key.split("/").at(-1)}`, { type: "json" });
    if (shown?.to === who && tap?.yes && tap.from === who && now - tap.at < DAYS) return true;
  }
  return false;
}
