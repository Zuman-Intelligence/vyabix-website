# Botminds copies: "Not needed" message status and Home page clean-up (31 Dec 2026)

Live in Vyabix-Trial with Karthik's approval on 31 Dec. The code runs in Botminds, not on Netlify.

Before: when the real reply was ready, flows 6 and 7 dropped the short "got it" note for a photo or video and marked it **Failed**. The Home page then listed it as "A message could not be delivered", and the Supervisor's failed-send check would count it too.

After: the Messages table has a new status, **Not needed**. A dropped note gets that status, so it is no longer shown as a problem, and the agents that read the chat history leave it out, as they already did for failed ones.

- `06-whatsapp-receiver-pick-what-to-remember.py` (flow 6, step "Pick what to remember") and `07-whatsapp-sender-send-one-message.py` (flow 7, step "Send one message"): a dropped note is marked Not needed instead of Failed. Real send failures are still Failed.
- `06-whatsapp-receiver-read-the-chat.py` (flow 6, step "Read the chat"), `08-owner-conversation-read-the-chat.py` (flow 8, step "Read the chat") and `15-helper-read-the-whole-story.py` (flow 15, step "Read the whole story"): `status not in ("Failed", "Not needed")` instead of `status != "Failed"`. These three files are new in this folder; the only change from what ran before is that one filter line.

Also changed in Botminds, not copied here as code:
- Messages table: "Not needed" added to the status choices.
- Home page card "Vyabix ops desk": "Act now" and a shop's "Open problems" list a failed message only for 48 hours after it was sent. The one changed line in `acts()`: `M.queued.filter(function(m){return m.status=="Failed"&&!M.stopped[m.owner_id]&&now()-ms(m.at)<48*H})`.
- UA's dropped video note of 31 Dec set to Not needed; DPL's profile-check test failure of 31 Dec closed as Won't fix.

Recorded in Botminds: Features F11 and F35, Events entries for both changes.
