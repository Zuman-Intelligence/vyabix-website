// Changes an agent suggests to a Google profile. Nothing reaches Google until the owner approves it:
// Google's policy asks for the owner's "prior specific and express consent" for edits.
import { updateInfo } from './google.mjs';
import { InputError, phone } from './registration.mjs';
import { newId, sign } from './security.mjs';

export const APPROVE_DAYS = 7;
const KEEP = 20;
const DAYS = ['MONDAY', 'TUESDAY', 'WEDNESDAY', 'THURSDAY', 'FRIDAY', 'SATURDAY', 'SUNDAY'];
const title = (day) => day[0] + day.slice(1).toLowerCase();

const line = (v, max, label) => {
  const s = String(v ?? '').trim();
  if (!s) throw new InputError(`${label} is empty.`);
  if (s.length > max) throw new InputError(`${label} is longer than ${max} characters.`);
  return s;
};

const minutes = (t) => {
  const m = /^(\d{2}):(\d{2})$/.exec(t || '');
  const n = m && m[1] * 60 + Number(m[2]);
  if (!m || m[2] > 59 || n > 1440) throw new InputError(`"${t}" is not a time. Use 24-hour times like 09:00 or 18:30.`);
  return n;
};
const clock = (t) => ({ hours: Math.floor(t / 60), minutes: t % 60 });
const show = (t = {}) => `${String(t.hours || 0).padStart(2, '0')}:${String(t.minutes || 0).padStart(2, '0')}`;

/** Turns { monday: [{ open: '09:00', close: '18:00' }], sunday: [] } into Google's periods. */
function toPeriods(week) {
  const names = Object.keys(week || {}).map((d) => d.toUpperCase());
  if (names.length !== 7 || DAYS.some((d) => !names.includes(d))) throw new InputError('Give all 7 days. Use an empty list for a closed day.');
  const periods = [];
  for (const [name, list] of Object.entries(week)) {
    const day = DAYS.indexOf(name.toUpperCase());
    const spans = (Array.isArray(list) ? list : []).map((p) => [minutes(p.open), minutes(p.close)]).sort((a, b) => a[0] - b[0]);
    spans.forEach(([open, close], i) => {
      if (open === 1440 || open === close) throw new InputError(`Check the times on ${title(DAYS[day])}.`);
      if (i && (open < spans[i - 1][1] || spans[i - 1][1] < spans[i - 1][0])) throw new InputError(`The times on ${title(DAYS[day])} overlap.`);
      // Closing before opening means after midnight, so on the next day.
      const closeDay = close < open ? DAYS[(day + 1) % 7] : DAYS[day];
      periods.push({ openDay: DAYS[day], openTime: clock(open), closeDay, closeTime: clock(close) });
    });
  }
  if (!periods.length) throw new InputError('At least one day must be open.');
  return periods.sort((a, b) => DAYS.indexOf(a.openDay) - DAYS.indexOf(b.openDay));
}

export const hoursText = (periods = []) => DAYS.map((d) => {
  const list = periods.filter((p) => p.openDay === d).map((p) => `${show(p.openTime)} to ${show(p.closeTime)}`);
  return `${title(d)}: ${list.join(', ') || 'closed'}`;
}).join('\n');

/** label: shown to the owner. check: agent's value to saved value. text: for people. now: today's value. patch: what Google gets. */
export const FIELDS = {
  hours: {
    label: 'Opening hours', check: toPeriods, text: hoursText,
    now: (info) => (info.regularHours?.periods?.length ? hoursText(info.regularHours.periods) : ''),
    patch: (periods) => ['regularHours', { regularHours: { periods } }],
  },
  category: {
    label: 'Main category',
    check(v) {
      if (!/^categories\/[\w:.-]+$/.test(v?.id || '')) throw new InputError('Use an id and name from find_categories.');
      return { id: v.id, name: line(v.name, 120, 'The category name') };
    },
    text: (v) => v.name,
    now: (info) => info.categories?.primaryCategory?.displayName || '',
    // Google replaces the whole set, so the other categories are sent back as they are.
    patch: (v, info) => ['categories', { categories: {
      primaryCategory: { name: v.id },
      additionalCategories: (info.categories?.additionalCategories || []).filter((c) => c.name !== v.id).map((c) => ({ name: c.name })),
    } }],
  },
  phone: {
    label: 'Phone number', check: (v) => `+91 ${phone(v)}`, text: String,
    now: (info) => info.phoneNumbers?.primaryPhone || '',
    patch: (v, info) => ['phoneNumbers', { phoneNumbers: { primaryPhone: v, additionalPhones: info.phoneNumbers?.additionalPhones || [] } }],
  },
  description: {
    label: 'Description', check: (v) => line(v, 750, 'The description'), text: String,
    now: (info) => info.profile?.description || '',
    patch: (v) => ['profile', { profile: { description: v } }],
  },
  website: {
    label: 'Website',
    check(v) {
      try {
        const u = new URL(line(v, 300, 'The website'));
        if (/^https?:$/.test(u.protocol) && u.hostname.includes('.')) return u.href;
      } catch { /* fall through */ }
      throw new InputError('Use a full website address, like https://example.com/.');
    },
    text: String,
    now: (info) => info.websiteUri || '',
    patch: (v) => ['websiteUri', { websiteUri: v }],
  },
};

const old = (c) => Date.now() - Date.parse(c.at) > APPROVE_DAYS * 864e5;
export const statusOf = (c) => (c.status === 'waiting' && old(c) ? 'expired' : c.status);
const withText = (c) => ({ ...c, label: FIELDS[c.field].label, text: FIELDS[c.field].text(c.value) });
export const waitingChanges = (r) => (r.changes || []).filter((c) => statusOf(c) === 'waiting').map(withText);
export const findChange = (r, id) => { const c = (r.changes || []).find((x) => x.id === id); return c ? withText(c) : null; };
export const approvalLink = (origin, id, change) => `${origin}/api/approve?t=${sign('approve', { id, change }, APPROVE_DAYS * 86400)}`;

export async function suggest(store, id, { field, value, reason }) {
  const change = { id: newId(), field, value: FIELDS[field].check(value), reason: line(reason, 300, 'The reason'), status: 'waiting', at: new Date().toISOString() };
  await store.update(id, (r) => {
    // A newer suggestion for the same thing takes the place of one the owner hasn't answered.
    const rest = (r.changes || []).map((c) => (c.field === field && c.status === 'waiting' ? { ...c, status: 'replaced' } : c));
    r.changes = [...rest, change].slice(-KEEP);
  });
  return change;
}

/** Moves a change on from one status to the next. False if something else got there first. */
export async function move(store, id, changeId, from, to, extra = {}) {
  let moved;
  await store.update(id, (r) => {
    const c = (r.changes || []).find((x) => x.id === changeId);
    moved = Boolean(c) && statusOf(c) === from;
    if (moved) Object.assign(c, { status: to, ...extra });
  });
  return moved;
}

export async function apply(access, location, change, info) {
  const [mask, body] = FIELDS[change.field].patch(change.value, info);
  await updateInfo(access, location, mask, body);
}

/** The owner's latest answer on letting Vyabix's agents work on the Google profile. */
export const agentsAllowed = (r) => (r.consents || []).filter((c) => c.key === 'agents').at(-1)?.accepted === true;
