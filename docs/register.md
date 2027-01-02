# Registration

| Address | What it is |
|---|---|
| `/register/?invite=CODE` | Registration for invited friends. Free, no payment step. |
| `/register/` | Without an invite: a waiting list form. With an unfinished registration in that browser: continues it. With a finished one: an empty page for the next business, and a link back to the finished one. A WhatsApp number that is already registered gets a link to `/login/` instead of a second registration. |
| `/register/?at=number` | The WhatsApp number is asked first, with the line about messages above the button. Then the code we sent there. Only after the right code do the other questions open, in the same browser, and only after those is the person registered (`netlify/lib/enroll.mjs`). The number is kept from the start, for 30 days: people who stop at the code or at the questions are listed on the team page under "Stopped at the start", and the team gets one email after half an hour (checked hourly, 9:30 AM to 6:30 PM). When a code never arrives, "The number is right" on the team page opens the questions in that person's browser. A code again after a minute, 5 an hour per number, 3 numbers per browser. |
| `/register/?at=find` | "Already joined? Continue here": the WhatsApp number, a code, then their registration where they stopped. For people who lost the personal link or use another browser. It answers the same for every number. |
| `/register/team/` | Private list of registrations, scores and personal links. Needs `TEAM_KEY`. |
| `/login/` | Customer login and dashboard: see [login.md](login.md). |
| `/register/demo/` | The earlier clickable design with sample data (`?team=1` for the notes). |

## Settings (Netlify, Project configuration, Environment variables)

Mark all of them as secret. Never put them in this repository: it is public.

| Name | Value |
|---|---|
| `REGISTER_SECRET` | Random text, 24 characters or more. Signs links and encrypts access tokens. **Changing it disconnects everyone.** |
| `TEAM_KEY` | Password for `/register/team/`, 12 characters or more. |
| `INVITE_CODES` | Invite codes, separated by commas. |
| `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET` | From the Google Cloud OAuth client (type: Web application). |
| `GOOGLE_TESTING` | Leave unset. The website finds out by itself when the Google app is published (`netlify/lib/google-app.mjs`): Google gives sign-ins an end date only while the app is in Testing. The first sign-in without one ends the waiting list, sends everyone on it their link and emails the team. To make that happen at once after publishing, press "Sign in as Vyabix" on the team page. `0` or `1` overrides it. |
| `META_APP_ID`, `META_APP_SECRET` | Optional. Without them nobody can connect Instagram or Facebook. The registration leaves that screen out for now: set `SOCIAL_STEP` to `true` in `netlify/lib/registration.mjs` to bring it back. |

| `WHATSAPP_JOINED_TEMPLATE` | Optional. Name of the approved template sent as soon as someone joins the waiting list. No values. Quick reply button: "Yes". **Set it only once Meta sends replies to `/api/whatsapp/status`**, because the link to come back waits for that "Yes". Meta has one such address for all sites: while it points to staging, leave this unset for the live site. The staging site uses `vyabix_waitlist_welcome` when this is unset. |
| `WHATSAPP_REMINDER_TEMPLATE`, `WHATSAPP_CONTINUE_TEMPLATE` | Optional. Approved templates for the reminders on days 1 and 3, and from day 7. Values: the business for the first, name and business for the second. First button: web address `https://vyabix.ai/api/register/open?t={{1}}`. The second one also needs a quick reply button "Stop". Live site only. Set them only when replies arrive at `/api/whatsapp/status`, so Stop works. |
| `WHATSAPP_QUIET_TEMPLATE`, `ALERT_PHONE` | Optional. Approved template and the founder's WhatsApp number for the day-2 alert. Values: name, business, where they stopped. Live site only. |
| `WHATSAPP_READY_TEMPLATE` | Optional. Name of the approved template that tells an owner to come back and sign in. Value: name. The page itself shows which Gmail to use. Button: `https://vyabix.ai/api/register/open?t={{1}}`. Sent from the live site only. |
| `WHATSAPP_ALLOWED_NUMBERS`, `BOTMINDS_KEY` | Test sites only: leave Production empty. Our own test phones **with country code**, such as `919800000000`, separated by commas, and the Botminds key. See "Passing test messages to Botminds" below. A number without the country code is ignored. |
| `WHATSAPP_LIVE_TEST_NUMBERS` | Production only, optional. Our own test phones with country code. See "When Meta's address is the live site's" below. |
| `BOTMINDS_SIGNUPS` | `all` sends everyone's sign-up steps to Botminds from this site. It also needs `BOTMINDS_KEY`. Unset: only our own test phones, on test sites. See "Sending sign-ups to Botminds" below. |
| `SMTP_HOST`, `SMTP_USER`, `SMTP_PASS`, `TEAM_EMAILS` | Optional. The mailbox that emails the team about each new Gmail, and who gets it, separated by commas. `SMTP_PORT` (465 if unset) and `SMTP_FROM` (the user if unset) are for mailboxes that need them. Use an app password, not the mailbox's own password. |

