// Sends the login code from Zuman's WhatsApp number, with an approved "authentication" template.
const V = 'v26.0';

export const whatsappReady = () => Boolean(process.env.WHATSAPP_TOKEN && process.env.WHATSAPP_PHONE_ID);

export async function sendCode(phone, code) {
  const text = [{ type: 'text', text: code }];
  const res = await fetch(`https://graph.facebook.com/${V}/${process.env.WHATSAPP_PHONE_ID}/messages`, {
    method: 'POST', signal: AbortSignal.timeout(8000),
    headers: { authorization: `Bearer ${process.env.WHATSAPP_TOKEN}`, 'content-type': 'application/json' },
    body: JSON.stringify({
      messaging_product: 'whatsapp', recipient_type: 'individual', to: `91${phone}`, type: 'template',
      template: {
        name: process.env.WHATSAPP_CODE_TEMPLATE || 'vyabix_login_code', language: { code: process.env.WHATSAPP_CODE_LANGUAGE || 'en' },
        // Meta wants the code twice: in the message and in its "Copy code" button.
        components: [{ type: 'body', parameters: text }, { type: 'button', sub_type: 'url', index: '0', parameters: text }],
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
