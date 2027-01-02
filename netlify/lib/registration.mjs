// What a registration holds, how each step is checked, and which step comes next.
import { googleTesting } from './google.mjs';

// Instagram and Facebook are left out of the registration for now. To bring the screen back, change this to true.
export const SOCIAL_STEP = false;
export const STEPS = ['agree', 'google', ...(SOCIAL_STEP ? ['social'] : []), 'details', 'team', 'baseline'];
// The first step still open. Owners who finished while the Instagram and Facebook screen was out are never sent back to it.
export const openStep = (r, steps = STEPS) => steps.find((s) => !(r.done || []).includes(s) && !(s === 'social' && r.completedAt));
const CONNECT_DAYS = 7;

// The registration shows one line above the button, with a link to one page that says all of it: agree/index.html, and agree/ta/index.html in Tamil. Change both together.
// What is saved with each acceptance is that line and these points. They must stand on that page word for word (a test checks it).
// Change `version` whenever the wording changes: new owners then accept the new words.
export const CONSENTS = {
  version: '2027-01-02',
  agreement: {
    line: 'By clicking the button below, I confirm that I have read and agree to the [terms and conditions of Vyabix](/agree/). [தமிழில் படிக்க](/agree/ta/)',
    points: [
      'read my Google business listing, reviews and performance figures, to work out my score and prepare my posts',
      'publish posts and changes on my listing, only after I approve them',
      'send me ideas, approvals, reminders and reports on WhatsApp. I can reply STOP at any time',
      'use the photos and videos I send, for my posts',
      'have my photos and videos checked, my photos improved, and images for my posts created, by the AI of OpenAI, which may process them outside India',
      'have what I say or type about my business turned into a list by the AI of OpenAI, which may process it outside India. Vyabix does not keep my recording',
      'process this data with its technology provider, Botminds, in the United States',
    ],
  },
  // Kept as its own record: without it, every reply needs the owner's approval.
  autoReplies: 'Vyabix may post replies to my 3, 4 and 5 star Google reviews automatically, without asking me each time. I can switch this off at any time.',
};
// Accepted by tapping the button below it, on the Google screen.
export const MANAGER = {
  version: '2026-12-24',
  text: 'Make Vyabix a manager of my Google listing, so I don\'t have to sign in again every week. Vyabix can then read my listing, and publish only what I approve. I stay the owner, and I can remove Vyabix in Google at any time.',
};
export const managerConsent = () => ({ key: 'manager', accepted: true, text: MANAGER.text, version: MANAGER.version, language: 'en', channel: 'register page', at: new Date().toISOString() });
// For owners who agreed before this was one of the points: shown above "Record" and "Make my list", and the first use is kept as its own consent.
export const DESCRIBE = {
  version: '2027-01-02',
  text: 'When you record or tap Make my list, the AI of OpenAI turns your words into a list, and may process them outside India. Vyabix does not keep your recording.',
};
/** Keeps that consent, and counts the tries: each one costs us money. */
export function describing(version, now = Date.now()) {
  if (version !== DESCRIBE.version) throw new InputError('Our wording has changed. Please reload this page and read it again.');
  return (r) => {
    if (!agreed(r)) throw new InputError('Please agree first.');
    const day = new Date(now + 5.5 * 36e5).toISOString().slice(0, 10), n = r.described?.day === day ? r.described.n : 0;
    if (n >= 30) throw new InputError('That\'s a lot of tries for one day. Please add your services yourself below.');
    r.described = { day, n: n + 1 };
    if (!agreedNow(r) && lastConsent(r, 'describe')?.version !== version) r.consents = [...(r.consents || []), { key: 'describe', accepted: true, text: DESCRIBE.text, version, language: 'en', channel: 'register page', at: new Date(now).toISOString() }];
  };
}
const SHARED = 'my details and sign-up steps are kept with its technology provider, Botminds, in the United States';
/** The first form. It comes before "I agree", because the first WhatsApp message and Botminds start here. */
export const JOIN_VERSION = '2027-01-02';
export const JOINING = 'By clicking the button below, I agree to get WhatsApp messages from Vyabix, and I confirm that I have read and agree to the [terms and conditions of Vyabix](/agree/). [தமிழில் படிக்க](/agree/ta/)';
export const JOIN_POINTS = ['send me messages on WhatsApp about my registration', 'keep my details and sign-up steps with its technology provider, Botminds, in the United States'];
const asText = (line, points) => [line, ...points.map((p) => `- ${p}`)].join('\n');
// What each version of the first form said. A page opened before the wording changed is recorded with the words it had.
const JOINED = {
  '2026-12-28': {
    joining: `By joining, I allow Vyabix to message me on WhatsApp about my registration. I understand that ${SHARED}.`,
    waiting: `By sending this, I allow Vyabix to message me on WhatsApp when my place is ready. I understand that ${SHARED}.`,
  },
  [JOIN_VERSION]: { joining: asText(JOINING, JOIN_POINTS), waiting: asText(JOINING, JOIN_POINTS) },
};
/** Whether a form with these words told the person that Botminds keeps their details. */
export const toldOfBotminds = (version) => Object.hasOwn(JOINED, String(version));
const JOINING_BEFORE = 'By joining, I allow Vyabix to message me on WhatsApp about my registration.';
/** `seen` is the version the page showed. */
export const joined = (seen) => ({ key: 'joining', accepted: true, ...(toldOfBotminds(seen) ? { text: JOINED[seen].joining, version: seen } : { text: JOINING_BEFORE, version: '2026-12-24' }), language: 'en', channel: 'register page', at: new Date().toISOString() });

