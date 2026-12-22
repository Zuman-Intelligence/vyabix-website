// What a registration holds, how each step is checked, and which step comes next.
import { googleTesting } from './google.mjs';

export const STEPS = ['agree', 'google', 'social', 'details', 'team', 'baseline'];
const CONNECT_DAYS = 7;

// Shown on the "What you get" screen and saved word for word with each acceptance.
// Change `version` whenever the wording changes.
export const CONSENTS = {
  version: '2026-12-22',
  items: [
    { key: 'terms', required: true, text: 'I agree to the [Terms](/terms/) and [Privacy Policy](/privacy/).' },
    { key: 'content', required: true, text: 'Vyabix may use my business details and photos to make and publish the posts I approve.' },
    { key: 'whatsapp', required: true, text: 'Send me service messages on WhatsApp: daily ideas, approvals, enquiries and reports.' },
    { key: 'reviews', required: false, text: 'Optional: send review requests to customers whose numbers I share.' },
  ],
};

export class InputError extends Error {}

const text = (v, max, label) => {
  const s = String(v ?? '').replace(/\s+/g, ' ').trim();
  if (label && !s) throw new InputError(`Please enter ${label}.`);
  if (s.length > max) throw new InputError(`${label ? label[0].toUpperCase() + label.slice(1) : 'That'} is too long.`);
  return s;
};

export function phone(v, { optional = false } = {}) {
  const d = String(v ?? '').replace(/\D/g, '').replace(/^(91|0)(?=\d{10}$)/, '');
  if (!d && optional) return '';
  if (!/^[6-9]\d{9}$/.test(d)) throw new InputError('Please enter a 10-digit Indian mobile number.');
  return d;
}

export function email(v) {
  const s = String(v ?? '').trim().toLowerCase();
  if (s.length > 200 || !/^[^\s@,;]+@[^\s@,;]+\.[^\s@,;]+$/.test(s)) throw new InputError('Please enter a full email address, like name@gmail.com.');
  return s;
}

const choice = (v, list) => {
  if (!list.includes(v)) throw new InputError('Please pick one of the choices.');
  return v;
};

