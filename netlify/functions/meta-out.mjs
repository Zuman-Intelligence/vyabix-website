// Vyabix: puts one approved post on a shop's Facebook Page or its Instagram account.
// It decides nothing. It checks the request came from our Botminds project, adds the Page's own key and passes the post to Meta.
// Like /google-out, it can't tell whether the owner approved the post: Botminds must only send approved ones.
//
// One job is one post in one place. For both places, send two jobs, each with its own job_id.
// Ask again with the same job_id until the answer is ok or a clear no. It never posts the same job twice.
//
// The Page's key is the one the owner gave when connecting on /register/, kept encrypted by the website.
// Pictures: use media_id from /image-out, never media_id_google. Instagram takes JPEG only.
//
// Settings in Netlify:
//   VYABIX_SEND_KEY, REGISTER_SECRET   already there for the other files
//   META_ALLOWED_PAGES   Facebook Page IDs we may post to, separated by commas. Left out: posting is off. There is no "all".
//   META_DAILY_LIMIT     most posts in one day (India time) on Facebook, and as many on Instagram, all shops together. 1 if left out, 0 for none.

import { createHash, randomUUID } from "node:crypto";
import { getStore } from "@netlify/blobs";
import { isStopped } from "../lib/stop.mjs";
import { db } from "../lib/store.mjs";
import { signedByBotminds } from "./google-out.mjs";

export const config = { path: "/meta-out", method: "POST" };

const GRAPH = "https://graph.facebook.com/v27.0/";
const BUSY = 90000; // a request that started less than this ago may still be working
const hash = (s) => createHash("sha256").update(String(s)).digest("hex");
const answer = (status, body) => Response.json(body, { status, headers: { "Cache-Control": "no-store" } });
const wait = (ms) => new Promise((done) => setTimeout(done, ms));
const same = (a, b) => String(a || "").replace(/\s+/g, " ").trim() === b.replace(/\s+/g, " ").trim();

class Stop extends Error { constructor(why, code) { super(why); this.why = why; this.code = code; } }

