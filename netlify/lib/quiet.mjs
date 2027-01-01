// Who stopped midway through registration, so a founder can call them on the second day and they get a few reminders.
import { STEPS, googleStatus } from './registration.mjs';

const DAY = 864e5;
/** Days of silence on which a reminder goes out: 1, 3 and 7, then every 4 days until day 30. */
const REMIND = [1, 3, 7, 11, 15, 19, 23, 27], LAST = 30;
const PLACE = {
  yes: 'Tapping Yes on WhatsApp', agree: 'Agreeing to the terms', google: 'Google sign-in', social: 'Instagram and Facebook',
  details: 'Logo and prices', team: 'Approvers', baseline: 'Starting score',
};

/**
 * Where someone stopped and since when, or null if they finished, asked us to stop, or wait for our team.
 * `yesAt` is when they tapped Yes on WhatsApp, `stopped` whether they asked for no more messages.
 */
export function stuck(reg, testers, { yesAt = 0, stopped = false } = {}) {
  if (reg.completedAt || reg.closedAt || stopped) return null;
  const step = STEPS.find((s) => !(reg.done || []).includes(s));
  const ourTurn = step === 'agree' && (googleStatus(reg, testers) === 'waiting' || (reg.readyAt && !reg.told));
  const needsYes = (reg.greeted || []).includes(reg.phone) && !yesAt;
  if (ourTurn && !needsYes) return null;
  const since = Math.max(Date.parse(reg.activeAt || reg.createdAt), Date.parse(reg.toldAt) || 0, yesAt);
  return { where: PLACE[ourTurn ? 'yes' : step], since, needsYes };
}

/** The same, only once they have done nothing for two days. */
export function quiet(reg, testers, person, now = Date.now()) {
  const s = stuck(reg, testers, person);
  return s && now - s.since >= 2 * DAY ? s : null;
}

/** The reminder that is due now, as { day, since }, or null. Nobody gets one before tapping Yes on WhatsApp. */
export function reminder(reg, testers, person, now = Date.now()) {
  const s = stuck(reg, testers, person), days = s && (now - s.since) / DAY;
  if (!s || s.needsYes || days > LAST) return null;
  const day = REMIND.findLast((d) => d <= days);
  return day && !(reg.reminded?.since === s.since && reg.reminded.day >= day) ? { day, since: s.since } : null;
}
