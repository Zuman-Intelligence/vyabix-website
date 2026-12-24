// What people tell us about our WhatsApp messages: yes, or stop. Meta's policy asks us to honour this wherever they say it,
// so it is kept per phone number and covers every business registered with that number.
const STOP = new Set(['stop', 'stop messages', 'stop reminders', 'unsubscribe', 'opt out', 'optout', 'நிறுத்து', 'நிறுத்தவும்']);
const START = new Set(['start', 'unstop']);
const YES = 'yes'; // the button on the first message, or the same word typed

/** 'stop', 'start', 'yes' or null. The word has to be the whole message, so "don't stop" changes nothing. */
export function asked(text) {
  const said = String(text ?? '').normalize('NFC').toLowerCase().replace(/[.!,"'“”‘’]/g, '').replace(/[\s-]+/g, ' ').trim();
  return STOP.has(said) ? 'stop' : START.has(said) ? 'start' : said === YES ? 'yes' : null;
}

/** `when` is the time they asked, in milliseconds: Meta can deliver messages late, twice or out of order. */
export const setStopped = (store, phone, stopped, by, when = Date.now()) => store.changeLogin('stop', phone, (old) => (
  old && old.when > when ? old : { stopped, by, when }
));

/** Their own reply on WhatsApp, kept as proof that the number is theirs and they agreed. The first one counts. */
export const saveYes = (store, phone, when) => store.changeLogin('yes', phone, (old) => old || { when });
export const hasSaidYes = async (store, phone) => Boolean(await store.getLogin('yes', phone));
export const allYes = async (store) => new Map((await store.logins('yes')).map((y) => [y.phone, y.when]));

export const isStopped = async (store, phone) => Boolean((await store.getLogin('stop', phone))?.stopped);

/** Everyone who has stopped, as phone number to { by, when }. */
export const allStopped = async (store) => new Map((await store.logins('stop')).filter((s) => s.stopped).map((s) => [s.phone, s]));
