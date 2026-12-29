// Whether Google still has our app in Testing: only listed Gmail IDs can sign in, and every sign-in ends after 7 days.
// Nobody has to switch anything here when the app is published. Google puts an end date on each new sign-in while the app is in Testing,
// and none afterwards. So the first sign-in without one, after we have seen some with one, tells us. A Vyabix sign-in on the team page counts too.
// GOOGLE_TESTING=1 or 0 overrides this. Another GOOGLE_CLIENT_ID starts from the beginning.
import { setPublished } from './google.mjs';
import { mailTeam, needsYes, tellOwner } from './invites.mjs';

const client = () => (process.env.GOOGLE_CLIENT_ID || '').trim();
const saved = async (store) => { const s = await store.getSetting('google-app'); return s?.client === client() ? s : null; };

/** Call this before anything that asks googleTesting(). */
export async function knowGoogle(store) {
  try { setPublished(Boolean((await saved(store))?.published)); } catch (e) { console.error('google app status:', e.name); }
}

/** After every new sign-in. `seconds`: how long Google lets it last, or undefined. */
export async function learnGoogle(store, seconds, context) {
  const endsIn = seconds <= 8 * 86400; // a longer end date is something else, not Testing
  const was = await saved(store), published = !endsIn && Boolean(was?.limitSeen);
  if (endsIn && was?.limitSeen && !was.published) return;
  if (!endsIn && (!published || was.published)) return;
  await store.setSetting('google-app', { client: client(), limitSeen: true, published, at: new Date().toISOString() });
  setPublished(published);
  if (!published) return;
  const work = letEveryoneIn(store, context).catch((e) => console.error('letting everyone in:', e.message));
  if (context?.waitUntil) context.waitUntil(work); else await work;
}

/** The waiting list is over: everyone on it gets their link. Someone who hasn't tapped Yes gets it as soon as they do. */
export async function letEveryoneIn(store, context) {
  let told = 0, waiting = 0;
  for (const reg of await store.registrations()) {
    if (reg.readyAt || reg.closedAt || reg.google) continue;
    waiting++;
    const sent = !(await needsYes(store, reg)) && await tellOwner(store, reg, context);
    const at = new Date().toISOString();
    await store.update(reg.id, (r) => { r.readyAt = at; r.told = sent ? 'whatsapp' : ''; r.toldAt = sent ? at : ''; });
    if (sent) told++;
  }
  await mailTeam({
    subject: 'Google sign-in is open for everyone',
    text: `Google no longer limits our app to the test user list, so the website has ended the waiting list by itself.\n\n${waiting} waiting, ${told} got their link on WhatsApp now. The others get it when they tap Yes; the team page shows them.`,
  }, context);
}
