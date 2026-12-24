// The two messages around the wait for Google access: an email to our team, then a WhatsApp message to the owner.
// Each is off until its settings are in Netlify. See docs/register.md.
import nodemailer from 'nodemailer';
import { sign } from './security.mjs';
import { messageOwner, whatsappReady } from './whatsapp.mjs';

const LINK_DAYS = 30;
const GOOGLE_LIST = 'https://console.cloud.google.com/auth/audience?project=kural-513715';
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
      `1. Add it in Google, under Test users:\n${GOOGLE_LIST}`,
      `2. Then press "I've added it" next to their name:\n${origin}/register/team/`,
    ].join('\n\n'),
  };
}

/** A failure never stops the owner's registration: the team page shows everyone who is waiting. */
export async function tellTeam(reg, origin, context) {
  const { SMTP_HOST: host, SMTP_USER: user, SMTP_PASS: pass, TEAM_EMAILS: to } = process.env;
  if (!host || !user || !pass || !to) return;
  const port = Number(process.env.SMTP_PORT || 465);
  const mail = { from: { name: 'Vyabix', address: process.env.SMTP_FROM || user }, to, ...teamEmail(reg, origin, context?.deploy?.context === 'production') };
  const sending = nodemailer
    .createTransport({ host, port, secure: port === 465, requireTLS: port !== 465, auth: { user, pass }, connectionTimeout: 8000, greetingTimeout: 8000, socketTimeout: 8000 })
    .sendMail(mail).catch((e) => console.error('team email', e.code || '', e.message));
  // The owner's page doesn't wait for the email where Netlify can finish it afterwards.
  if (context?.waitUntil) context.waitUntil(sending); else await sending;
}

/** Tells the owner to come back. The template's button opens the live site, so test sites never send it. */
export async function tellOwner(store, reg, context) {
  const template = process.env.WHATSAPP_READY_TEMPLATE;
  if (!template || !whatsappReady() || context?.deploy?.context !== 'production') return false;
  try {
    return await messageOwner(store, reg.phone, template, [reg.ownerName, reg.businessName, reg.gmail], linkToken(reg.id));
  } catch (e) {
    console.error('ready message', e.message);
    return false;
  }
}