const website = (v) => {
  const s = text(v, 300);
  if (!s) return '';
  try {
    const u = new URL(/^https?:\/\//i.test(s) ? s : `https://${s}`);
    if (u.hostname.includes('.')) return u.href;
  } catch { /* fall through */ }
  throw new InputError('That website address does not look right.');
};

const placeId = (v) => {
  const s = String(v ?? '');
  if (s && !/^[\w-]{10,300}$/.test(s)) throw new InputError('Please pick your business from the list again.');
  return s;
};

/** Which of the signed-in account's businesses to use without asking, if that is clear. */
export function clearPick(r, businesses) {
  // Signing in again after the 7 days keeps the business that was picked before.
  const before = businesses.find((b) => b.location === r.google?.location);
  const found = r.placeId && businesses.find((b) => b.placeId === r.placeId);
  if (before || found) return before || found;
  const only = businesses.length === 1 ? businesses[0] : null;
  return only && r.placeId && only.placeId ? null : only;
}

export const basics = (d) => ({
  ownerName: text(d.ownerName, 80, 'your name'),
  phone: phone(d.phone),
  businessName: text(d.businessName, 120, 'your business name'),
  area: text(d.area, 120, 'your area and city'),
  gmail: email(d.gmail),
  // Left out when the owner didn't touch the search; empty when an earlier pick no longer fits.
  ...(d.placeId === undefined ? {} : { placeId: placeId(d.placeId) }),
});

/** Checks one step's answers and returns the change to make to the registration. */
export const saves = {
  basics: (d) => { const b = basics(d); return (r) => Object.assign(r, b); },
  agree(d) {
    const given = Array.isArray(d.accepted) ? d.accepted : [];
    if (CONSENTS.items.some((c) => c.required && !given.includes(c.key))) throw new InputError('Please tick the first three boxes to go on.');
    const at = new Date().toISOString();
    const consents = CONSENTS.items.map((c) => ({ key: c.key, accepted: given.includes(c.key), text: c.text, version: CONSENTS.version, language: 'en', channel: 'register page', at }));
    return (r) => { r.consents = [...(r.consents || []), ...consents]; };
  },
  google: () => () => {},
  social(d) {
    const handle = (v) => text(v, 200).replace(/^https?:\/\/(www\.)?instagram\.com\//i, '').replace(/^@/, '').replace(/[/?].*$/, '');
    const social = { instagram: handle(d.instagram), facebook: text(d.facebook, 200) };
    return (r) => { r.social = social; };
  },
  details(d) {
    const items = (Array.isArray(d.items) ? d.items : []).slice(0, 20)
      .map((i) => ({ name: text(i.name, 80), price: text(i.price, 20) })).filter((i) => i.name);
    const details = { items, language: choice(d.language, ['Tamil + English', 'English', 'Tamil']), website: website(d.website) };
    return (r) => { r.details = details; };
  },
  team(d) {
    const team = { approver: phone(d.approver, { optional: true }), ideaTime: choice(d.ideaTime, ['7:30 AM', '9:00 AM', '12:00 PM']) };
    return (r) => { r.team = team; };
  },
};

export function finishStep(r, step) {
  r.done = [...new Set([...(r.done || []), step])];
  if (STEPS.every((s) => r.done.includes(s))) r.completedAt ||= new Date().toISOString();
}

export function googleStatus(r, testers) {
  const g = r.google;
  if (g?.location) {
    if (g.lost || (g.expiresAt && Date.parse(g.expiresAt) < Date.now())) return 'expired';
    return 'connected';
  }
  if (g?.businesses?.length) return 'choose';
  if (g?.email) return 'none';
  return googleTesting() && !testers.includes(r.gmail) ? 'waiting' : 'ready';
}

export const connectExpiry = () => (googleTesting() ? new Date(Date.now() + CONNECT_DAYS * 864e5).toISOString() : null);

export function nextStep(r, status) {
  const open = STEPS.find((s) => !(r.done || []).includes(s));
  if (open) return open;
  return status === 'connected' ? 'done' : 'google';
}

/** One score per day, in Indian time. A later check on the same day replaces that day's score. */
export function addSnapshot(r, result) {
  const day = new Date(Date.now() + 5.5 * 36e5).toISOString().slice(0, 10);
  const snap = { day, at: new Date().toISOString(), ...result };
  r.snapshots = [...(r.snapshots || []).filter((s) => s.day !== day), snap];
}

const KEEP_GOOGLE = 30 * 864e5;
const LISTING = ['title', 'area', 'category', 'phone', 'website', 'verified', 'mapsUri'];

/**
 * Google allows its content to be stored for 30 days at most. After that only the IDs and Vyabix's own score stay.
 * Returns whether anything was removed.
 */
export function dropOldGoogle(r, now = Date.now()) {
  const old = (at) => !at || now - Date.parse(at) >= KEEP_GOOGLE;
  let changed = false;
  if (r.google && !r.google.location && old(r.google.connectedAt)) { delete r.google; changed = true; }
  if (r.google?.businesses && old(r.google.connectedAt)) { delete r.google.businesses; changed = true; }
  if (r.google && old(r.google.readAt || r.google.connectedAt)) {
    for (const k of LISTING) if (k in r.google) { delete r.google[k]; changed = true; }
  }
  r.snapshots = r.snapshots?.map((s) => {
    if (!old(s.at) || !('stats' in s)) return s;
    changed = true;
    return { day: s.day, at: s.at, score: s.score };
  });
  return changed;
}

/** What the owner's own browser may see. */
export function ownerView(r, testers) {
  const status = googleStatus(r, testers);
  const last = r.snapshots?.at(-1);
  return {
    ownerName: r.ownerName, phone: r.phone, businessName: r.businessName, area: r.area, gmail: r.gmail, found: Boolean(r.placeId),
    details: r.details || null, team: r.team || null, social: r.social || null, hasLogo: Boolean(r.logoAt),
    google: { status, email: r.google?.email || '', business: r.google?.location ? r.google : null, businesses: status === 'choose' ? r.google.businesses : [] },
    meta: { page: r.meta?.page || null, pages: r.meta?.page ? [] : r.meta?.pages || [] },
    score: last?.stats ? { score: last.score, good: last.good, gaps: last.gaps, stats: last.stats, at: last.at } : null,
    next: nextStep(r, status),
  };
}
