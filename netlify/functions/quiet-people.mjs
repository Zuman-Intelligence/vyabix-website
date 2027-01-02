// Every hour from 9:30 AM to 6:30 PM in India, for people who stopped midway through registration:
// reminds them on WhatsApp, and tells a founder after two days. Each is off until its template is set.
// Netlify runs scheduled functions only for the live site. See docs/register.md.
import { alertNumbers } from '../lib/enroll.mjs';
import { linkToken } from '../lib/invites.mjs';
import { quiet, reminder } from '../lib/quiet.mjs';
import { phone } from '../lib/registration.mjs';
import { allStopped, allYes } from '../lib/stop.mjs';
import { knowGoogle } from '../lib/google-app.mjs';
import { db } from '../lib/store.mjs';
import { messageOwner, whatsappReady } from '../lib/whatsapp.mjs';

export const config = { schedule: '0 4-13 * * *' };

export default async function handler(req, context) {
  const store = db(context);
  await knowGoogle(store);
  await alertNumbers(store, context);
  await alertQuiet(store);
  await remindQuiet(store);
}

async function everyone(store) {
  const [regs, testers, yes, stops] = await Promise.all([store.registrations(), store.testers(), allYes(store), allStopped(store)]);
  return regs.map((reg) => [reg, testers, { yesAt: yes.get(reg.phone), stopped: stops.has(reg.phone) }]);
}

/** Tells a founder who has been quiet for two days, once per stop. */
export async function alertQuiet(store, now = Date.now()) {
  const { WHATSAPP_QUIET_TEMPLATE: template, ALERT_PHONE: number } = process.env;
  if (!template || !number || !whatsappReady()) return 0;
  const to = phone(number);
  let sent = 0;
  for (const [reg, testers, person] of await everyone(store)) {
    const q = quiet(reg, testers, person, now);
    if (!q || reg.quietTold === q.since) continue;
    try {
      if (!(await messageOwner(store, to, template, [reg.ownerName, reg.businessName, q.where]))) continue;
      await store.update(reg.id, (r) => { r.quietTold = q.since; });
      sent++;
    } catch (e) {
      console.error('quiet alert', e.message); // tried again in an hour
    }
  }
  return sent;
}

/** From day 7 the message asks whether they want to go on, with a Stop button that closes the registration. */
export async function remindQuiet(store, now = Date.now()) {
  const { WHATSAPP_REMINDER_TEMPLATE: early, WHATSAPP_CONTINUE_TEMPLATE: late } = process.env;
  if (!whatsappReady()) return 0;
  let sent = 0;
  for (const [reg, testers, person] of await everyone(store)) {
    const due = reminder(reg, testers, person, now), template = due && (due.day < 7 ? early : late);
    if (!template) continue;
    // Saved first: a reminder that fails is skipped, so nobody can get the same one twice.
    await store.update(reg.id, (r) => { r.reminded = { day: due.day, since: due.since }; });
    try {
      if (await messageOwner(store, reg.phone, template, due.day < 7 ? [reg.businessName] : [reg.ownerName, reg.businessName], linkToken(reg.id))) sent++;
    } catch (e) {
      console.error('reminder', e.message);
    }
  }
  return sent;
}
