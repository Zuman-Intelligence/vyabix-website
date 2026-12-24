// Meta calls this with what became of each WhatsApp message (sent, delivered, failed and why). Only the log keeps it.
// Messages from customers can arrive here too: they are not read or logged. See docs/login.md.
import { createHmac } from 'node:crypto';
import { safeEqual } from '../lib/security.mjs';

// Not a secret: it only lets Meta confirm the address once. Every real call is checked by its signature.
export const VERIFY = 'vyabix-whatsapp-status';

export const config = { path: '/api/whatsapp/status' };

const text = (body, status = 200) => new Response(body, { status, headers: { 'content-type': 'text/plain', 'cache-control': 'no-store', 'x-content-type-options': 'nosniff' } });

export default async function handler(req) {
  if (req.method === 'GET') {
    const q = new URL(req.url).searchParams, challenge = q.get('hub.challenge') || '';
    return q.get('hub.verify_token') === VERIFY && /^\w{1,100}$/.test(challenge) ? text(challenge) : text('Not allowed', 403);
  }
  if (req.method !== 'POST') return text('Not allowed', 405);
  const secret = process.env.META_APP_SECRET;
  const raw = await req.text();
  const mac = secret && `sha256=${createHmac('sha256', secret).update(raw).digest('hex')}`;
  if (!mac || !safeEqual(mac, req.headers.get('x-hub-signature-256') || '')) return text('Not allowed', 403);
  let data;
  try { data = JSON.parse(raw); } catch { return text('Not JSON', 400); }
  for (const { value } of (data.entry || []).flatMap((e) => e.changes || [])) {
    for (const s of value?.statuses || []) {
      const why = (s.errors || []).map((e) => `(${e.code}) ${e.title || ''} ${e.error_data?.details || ''}`.trim()).join('; ');
      console[why ? 'error' : 'log']('whatsapp message', s.status, s.id, why);
    }
  }
  return text('ok');
}
