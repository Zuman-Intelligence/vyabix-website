// Sends messages from Zuman's WhatsApp number. Meta must have approved each template first.
import { isStopped } from './stop.mjs';

const V = 'v26.0';

export const whatsappReady = () => Boolean(process.env.WHATSAPP_TOKEN && process.env.WHATSAPP_PHONE_ID);

const words = (list) => list.map((text) => ({ type: 'text', text }));

/** For every message we start: ideas, reminders, reports. Returns false, and sends nothing, when the owner asked us to stop. */
export async function messageOwner(store, phone, name, values, button, language) {
  if (await isStopped(store, phone)) return false;
  const { id, status } = await sendTemplate(phone, name, values, button, language);
  console.log('whatsapp message taken:', name, status, idEnd(id));
  return true;
}

/** A message in our own words with one button that opens a page. No template needed, but Meta takes it only within 24 hours of the owner's last message. */
export async function messageWithLink(store, phone, text, label, url) {
  if (await isStopped(store, phone)) return false;
  const { id, status } = await send(phone, { type: 'interactive', interactive: { type: 'cta_url', body: { text }, action: { name: 'cta_url', parameters: { display_text: label, url } } } });
  console.log('whatsapp message taken: link', status, idEnd(id));
  return true;
}

// Sent even after a stop, because the owner has just asked for it.
// Meta wants the code twice: in the message and in its "Copy code" button.
export const sendCode = (phone, code) => sendTemplate(phone, process.env.WHATSAPP_CODE_TEMPLATE || 'vyabix_login_code', [code], code, process.env.WHATSAPP_CODE_LANGUAGE || 'en');

/**
 * Asks Meta to send this WhatsApp account's reports and replies to our app. Doing it again changes nothing.
 * Returns what Meta said, for the log.
 */
export async function linkReports() {
  if (!whatsappReady()) return 'WhatsApp settings are missing';
  const account = process.env.WHATSAPP_ACCOUNT_ID || '2038686936807591';
  const res = await fetch(`https://graph.facebook.com/${V}/${account}/subscribed_apps`, {
    method: 'POST', signal: AbortSignal.timeout(8000), headers: { authorization: `Bearer ${process.env.WHATSAPP_TOKEN}` },
  });
  const answer = await res.json().catch(() => ({}));
  return answer.success ? 'linked' : `not linked: (${answer.error?.code ?? res.status}) ${answer.error?.message || ''}`;
}

/** Meta's own view of whether our number, account and login message can send, and what it says is in the way. For the log. */
export async function sendingHealth() {
  if (!whatsappReady()) return 'WhatsApp settings are missing';
  const ask = async (path) => {
    const res = await fetch(`https://graph.facebook.com/${V}/${path}`, { signal: AbortSignal.timeout(8000), headers: { authorization: `Bearer ${process.env.WHATSAPP_TOKEN}` } });
    const answer = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(`(${answer.error?.code ?? res.status}) ${answer.error?.message || ''}`);
    return answer;
  };
  const say = (health) => [health?.can_send_message, ...(health?.entities || []).flatMap((e) => [
    `${e.entity_type} ${e.can_send_message}`,
    ...(e.errors || []).map((x) => `(${x.error_code}) ${x.error_description} ${x.possible_solution || ''}`.trim()),
    ...(e.additional_info || []),
  ])].join(' | ');
  const number = await ask(`${process.env.WHATSAPP_PHONE_ID}?fields=name_status,quality_rating,health_status`);
  const account = process.env.WHATSAPP_ACCOUNT_ID || '2038686936807591', name = process.env.WHATSAPP_CODE_TEMPLATE || 'vyabix_login_code';
  const { data } = await ask(`${account}/message_templates?name=${name}&fields=name,language,status,category,health_status`);
  return [`number: name ${number.name_status}, quality ${number.quality_rating} | ${say(number.health_status)}`,
    ...(data || []).map((t) => `${t.name} ${t.language} ${t.category} ${t.status} | ${say(t.health_status)}`)].join('\n');
}

/** Meta's message id has the phone number hidden inside, so the log only gets its end. That is enough to match a send with its report. */
export const idEnd = (id) => String(id || '').replace(/=+$/, '').slice(-12);

/** `values` fill the message in order. `button` fills the end of the button's web address, if the template has one. */
const sendTemplate = (phone, name, values, button, language = 'en') => send(phone, {
  type: 'template',
  template: {
    name, language: { code: language },
    components: [...(values.length ? [{ type: 'body', parameters: words(values) }] : []), ...(button ? [{ type: 'button', sub_type: 'url', index: '0', parameters: words([button]) }] : [])],
  },
});

async function send(phone, message) {
  const res = await fetch(`https://graph.facebook.com/${V}/${process.env.WHATSAPP_PHONE_ID}/messages`, {
    method: 'POST', signal: AbortSignal.timeout(8000),
    headers: { authorization: `Bearer ${process.env.WHATSAPP_TOKEN}`, 'content-type': 'application/json' },
    body: JSON.stringify({ messaging_product: 'whatsapp', recipient_type: 'individual', to: `91${phone}`, ...message }),
  });
  const answer = await res.json().catch(() => ({}));
  if (!res.ok) {
    const { code: no, message, error_data: more } = answer.error || {};
    throw new Error([no && `(${no})`, message || `WhatsApp answered ${res.status}`, more?.details].filter(Boolean).join(' '));
  }
  // "Accepted" is not "delivered": Meta can still drop the message later.
  const sent = answer.messages?.[0];
  return { id: sent?.id || '', status: sent?.message_status || 'accepted' };
}
