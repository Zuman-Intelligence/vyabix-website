// Reads the connected Google profile and the shop's own website, compares the two and saves today's score.
import { readProfile, summary } from './google.mjs';
import { catchUp, listingAccess } from './manager.mjs';
import { addSnapshot } from './registration.mjs';
import { buildReport } from './report.mjs';
import { scoreProfile } from './score.mjs';
import { crossCheck, readWebsite } from './website.mjs';

export async function runCheck(store, found) {
  const reg = await catchUp(store, found);
  const { token, account, location, problem } = await listingAccess(store, reg);
  if (!token) return { reg: await store.get(reg.id), problem };
  // Both at the same time, so the website adds no waiting. The link is known since the owner picked the business.
  const known = reg.google?.website || reg.details?.website || '';
  let [profile, site] = await Promise.all([readProfile(token, { account, location }), readWebsite(known).catch((e) => { console.error('website', e.name); return { state: 'unknown' }; })]);
  if (profile.info?.websiteUri && !known) site = { state: 'unknown' };
  profile = { ...profile, site, rows: crossCheck(profile.info, site, reg.social || {}) };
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
