// Once a day: removes Google content older than 30 days, as Google's Business Profile API policy requires.
// Netlify runs scheduled functions only for the live site.
import { dropOldGoogle } from '../lib/registration.mjs';
import { db } from '../lib/store.mjs';

export const config = { schedule: '@daily' };

export default async function handler(req, context) {
  await tidy(db(context));
}

export async function tidy(store, now = Date.now()) {
  let changed = 0;
  for (const reg of await store.registrations()) {
    if (!dropOldGoogle(structuredClone(reg), now)) continue;
    await store.update(reg.id, (r) => { dropOldGoogle(r, now); });
    changed++;
  }
  return changed;
}
