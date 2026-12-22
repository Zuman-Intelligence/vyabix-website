// "Find my business": looks a business up on Google Maps with the Places API (New).
// Google allows only the place ID to be kept, so names and addresses are shown to the owner and never saved.
export const placesReady = () => Boolean(process.env.GOOGLE_PLACES_KEY);

export async function findPlaces(input) {
  const res = await fetch('https://places.googleapis.com/v1/places:autocomplete', {
    method: 'POST', signal: AbortSignal.timeout(6000),
    headers: {
      'content-type': 'application/json', 'x-goog-api-key': process.env.GOOGLE_PLACES_KEY,
      'x-goog-fieldmask': 'suggestions.placePrediction.placeId,suggestions.placePrediction.structuredFormat',
    },
    // Many small businesses visit their customers and have no address on Maps, so those are included.
    body: JSON.stringify({ input, includedRegionCodes: ['in'], regionCode: 'in', languageCode: 'en', includePureServiceAreaBusinesses: true }),
  });
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(`Places answered ${res.status} ${body.error?.status || ''}: ${body.error?.message || ''}`);
  return (body.suggestions || []).map((s) => s.placePrediction).filter(Boolean)
    .map((p) => ({ id: p.placeId, title: p.structuredFormat?.mainText?.text || '', sub: p.structuredFormat?.secondaryText?.text || '' }));
}
