// The page where an owner approves or declines one change to their Google profile.
import { FIELDS, agentsAllowed, apply, findChange, move, statusOf } from '../lib/changes.mjs';
import { openGoogle } from '../lib/check.mjs';
import { readInfo } from '../lib/google.mjs';
import { verify } from '../lib/security.mjs';
import { db } from '../lib/store.mjs';

export const config = { path: '/api/approve', rateLimit: { windowLimit: 40, windowSize: 60, aggregateBy: ['ip', 'domain'] } };

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
const page = (title, body, status = 200) => new Response(`<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex"><title>${esc(title)} | Vyabix</title><style>
body{margin:0;background:#f7f5f9;color:#1d1524;font:17px/1.5 system-ui,-apple-system,"Segoe UI",sans-serif}main{max-width:520px;margin:0 auto;padding:28px 18px 60px}
h1{font-size:24px;line-height:1.25}h2{font-size:15px;color:#6b6475;margin:0 0 4px}.box{background:#fff;border:1px solid #e4dfe9;border-radius:12px;padding:14px 16px;margin:12px 0;white-space:pre-line;overflow-wrap:anywhere}
.new{border-color:#6a2c91}form{display:grid;gap:10px;margin-top:20px}button{font:inherit;font-weight:600;padding:13px;border-radius:10px;border:1px solid #cbc3d3;background:#fff;color:inherit;cursor:pointer}button.p{background:#6a2c91;border-color:#6a2c91;color:#fff}
</style></head><body><main><h1>${esc(title)}</h1>${body}</main></body></html>`, {
  status, headers: {
    'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store', 'referrer-policy': 'same-origin', 'x-content-type-options': 'nosniff',
    'content-security-policy': "default-src 'none'; style-src 'unsafe-inline'; form-action 'self'; frame-ancestors 'none'; base-uri 'none'",
  },
});
const note = (title, text, status) => page(title, `<p>${esc(text)}</p>`, status);

const ENDED = {
  applying: ['This change is being made', 'Please check your Google profile in a few minutes.'],
  done: ['This change is done', 'You approved it, and we sent it to Google. Google may take some time to show it.'],
  declined: ['You declined this change', 'Your Google profile was not changed.'],
  failed: ['This change did not go through', 'We will look into it and send you a new link.'],
  replaced: ['There is a newer suggestion', 'Please use the newest link we sent you.'],
  expired: ['This link has ended', 'Please ask us for a new one.'],
};

export default async function handler(req, context) {
  const url = new URL(req.url);
  try {
    if (req.method !== 'GET' && req.method !== 'POST') return note('Not allowed', 'Please open the link again.', 405);
    if (req.method === 'POST' && req.headers.get('origin') !== url.origin) return note('Not allowed', 'Please open the link again.', 403);
    const link = verify('approve', url.searchParams.get('t'));
    const store = db(context);
    const reg = link && await store.get(link.id);
    const change = reg && findChange(reg, link.change);
    if (!change) return note(...ENDED.expired, 404);
    if (statusOf(change) !== 'waiting') return note(...ENDED[statusOf(change)]);
    if (!agentsAllowed(reg)) return note('This is switched off', 'You have not allowed our assistants to work on your Google profile.', 403);

    if (req.method === 'POST' && (await req.formData()).get('answer') !== 'approve') {
      await move(store, reg.id, change.id, 'waiting', 'declined', { answeredAt: new Date().toISOString() });
      return note(...ENDED.declined);
    }

    const { access } = await openGoogle(store, reg);
    if (!access) return note('Please connect Google again', 'Our access to your Google profile has ended. Ask us for your personal link to connect again.', 409);
    const info = await readInfo(access, reg.google.location);

    if (req.method === 'GET') {
      const now = FIELDS[change.field].now(info);
      return page(`Change your ${change.label.toLowerCase()} on Google?`, `<p>For <b>${esc(reg.google.title || reg.businessName)}</b></p>
<div class="box"><h2>Now</h2>${esc(now || 'Not set')}</div><div class="box new"><h2>New</h2>${esc(change.text)}</div>
<p><b>Why:</b> ${esc(change.reason)}</p>
<form method="post"><button class="p" name="answer" value="approve">Approve</button><button name="answer" value="decline">Don't change it</button></form>`);
    }

    // Only one press gets through, even if the owner taps twice.
    if (!await move(store, reg.id, change.id, 'waiting', 'applying', { answeredAt: new Date().toISOString() })) return note(...ENDED.applying);
    try {
      await apply(access, reg.google.location, change, info);
    } catch (e) {
      console.error('approve', change.field, e.status || '', e.reason || '', e.message);
      await move(store, reg.id, change.id, 'applying', 'failed', { error: `Google refused it: ${e.message}`.slice(0, 300) });
      return note(...ENDED.failed, 502);
    }
    await move(store, reg.id, change.id, 'applying', 'done', { appliedAt: new Date().toISOString() });
    return note(...ENDED.done);
  } catch (e) {
    console.error('approve', e.status || '', e.reason || '', e.message);
    return note('Something went wrong', 'Please open the link again in a minute.', 500);
  }
}
