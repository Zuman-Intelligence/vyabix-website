// Google sign-in and the Business Profile APIs.
const SCOPES = ['openid', 'email', 'profile', 'https://www.googleapis.com/auth/business.manage'];
const READ_MASK = 'name,title,categories,phoneNumbers,storefrontAddress,serviceArea,websiteUri,regularHours,specialHours,profile,serviceItems,metadata';

export const googleReady = () => Boolean(process.env.GOOGLE_CLIENT_ID && process.env.GOOGLE_CLIENT_SECRET);
/** While Google's consent screen is in Testing, access ends after 7 days and only listed Gmail IDs can sign in. */
export const googleTesting = () => process.env.GOOGLE_TESTING !== '0';

/** Google's page for adding test users. A client ID starts with its project's number, so the link follows GOOGLE_CLIENT_ID. */
export function testUsersUrl() {
  const project = /^(\d+)-/.exec((process.env.GOOGLE_CLIENT_ID || '').trim())?.[1];
  return `https://console.cloud.google.com/auth/audience${project ? `?project=${project}` : ''}`;
}

export class GoogleError extends Error {
  constructor(status, reason, message) { super(message); this.status = status; this.reason = reason; }
}

/**
 * Whether a saved sign-in is over and the person has to sign in again. invalid_grant: access was removed, or the 7 days
 * are over. unauthorized_client: the sign-in was made with another OAuth client, so before GOOGLE_CLIENT_ID changed.
 */
export const signInEnded = (e) => ['invalid_grant', 'unauthorized_client'].includes(e.reason);

async function call(url, options) {
  const res = await fetch(url, { signal: AbortSignal.timeout(8000), ...options });
  const body = await res.json().catch(() => ({}));
  if (!res.ok) {
    const e = body.error;
    throw new GoogleError(res.status, e?.status || (typeof e === 'string' ? e : ''), e?.message || body.error_description || `Google answered ${res.status}`);
  }
  return body;
}

/** Seconds someone may take on Google's or Facebook's pages. The "app isn't verified" warning makes people stop and ask. */
export const SIGN_IN = 3600;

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

/** Gives up our access for good. Access that has already ended counts as done. */
export async function revoke(refreshToken) {
  try {
    await call('https://oauth2.googleapis.com/revoke', { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ token: refreshToken }) });
  } catch (e) {
    if (e.reason !== 'invalid_token') throw e;
  }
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

const MANAGE = 'https://mybusinessaccountmanagement.googleapis.com/v1';
const send = (url, token, body = {}) => call(url, { method: 'POST', headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' }, body: JSON.stringify(body) });

/** Invites someone to manage a listing. Google wants the invited account to accept it. */
export const addManager = (token, location, admin) => send(`${MANAGE}/${location}/admins`, token, { admin, role: 'MANAGER' });
export const listManagers = async (token, location) => (await get(`${MANAGE}/${location}/admins`, token)).admins || [];
export const removeManager = (token, name) => call(`${MANAGE}/${name}`, { method: 'DELETE', headers: { authorization: `Bearer ${token}` } });
export async function listInvitations(token) {
  const { accounts = [] } = await get(`${MANAGE}/accounts?pageSize=20`, token);
  const lists = await Promise.all(accounts.map((a) => get(`${MANAGE}/${a.name}/invitations`, token)));
  return lists.flatMap((l) => l.invitations || []);
}
export const acceptInvitation = (token, name) => send(`${MANAGE}/${name}:accept`, token);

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
  const [info, reviews, media, posts, performance, searches] = await Promise.all([
    settle(get(`https://mybusinessbusinessinformation.googleapis.com/v1/${location}?readMask=${READ_MASK}`, token)),
    settle(readReviews(token, v4, location)),
    settle(get(`${v4}/media?pageSize=100`, token)),
    settle(get(`${v4}/localPosts?pageSize=100`, token)),
    settle(last30Days(token, location)),
    settle(lastMonthSearches(token, location)),
  ]);
  const parts = { info, reviews, media, posts, performance, searches };
  return {
    ...Object.fromEntries(Object.entries(parts).map(([k, r]) => [k, r.ok ? r.value : null])),
    problems: Object.entries(parts).filter(([, r]) => !r.ok).map(([k, r]) => `${k}: ${r.error}`),
  };
}

const METRICS = {
  views: ['BUSINESS_IMPRESSIONS_DESKTOP_MAPS', 'BUSINESS_IMPRESSIONS_DESKTOP_SEARCH', 'BUSINESS_IMPRESSIONS_MOBILE_MAPS', 'BUSINESS_IMPRESSIONS_MOBILE_SEARCH'],
  calls: ['CALL_CLICKS'], directions: ['BUSINESS_DIRECTION_REQUESTS'], websiteClicks: ['WEBSITE_CLICKS'],
};

const GOOGLE_LAG = 6;

async function dailyMetrics(token, location, back) {
  const q = new URLSearchParams();
  Object.values(METRICS).flat().forEach((m) => q.append('dailyMetrics', m));
  const day = (back) => new Date(Date.now() - back * 864e5);
  for (const [name, d] of [['start_date', day(back)], ['end_date', day(1)]]) {
    q.set(`dailyRange.${name}.year`, d.getUTCFullYear());
    q.set(`dailyRange.${name}.month`, d.getUTCMonth() + 1);
    q.set(`dailyRange.${name}.day`, d.getUTCDate());
  }
  const body = await get(`https://businessprofileperformance.googleapis.com/v1/${location}:fetchMultiDailyMetricsTimeSeries?${q}`, token);
  return body.multiDailyMetricTimeSeries || [];
}

async function last30Days(token, location) {
  const totals = {};
  for (const group of await dailyMetrics(token, location, 30)) {
    for (const s of group.dailyMetricTimeSeries || []) {
      totals[s.dailyMetric] = (s.timeSeries?.datedValues || []).reduce((sum, v) => sum + Number(v.value || 0), 0);
    }
  }
  return Object.fromEntries(Object.entries(METRICS).map(([k, names]) => [k, names.reduce((sum, n) => sum + (totals[n] || 0), 0)]));
}

/** The words people searched before they found the shop, last calendar month. Google hides small numbers and gives only an upper limit. */
async function lastMonthSearches(token, location) {
  const now = new Date(Date.now() + 5.5 * 36e5);
  const month = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - 1, 1));
  const q = new URLSearchParams({ pageSize: '100' });
  for (const end of ['start_month', 'end_month']) {
    q.set(`monthlyRange.${end}.year`, month.getUTCFullYear());
    q.set(`monthlyRange.${end}.month`, month.getUTCMonth() + 1);
  }
  const list = await pages(`https://businessprofileperformance.googleapis.com/v1/${location}/searchkeywords/impressions/monthly?${q}`, token, 'searchKeywordsCounts', 3);
  return list.map((k) => ({ word: k.searchKeyword, exact: k.insightsValue?.value !== undefined, people: Number(k.insightsValue?.value ?? k.insightsValue?.threshold ?? 0) }))
    .filter((k) => k.word && k.people).sort((a, b) => b.exact - a.exact || b.people - a.people);
}

