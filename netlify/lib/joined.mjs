// Who Vyabix may talk to without being on a list of our own: anyone who signed up and showed that the number is theirs,
// with a "Yes" on WhatsApp or the code we sent there. Someone who types a stranger's number gets no further than one welcome message.
// The same file is on staging and on claude/whatsapp-botminds. Test sites share one store, so both see the same people.
import { hasSaidYes } from './stop.mjs';

const onTestSite = (context) => context?.deploy?.context === 'branch-deploy';

/** `number` with country code. `ok` may ask more of the registration. */
export async function hasJoined(store, number, context, ok = () => true) {
  const phone = /^91(\d{10})$/.exec(number)?.[1];
  if (!phone || !onTestSite(context)) return false;
  const regs = (await store.byPhone(phone)).filter((r) => !r.closedAt && ok(r));
  if (!regs.length) return false;
  return regs.some((r) => (r.noted || []).some((n) => n.step === 'number_verified')) || await hasSaidYes(store, phone);
}
