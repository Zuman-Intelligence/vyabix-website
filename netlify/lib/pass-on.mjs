// Hands WhatsApp messages from our own test phones on. Meta allows one address per app, and /api/whatsapp/status needs it
// for Yes, STOP and delivery reports. Once that address is the live site's, a message goes from one site to the next:
// live site -> staging (its own Yes and STOP) -> the test copy of the site that saves messages in Botminds.
import { createHmac } from 'node:crypto';

export const NEXT = 'https://claude-whatsapp-botminds--vyabix.netlify.app/whatsapp-in';
export const STAGING = 'https://staging--vyabix.netlify.app/api/whatsapp/status';
const live = (context) => context?.deploy?.context === 'production';
const numbers = (list) => (list || '').split(',').map((n) => n.replace(/\D/g, '')).filter((n) => n.length >= 11);

/** The phones whose messages may be passed on. "all" is deliberately not understood: owners must not reach Botminds from here. */
export const testPhones = (context) => (live(context) ? [] : numbers(process.env.WHATSAPP_ALLOWED_NUMBERS));

/**
 * Whose messages this site hands on, and where to. The live site has its own setting, so that a copy of the test setting
 * there changes nothing, and it never talks to Botminds itself.
 */
export const route = (context) => (live(context)
  ? { phones: numbers(process.env.WHATSAPP_LIVE_TEST_NUMBERS), to: STAGING }
  : { phones: testPhones(context), to: NEXT });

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
export async function passOn({ raw, signature, data, skip }, { phones, to }) {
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