const agreementText = () => asText(CONSENTS.agreement.line, CONSENTS.agreement.points);

const lastConsent = (r, key) => (r.consents || []).findLast((c) => c.key === key);
// The 31 December wording allows the same things, except for the list made from what the owner says. Owners who accepted it carry on.
const STILL_GOOD = ['2026-12-31', CONSENTS.version];
const agreedTo = (r, versions) => { const c = lastConsent(r, 'agreement'); return Boolean(c?.accepted) && versions.includes(c.version); };
/** Whether the owner accepted wording that covers what we do now. */
export const agreed = (r) => agreedTo(r, STILL_GOOD);
/** Whether it was the newest wording. */
export const agreedNow = (r) => agreedTo(r, [CONSENTS.version]);
/** Whether replies to 3 to 5 star reviews may go out without asking the owner. */
export const autoReplies = (r) => agreed(r) && Boolean(lastConsent(r, 'autoReplies')?.accepted);

/** Whether this person was told that Botminds keeps their details. Before that, nothing about them may go there. */
export const mayShare = (r) => agreed(r) || toldOfBotminds(lastConsent(r, 'joining')?.version);

const NOTES = 80;
/**
 * Keeps one thing that happened during the registration, for Botminds: a step, or a try that failed (`code` says why).
 * Never a code, a password, a key or Google's figures. The same failure again within 10 minutes is kept once.
 */
export function note(r, step, details = {}, code = '') {
  const last = r.noted?.at(-1), at = new Date().toISOString();
  if (code && last?.step === step && last.code === code && Date.parse(at) - Date.parse(last.at) < 6e5) return;
  r.noted = [...(r.noted || []), { n: (last?.n || 0) + 1, step, at, details, code }].slice(-NOTES);
}

const autoReplyRecord = (accepted, channel) => ({ key: 'autoReplies', accepted, text: CONSENTS.autoReplies, version: CONSENTS.version, language: 'en', channel, at: new Date().toISOString() });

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

export const LANGUAGES = ['Tamil + English', 'English', 'Tamil'];
export const IDEA_TIMES = ['7:30 AM', '9:00 AM', '12:00 PM'];

export const MAX_ITEMS = 30;
const services = (list) => (Array.isArray(list) ? list : []).slice(0, MAX_ITEMS).map((i) => ({ name: text(i?.name, 80), price: text(i?.price, 20) })).filter((i) => i.name);
/** What the business sells, as the owner confirmed it. Before that screen existed, it was typed with the other details. */
export const itemsOf = (r) => r.about?.items || r.details?.items || [];