The WhatsApp message also needs the settings in [login.md](login.md). Without any of these, `/register/team/` still shows who is waiting and has a ready-written message to send by hand.

Redeploy after changing a setting.

## What the business does

After connecting Google, the owner speaks or types what the business does, in Tamil, English or a mix. OpenAI turns it into the kind of business and a list of products and services (`netlify/lib/describe.mjs`), and the owner corrects and confirms it. Nothing is used before that. At least one service is needed.

- **Settings.** `OPENAI_API_KEY`, the same one as for the images. Without it, owners fill in the list by hand. Optional: `VOICE_MODEL` (`gpt-transcribe`) and `DESCRIBE_MODEL` (`gpt-6-luna`).
- **What is kept.** The confirmed list (`about`, read it with `itemsOf(r)`), and the kind of business as `category`. Never the recording or what was said. It is one of the points behind "I agree". Owners who agreed to the older wording see `DESCRIBE` above the buttons, kept as its own consent the first time.
- **Limits.** 2 minutes a recording, 30 services, 30 tries a day for each owner.
- **Not a step in `STEPS`**, so owners who registered before it are never sent back. They can open it from Settings on their dashboard, "What your business does".
- **Botminds** gets it in the rows it already knows: `category` in `waitlist_joined` (sent again when it changes) and `items` in `profile_done`.

## The waiting list

While the Google app is in Testing, only people on Google's test user list can sign in, and Google has no documented way to add them by program. So an owner first leaves their details and waits. Nobody needs an invite for this: the waiting list form asks for the name, WhatsApp number, business name, kind of shop, area and Gmail, and starts the registration. At most 50 people a day can join without an invite, because each one gets a WhatsApp message; after that, the form only notes them. On `/register/team/`, the team (told by email) copies the Gmail, adds it in Google and presses "I've added it". As soon as they join, `WHATSAPP_JOINED_TEMPLATE` starts the WhatsApp chat, and their "Yes" is kept with its time. After "I've added it" and the "Yes", in either order, the owner gets a message with a personal link. A template's button opens one fixed site, so branch sites use their own template, `vyabix_place_ready_staging` (value: name, button: `https://staging--vyabix.netlify.app/api/register/open?t={{1}}`). Within 23 hours of the owner's "Yes", the link goes out in our own words with a "Continue" button, so the template is needed only when we take longer. If neither works, the team page offers the message by hand. It asks for a WhatsApp code, because a link can be forwarded, then shows one welcome screen with their details and "I agree, continue with Google", which goes straight to Google. To let another system send that message, replace `tellOwner` in `netlify/lib/invites.mjs`. Once the Google app is published, nobody waits.

## Stopping WhatsApp messages

**Testing again with the same number.** On a test site, `/register/team/` has "Start this test over" beside each registration. It moves the registration, login, codes, Yes and STOP records under `aside/` in the store and takes the Gmail off our copy of the test user list, so the number can join again. Google's own list and any other registration stay as they are. The live site refuses it.

An owner stops our messages by replying STOP or tapping a Stop button (exact words in `netlify/lib/stop.mjs`), or by telling the team, who press "Stop messages" on `/register/team/`. START, or the same button, turns them on again. It is kept per phone number. Send every message we start with `messageOwner` in `netlify/lib/whatsapp.mjs`, which checks this first. Login codes still go out, because the owner asks for each one. Messages sent by hand from a personal WhatsApp are not blocked: the team page only shows a warning.

STOP replies and the "Yes" are read only once Meta sends messages to `/api/whatsapp/status` (setup in [login.md](login.md)). If another system receives or sends messages for this number, it must pass on STOP replies and check the same list.

**Passing messages to Botminds.** When `WHATSAPP_ALLOWED_NUMBERS` holds our own test phones (country code first, separated by commas), `/api/whatsapp/status` first does its own work, then hands those phones' messages and delivery reports to the test branch `claude/whatsapp-botminds`, which saves them in Botminds (`netlify/lib/pass-on.mjs`). With `BOTMINDS_KEY` set, the same happens for every owner who signed up, was told that Botminds keeps their messages, and confirmed the number with a "Yes" or a WhatsApp code (`netlify/lib/joined.mjs`). Nobody has to add them to a list. `all` is not understood. Messages from anyone else who writes to our number are never passed on.

