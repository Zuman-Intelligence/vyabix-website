// Vyabix: takes the "What this means for you" insights of one shop from our Botminds project, for the owner's dashboard.
// Botminds sends them after its weekly look at the profile. An empty list takes the old ones away, for example when an owner leaves.
// They are made from Google's content, so they carry its delete date and are never shown after it.
// Settings in Netlify: VYABIX_SEND_KEY, already there for the other Botminds files.

import { signedByBotminds } from "./google-out.mjs";
import { saveInsights } from "../lib/insights.mjs";
import { db } from "../lib/store.mjs";

export const config = { path: "/insights-in", method: "POST" };

const answer = (status, body) => Response.json(body, { status, headers: { "cache-control": "no-store" } });
const MOST = 3, FIELDS = ["saw", "means", "do"], KEEP = 31 * 864e5;

/** Only plain sentences of a sensible length. Anything else refuses the whole list, so an owner never sees half of it. */
export function clean(b, now = Date.now()) {
  const place = String(b?.place_id || ""), until = Date.parse(b?.delete_by || "");
  if (!/^[\w-]{10,300}$/.test(place) || !Array.isArray(b?.insights) || b.insights.length > MOST) return null;
  if (b.insights.length && !(until > now && until < now + KEEP)) return null;
  const list = b.insights.map((x) => Object.fromEntries(FIELDS.map((k) => [k, String(x?.[k] ?? "").replace(/\s+/g, " ").trim()])));
  if (list.some((x) => FIELDS.some((k) => x[k].length < 5 || x[k].length > 300 || /[<>]|https?:/i.test(x[k])))) return null;
  return { place, until: b.insights.length ? new Date(until).toISOString() : "", list };
}

export default async (req, context) => {
  const raw = await req.text();
  if (raw.length > 10000 || !signedByBotminds(raw, req.headers.get("x-vyabix-time"), req.headers.get("x-vyabix-signature"), process.env.VYABIX_SEND_KEY)) return answer(401, { ok: false, why: "not_allowed" });
  let got = null;
  try { got = clean(JSON.parse(raw)); } catch { /* handled below */ }
  if (!got) return answer(400, { ok: false, why: "bad_request" });
  await saveInsights(db(context), got.place, { until: got.until, at: new Date().toISOString(), list: got.list });
  return answer(200, { ok: true, saved: got.list.length });
};
