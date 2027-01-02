// Facebook Page and Instagram Business sign-in, through Facebook Login.
// Until Meta approves the app, only people added to it as testers can finish this.
const V = 'v26.0';
const SCOPES = ['pages_show_list', 'pages_read_engagement', 'pages_manage_posts', 'instagram_basic', 'instagram_content_publish', 'instagram_manage_insights', 'business_management'];

// Facebook and Instagram can have a Meta app of their own, apart from the one that carries WhatsApp (META_APP_SECRET signs its messages).
// Both of its settings must be there, so that one app's ID is never sent with the other's secret.
const ids = () => {
  const { META_SOCIAL_APP_ID: id, META_SOCIAL_APP_SECRET: secret, META_APP_ID, META_APP_SECRET } = process.env;
  return id || secret ? { id, secret } : { id: META_APP_ID, secret: META_APP_SECRET };
};
export const metaReady = () => Boolean(ids().id && ids().secret);

async function graph(path, params) {
  const res = await fetch(`https://graph.facebook.com/${V}/${path}?${new URLSearchParams(params)}`, { signal: AbortSignal.timeout(8000) });
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(body.error?.message || `Meta answered ${res.status}`);
  return body;
}

export function metaSignInUrl({ redirectUri, state }) {
  return `https://www.facebook.com/${V}/dialog/oauth?${new URLSearchParams({
    client_id: ids().id, redirect_uri: redirectUri, state, response_type: 'code', scope: SCOPES.join(','),
  })}`;
}

/** Returns the owner's Pages, each with its own access token and linked Instagram account. */
export async function exchangeMetaCode(code, redirectUri) {
  const app = { client_id: ids().id, client_secret: ids().secret };
  const short = await graph('oauth/access_token', { ...app, redirect_uri: redirectUri, code });
  const long = await graph('oauth/access_token', { ...app, grant_type: 'fb_exchange_token', fb_exchange_token: short.access_token });
  const pages = await graph('me/accounts', {
    fields: 'id,name,access_token,instagram_business_account{id,username,followers_count}', limit: '100', access_token: long.access_token,
  });
  return (pages.data || []).map((p) => ({
    id: p.id, name: p.name, token: p.access_token,
    instagram: p.instagram_business_account
      ? { id: p.instagram_business_account.id, username: p.instagram_business_account.username, followers: p.instagram_business_account.followers_count ?? null }
      : null,
  }));
}

const REACH_SPAN = 28 * 864e5; // Meta refuses more than 30 days in one question.

/** Instagram's own figures. Reach is asked for separately, so the posts still show if Meta refuses it. */
export async function readInstagram(id, token, days) {
  const now = Date.now();
  const spans = Array.from({ length: Math.ceil((days * 864e5) / REACH_SPAN) }, (_, i) => [now - (i + 1) * REACH_SPAN, now - i * REACH_SPAN]);
  const [account, media, reach] = await Promise.all([
    graph(id, { fields: 'username,followers_count', access_token: token }),
    graph(`${id}/media`, { fields: 'caption,timestamp,like_count,comments_count,permalink', limit: '100', access_token: token }),
    Promise.all(spans.map(([since, until]) => graph(`${id}/insights`, {
      metric: 'reach', period: 'day', since: Math.floor(since / 1000), until: Math.floor(until / 1000), access_token: token,
    }))).catch((e) => { console.error('instagram reach', e.message); return null; }),
  ]);
  const byDay = {};
  for (const answer of reach || []) {
    for (const v of answer.data?.[0]?.values || []) {
      // end_time is the morning after the day it counts.
      byDay[new Date(Date.parse(v.end_time) - 12 * 36e5).toISOString().slice(0, 10)] = Number(v.value || 0);
    }
  }
  return {
    username: account.username, followers: account.followers_count ?? null, reach: reach && byDay, more: Boolean(media.paging?.next),
    posts: (media.data || []).map((m) => ({ at: m.timestamp, text: m.caption || '', url: m.permalink || '', reactions: (m.like_count || 0) + (m.comments_count || 0) })),
  };
}

export async function readFacebook(id, token) {
  const [page, posts] = await Promise.all([
    graph(id, { fields: 'name,followers_count', access_token: token }),
    graph(`${id}/published_posts`, { fields: 'message,created_time,permalink_url', limit: '100', access_token: token }),
  ]);
  return {
    name: page.name, followers: page.followers_count ?? null, more: Boolean(posts.paging?.next),
    posts: (posts.data || []).map((p) => ({ at: p.created_time, text: p.message || '', url: p.permalink_url || '' })),
  };
}
