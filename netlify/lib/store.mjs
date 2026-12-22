// Registrations live in Netlify Blobs. The live site and every other deploy
// (staging, previews) use separate stores, so test sign-ups never mix with real ones.
import { getStore } from '@netlify/blobs';
import { decrypt, encrypt, newId } from './security.mjs';

const open = (live) => getStore({ name: live ? 'register-live' : 'register-test', consistency: 'strong' });

export function db(context) {
  const s = open(context?.deploy?.context === 'production');

  async function update(id, change) {
    for (let attempt = 0; attempt < 5; attempt++) {
      const hit = await s.getWithMetadata(`reg/${id}`, { type: 'json' });
      if (!hit) return null;
      const next = structuredClone(hit.data);
      change(next);
      next.updatedAt = new Date().toISOString();
      const { modified } = await s.setJSON(`reg/${id}`, next, { onlyIfMatch: hit.etag });
      if (modified) return next;
    }
    throw new Error('Could not save: too many changes at once');
  }

  async function all(prefix) {
    const { blobs } = await s.list({ prefix });
    const rows = await Promise.all(blobs.map((b) => s.get(b.key, { type: 'json' })));
    return rows.filter(Boolean);
  }

  return {
    async create(data) {
      const now = new Date().toISOString();
      const rec = { id: newId(), createdAt: now, updatedAt: now, ...data };
      await s.setJSON(`reg/${rec.id}`, rec, { onlyIfNew: true });
      return rec;
    },
    get: (id) => s.get(`reg/${id}`, { type: 'json' }),
    update,
    registrations: () => all('reg/'),

    // Access tokens are encrypted and kept apart from the registration record.
    putToken: (id, kind, value) => s.set(`token/${kind}/${id}`, encrypt(value)),
    async getToken(id, kind) {
      const t = await s.get(`token/${kind}/${id}`);
      return t ? decrypt(t) : null;
    },

    putLogo: (id, bytes, type) => s.set(`logo/${id}`, new Blob([bytes], { type }), { metadata: { type } }),
    getLogo: (id) => s.getWithMetadata(`logo/${id}`, { type: 'arrayBuffer' }),

    addWaitlist: (entry) => s.setJSON(`wait/${entry.phone}`, entry),
    waitlist: () => all('wait/'),

    // Gmail IDs already added to Google's test user list.
    async testers() { return (await s.get('settings/testers', { type: 'json' })) || []; },
    setTesters: (list) => s.setJSON('settings/testers', list),
  };
}
