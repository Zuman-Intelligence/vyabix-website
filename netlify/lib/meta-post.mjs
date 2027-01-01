// Publishes one post on a Facebook Page or its Instagram account, and never the same job twice.
// Ask again with the same job until the answer is ok or a clear no. Who may post, and whether the owner approved, is for the caller to check.
import { createHash, randomUUID } from "node:crypto";

const GRAPH = "https://graph.facebook.com/v27.0/";
const BUSY = 90000; // a request that started less than this ago may still be working
export const hash = (s) => createHash("sha256").update(String(s)).digest("hex");
const wait = (ms) => new Promise((done) => setTimeout(done, ms));
const same = (a, b) => String(a || "").replace(/\s+/g, " ").trim() === b.replace(/\s+/g, " ").trim();

export class Stop extends Error { constructor(why, code) { super(why); this.why = why; this.code = code; } }

/** One question to Meta. With a `body` it is a POST, unless `method` says otherwise. */
export async function meta(path, token, body, timeout = 10000, method = body ? "POST" : "GET") {
  const res = await fetch(GRAPH + path, {
    method, redirect: "manual", signal: AbortSignal.timeout(timeout),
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
 * `job`: id, page, to ("facebook" or "instagram"), text, media (a link Meta can fetch, or nothing) and print, which is the same only for the same post.
 * `most`: posts allowed in one day (India time) in this place, for everyone who shares `store`.
 * `owner` holds the Page's key and the Instagram account linked to it.
 * The note about a job: print, at, by, busy, slot (its place in the daily limit), container (Instagram's draft), sent (when it may have gone public), id, link.
 */
export async function publish(job, owner, most, store, pause = wait) {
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
      const day = `day/${job.to}/${new Date(Date.now() + 5.5 * 36e5).toISOString().slice(0, 10)}/`;
      await save({ slot: day + hash(job.id) });
      await store.set(note.slot, "1");
      if ((await store.list({ prefix: day })).blobs.length > most) throw new Stop("daily_limit");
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
