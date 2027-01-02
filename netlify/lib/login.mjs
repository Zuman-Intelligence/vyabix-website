// Passwords and one-time codes for the customer login. See docs/login.md.
import { randomBytes, randomInt, scrypt } from 'node:crypto';
import { promisify } from 'node:util';
import { InputError } from './registration.mjs';
import { decrypt, encrypt, safeEqual } from './security.mjs';
import { idEnd, sendCode, whatsappReady } from './whatsapp.mjs';

const MINUTE = 60_000;
const VALID = 10 * MINUTE, WAIT = MINUTE, HOUR = 60 * MINUTE;
const SENDS_PER_HOUR = 5, TRIES = 5;

/** How codes reach the owner: on WhatsApp, on the team page (test sites only), or not at all. */
export function delivery(context) {
  if (whatsappReady()) return 'whatsapp';
  return context?.deploy?.context === 'production' ? 'off' : 'team';
}

/**
 * Makes and sends a code. A number that isn't registered gets the same answer and the same limits,
 * so nobody can use this page to find out who is a customer. With `behind` (the function's context), the sending
 * happens after the answer, so neither the time it takes nor a failure at WhatsApp tells the two apart.
 * `joining`: someone who just sent the form with this number, so there is no registration yet.
 */
export async function requestCode(store, phone, how, behind, joining = false) {
  const known = joining || (await store.byPhone(phone)).length > 0;
  const code = String(randomInt(1_000_000)).padStart(6, '0');
  const now = Date.now();
  await store.changeLogin('code', phone, (old) => {
    const sends = (old?.sends || []).filter((t) => now - t < HOUR);
    // Someone who first tried "Continue here" with a new number was never sent anything.
    if (sends.length && now - Math.max(...sends) < WAIT && !(joining && old.unknown)) throw Object.assign(new InputError('Please wait a minute before asking for another code.'), { soon: !old.unknown && Boolean(old.code) });
    if (sends.length >= SENDS_PER_HOUR) throw new InputError('Too many codes for this number. Please try again in an hour.');
    return { sends: [...sends, now], tries: 0, until: now + VALID, how, code: known ? encrypt(code) : null, unknown: !known };
  });
  if (how !== 'whatsapp') return;
  // The owner sees the same answer either way, so the log is where the team can tell the two apart.
  if (!known) return console.log('login code not sent: the number is not registered here');
  const sending = sendCode(phone, code).then(({ id, status }) => console.log('login code taken by WhatsApp:', status, idEnd(id)));
  if (!behind) return sending;
  const safely = sending.catch((e) => console.error('login code', e.message));
  if (behind.waitUntil) behind.waitUntil(safely); else await safely;
}

export async function checkCode(store, phone, typed) {
  let right = false;
  // The try is counted in the same write that reads the code, so parallel guesses can't slip past the limit.
  await store.changeLogin('code', phone, (rec) => {
    right = false;
    const wrong = { sends: [], ...rec, tries: (rec?.tries || 0) + 1 };
    if (!rec?.code || rec.until < Date.now() || rec.tries >= TRIES) return wrong;
    right = safeEqual(decrypt(rec.code), typed);
    return right ? { ...rec, code: null } : wrong;
  });
  return right;
}

/** For the team page: codes that were not sent on WhatsApp and still work, and numbers that asked but aren't registered. */
export async function waitingCodes(store) {
  return (await store.logins('code')).filter((c) => (c.code || c.unknown) && c.how === 'team' && c.until > Date.now() && c.tries < TRIES)
    .sort((x, y) => y.until - x.until).map((c) => ({ phone: c.phone, code: c.code ? decrypt(c.code) : '', until: c.until }));
}

const scramble = async (password, salt) => (await promisify(scrypt)(password, salt, 32)).toString('base64');
const LOCK = 15 * MINUTE;

/** Goes up each time the password changes. 0 means no password yet. */
export const loginVersion = async (store, phone) => (await store.getLogin('password', phone))?.version || 0;

/**
 * Returns the login version, or null when the number and password don't match. After five wrong tries the password
 * stops working for 15 minutes; a WhatsApp code still does. Unknown numbers are treated the same way.
 */
export async function checkPassword(store, phone, typed) {
  const text = String(typed ?? '').slice(0, 200);
  const now = Date.now();
  // Counted before checking, so parallel guesses can't slip past the limit.
  const rec = await store.changeLogin('password', phone, (old) => {
    const tries = (old?.tries || []).filter((t) => now - t < LOCK);
    if (tries.length >= TRIES) throw new InputError('Too many wrong passwords. Log in with a WhatsApp code, or try again in 15 minutes.');
    return { ...old, tries: [...tries, now] };
  });
  const right = safeEqual(await scramble(text, rec.salt || 'none'), rec.hash || 'none') && Boolean(rec.hash);
  if (!right || !(await store.byPhone(phone)).length) return null;
  await store.changeLogin('password', phone, (old) => ({ ...old, tries: [] }));
  return rec.version;
}

export async function savePassword(store, phone, typed, { first = false } = {}) {
  const text = String(typed ?? '');
  if (text.length < 8) throw new InputError('Please use at least 8 characters.');
  if (text.length > 200) throw new InputError('That password is too long.');
  if (/^(\d)\1*$/.test(text) || /^(12345678|password|vyabix)/i.test(text) || text.replace(/\D/g, '').endsWith(phone)) {
    throw new InputError('That password is easy to guess. Please pick another.');
  }
  const salt = randomBytes(16).toString('base64');
  const hash = await scramble(text, salt);
  return (await store.changeLogin('password', phone, (old) => {
    if (first && old?.hash) throw new InputError('This number already has a login. Please log in instead.');
    return { salt, hash, version: (old?.version || 0) + 1, tries: [] };
  })).version;
}
