// Every morning at 9 AM in India: emails the team whose Google sign-in ends within two days, once per sign-in.
// Netlify runs scheduled functions only for the live site. See docs/register.md.
import { ourAccount } from '../lib/manager.mjs';
import { mailTeam } from '../lib/invites.mjs';
import { needsRenewal } from '../lib/registration.mjs';
import { allStopped } from '../lib/stop.mjs';
import { knowGoogle } from '../lib/google-app.mjs';
import { db } from '../lib/store.mjs';

export const config = { schedule: '30 3 * * *' };

export default async function handler(req, context) {
  const store = db(context);
  await knowGoogle(store);
  await tellOurs(store);
  await tellRenewals(store);
}

export async function tellRenewals(store, send = mailTeam, now = Date.now()) {
  const [regs, stops] = await Promise.all([store.registrations(), allStopped(store)]);
  const due = regs.filter((r) => needsRenewal(r, now) && r.renewTold !== r.google.connectedAt && !r.closedAt && !stops.has(r.phone));
  if (!due.length || !(await send(renewEmail(due)))) return 0;
  for (const reg of due) await store.update(reg.id, (r) => { r.renewTold = reg.google.connectedAt; });
  return due.length;
}

/** Our own sign-in matters most: every listing we manage depends on it. This one comes every day until it is renewed. */
export async function tellOurs(store, send = mailTeam, now = Date.now()) {
  const us = await ourAccount(store, now);
  if (!us?.renew) return false;
  return Boolean(await send({
    subject: us.ended ? 'URGENT: Vyabix\'s own Google sign-in has ended' : 'Please renew Vyabix\'s own Google sign-in',
    text: [
      `${us.email} is the manager of your customers' Google listings. Its sign-in ${us.ended ? 'has ended, so Vyabix can\'t reach those listings now' : `${when(us)}. After that, Vyabix can't reach those listings`}.`,
      `Open the team page and press "Renew our sign-in". Choose ${us.email}:\nhttps://vyabix.ai/register/team/`,
    ].join('\n\n'),
  }));
}

const when = (g) => (g.lost || !g.expiresAt ? 'has ended' : `ends ${new Date(g.expiresAt).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata', weekday: 'short', day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' })}`);

function renewEmail(due) {
  return {
    subject: `Google sign-in to renew: ${due.length === 1 ? due[0].businessName : `${due.length} businesses`}`,
    text: [
      'Google ends access 7 days after each sign-in while our app is in testing. The Gmail IDs stay on Google\'s list, so there is nothing to add again. These owners need to sign in once more:',
      due.map((r) => `${r.businessName} (${r.ownerName}, +91 ${r.phone}): ${when(r.google)}`).join('\n'),
      'Open the team page and press "Send renewal link" next to each name:\nhttps://vyabix.ai/register/team/',
    ].join('\n\n'),
  };
}
