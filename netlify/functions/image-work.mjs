// Vyabix: makes one image in the background, because the AI model can take longer than a normal request may. Started only by image-out.mjs.
import { Stop, make } from "../lib/image-maker.mjs";
import { work } from "../lib/maker-work.mjs";
import { db } from "../lib/store.mjs";

export const config = { path: "/image-work", method: "POST", background: true };

export default (req, context) => work(req, Stop, "Image", (job) => make(job, process.env, async (id) => (await db(context).getLogo(id))?.data));