- Meta's own text and signature are passed on unchanged. Only a report that also holds another number's messages is cut down and signed again.
- STOP and START are passed on too; Botminds records them and does not reply. The first typed "Yes" of a sign-up is not passed on, because it answers our own message. A tapped "Yes" is.
- If Botminds could not save a message, Meta gets a 500 and sends it again. What we already did for it is remembered under `handled/`, so it is not done twice.

**When Meta's address is the live site's.** Staging then hears nothing by itself. `WHATSAPP_LIVE_TEST_NUMBERS`, set for Production only, holds our own test phones in the same form. The live site does its own work, then hands those phones' messages and delivery reports to staging's `/api/whatsapp/status`, which carries on as if Meta had called it. Owners who joined on the live site go to its own `/whatsapp-in` instead, once `BOTMINDS_KEY` is set for Production; without the key their messages never leave the live site. A phone on the list goes to staging only. Unset, or `all`: nothing is handed on. Both sites need the same `META_APP_SECRET`. To stop it, delete the setting and publish the live site again.

**Sending sign-ups to Botminds** (`netlify/lib/botminds.mjs`). Needs `BOTMINDS_KEY`. With `BOTMINDS_SIGNUPS` set to `all`, everyone who signs up on that site is sent, the live site included. Without it, only the phones in `WHATSAPP_ALLOWED_NUMBERS`, and only on test sites. Each step goes to Botminds' "Website Inbox" as one row. A changed answer sends its step again under a new `event_id`.

- **When it starts.** From the first form, because its words now say that Botminds keeps the details (`JOIN_VERSION`). Someone who joined with the older words is sent only after "I agree". What is typed but not sent with the button is never recorded.
- **Finished steps:** `waitlist_joined` (name, WhatsApp number, Google email, business name, kind of shop, area), `added_to_google`, `ready_sent`, `yes_tapped`, `link_opened`, `code_sent`, `number_verified`, `agreed`, `google_signed_in`, `business_selected`, `manager_access_confirmed`, `social_saved`, `facebook_connected`, `details_saved`, `approver_saved`, `check_shown`, `profile_done`, `setup_finished`, `logged_in`.
- **Which screen is open:** `link_opened` with `how: "screen: ..."`, once for each screen, and each time someone leaves for Google's sign-in page. So we know where someone stopped, also when they pressed nothing.
- **What went wrong,** with `result: error` and a short `error_code`: `code_failed`, `google_signin_failed`, `google_signin_cancelled`, `manager_access_failed`, `facebook_failed`, `check_shown`, `login_failed`. Also `no_listing` and `google_skipped`. The same failure within 10 minutes is kept once.
- Never sent: codes, passwords, keys, the score or Google's figures.
- **If Botminds can't be reached,** the rows go with the next step or page load, or with the daily tidy-up on the live site. The first tidy-up after switching on also sends earlier sign-ups that agreed.
- Switching it on sends no WhatsApp message by itself: `WHATSAPP_ALLOWED_NUMBERS` still decides whose messages are passed on.
- `owner_id` is made from the phone number, so it stays the same when a number signs up again.
- STOP, "Stop messages" and "Start this test over" send `stop_received`. START, or a new sign-up with the same number, sends `start_received` and then the steps again.
- From Google, only the place ID is sent. The shop's name and kind are the ones the owner typed, and `verified` is left out.
- What Botminds has saved is remembered under `botminds/<phone>`, which "Start this test over" leaves in place.

## The day-2 alert

Someone who does nothing for two days before finishing is marked "Quiet since" on `/register/team/`, with the place they stopped. On the live site, `quiet-people` also sends it to `ALERT_PHONE` on WhatsApp, hourly between 9:30 AM and 6:30 PM in India, once per stop. If they act and go quiet again, there is a new alert. Nobody is reported while they wait for our team, or after they asked us to stop. The rules are in `netlify/lib/quiet.mjs`. Owners who go quiet after registering are not covered yet.

## Reminders and leaving

The same job reminds them on days 1, 3 and 7 of silence, then every 4 days until day 30. Nobody is reminded before tapping Yes, while waiting for our team, or after STOP. The count starts again after they act. Tapping "Stop" from day 7 (not "Stop reminders") also closes the registration and emails the team. Nothing is deleted by itself: "Remove Google access" on the team page gives up our access at Google and removes the Google data. START, or "They want messages again", reopens it.

## Renewing Google sign-ins

While the Google app is in testing, access ends 7 days after each sign-in.

