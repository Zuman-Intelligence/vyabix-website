// Once a day: removes Google content older than 30 days, as Google's Business Profile API policy requires.
// Then sends Botminds the sign-up steps it could not take at the time.
// Also removes used-up login codes and old counts of wrong passwords. Netlify runs scheduled functions only for the live site.
import { dropOldGoogle } from '../lib/registration.mjs';
import { tellEverything } from '../lib/botminds.mjs';
import { db } from '../lib/store.mjs';

export const config = { schedule: '@daily' };

export default async function handler(req, context) {
  const store = db(context);
  await tidy(store);
  await tellEverything(store, context);
}

export async function tidy(store, now = Date.now()) {
  let changed = 0;
  for (const reg of await store.registrations()) {
    if (!dropOldGoogle(structuredClone(reg), now)) continue;
    await store.update(reg.id, (r) => { dropOldGoogle(r, now); });
    changed++;
  }
  // A form whose number was never proved is not kept for longer than a month.
  for (const u of await store.unprovedAll()) if (now - Date.parse(u.at) > 30 * 864e5) await store.dropUnproved(u.id);
  for (const kind of ['code', 'password']) {
    // A password record without a password only counts wrong tries.
    for (const l of await store.logins(kind)) if (!l.hash && now - l.at > 864e5) await store.dropLogin(kind, l.phone);
  }
  return changed;
}
