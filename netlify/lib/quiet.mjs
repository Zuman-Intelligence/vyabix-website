// Who stopped midway through registration, so a founder can call them on the second day.
import { STEPS, googleStatus } from './registration.mjs';

export const QUIET_MS = 2 * 864e5;
const PLACE = {
  yes: 'Tapping Yes on WhatsApp', agree: 'Agreeing to the terms', google: 'Google sign-in', social: 'Instagram and Facebook',
  details: 'Logo and prices', team: 'Approvers', baseline: 'Starting score',
};

/**
 * Where someone stopped and since when, or null if they finished, are still active, asked us to stop, or wait for our team.
 * `yesAt` is when they tapped Yes on WhatsApp, `stopped` whether they asked for no more messages.
 */
export function quiet(reg, testers, { yesAt = 0, stopped = false } = {}, now = Date.now()) {
  if (reg.completedAt || stopped) return null;
  const step = STEPS.find((s) => !(reg.done || []).includes(s));
  const ourTurn = step === 'agree' && (googleStatus(reg, testers) === 'waiting' || (reg.readyAt && !reg.told));
  const needsYes = (reg.greeted || []).includes(reg.phone) && !yesAt;
  if (ourTurn && !needsYes) return null;
  const since = Math.max(Date.parse(reg.activeAt || reg.createdAt), Date.parse(reg.toldAt) || 0, yesAt);
  return now - since < QUIET_MS ? null : { where: PLACE[ourTurn ? 'yes' : step], since };
}
