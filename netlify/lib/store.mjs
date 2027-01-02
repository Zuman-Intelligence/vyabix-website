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
    // Reads every registration. Fine for hundreds; add a phone index before thousands.
    byPhone: async (phone) => (await all('reg/')).filter((r) => r.phone === phone),

    // Login records, one per phone number: `code` holds the one-time code, `password` the scrambled password.
    // `change` gets the current record or null and returns the new one.
    async changeLogin(kind, phone, change) {
      for (let attempt = 0; attempt < 5; attempt++) {
        const hit = await s.getWithMetadata(`${kind}/${phone}`, { type: 'json' });
        const next = { ...change(hit ? structuredClone(hit.data) : null), phone, at: Date.now() };
        const { modified } = await s.setJSON(`${kind}/${phone}`, next, hit ? { onlyIfMatch: hit.etag } : { onlyIfNew: true });
        if (modified) return next;
      }
      throw new Error('Could not save the login: too many changes at once');
    },
    getLogin: (kind, phone) => s.get(`${kind}/${phone}`, { type: 'json' }),
    logins: (kind) => all(`${kind}/`),
    dropLogin: (kind, phone) => s.delete(`${kind}/${phone}`),

    // Test sites: moves everything about one registration out of the way, so its number can join again.
    // Copies first, so a failure halfway loses nothing.
    async setAside(reg) {
      const keys = [`reg/${reg.id}`, `token/google/${reg.id}`, `token/meta/${reg.id}`, `logo/${reg.id}`];
      const shared = (await all('reg/')).some((r) => r.phone === reg.phone && r.id !== reg.id);
      if (!shared) keys.push(...['wait', 'code', 'password', 'stop', 'yes'].map((kind) => `${kind}/${reg.phone}`));
      const to = `aside/${new Date().toISOString()}`, moved = [];
      for (const key of keys) {
        const hit = await s.getWithMetadata(key, { type: 'arrayBuffer' });
        if (!hit) continue;
        await s.set(`${to}/${key}`, new Blob([hit.data]), { metadata: hit.metadata });
        moved.push(key);
      }
      for (const key of moved) await s.delete(key);
      return moved;
    },

    // Access tokens are encrypted and kept apart from the registration record.
    putToken: (id, kind, value) => s.set(`token/${kind}/${id}`, encrypt(value)),
    dropToken: (id, kind) => s.delete(`token/${kind}/${id}`),
    async getToken(id, kind) {
      const t = await s.get(`token/${kind}/${id}`);
      return t ? decrypt(t) : null;
    },

    putLogo: (id, bytes, type) => s.set(`logo/${id}`, new Blob([bytes], { type }), { metadata: { type } }),
    getLogo: (id) => s.getWithMetadata(`logo/${id}`, { type: 'arrayBuffer' }),

    addWaitlist: (entry) => s.setJSON(`wait/${entry.phone}`, entry),
    waitlist: () => all('wait/'),

    // Forms whose WhatsApp number still needs its code (lib/enroll.mjs).
    putUnproved: (entry) => s.setJSON(`unproved/${entry.id}`, entry),
    getUnproved: (id) => s.get(`unproved/${id}`, { type: 'json' }),
    dropUnproved: (id) => s.delete(`unproved/${id}`),
    unprovedAll: () => all('unproved/'),

    // WhatsApp messages already acted on, by Meta's message id (test sites that pass messages on).
    handled: (id) => s.get(`handled/${encodeURIComponent(id)}`, { type: 'json' }),
    setHandled: (id, what) => s.setJSON(`handled/${encodeURIComponent(id)}`, what),

    getSetting: (name) => s.get(`settings/${name}`, { type: 'json' }),
    setSetting: (name, value) => s.setJSON(`settings/${name}`, value),

    // Gmail IDs already added to Google's test user list.
    async testers() { return (await s.get('settings/testers', { type: 'json' })) || []; },
    setTesters: (list) => s.setJSON('settings/testers', list),
  };
}
