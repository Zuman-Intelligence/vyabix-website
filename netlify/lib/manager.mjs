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

const pause = (ms) => new Promise((r) => { setTimeout(r, ms); });
/** Google needs a moment to show a new invitation or listing, so this looks a few times. */
async function soon(look) {
  for (const ms of [0, 1500, 2500]) {
    await pause(ms);
    const seen = await look();
    if (seen) return seen;
  }
  return null;
}

const listingOf = async (ours, { location }) => (await listBusinesses(ours)).find((b) => b.location === location);
const saveManaged = (store, reg, us, listing, record, admin = '') => store.update(reg.id, (r) => {
  r.managed = { location: listing.location, account: listing.account, admin: admin || r.managed?.admin || '', email: us.email, at: new Date().toISOString() };
  r.consents = [...(r.consents || []), record];
  delete r.managerAsked;
});

/**
 * Invites our account with the owner's access, accepts with ours, and checks that the listing is there.
 * Safe to run again. Returns true once we are manager, false while Google still has to show the invitation.
 */
export async function becomeManager(store, reg, record) {
  const us = await ourAccount(store), ours = us && await ourToken(store);
  if (!ours) throw new InputError('This isn\'t ready on our side yet. Please continue, and we\'ll message you.');
  let listing = await listingOf(ours, reg.google), admin = '';
  if (!listing) {
    // From here on they have asked. If a person accepts Google's email later, catchUp() still finds it.
    await store.update(reg.id, (r) => { r.managerAsked = { location: r.google.location, record }; });
    let seen = [];
    // Two listings with the same name and no place ID can't be told apart, so a person has to accept.
    const invitation = async () => {
      seen = await listInvitations(ours);
      const fits = seen.filter((i) => matches(i, reg.google));
      return fits.length === 1 ? fits[0] : null;
    };
    let waiting = await invitation();
    if (!waiting) {
      const theirs = await ownersToken(store, reg);
      if (!theirs) {
        await store.update(reg.id, (r) => { r.google.lost = true; });
        throw new InputError('Google access has ended. Please allow access again first.');
      }
      try {
        admin = (await addManager(theirs, reg.google.location, us.email)).name || '';
      } catch (e) {
        if (e.status === 403) throw new InputError('Google lets only an owner of the listing add a manager. Please sign in with the owner\'s Google account.');
        // A second invitation is refused with 409 or a plain 400, so ask Google whether the first one is there.
        if (e.status !== 409 && !(e.status === 400 && (await listManagers(theirs, reg.google.location)).some((a) => a.admin === us.email))) throw e;
      }
      waiting = await soon(invitation);
    }
    if (!waiting) {
      console.warn('manager: no matching invitation among', seen.length, JSON.stringify(seen.map((i) => ({ role: i.role, place: Boolean(i.targetLocation?.placeId), name: i.targetLocation?.locationName === reg.google.title }))));
      return false;
    }
    await acceptInvitation(ours, waiting.name);
    listing = await soon(() => listingOf(ours, reg.google));
    if (!listing) return false;
  }
  await saveManaged(store, reg, us, listing, record, admin);
  return true;
}

/** For someone who asked us to manage the listing while Google was slow: records it once Google shows us the listing. */
export async function catchUp(store, reg) {
  if (!reg.managerAsked || isManaged(reg) || reg.managerAsked.location !== reg.google?.location) return reg;
  try {
    const us = await ourAccount(store), ours = us && await ourToken(store);
    const listing = ours && await listingOf(ours, reg.google);
    return listing ? await saveManaged(store, reg, us, listing, reg.managerAsked.record) : reg;
  } catch (e) {
    console.error('manager, catching up', e.status || '', e.message);
    return reg;
  }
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
