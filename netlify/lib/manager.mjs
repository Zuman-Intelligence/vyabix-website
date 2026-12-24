// Vyabix's own Google account as a Manager of an owner's listing. Then only that account signs in every week, not every owner.
// The team signs it in from /register/team/. See docs/register.md.
import { acceptInvitation, accessTokenFrom, addManager, listBusinesses, listInvitations, listManagers, removeManager } from './google.mjs';
import { InputError, isManaged } from './registration.mjs';

const TEAM = 'team'; // the owner of our own token in the store
const SOON = 2 * 864e5;

/** What the pages may know about our own sign-in, or null when nobody has signed in yet. */
export async function ourAccount(store, now = Date.now()) {
  const a = await store.getSetting('manager');
  if (!a) return null;
  const left = a.expiresAt ? Date.parse(a.expiresAt) - now : Infinity;
  return { ...a, ended: Boolean(a.lost) || left <= 0, renew: Boolean(a.lost) || left < SOON };
}

/** Saves our sign-in. Another account can't replace it, because the listings only know the first one. */
export async function saveOurAccount(store, { refreshToken, email, sub, expiresAt }) {
  const old = await store.getSetting('manager');
  if (old && old.sub !== sub && (await store.registrations()).some((r) => r.managed)) throw new InputError(`Please sign in with ${old.email}. It is the manager of the listings.`);
  await store.putToken(TEAM, 'google', { refreshToken });
  await store.setSetting('manager', { email, sub, expiresAt, connectedAt: new Date().toISOString() });
}

/** Our own access, or null when it isn't there or has ended. */
async function ourToken(store) {
  const saved = await store.getToken(TEAM, 'google'), account = await ourAccount(store);
  if (!saved || !account || account.ended) return null;
  try {
    return await accessTokenFrom(saved.refreshToken);
  } catch (e) {
    if (e.reason !== 'invalid_grant') throw e;
    await store.setSetting('manager', { ...(await store.getSetting('manager')), lost: true });
    return null;
  }
}

async function ownersToken(store, reg) {
  const saved = await store.getToken(reg.id, 'google');
  if (!saved) return null;
  try {
    return await accessTokenFrom(saved.refreshToken);
  } catch (e) {
    // invalid_grant: the owner removed access, or the 7 days are over.
    if (e.reason !== 'invalid_grant') throw e;
    return null;
  }
}

/** The access to read a listing with: ours when we manage it, otherwise the owner's. */
export async function listingAccess(store, reg) {
  const location = reg.google?.location;
  if (!location) return { problem: 'Google is not connected' };
  if (isManaged(reg)) {
    const token = await ourToken(store);
    if (token) return { token, account: reg.managed.account, location };
  }
  const token = await ownersToken(store, reg);
  if (token) return { token, account: reg.google.account, location };
  // While we manage the listing, the owner has nothing to renew: our own sign-in has to be.
  if (isManaged(reg)) return { problem: 'Vyabix\'s own Google sign-in has ended', ours: true };
  await store.update(reg.id, (r) => { r.google.lost = true; });
  return { problem: 'Google access has ended' };
}

const matches = (invitation, google) => {
  const t = invitation.targetLocation;
  if (!t || invitation.role !== 'MANAGER') return false;
  return t.placeId && google.placeId ? t.placeId === google.placeId : t.locationName === google.title;
};

/**
 * Invites our account with the owner's access, accepts with ours, and checks that the listing is there.
 * Safe to run again. Returns true once we are manager, false while Google still has to show the invitation.
 */
export async function becomeManager(store, reg, record) {
  const us = await ourAccount(store), ours = us && await ourToken(store);
  if (!ours) throw new InputError('This isn\'t ready on our side yet. Please continue, and we\'ll message you.');
  const { location } = reg.google;
  const found = async () => (await listBusinesses(ours)).find((b) => b.location === location);
  let listing = await found(), admin = '';
  if (!listing) {
    const theirs = await ownersToken(store, reg);
    if (!theirs) {
      await store.update(reg.id, (r) => { r.google.lost = true; });
      throw new InputError('Google access has ended. Please allow access again first.');
    }
    try {
      admin = (await addManager(theirs, location, us.email)).name || '';
    } catch (e) {
      if (e.status === 403) throw new InputError('Google lets only an owner of the listing add a manager. Please sign in with the owner\'s Google account.');
      if (e.status !== 409) throw e; // 409: invited before
    }
    const waiting = (await listInvitations(ours)).filter((i) => matches(i, reg.google));
    // Two listings with the same name and no place ID can't be told apart, so a person has to accept.
    if (waiting.length !== 1) return false;
    await acceptInvitation(ours, waiting[0].name);
    listing = await found();
    if (!listing) return false;
  }
  await store.update(reg.id, (r) => {
    r.managed = { location, account: listing.account, admin: admin || r.managed?.admin || '', email: us.email, at: new Date().toISOString() };
    r.consents = [...(r.consents || []), record];
  });
  return true;
}

/** Takes our account off the listing, for people who leave. */
export async function stopManaging(store, reg) {
  if (!reg.managed) return;
  const { location, email } = reg.managed, ours = await ourToken(store);
  if (!ours) throw new InputError('Please renew Vyabix\'s own Google sign-in first.');
  const still = async () => (await listBusinesses(ours)).some((b) => b.location === location);
  if (await still()) {
    for (const token of [await ownersToken(store, reg), ours]) {
      if (!token) continue;
      try {
        const admin = reg.managed.admin || (await listManagers(token, location)).find((a) => a.admin === email)?.name;
        if (admin) await removeManager(token, admin);
        if (admin) break;
      } catch (e) { console.error('remove manager', e.status || '', e.message); }
    }
    if (await still()) throw new InputError(`Google didn't let us leave the listing. Please remove it in Google Business Profile as ${email}, then press this again.`);
  }
}
