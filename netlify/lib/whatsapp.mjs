// Sends messages from Zuman's WhatsApp number. Meta must have approved each template first.
const V = 'v26.0';

export const whatsappReady = () => Boolean(process.env.WHATSAPP_TOKEN && process.env.WHATSAPP_PHONE_ID);

const words = (list) => list.map((text) => ({ type: 'text', text }));

// Meta wants the code twice: in the message and in its "Copy code" button.
export const sendCode = (phone, code) => sendTemplate(phone, process.env.WHATSAPP_CODE_TEMPLATE || 'vyabix_login_code', [code], code, process.env.WHATSAPP_CODE_LANGUAGE || 'en');

/** `values` fill the message in order. `button` fills the end of the button's web address, if the template has one. */
export async function sendTemplate(phone, name, values, button, language = 'en') {
  const res = await fetch(`https://graph.facebook.com/${V}/${process.env.WHATSAPP_PHONE_ID}/messages`, {
    method: 'POST', signal: AbortSignal.timeout(8000),
    headers: { authorization: `Bearer ${process.env.WHATSAPP_TOKEN}`, 'content-type': 'application/json' },
    body: JSON.stringify({
      messaging_product: 'whatsapp', recipient_type: 'individual', to: `91${phone}`, type: 'template',
      template: {
        name, language: { code: language },
        components: [{ type: 'body', parameters: words(values) }, ...(button ? [{ type: 'button', sub_type: 'url', index: '0', parameters: words([button]) }] : [])],
      },
    }),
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
