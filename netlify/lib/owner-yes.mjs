// Vyabix: our website's own proof that an owner approved one exact review reply, or one exact Google post.
// Both sides of the chat pass through this website: whatsapp-out sends the draft, whatsapp-in gets the owner's tap from Meta, signed by Meta.
// So google-reply and google-out can check the yes here and don't have to take Botminds' word for it.
// Only scrambled fingerprints are kept: no phone number, no review and no reply can be read from this store.

import { createHash } from "node:crypto";
import { getStore } from "@netlify/blobs";

const DAYS = 8 * 864e5;
export const POST_HOURS = 24; // an approved post goes up within this time, or the owner is asked again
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

/**
 * Every button tap under one of our messages. A later tap on the same message replaces the earlier one, so Change after Approve takes the yes back.
 * Meta can deliver an old tap again, hours later. So the time of the tap counts, not of its arrival: an old Approve never comes back over a Change, or gets new hours.
 */
export async function noteTaps(store, rows, now = Date.now()) {
  for (const r of rows.filter((x) => x.kind === "message" && x.type === "button" && x.reply_to)) {
    const key = `tap/${print(r.reply_to)}`, tap = { from: print(digits(r.from_number)), yes: plain(r.text).toLowerCase() === "approve", at: Math.min(now, Date.parse(r.happened_at) || now) };
    const old = await store.get(key, { type: "json" });
    // Meta's times are whole seconds: for two taps in the same second, the no counts.
    if (old?.from === tap.from && (old.at > tap.at || (old.at === tap.at && !old.yes))) continue;
    await store.setJSON(key, tap);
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

/** The same picture or video, whatever its link's end time and signature: our own links change each time, the file's number does not. */
export function fileOf(link) {
  if (!link) return "";
  try {
    const u = new URL(link), ours = /^\/vyabix-media\/(photo|video)\/(\d{5,40})\//.exec(u.pathname);
    return ours ? `${ours[1]}/${ours[2]}` : u.host + u.pathname;
  } catch { return "?"; }
}
const spotOf = (place, kind, text, file) => print(JSON.stringify([place, kind, plain(text), file]));

/** What the owner really saw: the words in whole paragraphs, and the picture or video on top. Null if this message has no Approve button. */
function seenIn(message) {
  const t = message?.template, i = message?.interactive;
  const top = message?.type === "template" ? t?.components?.find((c) => c.type === "header")?.parameters?.[0] : i?.header;
  const video = top?.type === "video", file = fileOf(top?.[top?.type]?.link);
  if (message?.type === "template") return t?.name === "vyabix_post_approval" ? { words: [[t.components?.find((c) => c.type === "body")?.parameters?.at(-1)?.text]], video, file } : null;
  if (message?.type !== "interactive" || !i?.action?.buttons?.some((b) => plain(b.reply?.title).toLowerCase() === "approve")) return null;
  return { words: [String(i.body?.text || "").split(/\n\s*\n/)], video, file };
}
// The caption has to stand in the message complete, as one or more whole paragraphs: a caption that was cut short doesn't count.
const shows = (paragraphs, text) => paragraphs.some((_, a) => paragraphs.some((_, b) => b >= a && plain(paragraphs.slice(a, b + 1).join(" ")) === text));

/** After a post went to the owner for approval. `post` is { place_id, text }: the shop, and exactly the caption that will go on Google. */
export async function notePost(store, sentId, message, post, now = Date.now()) {
  const seen = seenIn(message), text = plain(post?.text), place = String(post?.place_id || "");
  if (!seen || !place || (!text && !seen.video) || (text && !seen.words.some((w) => shows(w, text)))) return false;
  await store.setJSON(`post/${spotOf(place, seen.video ? "video" : "post", text, seen.file)}/${print(sentId)}`, { to: print(digits(message.to)), at: now });
  return true;
}

/**
 * The owner's yes for one post. `job` is what google-out is about to publish, `phones` the shop's owners who may approve.
 * check() says why not, or "" when it may go up. claim() uses the yes up, so one yes never gives two posts; it gives back a way to undo that,
 * for when Google said no. holds() is asked a moment later: two jobs at the same instant may both have thought that it was theirs.
 */
export function yesForPost(store, job, phones, now = () => Date.now()) {
  const spot = spotOf(job.place, job.kind, job.text, fileOf(job.media)), usedAt = `used/${spot}`, me = print(job.id), may = new Set(phones.map((p) => print(digits(p))));
  return {
    async check() {
      if (!may.size) return "no_owner";
      const used = await store.get(usedAt, { type: "json" }), { blobs } = await store.list({ prefix: `post/${spot}/` });
      let last = null, spent = false;
      for (const { key } of blobs) {
        const shown = await store.get(key, { type: "json" }), tap = await store.get(`tap/${key.split("/").at(-1)}`, { type: "json" });
        if (!shown || !tap || !may.has(shown.to) || tap.from !== shown.to) continue;
        // Another job went up with this yes. Only a message sent after that can bring a new one.
        if (used && used.job !== me && shown.at <= used.at) { spent = true; continue; }
        // The same post may have been shown twice, as a reminder. The owner's last word counts, so Change there takes the yes back.
        if (!last || tap.at > last.at || (tap.at === last.at && !tap.yes)) last = tap;
      }
      if (!last) return spent ? "already_posted" : "not_approved";
      return !last.yes ? "not_approved" : now() - last.at >= POST_HOURS * 36e5 ? "approval_expired" : "";
    },
    holds: async () => (await store.get(usedAt, { type: "json" }))?.job === me,
    async claim() {
      const old = await store.getWithMetadata(usedAt, { type: "json" });
      if (old?.data?.job === me) return async () => {};
      const { modified } = await store.setJSON(usedAt, { job: me, at: now() }, old ? { onlyIfMatch: old.etag } : { onlyIfNew: true });
      if (!modified) return null;
      return () => (old ? store.setJSON(usedAt, old.data) : store.delete(usedAt));
    },
  };
}
