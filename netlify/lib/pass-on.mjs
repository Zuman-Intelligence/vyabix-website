// Hands WhatsApp messages on. Meta allows one address per app, and /api/whatsapp/status needs it for Yes, STOP and delivery reports.
// Test sites: messages from our own test phones, and from everyone who joined, go to the test copy of the site that saves them in Botminds.
// Live site: only messages from its own list of test phones, to staging, which carries on as if Meta had called it.
import { createHmac } from 'node:crypto';
import { hasJoined } from './joined.mjs';
import { mayShare } from './registration.mjs';

export const NEXT = 'https://claude-whatsapp-botminds--vyabix.netlify.app/whatsapp-in';
export const STAGING = 'https://staging--vyabix.netlify.app/api/whatsapp/status';
const live = (context) => context?.deploy?.context === 'production';
const numbers = (list) => (list || '').split(',').map((n) => n.replace(/\D/g, '')).filter((n) => n.length >= 11);

/** Our own phones. "all" is deliberately not understood: a stranger who only writes to our number must not reach Botminds. */
export const testPhones = (context) => (live(context) ? [] : numbers(process.env.WHATSAPP_ALLOWED_NUMBERS));
/** The live site has its own setting, so that a copy of the test setting there changes nothing. */
const ourPhones = (context) => (live(context) ? numbers(process.env.WHATSAPP_LIVE_TEST_NUMBERS) : testPhones(context));
/** Where this site hands messages on to. The live site never talks to Botminds itself. */
export const nextStop = (context) => (live(context) ? STAGING : NEXT);

/** Whether this site passes anything on. */
export const passing = (context) => ourPhones(context).length > 0 || (context?.deploy?.context === 'branch-deploy' && Boolean(process.env.BOTMINDS_KEY));

/** The phones in this report whose messages may go on: ours, and owners who joined, confirmed their number and were told that Botminds keeps their messages. */
export async function mayPass(data, store, context) {
  const ours = ourPhones(context), values = (data.entry || []).flatMap((e) => e.changes || []).map((c) => c.value);
  const found = new Set(values.flatMap((v) => [...(v?.messages || []).map((m) => m.from), ...(v?.statuses || []).map((s) => s.recipient_id)]));
  const joined = [];
  if (passing(context) && !live(context)) for (const n of found) if (!ours.includes(n) && process.env.BOTMINDS_KEY && await hasJoined(store, n, context, mayShare)) joined.push(n);
  return [...ours, ...joined];
}

/** The same report with only what concerns the given phones, without the message ids in `skip`. `whole` when nothing had to go. */
export function onlyFor(phones, data, skip = new Set()) {
  let whole = true;
  const keep = (list, ok) => (list || []).filter((x) => ok(x) || (whole = false));
  const entry = (data.entry || []).map((e) => ({
    id: e.id,
    changes: keep(e.changes, (c) => c.field === 'messages' && c.value).map(({ field, value: v }) => ({
      field,
      value: {
        messaging_product: v.messaging_product, metadata: v.metadata,
        messages: keep(v.messages, (m) => phones.includes(m.from) && !skip.has(m.id)),
        statuses: keep(v.statuses, (s) => phones.includes(s.recipient_id)),
      },
    })).filter((c) => c.value.messages.length || c.value.statuses.length),
  })).filter((e) => e.changes.length);
  return { whole, part: entry.length ? { object: data.object, entry } : null };
}

/** Returns false when the other side could not save it, so Meta should send it again. */
export async function passOn({ raw, signature, data, skip }, phones, to = NEXT) {
  if (!phones.length) return true;
  const { whole, part } = onlyFor(phones, data, skip);
  if (!part) return true;
  // Normally Meta's own bytes and signature. Only a report that also holds someone else's messages is cut down and signed again.
  const body = whole ? raw : JSON.stringify(part);
  const sign = whole ? signature : `sha256=${createHmac('sha256', process.env.META_APP_SECRET).update(body).digest('hex')}`;
  try {
    const res = await fetch(to, {
      method: 'POST', body, redirect: 'manual', signal: AbortSignal.timeout(9000),
      headers: { 'content-type': 'application/json', 'x-hub-signature-256': sign },
    });
    console[res.ok ? 'log' : 'error']('whatsapp passed on:', res.status);
    // A refusal (4xx) is a wrong setting: sending it again would not help.
    return res.status < 500;
  } catch (e) {
    console.error('whatsapp not passed on:', e.name);
    return false;
  }
}
