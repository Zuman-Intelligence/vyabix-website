// The numbers on the owner's dashboard. All of them are read from Google and Meta when the page opens and nothing is saved,
// so the past can be shown without storing Google's content. Only the insights come from our own store (lib/insights.mjs).
import { readDaily, readPosts, readReviewList } from './google.mjs';
import { metaReady, readFacebook, readInstagram } from './meta.mjs';
import { insightsFor } from './insights.mjs';
import { listingAccess } from './manager.mjs';
import { googleStatus, outOf, rulesOf } from './registration.mjs';

export const PERIODS = [7, 28, 84];
const DAY = 864e5;
const LOW = ['ONE', 'TWO', 'THREE'];

const indiaDay = (t) => new Date(new Date(t).getTime() + 5.5 * 36e5).toISOString().slice(0, 10);
const shift = (day, by) => new Date(Date.parse(day) + by * DAY).toISOString().slice(0, 10);
const sum = (list) => list.reduce((a, b) => a + b, 0);

/** One number with its days, next to the same number of days before it. `byDay` leaves out empty days. */
function metric(key, label, byDay, to, days, extra = {}) {
  const line = (end) => Array.from({ length: days }, (_, i) => shift(end, i - days + 1)).map((d) => [d, byDay[d] || 0]);
  const series = line(to);
  return { key, label, value: sum(series.map((s) => s[1])), previous: sum(line(shift(to, -days)).map((s) => s[1])), series, ...extra };
}

/** The same for things with a date, such as posts. When older ones were left out, says so instead of counting too few. */
function counted(key, label, items, more, today, days, extra) {
  const byDay = {};
  for (const i of items) byDay[i.day] = (byDay[i.day] || 0) + (i.n ?? 1);
  const m = metric(key, label, byDay, today, days, extra);
  const oldest = items.reduce((a, i) => (i.day < a ? i.day : a), today);
  if (more && oldest > shift(today, -2 * days)) m.previous = null;
  if (more && oldest > shift(today, -days)) m.atLeast = true;
  return m;
}

const recent = (posts, today, days) => posts.filter((p) => p.day > shift(today, -days)).sort((a, b) => b.day.localeCompare(a.day)).slice(0, 30);
const short = (s) => { const t = String(s || '').replace(/\s+/g, ' ').trim(); return t.length > 140 ? `${t.slice(0, 139)}…` : t; };

async function google(store, reg, days, today) {
  const app = { key: 'google', name: 'Google Business Profile', account: reg.google?.title || reg.google?.email || '', metrics: [], posts: [], missing: [] };
  const status = googleStatus(reg, await store.testers());
  if (status !== 'connected') return { ...app, status: status === 'expired' ? 'reconnect' : 'connect' };
  const { token: access, account, location, ours } = await listingAccess(store, reg);
  if (!access) return { ...app, status: ours ? 'problem' : 'reconnect' };
  const [daily, posts, reviews] = await Promise.allSettled([
    readDaily(access, location, 2 * days), readPosts(access, { account, location }), readReviewList(access, { account, location }),
  ]);
  for (const [r, what] of [[daily, 'views, calls and visits'], [posts, 'posts'], [reviews, 'reviews']]) {
    if (r.status === 'rejected') { app.missing.push(what); console.error('dashboard google', what, r.reason.status || '', r.reason.message); }
  }
  if (app.missing.length === 3) return { ...app, status: 'problem' };

  if (daily.value) {
    const { byDay, to } = daily.value;
    app.upTo = to;
    // One number for "did people do something": everything a customer can tap on the profile that Google counts for us.
    const did = {};
    for (const k of ['calls', 'directions', 'websiteClicks']) for (const [d, n] of Object.entries(byDay[k])) did[d] = (did[d] || 0) + n;
    app.metrics.push(
      metric('views', 'Views on Google', byDay.views, to, days), metric('actions', 'Interactions', did, to, days), metric('calls', 'Calls', byDay.calls, to, days),
      metric('directions', 'Asked for directions', byDay.directions, to, days), metric('websiteClicks', 'Website visits', byDay.websiteClicks, to, days),
    );
  }
  if (posts.value) {
    const list = posts.value.posts.filter((p) => p.createTime && p.state !== 'REJECTED').map((p) => ({ day: indiaDay(p.createTime), text: short(p.summary), url: p.searchUrl || '' }));
    app.metrics.unshift(counted('posts', 'Posts', list, posts.value.more, today, days));
    app.posts = recent(list, today, days);
  }
  if (reviews.value) {
    const { reviews: all, more, total, average } = reviews.value;
    const list = all.filter((r) => r.createTime).map((r) => ({ day: indiaDay(r.createTime) }));
    const waiting = all.filter((r) => !r.reviewReply);
    app.metrics.push(counted('reviews', 'New reviews', list, more, today, days, {
      facts: { total, average, read: all.length, waiting: waiting.length, low: waiting.filter((r) => LOW.includes(r.starRating)).length },
    }));
  }
  return { ...app, status: 'connected' };
}

