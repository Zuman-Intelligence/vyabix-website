// Tells Botminds every sign-up step, finished or failed, one row per step, in the layout Botminds gave us (26 Dec 2026).
// BOTMINDS_SIGNUPS=all: for everyone, on the site where it is set. Otherwise only for our own test phones, on test sites.
// Nothing goes before the person was told that Botminds keeps it, and never a key, a code, a password or Google's figures.
import { testPhones } from './pass-on.mjs';
import { agreed, autoReplies, isManaged, itemsOf, mayShare, note } from './registration.mjs';
import { fingerprint } from './security.mjs';
import { isStopped } from './stop.mjs';

export const INBOX = 'https://qdev.botminds.ai/api/runtime/v1/collections/3e55b6c6e09044e1a01f0228ad7373d0/rows/upsert'; // "Website Inbox"

/** The same for a phone number however often it signs up, because Botminds knows an owner by it. */
export const ownerId = (phone) => fingerprint('botminds-owner', phone);

const indianTime = (at) => `${new Date(Date.parse(at) + 5.5 * 36e5).toISOString().slice(0, 19)}+05:30`;

/** What the owner confirmed about the shop: Botminds may name only these services on an image, and quotes only these prices. */
const typed = (r) => ({
  ...(itemsOf(r).length && { items: itemsOf(r).map(({ name, price }) => ({ name, ...(price && { price }) })) }),
  ...(r.details?.website && { website: r.details.website }),
  // Only where to find the logo; the picture itself stays on this website.
  ...(r.logoAt && { logo: `site:${r.id}` }),
});

const everyone = () => process.env.BOTMINDS_SIGNUPS === 'all';
const maySend = (phone, context) => Boolean(process.env.BOTMINDS_KEY) && (everyone() || testPhones(context).includes(`91${phone}`));

/** Every step this registration has reached, in order: [name, when, details]. What `note` kept goes separately. */
export function reached(r) {
  if (!mayShare(r)) return [];
  const has = (step) => (r.done || []).includes(step), place = r.google?.location && { place_id: r.google.placeId || '' };
  return [
    ['waitlist_joined', r.createdAt, { name: r.ownerName, whatsapp_number: `91${r.phone}`, google_email: r.gmail, business_name: r.businessName, category: r.category || '', city: r.area || '' }],
    ...(r.readyAt ? [['added_to_google', r.readyAt, {}]] : []),
    ...(r.told && r.toldAt ? [['ready_sent', r.toldAt, { how: r.told }]] : []),
    ...(agreed(r) ? afterAgreeing(r, has, place) : []),
  ];
}

function afterAgreeing(r, has, place) {
  return [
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
  const row = (step, at, details, id, code = '') => ({ event_id: `${r.id}-${id}`, owner_id: ownerId(r.phone), step, happened_at: indianTime(at || now), result: code ? 'error' : 'ok', ...(code && { error_code: code }), details: JSON.stringify(details) });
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
  // What happened once goes once, also after a STOP: only the steps above are told again.
  const heard = was?.reg === r.id ? was.heard || 0 : 0, fresh = (r.noted || []).filter((x) => x.n > heard);
  for (const x of fresh) rows.push(row(x.step, x.at, x.details, `note-${x.n}`, x.code));
  return rows.length ? { rows, next: { reg: r.id, round, stopped: false, sent, heard: fresh.at(-1)?.n || heard } } : null;
}

async function send(rows) {
  const res = await fetch(INBOX, {
    method: 'POST', body: JSON.stringify({ rows }), redirect: 'manual', signal: AbortSignal.timeout(6000),
    headers: { 'content-type': 'application/json', 'x-api-key': process.env.BOTMINDS_KEY },
  });
  console[res.ok ? 'log' : 'error']('sign-up to botminds:', res.status, rows.map((x) => x.step).join(', '));
  return res.ok;
}

/** Sends what is missing. A failure never stops the owner: the next step, or opening the page again, sends it once more. */
export async function tellBotminds(store, id, context, { leaving = false } = {}) {
  if (!id || !process.env.BOTMINDS_KEY || !(everyone() || testPhones(context).length)) return;
  try {
    const reg = await store.get(id);
    if (!reg || !maySend(reg.phone, context)) return;
    const was = await store.getLogin('botminds', reg.phone);
    const todo = unsent(reg, was, leaving || await isStopped(store, reg.phone));
    if (!todo) return;
    if (await send(todo.rows)) await store.changeLogin('botminds', reg.phone, () => todo.next);
  } catch (e) {
    console.error('sign-up not sent to botminds:', e.name);
  }
}

/** The same, for places that only know the phone number. */
export async function tellBotmindsAbout(store, phone, context) {
  if (!maySend(phone, context)) return;
  for (const { id } of await store.byPhone(phone)) await tellBotminds(store, id, context);
}

/** Keeps one step or failed try (see `note`) and passes it on. It never stops the owner. */
export async function record(store, id, context, step, details, code) {
  if (!id) return;
  try { await store.update(id, (r) => note(r, step, details, code)); } catch (e) { console.error('step not kept:', e.name); }
  await tellBotminds(store, id, context);
}

/** The same by phone number, after the answer has gone out: neither its time nor its result shows who is registered. */
export async function recordAbout(store, phone, context, step, details, code) {
  const work = (async () => { for (const { id } of await store.byPhone(phone)) await record(store, id, context, step, details, code); })()
    .catch((e) => console.error('step not kept:', e.name));
  if (context?.waitUntil) context.waitUntil(work); else await work;
}

/** Someone without an invite, who only left their number. They have no registration, so this is all there is to tell. */
export async function tellWaiting(store, w, context) {
  if (!w.words || w.told || !maySend(w.phone, context)) return;
  try {
    if (await isStopped(store, w.phone)) return;
    const details = JSON.stringify({ name: w.name, whatsapp_number: `91${w.phone}`, business_name: w.business, category: w.category || '', city: w.area || '', how: 'waiting list' });
    const row = { event_id: `wait-${fingerprint('botminds-event', w.phone + details).slice(0, 16)}`, owner_id: ownerId(w.phone), step: 'waitlist_joined', happened_at: indianTime(w.at), result: 'ok', details };
    if (await send([row])) await store.addWaitlist({ ...w, told: true });
  } catch (e) {
    console.error('waiting list not sent to botminds:', e.name);
  }
}

/** Once a day: whatever Botminds could not take at the time. Stops in good time; the next day goes on. */
export async function tellEverything(store, context, until = Date.now() + 20_000) {
  if (!everyone() || !process.env.BOTMINDS_KEY) return;
  for (const w of await store.waitlist()) if (Date.now() < until) await tellWaiting(store, w, context);
  for (const { id } of await store.registrations()) if (Date.now() < until) await tellBotminds(store, id, context);
}
