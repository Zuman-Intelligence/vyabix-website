// The insights Botminds made for a shop, kept by place ID until the date Google's content has to be gone.
import { fingerprint } from './security.mjs';

const name = (place) => `insights-${fingerprint('insights', place)}`;
export const saveInsights = (store, place, what) => store.setSetting(name(place), what);

/** What the owner may see now. Whatever is past its date is emptied here too. */
export async function insightsFor(store, place, now = Date.now()) {
  const saved = place ? await store.getSetting(name(place)) : null;
  if (!saved?.list?.length) return { at: '', list: [] };
  if (Date.parse(saved.until) > now) return { at: saved.at, list: saved.list };
  await saveInsights(store, place, { until: '', at: '', list: [] });
  return { at: '', list: [] };
}
