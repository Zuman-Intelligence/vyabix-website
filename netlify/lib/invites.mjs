// The messages around the wait for Google access: an email to our team, and two WhatsApp messages to the owner.
// Each is off until its settings are in Netlify. See docs/register.md.
import nodemailer from 'nodemailer';
import { testUsersUrl } from './google.mjs';
import { sign } from './security.mjs';
import { hasSaidYes } from './stop.mjs';
import { messageOwner, messageWithLink, whatsappReady } from './whatsapp.mjs';

const LINK_DAYS = 30;
/** Ends the address of an owner's personal link, /api/register/open?t=... */
export const linkToken = (id) => sign('link', { id }, LINK_DAYS * 86400);

/** The email that tells the team which Gmail to add in Google. */
export function teamEmail(reg, origin, live) {
  return {
    subject: `${live ? '' : '[Test site] '}Add ${reg.gmail} to Google: ${reg.businessName}`,
    text: [
      `${reg.ownerName} from ${reg.businessName} joined the Vyabix waiting list.`,
      `Google account to add:\n${reg.gmail}`,
      `WhatsApp: +91 ${reg.phone}`,
      `1. Add it in Google, under Test users:\n${testUsersUrl()}`,
      `2. Then press "I've added it" next to their name:\n${origin}/register/team/`,
    ].join('\n\n'),
  };
}

export const tellTeam = (reg, origin, context) => mailTeam(teamEmail(reg, origin, context?.deploy?.context === 'production'), context);

/** Returns whether it was sent. A failure never stops the caller: the team page shows the same things. */
export async function mailTeam(message, context) {
  const { SMTP_HOST: host, SMTP_USER: user, SMTP_PASS: pass, TEAM_EMAILS: to } = process.env;
  if (!host || !user || !pass || !to) return false;
  const port = Number(process.env.SMTP_PORT || 465);
  const mail = { from: { name: 'Vyabix', address: process.env.SMTP_FROM || user }, to, ...message };
  const sending = nodemailer
    .createTransport({ host, port, secure: port === 465, requireTLS: port !== 465, auth: { user, pass }, connectionTimeout: 8000, greetingTimeout: 8000, socketTimeout: 8000 })
    .sendMail(mail).then(() => true, (e) => { console.error('team email', e.code || '', e.message); return false; });
  // The owner's page doesn't wait for the email where Netlify can finish it afterwards.
  if (!context?.waitUntil) return sending;
  context.waitUntil(sending);
  return true;
}

/** Starts the WhatsApp chat as soon as someone joins. Its "Yes" button comes back to whatsapp-status.mjs. */
export async function greet(store, reg, context) {
  // The staging site has it on without a setting. The live site waits for the setting.
  const staging = ![undefined, 'production', 'deploy-preview', 'dev'].includes(context?.deploy?.context);
  const template = process.env.WHATSAPP_JOINED_TEMPLATE || (staging ? 'vyabix_waitlist_welcome' : '');
  const before = reg.greeted || [];
  // Three numbers at most, so nobody can use one registration to message strangers.
  if (!template || !whatsappReady() || before.includes(reg.phone) || before.length >= 3) return;
  reg.greeted = [...before, reg.phone];
  await store.update(reg.id, (r) => { r.greeted = reg.greeted; });
  const sending = messageOwner(store, reg.phone, template, []).catch((e) => console.error('joined message', e.message));
  if (context?.waitUntil) context.waitUntil(sending); else await sending;
}

/** Asked for a "Yes" on WhatsApp, and hasn't given it. Nothing more goes out until then. */
export const needsYes = async (store, reg) => (reg.greeted || []).includes(reg.phone) && !(await hasSaidYes(store, reg.phone));

/** After a "Yes": sends the way back to anyone whose Gmail the team had already added. */
export async function afterYes(store, phone, context) {
  for (const reg of await store.byPhone(phone)) {
    if (reg.readyAt && !reg.told && await tellOwner(store, reg, context)) await store.update(reg.id, (r) => { r.told = 'whatsapp'; r.toldAt = new Date().toISOString(); });
  }
}

const SITE = { production: 'https://vyabix.ai', 'branch-deploy': 'https://staging--vyabix.netlify.app' };
const READY = (name) => `Hi ${name}, your Vyabix place is ready. Tap the button to continue your registration. It takes about 5 minutes. Please sign in with the Google account you gave us.`;

/** Tells the owner to come back. Usually their "Yes" is less than a day old, and then no template is needed. A template's button opens one fixed site, so branch sites, which share one store, use a template that opens staging. Previews send nothing. */
export async function tellOwner(store, reg, context) {
  const template = { production: process.env.WHATSAPP_READY_TEMPLATE, 'branch-deploy': 'vyabix_place_ready_staging' }[context?.deploy?.context];
  if (!template || !whatsappReady()) return false;
  if (await needsYes(store, reg)) return false;
  const yes = (await store.getLogin('yes', reg.phone))?.when || 0;
  if (Date.now() - yes < 23 * 36e5) {
    try {
      return await messageWithLink(store, reg.phone, READY(reg.ownerName), 'Continue', `${SITE[context.deploy.context]}/api/register/open?t=${linkToken(reg.id)}`);
    } catch (e) { console.error('ready message, own words:', e.message); }
  }
  try {
    return await messageOwner(store, reg.phone, template, [reg.ownerName], linkToken(reg.id));
  } catch (e) {
    console.error('ready message', e.message);
    return false;
  }
}