/**
 * Day-by-day figures for the dashboard: { views: { '2026-12-01': 12, … }, calls: … } and the last day Google has figures for.
 * Google is a few days behind, and leaves a day it doesn't have yet empty, just like a day with nothing on it.
 * So up to six empty days at the end are taken as "not in yet".
 */
export async function readDaily(token, location, days) {
  const byDay = Object.fromEntries(Object.keys(METRICS).map((k) => [k, {}]));
  let to = '';
  for (const group of await dailyMetrics(token, location, days + GOOGLE_LAG)) {
    for (const s of group.dailyMetricTimeSeries || []) {
      const key = Object.keys(METRICS).find((k) => METRICS[k].includes(s.dailyMetric));
      for (const { date: d, value } of s.timeSeries?.datedValues || []) {
        if (!d || !key) continue;
        const day = [d.year, String(d.month).padStart(2, '0'), String(d.day).padStart(2, '0')].join('-');
        byDay[key][day] = (byDay[key][day] || 0) + Number(value || 0);
        if (Number(value) && day > to) to = day;
      }
    }
  }
  const earliest = new Date(Date.now() - GOOGLE_LAG * 864e5).toISOString().slice(0, 10);
  return { byDay, to: to > earliest ? to : earliest };
}

/** Posts and reviews, newest first as Google gives them. `more` says that older ones were left out. */
export async function readPosts(token, { account, location }) {
  const r = await get(`https://mybusiness.googleapis.com/v4/${account}/${location}/localPosts?pageSize=100`, token);
  return { posts: r.localPosts || [], more: Boolean(r.nextPageToken) };
}
/** Reviews as Google gives them, without the rest of the profile: the latest 50 and up to 5 more pages, 300 in all. */
export async function readReviewsOnly(token, { account, location }) {
  const v4 = `https://mybusiness.googleapis.com/v4/${account}/${location}`, all = await readReviews(token, v4, location);
  let next = all.nextPageToken;
  const reviews = [...(all.reviews || [])];
  for (let i = 0; next && i < 5; i++) {
    const page = await get(`${v4}/reviews?pageSize=50&orderBy=updateTime%20desc&pageToken=${encodeURIComponent(next)}`, token);
    reviews.push(...(page.reviews || []));
    next = page.nextPageToken;
  }
  return { ...all, reviews };
}
export async function readReviewList(token, { account, location }) {
  const r = await readReviews(token, `https://mybusiness.googleapis.com/v4/${account}/${location}`, location);
  return { reviews: r.reviews || [], total: r.totalReviewCount || 0, average: r.averageRating || null, more: (r.totalReviewCount || 0) > (r.reviews || []).length };
}
