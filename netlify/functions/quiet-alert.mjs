// Every hour from 9:30 AM to 6:30 PM in India: tells a founder on WhatsApp who stopped registering two days ago, once per stop.
// Netlify runs scheduled functions only for the live site. See docs/register.md.
import { quiet } from '../lib/quiet.mjs';
import { phone } from '../lib/registration.mjs';
import { allStopped, allYes } from '../lib/stop.mjs';
import { db } from '../lib/store.mjs';
import { messageOwner, whatsappReady } from '../lib/whatsapp.mjs';

export const config = { schedule: '0 4-13 * * *' };

export default async function handler(req, context) {
  await alertQuiet(db(context));
}

export async function alertQuiet(store, now = Date.now()) {
  const { WHATSAPP_QUIET_TEMPLATE: template, ALERT_PHONE: number } = process.env;
  if (!template || !number || !whatsappReady()) return 0;
  const to = phone(number);
  const [regs, testers, yes, stops] = await Promise.all([store.registrations(), store.testers(), allYes(store), allStopped(store)]);
  let sent = 0;
  for (const reg of regs) {
    const q = quiet(reg, testers, { yesAt: yes.get(reg.phone), stopped: stops.has(reg.phone) }, now);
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
