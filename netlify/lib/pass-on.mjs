// Test sites only: hands WhatsApp messages from our own test phones on to the test copy of the site that saves them
// in Botminds. Meta allows one address per app, and /api/whatsapp/status needs it for Yes, STOP and delivery reports.
import { createHmac } from 'node:crypto';

export const NEXT = 'https://claude-whatsapp-botminds--vyabix.netlify.app/whatsapp-in';

// "all" is deliberately not understood: owners must not reach Botminds from here.
const testPhones = () => (process.env.WHATSAPP_ALLOWED_NUMBERS || '').split(',').map((n) => n.replace(/\D/g, '')).filter((n) => n.length >= 11);

/** The same report with only what concerns the given phones, or null when nothing is left. */
export function onlyFor(phones, data) {
  const mine = (list, key) => (list || []).filter((x) => phones.includes(String(x[key] ?? '')));
  const entry = (data.entry || []).map((e) => ({
    id: e.id,
    changes: (e.changes || []).filter((c) => c.field === 'messages' && c.value).map(({ field, value: v }) => ({
      field,
      value: { messaging_product: v.messaging_product, metadata: v.metadata, messages: mine(v.messages, 'from'), statuses: mine(v.statuses, 'recipient_id') },
    })).filter((c) => c.value.messages.length || c.value.statuses.length),
  })).filter((e) => e.changes.length);
  return entry.length ? { object: data.object, entry } : null;
}

/** Never throws: a problem on the other side must not make Meta repeat what we have already handled. */
export async function passOn(data, context) {
  try {
    const phones = testPhones();
    if (!phones.length || context?.deploy?.context === 'production') return;
    const part = onlyFor(phones, data);
    if (!part) return;
    const body = JSON.stringify(part);
    // Signed again, because Meta's signature covers the whole report.
    const signature = `sha256=${createHmac('sha256', process.env.META_APP_SECRET).update(body).digest('hex')}`;
    const res = await fetch(NEXT, {
      method: 'POST', body, redirect: 'manual', signal: AbortSignal.timeout(8000),
      headers: { 'content-type': 'application/json', 'x-hub-signature-256': signature },
    });
    console[res.ok ? 'log' : 'error']('whatsapp passed on:', res.status);
  } catch (e) {
    console.error('whatsapp not passed on:', e.name);
  }
}