const website = (v) => {
  const s = text(v, 300);
  if (!s) return '';
  try {
    const u = new URL(/^https?:\/\//i.test(s) ? s : `https://${s}`);
    if (u.hostname.includes('.')) return u.href;
  } catch { /* fall through */ }
  throw new InputError('That website address does not look right.');
};

export const basics = (d) => ({
  ownerName: text(d.ownerName, 80, 'your name'),
  phone: phone(d.phone),
  businessName: text(d.businessName, 120, 'your business name'),
  area: text(d.area, 120),
  gmail: email(d.gmail),
  // What kind of shop it is, in their own words. Google's category is Google's information.
  category: text(d.category, 60),
});

/** The daily ideas need these two. Pages opened before a form asked for one don't send it, and those owners carry on. */
export function aboutShop(d) {
  if (d.category !== undefined) text(d.category, 60, 'what kind of shop it is');
  if (d.area !== undefined) text(d.area, 120, 'your area and city');
}

export const waiting = (d) => ({ name: text(d.name, 80, 'your name'), phone: phone(d.phone), business: text(d.business, 120, 'your business name'), category: text(d.category, 60), area: text(d.area, 120), ...(toldOfBotminds(d.words) && { words: d.words, text: JOINED[d.words].waiting }) });

/** Checks one step's answers and returns the change to make to the registration. */
export const saves = {
  basics: (d) => { const b = basics(d); return (r) => Object.assign(r, b); },
  agree(d) {
    // The page sends the version it showed, so nobody accepts wording they did not see.
    if (d.agree !== true || d.version !== CONSENTS.version) throw new InputError('Our wording has changed. Please reload this page and read it again.');
    if (typeof d.autoReplies !== 'boolean') throw new InputError('Please choose whether we may reply to your 3, 4 and 5 star reviews.');
    const agreement = { key: 'agreement', accepted: true, text: agreementText(), version: CONSENTS.version, language: 'en', channel: 'register page', at: new Date().toISOString() };
    const consents = [agreement, autoReplyRecord(d.autoReplies, 'register page')];
    return (r) => { r.consents = [...(r.consents || []), ...consents]; };
  },
  google: () => () => {},
  social(d) {
    const handle = (v) => text(v, 200).replace(/^https?:\/\/(www\.)?instagram\.com\//i, '').replace(/^@/, '').replace(/[/?].*$/, '');
    const social = { instagram: handle(d.instagram), facebook: text(d.facebook, 200) };
    return (r) => { r.social = social; };
  },
  // The kind of business and the services, confirmed by the owner. Like "basics", not a step that has to be finished:
  // owners who registered before it carry on, and can open it from their Settings page.
  about(d) {
    const category = text(d.kind, 60, 'what kind of business it is'), items = services(d.items);
    if (!items.length) throw new InputError('Please add at least one product or service.');
    return (r) => { if (!agreed(r)) throw new InputError('Please agree first.'); r.category = category; r.about = { items, at: new Date().toISOString() }; };
  },
  details(d) {
    // Pages opened before the services got their own screen still send them here.
    const items = d.items && services(d.items), rest = { language: choice(d.language, LANGUAGES), website: website(d.website) };
    return (r) => { r.details = { items: items || r.details?.items || [], ...rest }; };
  },
  team(d) {
    const team = { approver: phone(d.approver, { optional: true }), ideaTime: choice(d.ideaTime, IDEA_TIMES) };
    return (r) => { r.team = team; };
  },
};

/** The switch on the owner's Settings page. Off always works. On needs the wording in use now, shown beside the button, and a current "I agree". */
export function switchAutoReplies(d) {
  if (typeof d.on !== 'boolean') throw new InputError('Please pick on or off.');
  const consent = autoReplyRecord(d.on, 'settings page');
  return (r) => {
    if (d.on && (d.version !== CONSENTS.version || !agreed(r))) throw new InputError('Our wording has changed. Please reload this page and read it again.');
    r.consents = [...(r.consents || []), consent];
  };
}

/** Changes the post language and idea time picked at registration. */
export function changePosts(d) {
  const language = choice(d.language, LANGUAGES), ideaTime = choice(d.ideaTime, IDEA_TIMES);
  return (r) => {
    if (!r.details || !r.team) throw new InputError('Please finish your registration first.');
    r.details.language = language; r.team.ideaTime = ideaTime;
  };
}

/** What the Settings page shows for one business. */
export const settingsOf = (r) => ({
  autoReplies: agreed(r) ? { on: autoReplies(r), text: CONSENTS.autoReplies, version: CONSENTS.version } : null,
  posts: r.details && r.team ? { language: r.details.language, ideaTime: r.team.ideaTime, languages: LANGUAGES, ideaTimes: IDEA_TIMES } : null,
});

export function finishStep(r, step) {
  r.done = [...new Set([...(r.done || []), step])];
  if (STEPS.every((s) => r.done.includes(s))) r.completedAt ||= new Date().toISOString();
}

/** Whether our own account is a manager of the listing they connected. */
export const isManaged = (r) => Boolean(r.managed && r.managed.location === r.google?.location);

export function googleStatus(r, testers) {
  const g = r.google;
  if (g?.location) {
    if (isManaged(r)) return 'connected';
    if (g.lost || (g.expiresAt && Date.parse(g.expiresAt) < Date.now())) return 'expired';
    return 'connected';
  }
  if (g?.businesses?.length) return 'choose';
  if (g?.email) return 'none';
  return googleTesting() && !testers.includes(r.gmail) ? 'waiting' : 'ready';
}

/** Google access that is over, or ends within two days, so there is time to renew it before it stops. */
export const needsRenewal = (r, now = Date.now()) => Boolean(r.google?.location && !isManaged(r) && (r.google.lost || (r.google.expiresAt && Date.parse(r.google.expiresAt) - now < 2 * 864e5)));

const scoreOnly = ({ day, at, score, outOf, rules }) => ({ day, at, score, ...(outOf && { outOf }), ...(rules && { rules }) });
/** Scores saved before the trial spec were out of 100. */
export const outOf = (snapshot) => snapshot.outOf || 100;
/** Scores saved before rules 1.3 have no rules name: they follow 1.2. */
export const rulesOf = (snapshot) => snapshot.rules || 'health-1.2';

/** After a goodbye: only their contact details, answers and Vyabix's own scores stay. */
export function forgetGoogle(r) {
  delete r.google;
  delete r.managed;
  delete r.managerAsked;
  r.done = (r.done || []).filter((s) => s !== 'google');
  r.snapshots = r.snapshots?.map(scoreOnly);
}

/** When a new sign-in ends. Google says it itself (`endsIn`, in seconds); otherwise 7 days while the app is in Testing. */
export const connectExpiry = (endsIn) => (endsIn || googleTesting() ? new Date(Date.now() + (endsIn || CONNECT_DAYS * 86400) * 1000).toISOString() : null);

export function nextStep(r, status) {
  // The team has to add the Gmail in Google before anything else can work.
  if (status === 'waiting') return 'hold';
  const open = openStep(r);
  if (open) return (r.done || []).includes('agree') && !agreed(r) ? 'agree' : open;
  return status === 'connected' && !needsRenewal(r) ? 'done' : 'google';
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
    return scoreOnly(s);
  });
  return changed;
}

/** What the owner's own browser may see. */
export function ownerView(r, testers) {
  const status = googleStatus(r, testers);
  const last = r.snapshots?.at(-1);
  return {
    ownerName: r.ownerName, phone: r.phone, businessName: r.businessName, area: r.area, gmail: r.gmail, category: r.category || '',
    about: Boolean(r.about), items: itemsOf(r), details: r.details || null, team: r.team || null, social: r.social || null, hasLogo: Boolean(r.logoAt),
    google: { status, renew: needsRenewal(r), managed: isManaged(r), email: r.google?.email || '', business: r.google?.location ? r.google : null, businesses: status === 'choose' ? r.google.businesses : [] },
    meta: { page: r.meta?.page || null, pages: r.meta?.page ? [] : r.meta?.pages || [] },
    score: last?.stats ? { score: last.score, outOf: outOf(last), unmeasured: last.unmeasured || [], good: last.good, gaps: last.gaps, stats: last.stats, report: last.report || null, at: last.at } : null,
    next: nextStep(r, status), agreed: agreed(r), agreedNow: agreedNow(r), agreedBefore: (r.done || []).includes('agree'), autoReplies: autoReplies(r),
  };
}
