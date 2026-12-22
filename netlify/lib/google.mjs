// Google sign-in and the Business Profile APIs.
const SCOPES = ['openid', 'email', 'profile', 'https://www.googleapis.com/auth/business.manage'];
const READ_MASK = 'name,title,categories,phoneNumbers,storefrontAddress,websiteUri,regularHours,specialHours,profile,serviceItems,metadata';

export const googleReady = () => Boolean(process.env.GOOGLE_CLIENT_ID && process.env.GOOGLE_CLIENT_SECRET);
/** While Google's consent screen is in Testing, access ends after 7 days and only listed Gmail IDs can sign in. */
export const googleTesting = () => process.env.GOOGLE_TESTING !== '0';

export class GoogleError extends Error {
  constructor(status, reason, message) { super(message); this.status = status; this.reason = reason; }
}

async function call(url, options) {
  const res = await fetch(url, { signal: AbortSignal.timeout(8000), ...options });
  const body = await res.json().catch(() => ({}));
  if (!res.ok) {
    const e = body.error;
    throw new GoogleError(res.status, e?.status || (typeof e === 'string' ? e : ''), e?.message || body.error_description || `Google answered ${res.status}`);
  }
  return body;
}

export function signInUrl({ redirectUri, state, email, chooseAccount }) {
  const u = new URL('https://accounts.google.com/o/oauth2/v2/auth');
  u.search = new URLSearchParams({
    client_id: process.env.GOOGLE_CLIENT_ID, redirect_uri: redirectUri, response_type: 'code',
    scope: SCOPES.join(' '), access_type: 'offline', include_granted_scopes: 'true',
    prompt: chooseAccount ? 'select_account consent' : 'consent', state,
    ...(email && !chooseAccount ? { login_hint: email } : {}),
  });
  return u.href;
}

const tokenCall = (params) => call('https://oauth2.googleapis.com/token', {
  method: 'POST',
  headers: { 'content-type': 'application/x-www-form-urlencoded' },
  body: new URLSearchParams({ client_id: process.env.GOOGLE_CLIENT_ID, client_secret: process.env.GOOGLE_CLIENT_SECRET, ...params }),
});

export async function exchangeCode(code, redirectUri) {
  const t = await tokenCall({ grant_type: 'authorization_code', code, redirect_uri: redirectUri });
  // The ID token comes straight from Google over HTTPS, so its claims can be read without checking the signature.
  const claims = JSON.parse(Buffer.from(t.id_token.split('.')[1], 'base64url').toString());
  return { accessToken: t.access_token, refreshToken: t.refresh_token, scope: t.scope || '', email: claims.email, sub: claims.sub };
}

export async function accessTokenFrom(refreshToken) {
  return (await tokenCall({ grant_type: 'refresh_token', refresh_token: refreshToken })).access_token;
}

const get = (url, token) => call(url, { headers: { authorization: `Bearer ${token}` } });

async function pages(url, token, field, max = 5) {
  const out = [];
  let next = '';
  for (let i = 0; i < max; i++) {
    const page = await get(`${url}${next ? `&pageToken=${encodeURIComponent(next)}` : ''}`, token);
    out.push(...(page[field] || []));
    next = page.nextPageToken;
    if (!next) break;
  }
  return out;
}

const area = (a) => [a?.sublocality || a?.addressLines?.at(-1), a?.locality].filter(Boolean).join(', ');

export async function listBusinesses(token) {
  const accounts = await pages('https://mybusinessaccountmanagement.googleapis.com/v1/accounts?pageSize=20', token, 'accounts');
  const lists = await Promise.all(accounts.map(async (a) => {
    const locations = await pages(`https://mybusinessbusinessinformation.googleapis.com/v1/${a.name}/locations?pageSize=100&readMask=${READ_MASK}`, token, 'locations');
    return locations.map((l) => summary(a.name, l));
  }));
  // The same listing can show up under a personal account and a business group.
  return [...new Map(lists.flat().map((b) => [b.location, b])).values()];
}

export function summary(account, l) {
  return {
    account, location: l.name, title: l.title || 'Unnamed business', area: area(l.storefrontAddress),
    category: l.categories?.primaryCategory?.displayName || '', phone: l.phoneNumbers?.primaryPhone || '',
    website: l.websiteUri || '', verified: Boolean(l.metadata?.hasVoiceOfMerchant),
    placeId: l.metadata?.placeId || '', mapsUri: l.metadata?.mapsUri || '',
  };
}

const settle = async (promise) => {
  try { return { ok: true, value: await promise }; } catch (e) { return { ok: false, error: `${e.status || ''} ${e.message}`.trim() }; }
};

/**
 * Reviews come from the older v4 API when the Cloud project may use it. Google doesn't offer v4 to every project,
 * so when it refuses, the newer Reviews API (alpha) is asked instead and its answer is put into the v4 shape.
 */
