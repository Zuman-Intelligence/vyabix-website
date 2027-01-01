// Meta calls this with what became of each WhatsApp message (sent, delivered, failed and why). Only the log keeps it.
// Messages from customers arrive here too. Only a STOP, a START or the first message's "Yes" is acted on; nothing they write is kept or logged.
// Messages from our own test phones, and from owners who joined, are also passed on (lib/pass-on.mjs). See docs/register.md.
import { createHmac } from 'node:crypto';
import { recordAbout, tellBotmindsAbout } from '../lib/botminds.mjs';
import { afterYes, mailTeam } from '../lib/invites.mjs';
import { passing, passOn, routes } from '../lib/pass-on.mjs';
import { safeEqual } from '../lib/security.mjs';
import { asked, hasSaidYes, saveYes, setStopped } from '../lib/stop.mjs';
import { db } from '../lib/store.mjs';
import { idEnd, linkReports, sendingHealth } from '../lib/whatsapp.mjs';

// Not a secret: it only lets Meta confirm the address once. Every real call is checked by its signature.
export const VERIFY = 'vyabix-whatsapp-status';

export const config = { path: '/api/whatsapp/status' };

async function wind(store, phone, when, context) {
  for (const reg of await store.byPhone(phone)) {
    if (reg.closedAt || !reg.reminded) continue;
    await store.update(reg.id, (r) => { r.closedAt = new Date(when).toISOString(); });
    await mailTeam({
      subject: `${reg.businessName} does not want to continue`,
      text: [
        `${reg.ownerName} from ${reg.businessName} (+91 ${reg.phone}) tapped Stop on WhatsApp. Their registration is closed and they get no more messages.`,
        ...(reg.google ? ['They had connected Google. Please press "Remove Google access" on the team page within 7 days:\nhttps://vyabix.ai/register/team/'] : []),
      ].join('\n\n'),
    }, context);
  }
}

/** Acts on a STOP, a START or a "Yes". Returns null when there was nothing to do; `ours` when nobody else should answer it. */
async function act(m, context) {
  const wish = asked(m.text?.body ?? m.button?.text ?? m.interactive?.button_reply?.title), phone = /^91(\d{10})$/.exec(m.from)?.[1];
  if (!wish || !phone) return null;
  const store = db(context), when = Number(m.timestamp) * 1000 || Date.now();
  if (wish === 'yes') {
    // Only as the answer to our first message.
    if (!(await store.byPhone(phone)).some((r) => r.greeted?.includes(phone))) return null;
    // Typed, the first "Yes" belongs to the sign-up. A later one may answer something Botminds asked.
    const first = !(await hasSaidYes(store, phone)), ours = Boolean(m.text) && first;
    await saveYes(store, phone, when);
    await afterYes(store, phone, context);
    if (first) await recordAbout(store, phone, context, 'yes_tapped');
    return { ours };
  }
  await setStopped(store, phone, wish === 'stop', 'reply', when);
  // A tap on "Stop" under "Do you want to continue?" also ends the registration; "Stop reminders" doesn't. The team then removes Google access by hand.
  if (/^stop$/i.test(m.button?.text || '')) await wind(store, phone, when, context);
  if (wish === 'start') for (const reg of await store.byPhone(phone)) if (reg.closedAt) await store.update(reg.id, (r) => { delete r.closedAt; });
  await tellBotmindsAbout(store, phone, context);
  return { ours: false };
}

const text = (body, status = 200) => new Response(body, { status, headers: { 'content-type': 'text/plain', 'cache-control': 'no-store', 'x-content-type-options': 'nosniff' } });

export default async function handler(req, context) {
  if (req.method === 'GET') {
    const q = new URL(req.url).searchParams, challenge = q.get('hub.challenge') || '';
    if (q.get('hub.verify_token') !== VERIFY || !/^\w{1,100}$/.test(challenge)) return text('Not allowed', 403);
    // Meta sends nothing until the WhatsApp account is linked to the app too. Linking twice changes nothing.
    console.log('whatsapp account', await linkReports().catch((e) => `not linked: ${e.message}`));
    console.log('whatsapp health', await sendingHealth().catch((e) => `not read: ${e.message}`));
    return text(challenge);
  }
  if (req.method !== 'POST') return text('Not allowed', 405);
  const secret = process.env.META_APP_SECRET;
  const raw = await req.text();
  const mac = secret && `sha256=${createHmac('sha256', secret).update(raw).digest('hex')}`;
  if (!mac || !safeEqual(mac, req.headers.get('x-hub-signature-256') || '')) return text('Not allowed', 403);
  let data;
  try { data = JSON.parse(raw); } catch { return text('Not JSON', 400); }
  const on = passing(context), skip = new Set();
  for (const { value } of (data.entry || []).flatMap((e) => e.changes || [])) {
    for (const m of value?.messages || []) {
      // If saving fails, Meta gets an error and sends the message again.
      // While passing on, Meta may also repeat what we have already done, so what we did is remembered by message.
      let done = on ? await db(context).handled(m.id) : null;
      if (!done) {
        done = await act(m, context);
        if (done && on) await db(context).setHandled(m.id, done);
      }
      if (done?.ours) skip.add(m.id);
    }
    for (const s of value?.statuses || []) {
      const why = (s.errors || []).map((e) => `(${e.code}) ${e.title || ''} ${e.error_data?.details || ''}`.trim()).join('; ');
      console[why ? 'error' : 'log']('whatsapp message', s.status, idEnd(s.id), why);
    }
  }
  // Asked only now, so a first "Yes" counts at once.
  const to = on ? await routes(data, db(context), context) : [];
  const passed = await Promise.all(to.map((r) => passOn({ raw, signature: req.headers.get('x-hub-signature-256'), data, skip }, r.phones, r.to)));
  return passed.every(Boolean) ? text('ok') : text('Try again', 500);
}
