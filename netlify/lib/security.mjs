// Signed cookies and links, and encryption for stored access tokens.
// Everything derives from one environment variable, REGISTER_SECRET.
import { createCipheriv, createDecipheriv, createHmac, hkdfSync, randomBytes, timingSafeEqual } from 'node:crypto';

function key(purpose) {
  const secret = process.env.REGISTER_SECRET || '';
  if (secret.length < 24) throw new Error('REGISTER_SECRET is missing or shorter than 24 characters');
  return Buffer.from(hkdfSync('sha256', secret, 'vyabix-register', purpose, 32));
}

/** A short, fixed code for a value. The value can't be worked out from it. */
export const fingerprint = (purpose, value) => createHmac('sha256', key(purpose)).update(String(value)).digest('base64url').slice(0, 16);

export const newId = () => randomBytes(12).toString('base64url');

export function safeEqual(a, b) {
  const h = (s) => createHmac('sha256', 'compare').update(String(s)).digest();
  return timingSafeEqual(h(a), h(b));
}

/** Signs a small JSON payload. `purpose` stops a token made for one use working for another. */
export function sign(purpose, payload, ttlSeconds) {
  const body = Buffer.from(JSON.stringify({ ...payload, exp: Math.floor(Date.now() / 1000) + ttlSeconds })).toString('base64url');
  return `${body}.${createHmac('sha256', key(purpose)).update(body).digest('base64url')}`;
}

/** Returns the payload, or null if the signature is wrong or it has expired. `late` lets an expired one through, only to tell what it was for. */
export function verify(purpose, token, late = false) {
  const [body, mac] = String(token || '').split('.');
  if (!body || !mac) return null;
  if (!safeEqual(mac, createHmac('sha256', key(purpose)).update(body).digest('base64url'))) return null;
  try {
    const payload = JSON.parse(Buffer.from(body, 'base64url').toString());
    return late || payload.exp > Date.now() / 1000 ? payload : null;
  } catch {
    return null;
  }
}

export function encrypt(value) {
  const iv = randomBytes(12);
  const c = createCipheriv('aes-256-gcm', key('tokens'), iv);
  const data = Buffer.concat([c.update(JSON.stringify(value), 'utf8'), c.final()]);
  return Buffer.concat([iv, c.getAuthTag(), data]).toString('base64');
}

export function decrypt(text) {
  const buf = Buffer.from(text, 'base64');
  const d = createDecipheriv('aes-256-gcm', key('tokens'), buf.subarray(0, 12));
  d.setAuthTag(buf.subarray(12, 28));
  return JSON.parse(Buffer.concat([d.update(buf.subarray(28)), d.final()]).toString('utf8'));
}

export function readCookie(req, name) {
  const hit = (req.headers.get('cookie') || '').split(/;\s*/).find((c) => c.startsWith(`${name}=`));
  return hit ? decodeURIComponent(hit.slice(name.length + 1)) : null;
}

export function cookie(name, value, maxAge, path = '/') {
  return `${name}=${encodeURIComponent(value)}; Path=${path}; Max-Age=${maxAge}; HttpOnly; Secure; SameSite=Lax`;
}
