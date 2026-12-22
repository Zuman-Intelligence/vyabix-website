// Reads the connected Google profile and saves today's score.
import { accessTokenFrom, readProfile, summary } from './google.mjs';
import { addSnapshot } from './registration.mjs';
import { scoreProfile } from './score.mjs';

export async function runCheck(store, reg) {
  const token = await store.getToken(reg.id, 'google');
  if (!token || !reg.google?.location) return { reg, problem: 'Google is not connected' };
  let access;
  try {
    access = await accessTokenFrom(token.refreshToken);
  } catch (e) {
    // invalid_grant: the owner removed access, or the 7 days are over.
    if (e.reason !== 'invalid_grant') throw e;
    return { reg: await store.update(reg.id, (r) => { r.google.lost = true; }), problem: 'Google access has ended' };
  }
  const profile = await readProfile(access, reg.google);
  const result = scoreProfile(profile);
  const saved = await store.update(reg.id, (r) => {
    addSnapshot(r, { ...result, problems: profile.problems });
    if (profile.info) Object.assign(r.google, summary(r.google.account, profile.info), { readAt: new Date().toISOString() });
  });
  return { reg: saved, problem: profile.problems.join('; ') };
}
