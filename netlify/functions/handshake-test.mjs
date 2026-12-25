// TEST ONLY - Vyabix website to Botminds handshake test.
// Put this file in netlify/functions/ on the STAGING site only, and delete it after the test.
//
// Settings needed in Netlify (staging only, marked as secret):
//   BOTMINDS_KEY_TEST     the test key made in Botminds (Governance > Access > APIs)
//   HANDSHAKE_TEST_WORD   any word you choose, at least 8 letters; it stops strangers running the test
//
// Then open  https://<staging-site>/handshake-test  , type the word and press Run.
// Only made-up data is sent. The key is never shown on the page or written to the logs.

import { createHash, timingSafeEqual } from "node:crypto";

const BASE = process.env.BOTMINDS_BASE_TEST || "https://qdev.botminds.ai/api/runtime/v1";
const TABLE = "8dc6a45a8dfd41e58087b86e46c7bc24"; // TEST Website Inbox
const AGENT_NAME = "TEST Access Check Agent";

export const config = { path: "/handshake-test" };

const digest = (s) => createHash("sha256").update(String(s)).digest();
const sameWord = (a, b) => timingSafeEqual(digest(a), digest(b));
const escapeHtml = (s) =>
  String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);

// One call to Botminds. Never throws, and removes the key from any reply before it is shown.
async function call(method, path, { key, body, waitMs = 10000 } = {}) {
  const headers = { Accept: "application/json" };
  if (body) headers["Content-Type"] = "application/json";
  if (key) headers["X-API-Key"] = key;
  const started = Date.now();
  try {
    const res = await fetch(BASE + path, {
      method,
      headers,
      body: body ? JSON.stringify(body) : undefined,
      redirect: "manual",
      signal: AbortSignal.timeout(waitMs),
    });
    let text = await res.text();
    if (key) text = text.split(key).join("[hidden]");
    return { status: res.status, ok: res.ok, ms: Date.now() - started, text };
  } catch (e) {
    return { status: 0, ok: false, ms: Date.now() - started, text: e.name === "TimeoutError" ? "No answer in time" : "Could not connect" };
  }
}

const record = (id) => ({
  event_id: id,
  owner_ref: "TEST-001",
  step: "agreed",
  happened_at: new Date().toISOString(),
  result: "ok",
  details: JSON.stringify({ consent_version: "TEST-v1", sent_from: "staging" }),
});

async function runTests(key) {
  const run = "TEST-WEB-" + Date.now();
  const path = `/collections/${TABLE}/rows/upsert`;
  const out = [];
  const add = (name, pass, r, note = "") => out.push({ name, pass, status: r.status, ms: r.ms, note, reply: r.text.slice(0, 500) });
  const refused = (r) => r.status === 401 || r.status === 403;

  const none = await call("POST", path, { body: { rows: [record(run + "-NOKEY")] } });
  add("No key is refused", refused(none), none);

  const wrong = await call("POST", path, { key: "wrong-key-for-test", body: { rows: [record(run + "-WRONGKEY")] } });
  add("Wrong key is refused", refused(wrong), wrong);

  // The guide names this address but does not show the layout, so try the plain one first, then the other.
  const plain = (id) => ({ rows: [record(id)] });
  const nested = (id) => ({ rows: [{ values: record(id) }] });
  let layout = plain;
  let good = await call("POST", path, { key, body: plain(run + "-OK") });
  if (good.status === 400 || good.status === 422) {
    add("First layout", false, good, "Not accepted, trying the second layout");
    layout = nested;
    good = await call("POST", path, { key, body: nested(run + "-OK") });
  }
  add("Record sent with the right key", good.ok, good, layout === plain ? "Plain layout" : "Second layout");

  if (good.ok) {
    const again = await call("POST", path, { key, body: layout(run + "-OK") });
    add("Same record sent twice", again.ok, again, "Must stay one record in Botminds");
  }

  // Can the website ask an agent and get the answer in the same call? (needed for the health check)
  const models = await call("GET", "/models", { key });
  let agent;
  try {
    const list = JSON.parse(models.text).data || [];
    agent = list.find((m) => JSON.stringify(m).includes(AGENT_NAME));
  } catch {
    // Left empty: reported just below.
  }
  add("Agent list", Boolean(agent), models, agent ? "Test agent found" : "Test agent not found in the list");
  if (agent) {
    const reply = await call("POST", "/responses", {
      key,
      waitMs: 25000,
      body: { model: agent.id, input: "This is a speed test. Reply with the single word OK. Do not use any tools." },
    });
    add("Agent answers in the same call", reply.ok, reply);
  }
  return { run, out };
}

function page(inner) {
  return new Response(
    `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="robots" content="noindex"><title>Handshake test</title><style>
body{font:16px/1.5 system-ui,sans-serif;max-width:900px;margin:32px auto;padding:0 16px;color:#111}
input,button{font:inherit;padding:8px 12px}table{border-collapse:collapse;width:100%}
td,th{border:1px solid #ccc;padding:8px;text-align:left;vertical-align:top}code{word-break:break-word;font-size:13px}
</style></head><body><h1>Website to Botminds: handshake test</h1>${inner}</body></html>`,
    { headers: { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store" } },
  );
}

const form = `<form method="post"><p><label>Test word<br><input type="password" name="word" required autocomplete="off"></label></p><button>Run the test</button></form>`;

export default async (req) => {
  const key = process.env.BOTMINDS_KEY_TEST;
  const word = process.env.HANDSHAKE_TEST_WORD;
  if (!key || !word || word.length < 8) {
    return page("<p>Not set up yet. Add BOTMINDS_KEY_TEST and HANDSHAKE_TEST_WORD (at least 8 letters) in Netlify, then deploy again.</p>");
  }
  if (req.method !== "POST") return page(form);
  const data = await req.formData().catch(() => null);
  if (!data || !sameWord(data.get("word") || "", word)) return page("<p>That word is not right.</p>" + form);

  const { run, out } = await runTests(key);
  const rows = out
    .map((t) => `<tr><td>${t.pass ? "✅" : "❌"} ${escapeHtml(t.name)}</td><td>${t.status || "-"}</td><td>${(t.ms / 1000).toFixed(1)} s</td><td>${escapeHtml(t.note)}<br><code>${escapeHtml(t.reply)}</code></td></tr>`)
    .join("");
  return page(`<p>Run: <b>${run}</b></p><table><tr><th>Test</th><th>Code</th><th>Time</th><th>Details</th></tr>${rows}</table><p>Take a screenshot of this page and send it to Karthik.</p>`);
};
