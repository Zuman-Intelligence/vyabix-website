// Facebook Page and Instagram Business sign-in, through Facebook Login.
// Until Meta approves the app, only people added to it as testers can finish this.
const V = 'v26.0';
const SCOPES = ['pages_show_list', 'pages_read_engagement', 'pages_manage_posts', 'instagram_basic', 'instagram_content_publish', 'instagram_manage_insights', 'business_management'];

export const metaReady = () => Boolean(process.env.META_APP_ID && process.env.META_APP_SECRET);

async function graph(path, params) {
  const res = await fetch(`https://graph.facebook.com/${V}/${path}?${new URLSearchParams(params)}`, { signal: AbortSignal.timeout(8000) });
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(body.error?.message || `Meta answered ${res.status}`);
  return body;
}

export function metaSignInUrl({ redirectUri, state }) {
  return `https://www.facebook.com/${V}/dialog/oauth?${new URLSearchParams({
    client_id: process.env.META_APP_ID, redirect_uri: redirectUri, state, response_type: 'code', scope: SCOPES.join(','),
  })}`;
}

/** Returns the owner's Pages, each with its own access token and linked Instagram account. */
export async function exchangeMetaCode(code, redirectUri) {
  const app = { client_id: process.env.META_APP_ID, client_secret: process.env.META_APP_SECRET };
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
