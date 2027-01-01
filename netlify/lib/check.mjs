// Reads the connected Google profile and saves today's score.
import { readProfile, summary } from './google.mjs';
import { catchUp, listingAccess } from './manager.mjs';
import { addSnapshot } from './registration.mjs';
import { buildReport } from './report.mjs';
import { scoreProfile } from './score.mjs';

export async function runCheck(store, found) {
  const reg = await catchUp(store, found);
  const { token, account, location, problem } = await listingAccess(store, reg);
  if (!token) return { reg: await store.get(reg.id), problem };
  const profile = await readProfile(token, { account, location });
  const result = scoreProfile(profile);
  let report = null;
  // The report is an extra: if an unexpected answer breaks it, the owner still gets the score and can finish registering.
  try { report = buildReport(profile); } catch (e) { profile.problems.push(`report: ${e.message}`); }
  const saved = await store.update(reg.id, (r) => {
    addSnapshot(r, { ...result, report, problems: profile.problems });
    if (profile.info) Object.assign(r.google, summary(r.google.account, profile.info), { readAt: new Date().toISOString() });
  });
  return { reg: saved, problem: profile.problems.join('; ') };
}
