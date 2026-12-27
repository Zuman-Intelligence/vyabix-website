// Test sites only: tells Botminds which sign-up steps our own test phones have finished, one row per step, in the layout
// Botminds gave us (26 Dec 2026). Nothing goes before "I agree", and never a key, a code, a password or Google's figures.
import { testPhones } from './pass-on.mjs';
import { agreed, autoReplies, isManaged } from './registration.mjs';
import { fingerprint } from './security.mjs';
import { isStopped } from './stop.mjs';

export const INBOX = 'https://qdev.botminds.ai/api/runtime/v1/collections/3e55b6c6e09044e1a01f0228ad7373d0/rows/upsert'; // "Website Inbox"

/** The same for a phone number however often it signs up, because Botminds knows an owner by it. */
export const ownerId = (phone) => fingerprint('botminds-owner', phone);

const indianTime = (at) => `${new Date(Date.parse(at) + 5.5 * 36e5).toISOString().slice(0, 19)}+05:30`;

/** What the owner typed about the shop: Botminds may name only these services on an image, and quotes only these prices. */
const typed = (r) => ({
  ...(r.details?.items?.length && { items: r.details.items.map(({ name, price }) => ({ name, ...(price && { price }) })) }),
  ...(r.details?.website && { website: r.details.website }),
  // Only where to find the logo; the picture itself stays on this website.
  ...(r.logoAt && { logo: `site:${r.id}` }),
});

/** Every step this registration has reached, in order: [name, when, details]. */
export function reached(r) {
  if (!agreed(r)) return [];
  const has = (step) => (r.done || []).includes(step), place = r.google?.location && { place_id: r.google.placeId || '' };
  return [
    // Our form has no question for the category.
    ['waitlist_joined', r.createdAt, { name: r.ownerName, whatsapp_number: `91${r.phone}`, category: '', city: r.area || '' }],
    // The language is asked a few screens later. This step is then sent again with it.
    ['agreed', r.consents.findLast((c) => c.key === 'agreement').at, { consent_version: r.consents.findLast((c) => c.key === 'agreement').version, auto_reply: autoReplies(r), ...(r.details?.language && { language: r.details.language }) }],
    // The name they typed. Whether Google has verified the shop is Google's information, so it stays here.
    ...(place ? [['business_selected', r.google.connectedAt, { ...place, name: r.businessName }]] : []),
    ...(place && isManaged(r) ? [['manager_access_confirmed', r.managed.at, place]] : []),
    ...(place && has('details') && has('team') ? [['profile_done', r.completedAt, { ...place, idea_time: r.team.ideaTime, ...typed(r) }]] : []),
    ...(r.completedAt ? [['setup_finished', r.completedAt, {}]] : []),
  ];
}

/** What Botminds still has to hear, and what to remember once it has. `was` is what it heard before about this phone. */
export function unsent(r, was, stopped, now = new Date().toISOString()) {
  const row = (step, at, details, id) => ({ event_id: `${r.id}-${id}`, owner_id: ownerId(r.phone), step, happened_at: indianTime(at || now), result: 'ok', details: JSON.stringify(details) });
  if (stopped) {
    if (!was || was.stopped) return null;
    return { rows: [row('stop_received', now, { scope: 'all' }, `${was.round}-stop`)], next: { ...was, stopped: true } };
  }
  const steps = reached(r);
  if (!steps.length) return null;
  // After a STOP, or when the number signs up again, Botminds wants to hear everything again under new IDs.
  const again = Boolean(was) && (was.stopped || was.reg !== r.id);
  const round = again ? was.round + 1 : was?.round || 1, sent = again || !was ? {} : { ...was.sent };
  const rows = again ? [row('start_received', now, {}, `${round}-start`)] : [];
  for (const [step, at, details] of steps) {
    const text = JSON.stringify(details), old = sent[step];
    if (old?.text === text) continue;
    const n = (old?.n || 0) + 1;
    // The details are part of the ID: Botminds never reads an ID twice, and a lost answer must not hide a later change.
    rows.push(row(step, old ? now : at, details, `${round}-${step}-${n}-${fingerprint('botminds-event', r.phone + text).slice(0, 8)}`));
    sent[step] = { n, text };
  }
  return rows.length ? { rows, next: { reg: r.id, round, stopped: false, sent } } : null;
}

/** Sends what is missing. A failure never stops the owner: the next step, or opening the page again, sends it once more. */
export async function tellBotminds(store, id, context, { leaving = false } = {}) {
  const phones = testPhones(context), key = process.env.BOTMINDS_KEY;
  if (!id || !phones.length || !key) return;
  try {
    const reg = await store.get(id);
    if (!reg || !phones.includes(`91${reg.phone}`)) return;
    const was = await store.getLogin('botminds', reg.phone);
    const todo = unsent(reg, was, leaving || await isStopped(store, reg.phone));
    if (!todo) return;
    const res = await fetch(INBOX, {
      method: 'POST', body: JSON.stringify({ rows: todo.rows }), redirect: 'manual', signal: AbortSignal.timeout(6000),
      headers: { 'content-type': 'application/json', 'x-api-key': key },
    });
    console[res.ok ? 'log' : 'error']('sign-up to botminds:', res.status, todo.rows.map((x) => x.step).join(', '));
    if (res.ok) await store.changeLogin('botminds', reg.phone, () => todo.next);
  } catch (e) {
    console.error('sign-up not sent to botminds:', e.name);
  }
}

/** The same, for places that only know the phone number. */
export async function tellBotmindsAbout(store, phone, context) {
  if (!testPhones(context).includes(`91${phone}`)) return;
  for (const { id } of await store.byPhone(phone)) await tellBotminds(store, id, context);
}
