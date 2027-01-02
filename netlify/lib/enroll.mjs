// Turns a checked form into a registration, and looks after people who are still proving their WhatsApp number.
import { tellBotminds } from './botminds.mjs';
import { greet, mailTeam, tellTeam } from './invites.mjs';
import { InputError, googleStatus, joined, note } from './registration.mjs';
import { delivery, requestCode } from './login.mjs';
import { newId, readCookie, verify } from './security.mjs';

/** `proved`: how we know the number is theirs: 'code', 'team' (one of us spoke to them), or nothing where codes are off. */
export async function enroll(store, { details, words, at, proved }, origin, context) {
  const made = await store.create({ ...details, done: [], consents: [{ ...joined(words), ...(at && { at }) }], ...(proved && { numberProved: { how: proved, at: new Date().toISOString() } }) });
  if (googleStatus(made, await store.testers()) === 'waiting') await tellTeam(made, origin, context);
  await greet(store, made, context);
  if (proved === 'code') await store.update(made.id, (r) => note(r, 'number_verified'));
  await tellBotminds(store, made.id, context);
  return made;
}

export const NUMBER = 'vyabix_number';
/** The number this browser typed. It opens the questions only after its code, and only in this browser. */
export const unproved = async (req, store) => {
  const id = verify('number', readCookie(req, NUMBER))?.id;
  return id ? store.getUnproved(id) : null;
};
const MOST_NUMBERS = 3;

/** Keeps the number first, so nobody is lost when the code fails. Returns what is kept and what went wrong with the code, if anything. */
export async function askForCode(store, before, entry, context) {
  const phones = [...new Set([...(before?.phones || []), entry.phone])].slice(-9);
  const kept = { ...entry, id: before?.id || newId(), at: new Date().toISOString(), phones };
  await store.putUnproved(kept);
  return { kept, problem: entry.ready ? '' : await sendCodeTo(store, kept, context) };
}

/** Returns what to tell the owner, or '' when a code is on its way. `again`: they pressed "Send a new code". */
export async function sendCodeTo(store, kept, context, again = false) {
  const how = delivery(context);
  if (how === 'off') return 'We can\'t send codes right now. Please message us on WhatsApp.';
  // So that nobody can use the form to message strangers.
  if (kept.phones.length > MOST_NUMBERS) return 'You have tried several numbers. Please message us on WhatsApp and we\'ll help you.';
  try {
    await requestCode(store, kept.phone, how, null, true);
    return '';
  } catch (e) {
    // The code from a moment ago still works.
    if (e instanceof InputError) return e.soon && !again ? '' : e.message;
    console.error('number code', e.message);
    return 'We couldn\'t send the code just now. Please check the number, or try again in a minute.';
  }
}

/** For the team: people who typed their number but did not join. `proved`: the number is theirs, but they never sent the questions. */
export async function numbersOpen(store, regs) {
  const phones = new Set(regs.map((r) => r.phone)), seen = new Set();
  return (await store.unprovedAll()).filter((u) => u.kind === 'join' && !phones.has(u.phone))
    .sort((a, b) => b.at.localeCompare(a.at)).filter((u) => !seen.has(u.phone) && seen.add(u.phone));
}

/** One email for each person who stopped there for half an hour. */
export async function alertNumbers(store, context, now = Date.now()) {
  let sent = 0;
  for (const u of await numbersOpen(store, await store.registrations())) {
    if (u.told || now - Date.parse(u.at) < 18e5) continue;
    const ok = await mailTeam({
      subject: u.proved ? `Registration not finished: +91 ${u.phone}` : `Number not verified: +91 ${u.phone}`,
      text: [
        u.proved ? `Someone confirmed their WhatsApp number, +91 ${u.phone}, but did not fill in the other questions.` : `Someone typed the WhatsApp number +91 ${u.phone} to register, but did not enter the code. The number may be wrong.`,
        'They are listed on the team page:\nhttps://vyabix.ai/register/team/',
      ].join('\n\n'),
    }, context);
    if (!ok) continue;
    await store.putUnproved({ ...u, told: true });
    sent++;
  }
  return sent;
}
