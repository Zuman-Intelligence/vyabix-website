# Registration

| Address | What it is |
|---|---|
| `/register/?invite=CODE` | Registration for invited friends. Free, no payment step. |
| `/register/` | Without an invite: a waiting list form. With a registration already open in that browser: continues it. |
| `/register/team/` | Private list of registrations, scores and personal links. Needs `TEAM_KEY`. |
| `/register/demo/` | The earlier clickable design with sample data (`?team=1` for the notes). |

## Settings (Netlify, Project configuration, Environment variables)

Mark all of them as secret. Never put them in this repository: it is public.

| Name | Value |
|---|---|
| `REGISTER_SECRET` | Random text, 24 characters or more. Signs links and encrypts access tokens. **Changing it disconnects everyone.** |
| `TEAM_KEY` | Password for `/register/team/`, 12 characters or more. |
| `INVITE_CODES` | Invite codes, separated by commas. |
| `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET` | From the Google Cloud OAuth client (type: Web application). |
| `GOOGLE_TESTING` | Leave unset while the Google app is in Testing. Set to `0` after publishing it: this turns off the Gmail list and the 7-day expiry. |
| `GOOGLE_PLACES_KEY` | Optional. API key for "Find my business". Without it the search is hidden. In Google Cloud, limit the key to Places API (New) and set a daily quota. |
| `META_APP_ID`, `META_APP_SECRET` | Optional. Without them the page asks for the Instagram and Facebook names only. |

Redeploy after changing a setting.

## Google Cloud

- Turn on: My Business Account Management API, My Business Business Information API, Business Profile Performance API, and Google My Business API (v4). Google shows v4 only to some projects. Without it, turn on Business Profile Reviews API (alpha), which the page uses for reviews instead; photos and posts are then left out of the score.
- Redirect addresses on the OAuth client: `https://vyabix.ai/api/register/google-callback` and `https://staging--vyabix.netlify.app/api/register/google-callback`.
- While in Testing: add each Gmail under Audience, Test users, then on `/register/team/`.

## Data

Stored in Netlify Blobs: `register-live` for the live site, `register-test` for staging and previews. Google and Meta tokens are encrypted (AES-256-GCM) and kept apart from the registration. Each consent is saved with its exact wording, version and time. If the wording in `netlify/lib/registration.mjs` changes, change its version too.

The score follows spec v2.4 §6.1 for the parts that are measured (profile, reviews, activity, website link). Local visibility and social are not measured yet. How points are shared out inside each part is in `netlify/lib/score.mjs`.

Google allows its content to be stored for 30 days at most. The list of businesses is deleted once one is picked. `netlify/functions/register-tidy.mjs` runs daily on the live site and removes listing details and score details older than 30 days, so only the IDs and the score itself stay. Staging has no daily run. Anything new that is stored from Google needs a rule in `dropOldGoogle`.

"Find my business" (`netlify/lib/places.mjs`) runs on the server, so the key never reaches the browser. Google lets us keep only the place ID, so the names and addresses it returns are shown and not saved. After Google sign-in, the listing with that place ID is picked automatically. Google also asks that our Terms and Privacy Policy refer to its own.

## Not built yet

WhatsApp code to confirm the number, plan and AutoPay, automatic daily scores.

## Run it

`npm install`, then `npm test`, or `npm run dev` for a local copy with pretend Google and Facebook answers.