**Vyabix's own account.** The team signs in one Google account on `/register/team/` ("Sign in as Vyabix"). Its Gmail must be a test user too. From then on, the Google screen offers owners "Make Vyabix a manager": we invite that account with the owner's access, accept with ours, and check the listing is there (`netlify/lib/manager.mjs`). Listings we manage are read with our sign-in, and the owner has nothing to renew. If ours has ended, the owner's is used while it still works. The team page shows when ours ends, and `renew-email` writes every day from two days before. Staging and the live site keep separate sign-ins. Another account can't replace ours while it manages listings. Google can take a few seconds to show a new invitation, so we look a few times. If it still isn't there, the invited account can accept Google's email by hand, and the next score check records it.

**Owners who have not made us manager.** Their access ends 7 days after each sign-in. The Gmail stays on Google's list. Two days before the end, `/register/team/` lists the owner with a "Send renewal link" button, and `renew-email` emails `TEAM_EMAILS` at 9 AM in India, live site only. The owner opens the link, types the WhatsApp code and allows access again.

## Google Cloud

- Turn on: My Business Account Management API, My Business Business Information API, Business Profile Performance API, and Google My Business API (v4). Google shows v4 only to some projects. Without it, turn on Business Profile Reviews API (alpha), which the page uses for reviews instead; photos and posts are then left out of the score.
- Redirect addresses on the OAuth client: `https://vyabix.ai/api/register/google-callback` and `https://staging--vyabix.netlify.app/api/register/google-callback`.
- While in Testing: add each Gmail under Audience, Test users, then on `/register/team/`. The link to that list on the team page and in the team email follows `GOOGLE_CLIENT_ID`, whose first digits are the project's number.
- **Changing to another project or client** (a new `GOOGLE_CLIENT_ID` and `GOOGLE_CLIENT_SECRET`): sign-ins made with the old client stop working. Copy the test users to the new project first, then use "Sign in as Vyabix" again on staging and on the live site. Owners who have not made us manager sign in again too. Manager access on the listings stays. Leave `REGISTER_SECRET` as it is.

## Data

Stored in Netlify Blobs: `register-live` for the live site, `register-test` for staging and previews. Google and Meta tokens are encrypted (AES-256-GCM) and kept apart from the registration. Each consent is saved with its exact wording, version and time. The screens show one line above the button, which links to `/agree/` (`agree/index.html`) and its Tamil version `/agree/ta/`; change both together; the points saved with it must stand on that page word for word, and a test checks that. Asked separately, next to their own button: automatic review replies, making Vyabix a manager, and Facebook and Instagram. If the wording in `netlify/lib/registration.mjs` changes, change its version too: every owner then has to accept it again before connecting Google, and `/register/team/` shows who has not. `agreed(r)` and `autoReplies(r)` in that file say what an owner allows. Automatic replies to 3 to 5 star reviews are a separate record. Owners must choose "Yes, reply for me" or "No, ask me first", and nothing is chosen for them, because Google asks for "prior specific and express consent" for automatic replies. They can change it later in Settings (docs/login.md). Nothing sends these replies yet.

The score follows trial spec 1.2 §6.1. A part that isn't measured keeps its points, and they are not spread over the others, so today's score is out of 81: nearby shops (19 points) can't be read until Google Places billing works. Each saved score has its own `outOf`; older ones without it were out of 100, and scores with a different `outOf` are never compared. How points are shared out inside each part is in `netlify/lib/score.mjs`. Rules 1.3 (`RULES` in that file) look at quality as well: a description counts only if it has no link, email or phone number (offers and calls to action need judgement, so Botminds' D2 agent decides them in context and D8 checks it; a standing guarantee such as money back is a fact, not an offer; the example lines are in `test/fixtures/description-examples.json`); the name only without words added after it, though a dash before the shop's own town or area is fine; and the website link only if it opens when Botminds has checked it. Each saved score names its rules (older ones follow 1.2), and the dashboard compares two scores only when their rules and `outOf` match. `gainsOf` works out what each fix would add, with the same rules. Botminds uses the same file, so the owner sees one score everywhere. The report under the score (fixes, checklist, search words) is in `netlify/lib/report.mjs`. It uses only the owner's own Google sign-in.

Google allows its content to be stored for 30 days at most. The list of businesses is deleted once one is picked. `netlify/functions/register-tidy.mjs` runs daily on the live site and removes listing details and score details older than 30 days, so only the IDs and the score itself stay. Staging has no daily run. Anything new that is stored from Google needs a rule in `dropOldGoogle`.

## Not built yet

WhatsApp code to confirm the number during registration, plan and AutoPay, search for a business before signing in, automatic daily scores.

## Run it

`npm install`, then `npm test`, or `npm run dev` for a local copy with pretend Google and Facebook answers.
