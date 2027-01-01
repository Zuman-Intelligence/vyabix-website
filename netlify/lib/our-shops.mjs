// The shops Vyabix works for, without a list of our own: the owner agreed on our site, picked this shop and made Vyabix its manager.
// Not after a STOP or once the registration is closed. Each site knows only the shops that joined there, and nothing opens without the word "joined" in its own setting.
import { agreed, isManaged } from './registration.mjs';
import { realSite } from './joined.mjs';
import { isStopped } from './stop.mjs';

export async function isOurShop(store, place, context) {
  if (!place || !realSite(context)) return false;
  for (const r of await store.registrations()) {
    if (r.google?.placeId === place && !r.closedAt && agreed(r) && isManaged(r) && !(await isStopped(store, r.phone))) return true;
  }
  return false;
}

/** `list`: Place IDs separated by commas, "all", or "joined" for every shop that joined. "joined" can stand next to Place IDs. Empty: none. */
export async function allowedShop(list, store, place, context) {
  const names = String(list || '').split(',').map((p) => p.trim());
  if (names.some((p) => p.toLowerCase() === 'all') || names.includes(place)) return true;
  return names.some((p) => p.toLowerCase() === 'joined') && isOurShop(store, place, context);
}
