# Customer login and dashboard

`/login/` is for owners who have registered. `/login/?sample=1` shows the dashboard with made-up numbers. The homepage has a Log in button.

## Logging in

- **WhatsApp number and password.** Five wrong passwords stop the password for 15 minutes. A wrong password never lets anyone in.
- **One-time code**, for the first login and for a forgotten password. Six digits, works once, for 10 minutes and 5 tries. One a minute and 5 an hour per number. After a code, the owner can set a password.
- **First password at the end of registration:** `POST /api/customer/first-password`, with the registration cookie. Only while the number has no password and only one registration.

A login lasts 30 days. A new password logs out every other device. Numbers that aren't registered get the same answers as those that are.

How a code reaches the owner:

| Site | With the WhatsApp settings | Without them |
|---|---|---|
| Live | WhatsApp | No codes. The page offers the password, or a message to us. |
| Staging and previews | WhatsApp | Shown on `/register/team/`. |

## Settings (Netlify, secret)

| Name | Value |
|---|---|
| `WHATSAPP_TOKEN` | Permanent token of a Meta system user that may send from the number. |
| `WHATSAPP_PHONE_ID` | Phone number ID of the Vyabix WhatsApp number. |
| `WHATSAPP_CODE_TEMPLATE`, `WHATSAPP_CODE_LANGUAGE` | Optional. `vyabix_login_code` and `en` if unset. |

In Meta, the template must be of the type Authentication, with a "Copy code" button, and approved. The number must be connected and registered for the Cloud API.

Netlify uses a new or changed setting only after the next deploy. Once both `WHATSAPP_TOKEN` and `WHATSAPP_PHONE_ID` are set, codes no longer show on the team page. The log of the `customer` function says whether WhatsApp took the message, refused it (with the reason), or the number isn't registered on that site.

### Was the message delivered?

"Taken by WhatsApp" is not "delivered". Meta reports the rest to `/api/whatsapp/status`, and the log of the `whatsapp-status` function shows it, with the reason for a failure. It needs `META_APP_SECRET`, and in the Meta app, under WhatsApp, Configuration: this address as the callback URL, `vyabix-whatsapp-status` as the verify token, and the field `messages`. The Meta app must be published, or Meta sends only test reports. Saving the address there also links the WhatsApp account (`WHATSAPP_ACCOUNT_ID`, already filled in) to the app; the log says "whatsapp account linked". The same call logs "whatsapp health": Meta's own answer on whether the number, the account and the code message can send, and what is in the way.

## customer.vyabix.ai

1. In Netlify, Domain management, add `customer.vyabix.ai` as a domain alias of this site, and the DNS record it asks for.
2. `_redirects` already sends its front page to `/login/`.

Logins there and on `vyabix.ai/login/` are separate cookies. Connecting Google always goes to `vyabix.ai`, because Google sends owners back only to the addresses registered with them.

## Facebook and Instagram

`/login/#social`. The owner agrees to the wording in `META_CONSENT` (`netlify/lib/meta-page.mjs`), signs in with Facebook, picks the Page if there are several, and can then write a post and change or delete it. Instagram posts can't be changed or deleted from here. Pressing Publish is the owner's approval, so nothing posts by itself. Meta's app reviewers use this page too.

- `META_SOCIAL_APP_ID` and `META_SOCIAL_APP_SECRET`: a Meta app only for Facebook and Instagram, so that reviews and changes there don't touch the app that carries WhatsApp. Set both or neither. Unset, `META_APP_ID` and `META_APP_SECRET` are used. Everybody must connect again after a change of app.
- Closed while `META_APP_ID` or `META_APP_SECRET` is missing. Keep `META_APP_ID` out of Production until Meta approves the app, because until then the button fails for everybody without a role on the Meta app.
- In the Meta app, under Facebook Login for Business, Settings, `https://<site>/api/customer/meta-callback` must be a valid redirect address, for each site.
- 20 posts a day on each of the two, for all owners together (`MOST`).
- A photo is made into a JPEG in a shape Instagram takes, and lent to Meta with a signed link that works for an hour.
- If Meta's answer is unclear, we look for the post before sending it again.
- Changing the consent wording: change `version` too. Each connection is saved with the exact wording.
- Disconnecting deletes the key and what we hold about the Page. Posts already on Facebook and Instagram stay.

## The numbers

`netlify/lib/dashboard.mjs` reads Google, Instagram and Facebook each time the dashboard opens and saves nothing, because Google's content may be kept for 30 days at most. History comes from Google and Meta themselves. Google's daily figures run a few days behind. Only the Vyabix score is our own saved history.

Posts are all posts on the page, including ones the owner made. Where an answer is cut short (over 50 reviews or 100 posts), the page shows "50+" or leaves out the comparison.

To see whether ordinary messages arrive when codes don't, a signed-in team member can POST `{ "id": "<registration id>" }` to `/api/register-team/test-message` on a test site. It sends the approved `vyabix_thank_you` message once to that owner. Send `{ "phone": "<10 digits>" }` instead to reach one of our own phones. The live site refuses it.

WhatsApp messages with a button to `https://vyabix.ai/r/<code>` open the login, then the dashboard. The code is not looked at, so it opens nothing by itself.

## Settings

`/login/#settings`, opened with the Settings button after logging in. It is a list of rows; each opens its own page, such as `/login/#settings/language`. Picking a language or time saves it at once. On phones, Log out is on this page too. Changes apply to the business shown.

- **Automatic review replies:** shown once the owner has accepted "I agree". Turning it on shows the consent wording beside the button. Every change is saved as a new `autoReplies` consent with its time and `channel: settings page`. Nothing posts replies yet. Whatever does must call `autoReplies(registration)` in `netlify/lib/registration.mjs` right before each reply, so that switching off works at once.
- **Post language and idea time:** the choices made at registration. Nothing reads them yet, and the page says so.
- **Password:** sends a WhatsApp code, then uses the usual "Set a new password" page. Hidden while codes can't be sent.

Left out on purpose: a switch for WhatsApp messages. Owners stop them by replying STOP, and get them again by replying START, or the team presses "They want messages again" on the team page. Settings tells only people who have stopped about START. Also left out: the second person who can approve. It gives someone else approval rights, so it needs a fresh code from the owner and that person's own confirmation first.