export function clean(b, site) {
  const id = String(b?.job_id || ""), page = String(b?.page_id || ""), to = b?.to, text = String(b?.text || "").trim(), media = String(b?.media || "");
  if (!id || id.length > 200 || !/^\d{5,30}$/.test(page) || !["facebook", "instagram"].includes(to) || !text || text.length > 2200) return null;
  let photo = "";
  if (media) {
    let u;
    try { u = new URL(media); } catch { return null; }
    photo = /^\/vyabix-media\/photo\/(\d{5,40})\/\d{10}\/[a-f0-9]{64}$/.exec(u.pathname)?.[1];
    if (u.protocol !== "https:" || u.host !== site || !photo) return null;
  }
  // Instagram has no posts without a picture, and refuses more than 30 hashtags or 20 mentions.
  if (to === "instagram" && (!media || (text.match(/#/g) || []).length > 30 || (text.match(/@/g) || []).length > 20)) return null;
  // The link to a photo changes each time it is signed; the photo doesn't.
  return { id, page, to, text, media, print: hash(JSON.stringify([page, to, text, photo])) };
}

async function meta(path, token, body, timeout = 10000) {
  const res = await fetch(GRAPH + path, {
    method: body ? "POST" : "GET", redirect: "manual", signal: AbortSignal.timeout(timeout),
    headers: { Authorization: "Bearer " + token, ...(body && { "Content-Type": "application/json" }) },
    ...(body && { body: JSON.stringify(body) }),
  });
  const back = await res.json().catch(() => null), e = back?.error;
  if (res.ok && back && !e) return back;
  console.error("Meta said no, code", e?.code ?? res.status, e?.error_subcode || "", String(e?.message || "").slice(0, 200));
  // Codes 1 and 2 are Meta's own trouble, so nobody knows whether the post went up.
  if (!e || res.status >= 500 || e.is_transient || e.code === 1 || e.code === 2) throw new Stop("unclear", e?.code);
  if ([4, 9, 17, 32, 341, 613].includes(e.code)) throw new Stop("meta_busy", e.code);
  if (e.code === 190) throw new Stop("reconnect", e.code);
  if (e.code === 10 || (e.code >= 200 && e.code < 300)) throw new Stop("meta_no_access", e.code);
  throw new Stop("meta_refused", e.code);
}

const told = (r) => ({ ok: true, state: "PUBLISHED", id: r.id, link: r.link || "" });

/** The address of a post, or nothing: the post is up whether or not Meta tells us where. */
async function linkOf(job, id, token) {
  const field = job.to === "facebook" ? "permalink_url" : "permalink";
  return (await meta(`${id}?fields=${field}`, token).catch(() => null))?.[field] || "";
}

// An earlier try got no clear answer. Look whether the post is there before anything is sent again.
async function lookFor(job, spot, since, token) {
  const facebook = job.to === "facebook";
  const { data = [] } = await meta(facebook ? `${spot}/published_posts?fields=id,message,created_time,permalink_url&limit=25` : `${spot}/media?fields=id,caption,timestamp,permalink&limit=25`, token);
  const hit = data.find((p) => Date.parse(p.created_time || p.timestamp) > since - 60000 && same(p.message ?? p.caption, job.text));
  return hit && { id: hit.id, link: hit.permalink_url || hit.permalink || "" };
}

/**
 * `owner` holds the Page's key and the Instagram account linked to it.
 * The note about a job: print, at, by, busy, slot (its place in the daily limit), container (Instagram's draft), sent (when it may have gone public), id, link.
 */
export async function publish(job, owner, env, store, pause = wait) {
  const spot = "job/" + hash(job.id), before = await store.getWithMetadata(spot, { type: "json" }), was = before?.data;
  if (was && was.print !== job.print) throw new Stop("job_id_used");
  if (was?.id) return told(was);
  if (was?.busy && Date.now() - was.at < BUSY) throw new Stop("unclear");
  // One request at a time: only the first one gets this place.
  let note = { ...was, print: job.print, at: Date.now(), by: randomUUID(), busy: true };
  const { modified } = await store.setJSON(spot, note, before ? { onlyIfMatch: before.etag } : { onlyIfNew: true });
  if (!modified) throw new Stop("unclear");
  const save = (more) => { note = { ...note, ...more }; return store.setJSON(spot, note); };
  const done = async (r) => {
    // It is public now. If this can't be saved, "sent" is already there, so the next request finds the post on Meta.
    await save({ id: r.id, link: r.link, busy: false }).catch((e) => console.error("The post is up but could not be noted:", e.name));
    return told(r);
  };
  const forget = async () => { await store.delete(spot); if (note.slot) await store.delete(note.slot); };

  try {
    if (!note.slot) {
      // Take a place first and count after, so two requests together can never pass the limit.
      const day = `day/${job.to}/${new Date(Date.now() + 5.5 * 36e5).toISOString().slice(0, 10)}/`, limit = String(env.META_DAILY_LIMIT ?? "").trim();
      await save({ slot: day + hash(job.id) });
      await store.set(note.slot, "1");
      if ((await store.list({ prefix: day })).blobs.length > (limit === "" ? 1 : Number(limit) || 0)) throw new Stop("daily_limit");
    }
    return await done(await (job.to === "facebook" ? onFacebook : onInstagram)(job, owner, () => note, save, pause));
  } catch (e) {
    const why = e instanceof Stop ? e.why : "unclear";
    // Still being prepared, or nobody knows: keep the note, so the next request carries on from here.
    if (why === "processing") await save({ busy: false });
    // `sent` is taken off again after a clear no, so this keeps only what may be public.
    else if (!note.sent) await forget();
    if (why === "unclear" && !note.sent) throw new Stop("meta_busy", e.code);
    throw e;
  }
}

/** Sends the one call that makes a post public. After a clear no from Meta, the job may be tried again. */
async function goPublic(call, save) {
  await save({ sent: Date.now() });
  try { return await call(); } catch (e) {
    if (e instanceof Stop && e.why !== "unclear") await save({ sent: 0 });
    throw e;
  }
}

async function onFacebook(job, { page, token }, note, save) {
  if (note().sent) {
    const there = await lookFor(job, page, note().sent, token);
    if (there) return there;
  }
  const back = await goPublic(() => (job.media
    ? meta(`${page}/photos`, token, { url: job.media, caption: job.text }, 25000)
    : meta(`${page}/feed`, token, { message: job.text }, 25000)), save);
  const id = back.post_id || back.id;
  if (!id) throw new Stop("unclear");
  return { id, link: await linkOf(job, id, token) };
}

async function onInstagram(job, { instagram, token }, note, save, pause) {
  if (!instagram) throw new Stop("no_instagram");
  if (!note().container) {
    const { id } = await meta(`${instagram}/media`, token, { image_url: job.media, caption: job.text }, 15000);
    if (!id) throw new Stop("meta_busy");
    await save({ container: id });
  }
  // Meta fetches the picture in its own time, usually within seconds.
  let state;
  for (let i = 0; i < 5; i++) {
    if (i) await pause(2000);
    state = (await meta(`${note().container}?fields=status_code`, token, null, 5000)).status_code;
    if (state !== "IN_PROGRESS") break;
  }
  if (state === "PUBLISHED") return (await lookFor(job, instagram, note().sent || note().at, token)) || { id: note().container, link: "" };
  if (state === "IN_PROGRESS") throw new Stop("processing");
  if (state !== "FINISHED") { await save({ sent: 0 }); throw new Stop(state === "EXPIRED" ? "meta_busy" : "meta_refused"); }
  // Instagram publishes a draft only once, so sending the same draft again can't make a second post.
  const { id } = await goPublic(() => meta(`${instagram}/media_publish`, token, { creation_id: note().container }, 20000), save);
  if (!id) throw new Stop("unclear");
  return { id, link: await linkOf(job, id, token) };
}

/** The Page as its owner connected it. If two registrations picked the same Page, the newest connection counts. */
export async function ownerOf(page, website) {
  const regs = (await website.registrations()).filter((r) => r.meta?.page?.id === page)
    .sort((a, b) => String(b.meta.connectedAt).localeCompare(String(a.meta.connectedAt)));
  if (!regs.length) throw new Stop("page_not_connected");
  const [reg] = regs;
  if (await isStopped(website, reg.phone)) throw new Stop("owner_stopped");
  const token = (await website.getToken(reg.id, "meta"))?.pages?.find((p) => p.id === page)?.token;
  if (!token) throw new Stop("reconnect");
  return { page, token, instagram: reg.meta.page.instagram?.id || "" };
}

export default async (req, context) => {
  const raw = await req.text(), env = process.env;
  if (raw.length > 20000 || !signedByBotminds(raw, req.headers.get("x-vyabix-time"), req.headers.get("x-vyabix-signature"), env.VYABIX_SEND_KEY)) return answer(401, { ok: false, why: "not_allowed" });
  let job = null;
  try { job = clean(JSON.parse(raw), new URL(req.url).host); } catch { /* handled below */ }
  if (!job) return answer(400, { ok: false, why: "bad_request" });
  const allowed = String(env.META_ALLOWED_PAGES || "").split(",").map((p) => p.trim()).filter(Boolean);
  if (!allowed.length) return answer(503, { ok: false, why: "not_set_up" });
  if (!allowed.includes(job.page)) return answer(403, { ok: false, why: "page_not_allowed" });
  try {
    return answer(200, await publish(job, await ownerOf(job.page, db(context)), env, getStore({ name: "meta-out", consistency: "strong" })));
  } catch (e) {
    if (!(e instanceof Stop)) console.error("Unexpected:", e.name);
    return answer(200, { ok: false, why: e.why || "unclear", ...(e.code && { code: e.code }) });
  }
};