async function social(store, reg, days, today) {
  const page = reg.meta?.page;
  const closed = metaReady() ? 'connect' : 'soon';
  const base = { metrics: [], posts: [], missing: [] };
  const instagram = { ...base, key: 'instagram', name: 'Instagram', account: page?.instagram?.username || reg.social?.instagram || '', status: closed };
  const facebook = { ...base, key: 'facebook', name: 'Facebook Page', account: page?.name || reg.social?.facebook || '', status: closed };
  if (!page) return [instagram, facebook];
  const token = (await store.getToken(reg.id, 'meta'))?.pages?.find((p) => p.id === page.id)?.token;
  if (!token) return [instagram, facebook].map((a) => ({ ...a, status: 'reconnect' }));

  const read = async (app, work) => {
    try { return { ...app, status: 'connected', ...(await work()) }; } catch (e) {
      console.error('dashboard', app.key, e.message);
      return { ...app, status: 'problem' };
    }
  };
  const dated = (posts) => posts.filter((p) => p.at).map(({ at, ...p }) => ({ ...p, day: indiaDay(at), text: short(p.text) }));
  return Promise.all([
    page.instagram ? read(instagram, async () => {
      const got = await readInstagram(page.instagram.id, token, 2 * days);
      const list = dated(got.posts);
      const metrics = [counted('posts', 'Posts', list, got.more, today, days)];
      if (got.reach) metrics.push(metric('reach', 'Daily reach', got.reach, shift(today, -1), days, { upTo: shift(today, -1) }));
      metrics.push(counted('reactions', 'Likes and comments', list.map((p) => ({ day: p.day, n: p.reactions })), got.more, today, days));
      return { account: got.username || instagram.account, followers: got.followers, metrics, posts: recent(list, today, days), missing: got.reach ? [] : ['reach'] };
    }) : { ...instagram, status: 'nolink' },
    read(facebook, async () => {
      const got = await readFacebook(page.id, token);
      const list = dated(got.posts);
      return { account: got.name || facebook.account, followers: got.followers, metrics: [counted('posts', 'Posts', list, got.more, today, days)], posts: recent(list, today, days) };
    }),
  ]);
}

export async function dashboard(store, reg, days) {
  const today = indiaDay(Date.now());
  const [g, s, insights] = await Promise.all([
    google(store, reg, days, today).catch((e) => {
      console.error('dashboard google', e.message);
      return { key: 'google', name: 'Google Business Profile', account: reg.google?.title || '', status: 'problem', metrics: [], posts: [], missing: [] };
    }),
    social(store, reg, days, today),
    insightsFor(store, reg.google?.placeId).catch((e) => { console.error('dashboard insights', e.message); return { at: '', list: [] }; }),
  ]);
  const scores = (reg.snapshots || []).map((s) => ({ day: s.day, score: s.score, outOf: outOf(s), rules: rulesOf(s) }));
  return { days, today, business: { id: reg.id, name: reg.businessName, area: reg.area, owner: reg.ownerName }, finished: Boolean(reg.completedAt), scores, insights, apps: [g, ...s] };
}
