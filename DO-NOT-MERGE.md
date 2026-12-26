# Temporary test branch: never merge into `staging` or `main`

A copy of `staging` plus Karthik's two files, `netlify/functions/whatsapp-in.mjs` and `whatsapp-out.mjs` (26 Dec 2026, unchanged).
Meta's webhook stays on staging's `/api/whatsapp/status`, which hands messages from our own test phones on to `/whatsapp-in` here.
Settings are typed into Netlify for branch deploys only. This repository is public: no keys or phone numbers here.
After the test: delete this branch, take it off Netlify's branch list, and remove the test settings.