async function readReviews(token, v4, location) {
  try {
    return await get(`${v4}/reviews?pageSize=50&orderBy=updateTime%20desc`, token);
  } catch (e) {
    if (e.status !== 403 && e.status !== 404) throw e;
  }
  const base = `https://businessprofilereviews.googleapis.com/v1alpha/${location}`;
  const [summary, list] = await Promise.all([get(`${base}/reviewSummary`, token), get(`${base}/reviews?pageSize=50`, token)]);
  const names = ['', 'ONE', 'TWO', 'THREE', 'FOUR', 'FIVE'];
  return {
    averageRating: summary.averageRating, totalReviewCount: summary.reviewCount ?? list.totalSize ?? 0,
    reviews: (list.reviews || []).map((r) => ({ ...r, starRating: names[r.starRating] })),
  };
}

/** Everything the score needs. A part that Google refuses comes back as null, so it is left out and not scored as zero. */
export async function readProfile(token, { account, location }) {
  const v4 = `https://mybusiness.googleapis.com/v4/${account}/${location}`;
  const [info, reviews, media, posts, performance] = await Promise.all([
    settle(get(`https://mybusinessbusinessinformation.googleapis.com/v1/${location}?readMask=${READ_MASK}`, token)),
    settle(readReviews(token, v4, location)),
    settle(get(`${v4}/media?pageSize=100`, token)),
    settle(get(`${v4}/localPosts?pageSize=100`, token)),
    settle(last30Days(token, location)),
  ]);
  const parts = { info, reviews, media, posts, performance };
  return {
    ...Object.fromEntries(Object.entries(parts).map(([k, r]) => [k, r.ok ? r.value : null])),
    problems: Object.entries(parts).filter(([, r]) => !r.ok).map(([k, r]) => `${k}: ${r.error}`),
  };
}

const METRICS = {
  views: ['BUSINESS_IMPRESSIONS_DESKTOP_MAPS', 'BUSINESS_IMPRESSIONS_DESKTOP_SEARCH', 'BUSINESS_IMPRESSIONS_MOBILE_MAPS', 'BUSINESS_IMPRESSIONS_MOBILE_SEARCH'],
  calls: ['CALL_CLICKS'], directions: ['BUSINESS_DIRECTION_REQUESTS'], websiteClicks: ['WEBSITE_CLICKS'],
};

/** Daily numbers for the last `days` days, straight from Google: { METRIC: [{ day, value }] }. */
export async function readMetrics(token, location, days) {
  const q = new URLSearchParams();
  Object.values(METRICS).flat().forEach((m) => q.append('dailyMetrics', m));
  const day = (back) => new Date(Date.now() - back * 864e5);
  for (const [name, d] of [['start_date', day(days)], ['end_date', day(1)]]) {
    q.set(`dailyRange.${name}.year`, d.getUTCFullYear());
    q.set(`dailyRange.${name}.month`, d.getUTCMonth() + 1);
    q.set(`dailyRange.${name}.day`, d.getUTCDate());
  }
  const body = await get(`https://businessprofileperformance.googleapis.com/v1/${location}:fetchMultiDailyMetricsTimeSeries?${q}`, token);
  const pad = (n) => String(n || 0).padStart(2, '0');
  const out = {};
  for (const group of body.multiDailyMetricTimeSeries || []) {
    for (const s of group.dailyMetricTimeSeries || []) {
      out[s.dailyMetric] = (s.timeSeries?.datedValues || [])
        .map((v) => ({ day: v.date ? `${v.date.year}-${pad(v.date.month)}-${pad(v.date.day)}` : '', value: Number(v.value || 0) }));
    }
  }
  return out;
}

async function last30Days(token, location) {
  const daily = await readMetrics(token, location, 30);
  const total = (n) => (daily[n] || []).reduce((sum, v) => sum + v.value, 0);
  return Object.fromEntries(Object.entries(METRICS).map(([k, names]) => [k, names.reduce((sum, n) => sum + total(n), 0)]));
}

const INFO = 'https://mybusinessbusinessinformation.googleapis.com/v1';

export const readInfo = (token, location) => get(`${INFO}/${location}?readMask=${READ_MASK}`, token);

export const updateInfo = (token, location, updateMask, body) => call(`${INFO}/${location}?updateMask=${updateMask}`, {
  method: 'PATCH',
  headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
  body: JSON.stringify(body),
});

/** Google's own category names for India, such as { id: 'categories/gcid:bakery', name: 'Bakery' }. */
export async function searchCategories(token, words) {
  const q = new URLSearchParams({ regionCode: 'IN', languageCode: 'en', view: 'BASIC', pageSize: '20', filter: `displayName=${words}` });
  return ((await get(`${INFO}/categories?${q}`, token)).categories || []).map((c) => ({ id: c.name, name: c.displayName }));
}
