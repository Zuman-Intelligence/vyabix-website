# Botminds copies: message order and video maker (31 Dec 2026)

Copies of Botminds flow steps, live in Vyabix-Trial with Karthik's approval, for Siva to review. The code runs in Botminds, not on Netlify.

- `06-whatsapp-receiver-pick-what-to-remember.py` and `07-whatsapp-sender-send-one-message.py`: the short "got it" message for a photo or video is dropped when the real reply is ready, so the reply never arrives first.
- `09-photo-to-post-*.py`: owner videos go to the website's video maker (change 26). Behind the Module Switches row "Video maker", Off until change 26 is merged and deployed. With it On, a video up to 2 minutes is cut to its best 15 seconds and improved; only a longer one goes back to the owner. If the maker fails, a video that already fits Google is used as sent, otherwise the team gets an alert.
