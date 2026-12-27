// Vyabix: makes one image in the background, because the AI model can take longer than a normal request may. Started only by image-out.mjs.
import { clean, keyOf, signed, store } from "./image-out.mjs";
import { Stop, make } from "../lib/image-maker.mjs";
import { db } from "../lib/store.mjs";

export const config = { path: "/image-work", method: "POST", background: true };

export default async (req, context) => {
  const raw = await req.text();
  if (raw.length > 20000 || !signed(raw, req.headers.get("x-vyabix-time"), req.headers.get("x-vyabix-signature"), process.env.VYABIX_SEND_KEY)) return new Response("Not allowed", { status: 401 });
  const job = clean(JSON.parse(raw)), s = store(), key = keyOf(job), old = await s.getWithMetadata(key, { type: "json" });
  // One run per start: a second call for the same start does nothing.
  if (old?.data?.state !== "WORKING" || old.data.taken) return new Response("Nothing to do");
  const note = { ...old.data, taken: true };
  if (!(await s.setJSON(key, note, { onlyIfMatch: old.etag })).modified) return new Response("Nothing to do");
  const { taken, ...rest } = note;
  let end;
  try { end = { ok: true, ...(await make(job, process.env, async (id) => (await db(context).getLogo(id))?.data)) }; }
  catch (e) { if (!(e instanceof Stop)) console.error("Unexpected:", e.name, String(e.message).slice(0, 200)); end = { ok: false, state: "FAILED", why: e.why || "unclear", later: e.later ?? true }; }
  await s.setJSON(key, { ...rest, ...end, at: Date.now() });
  console.log("Image", end.state, end.made || end.why || "", "tries", end.tries ?? 0);
  return new Response("Done");
};
