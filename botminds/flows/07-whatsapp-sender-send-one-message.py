import hashlib
import hmac
import json
import re
import time
from datetime import datetime, timezone, timedelta

import requests

# Meta's key is not here. The finished message goes to our own website, which adds the key and passes it to Meta.
# What the website may answer -> (short code, may it work later?)
WEBSITE = {"not_set_up": ("website_not_set_up", True), "not_allowed": ("website_refused_us", True), "daily_limit": ("daily_limit", True),
           "number_not_allowed": ("not_an_allowed_number", False), "bad_message": ("bad_message", False), "unclear": ("no_clear_answer", False)}
# Reply buttons by message kind. Meta allows 3 buttons, 20 letters each.
BUTTONS = {"approval_request": ["Approve", "Change", "Skip"], "photo_from_google": ["Yes, use it", "No"],
           "post_or_restart": ["Post this version", "Start fresh"],
           "help_check": ["Solved", "Still need help"], "post_language": ["Tamil", "English"], "daily_idea": ["Send photo", "Skip today"],
           "ask_why": ["Continue", "Stop"], "silent_impact": ["Send photo", "Skip today", "Stop reminders"]}
# Meta error code -> (short code, may it work later?)
KNOWN = {131047: ("outside_24_hours", False), 131026: ("cannot_receive", False), 131049: ("meta_limit_for_person", True),
         130429: ("too_fast", True), 131056: ("too_fast", True), 190: ("key_expired", True), 132001: ("template_missing", False),
         131030: ("number_not_on_test_list", False), 131042: ("payment_problem", True)}

# These concern one owner, the others concern everybody.
PERSON = ("no_whatsapp_number", "outside_24_hours", "cannot_receive", "meta_limit_for_person", "number_not_on_test_list", "not_an_allowed_number", "needs_template", "bad_message", "no_clear_answer")

# Every fixed line an owner can get, in Tanglish: spoken Tamil in English letters. The flows write these lines in English, and only here they change.
# A line is changed only when a whole paragraph is exactly this text, so the words of a post or a review are never touched.
LINK = "https://vyabix.ai/register"
TANGLISH = {
    "Nice one! Before we can post it, Google needs you to make Vyabix.ai a manager of your listing. It takes one tap: " + LINK + " Once that is done, send it again and we'll make your post right away.":
        "Super! Idha post panna, mudhalla unga Google page-ku Vyabix.ai-a manager-a add pannanum. Ore oru tap thaan: " + LINK + " Mudinjadhum marubadiyum anuppunga, udane post ready pannidalaam.",
    "One step first: make Vyabix.ai a manager of your Google listing. It takes one tap: " + LINK + " After that we can start your posts right away.":
        "Mudhalla oru step: unga Google page-ku Vyabix.ai-a manager-a add pannunga. Ore oru tap thaan: " + LINK + " Adhukkapuram udane posts start pannalaam.",
    "Got your photo. One moment.": "Photo kedachudhu. Oru nimisham.",
    "Got your video. One moment.": "Video kedachudhu. Oru nimisham.",
    "Got it! Your customers will read the post. Should the post and the words on the image be in Tamil or English?":
        "Kedachudhu! Unga customers thaan post-a padippaanga. Post-um image-la vara words-um Tamil-la venuma, English-la venuma?",
    "Okay, your posts and images will be in Tamil.": "Sari, unga posts-um images-um Tamil-la varum.",
    "Okay, your posts and images will be in English.": "Sari, unga posts-um images-um English-la varum.",
    "Sorry, I can't listen to voice notes yet. Could you type it for me?": "Sorry, voice note ippo kekka mudiyaadhu. Type panni anuppa mudiyuma?",
    "Sorry, I can't open files yet. Please send it as a photo or type it here.": "Sorry, file open panna mudiyaadhu. Photo-va anuppunga, illana inga type pannunga.",
    "Great, send it here. You can add a line about it too, like the price or an offer.": "Super, inga anuppunga. Price illa offer pathi oru line-um serthu anuppalaam.",
    "No problem, we'll skip today. You can still send me a photo any time.": "Paravaailla, innaiku vendaam. Eppo venaalum photo anuppalaam.",
    "Sure. Let me look into this, one moment.": "Sari, idha paakuren. Oru nimisham.",
    "Glad that's sorted. Message me here any time.": "Seri aanadhu sandhosham. Eppo venaalum inga message pannunga.",
    "I've passed this to our team. They will contact you about it.": "Idha enga team kitta solliten. Avanga ungala contact pannuvaanga.",
    "Okay, let me look at it once more.": "Sari, innoru thadava paakuren.",
    "Okay, no more reminders. You can still message me here any time.": "Sari, ini reminders varaadhu. Eppo venaalum inga message pannalaam.",
    "Good to have you back! Send me one photo from your shop and I'll make your next post.": "Neenga thirumba vandhadhu sandhosham! Kadaila irundhu oru photo anuppunga, adutha post ready pannuren.",
    "Good, you can continue from here: " + LINK: "Sari, inga irundhu continue pannunga: " + LINK,
    "Okay, I'll leave this one to you.": "Sari, idha unga kitte vittuduren.",
    "Sure, what would you like to know?": "Sari, enna therinjukanum?",
    "Thank you, noted. I'll tell you once it is live.": "Thanks, note pannikitten. Live aanadhum solren.",
    "Sure. What should I change?": "Sari. Enna maathanum?",
    "No problem, I won't use this one.": "Paravaailla, idha use panna maatten.",
    "Okay, I'm starting again with a new version.": "Sari, pudhusa oru version ready pannuren.",
    "This one is already settled. Would you like something else?": "Idhu already mudinjuduchu. Vera edhavadhu venuma?",
    "There is a newer version of this post. Shall I use this one?": "Indha post-ku pudhu version irukku. Idha use pannalaama?",
    "You have used all 25 posts for this month. New posts start on the 1st.": "Indha maasathoda 25 posts-um mudinjuduchu. Adutha maasam 1st-la irundhu thirumba podalaam.",
    "Which one do you mean? Please reply on that post itself.": "Edha solreenga? Andha post-kke reply pannunga.",
    "We have changed this one twice already. Shall I post this version, or start fresh?": "Idha already rendu thadava maathitom. Indha version-ae podalaama, illa pudhusa start pannalaama?",
    "Please send me the photo you want to use.": "Use panna vendiya photo-va anuppunga.",
    "Did this solve it?": "Idhu seri aayiducha?",
    "Send me one photo and I'll make the post. Nothing goes live without your yes.": "Oru photo anuppunga, post naan ready pannuren. Neenga OK sollaama edhuvum live aagaadhu.",
    "This one is still waiting for your yes.": "Idhu unga OK-ku wait pannudhu.",
    "This has waited 2 days. Until you approve it, customers will not see it on your Google page.": "Idhu 2 naala wait pannudhu. Neenga approve panra varaikkum customers idha Google-la paaka maattaanga.",
    "Here is your post. Shall I put it on Google?": "Unga post ready. Google-la podalaama?",
    "Here is your post. This is a test, so it will not go on Google. Does it look right?": "Unga post ready. Idhu test thaan, Google-la pogaadhu. Seriya irukka?",
    "I could not make a good post from this yet. Could you send another photo, or tell me a little more about it?": "Idhula irundhu nalla post panna mudiyala. Vera photo anuppa mudiyuma, illa idha pathi innum konjam sollunga?",
    "I can't post photos where children can be recognised. Could you send one without them?": "Kuzhandhaigal theriyira photo-va post panna mudiyaadhu. Avanga illaadha vera photo anuppa mudiyuma?",
    "This photo seems to show private details, so I won't post it. Could you send another one?": "Indha photo-la private details theriyudhu, adhanaala post panna maatten. Vera photo anuppa mudiyuma?",
    "This photo is not suitable for a public post on Google. Could you send another one?": "Indha photo Google-la podaradhukku suit aagaadhu. Vera photo anuppa mudiyuma?",
    "I can't make a good post from this photo. Could you send a clear photo of your shop, product or work?": "Indha photo-la nalla post panna mudiyaadhu. Unga kadai, product illa work-oda clear photo anuppa mudiyuma?",
    "You were busy today, so I made this image for you.": "Neenga innaiku busy-a irundheenga, adhanaala indha image-a naane ready pannitten.",
    "Your post is live on Google now.": "Unga post ippo Google-la live aayiduchu.",
    "Your reply is on Google now.": "Unga reply ippo Google-la live aayiduchu.",
    "From now on I also answer your Google reviews. For the first 5, I need your approval, even for 4 and 5 star reviews, so I learn your way of replying. Change anything that doesn't sound like you.": "Ini unga Google reviews-kum naan reply pannuren. Mudhal 5 replies-ku, 4 and 5 star reviews-ku kooda, unga approval venum, unga style-a kathukka. Unga pechu maadhiri illaadhadha maathi sollunga.",
    "If I don't hear from you in 24 hours, I will post this one, as you agreed at sign-up.": "24 hours-la unga kitta irundhu message varalana, sign-up-la neenga sonna maadhiri idha post panniduven.",
    "You have seen 5 of my replies. Shall I now answer 3, 4 and 5 star reviews without asking you? Complaints and low stars will still come to you first.": "En 5 replies paathuteenga. Ini 3, 4, 5 star reviews-ku ungala kekkaama naane reply pannattuma? Complaints and low stars eppavum mudhalla ungakitta varum.",
    "Tap Approve for yes. Tap Skip and I will keep asking you each time.": "Sari-na Approve tap pannunga. Skip tap panna, ovvoru thadavaiyum kekuren.",
    "Thank you. I will answer good reviews myself and bring you only the difficult ones.": "Thanks. Nalla reviews-ku naane reply pannuren, kashtamaanadhu mattum ungakitta varum.",
    "Thank you. I will prepare a few replies a day.": "Thanks. Daily konjam replies ready pannuren.",
    "You have 1 older Google review without a reply. Shall I prepare a reply for it?": "Reply pannaadha oru pazhaya Google review irukku. Adhukku oru reply ready pannattuma?",
    "Your video is added to your Google profile now.": "Unga video ippo Google page-la add aayiduchu.",
    "Your post is on its way. Google is checking it, and I will tell you when it is live.": "Unga post Google-ku poyiduchu. Avanga check panraanga, live aanadhum solren.",
    "Thank you. This was a test, so nothing was put on Google.": "Thanks. Idhu test thaan, Google-la edhuvum podala.",
    "Google did not accept this post. I am looking into it and will come back to you.": "Indha post-a Google accept pannala. Naan check pannitu thirumba solren.",
    "I couldn't make that change properly. Could you tell me the exact words you want?": "Andha change-a seriya panna mudiyala. Correct-a enna words venum nu solla mudiyuma?",
    "Nothing changes on Google until you approve.": "Neenga approve panra varaikkum Google-la edhuvum maaraadhu.",
    "Shall I post it?": "Post pannalaama?"}
TANGLISH_LIKE = [
    (r"Reply (\d) of 5, to learn your style\.", r"5-la \1-vadhu reply, unga style-a kathukka."),
    (r"You have (\d+) older Google reviews without a reply\. Replying shows new customers that you care\.", r"Reply pannaadha \1 pazhaya Google reviews irukku. Reply panna, neenga akkarai-ya irukeenga-nu pudhu customers-ku theriyum."),
    (r"Shall I prepare replies for them, (\d+) a day, newest first\? Reviews with 1 or 2 stars always come to you first\.", r"Daily \1 replies, pudhusula irundhu ready pannattuma? 1 or 2 star reviews eppavum mudhalla ungakitta varum."),(r"Hi (.*?)! Today's idea for (.+?):\n(.+)", r"Vanakkam \1! \2-ku innaiku idea:\n\3"),
                 (r"Hi (.*?), we have not heard from you for (\d+) days\. .+", r"Vanakkam \1, \2 naala unga kitta irundhu message illa. Edhavadhu problem-a? Vyabix-a continue pannanuma?"),
                 (r"Hi (.*?), .+ has had no new photo from you for (\d+) days, .+", r"Vanakkam \1, \2 naala pudhu photo varala, adhanaala pudhu post ready aagala. Thirumba start panna oru photo podhum."),
                 (r"New (\d+)-star review:\n(.+)", r"Pudhu \1-star review:\n\2"), (r"New (\d+)-star review, without words\.", r"Pudhu \1-star review, words illa."),
                 (r"My reply:\n(.+)", r"En reply:\n\1")]


def tanglish(body):
    def one(text):
        if text in TANGLISH:
            return TANGLISH[text]
        for old, new in TANGLISH_LIKE:
            if re.fullmatch(old, text, re.S):
                return re.sub(old, new, text, count=1, flags=re.S)
        return text
    return "\n\n".join(one(p) for p in str(body or "").split("\n\n"))


ACKS = ("NOW-photo-", "NOW-video-")


def clear_acks(owner_id):
    """A quick "Got your photo" that has not gone out yet is dropped once the real reply is ready, so the two can never arrive
    the wrong way round. One that is already going out is waited for. True when the reply may go now."""
    since = (datetime.now(timezone.utc) - timedelta(minutes=3)).isoformat(timespec="seconds")
    waiting = bm.rows("Messages", filters=[{"column": "owner_id", "op": "eq", "value": owner_id}, {"column": "direction", "op": "eq", "value": "Out"},
                                           {"column": "status", "op": "eq", "value": "Queued"}, {"column": "at", "op": "gte", "value": since}], limit=20)
    for m in [m for m in waiting if str(m.get("message_id") or "").startswith(ACKS)]:
        job = (bm.rows("Agent Jobs", filters={"job_id": "SEND-" + m["message_id"]}) or [None])[0]
        if str((job or {}).get("job_status") or "New") in ("New", "Try later"):
            if job:
                bm.update_rows("Agent Jobs", {job["_uid"]: {"job_status": "Done", "note": "Not needed: the reply went instead"}}, reason="WhatsApp sender", run_agents=False)
            bm.update_rows("Messages", {m["_uid"]: {"status": "Not needed"}}, reason="Not needed: the reply went instead", run_agents=False)
            continue
        for _ in range(10):
            time.sleep(1)
            if str((bm.rows("Messages", filters={"message_id": m["message_id"]}) or [{}])[0].get("status")) != "Queued":
                break
        else:
            return False
    return True


def digits(value):
    return "".join(c for c in str(value or "") if c.isdigit())


def setting(kwargs, name):
    """A project variable; empty when nobody has filled it in yet."""
    value = str(kwargs.get(name) or "").strip()
    return "" if value.startswith("{{") or value.startswith("<") else value


def when(text):
    try:
        t = datetime.fromisoformat(str(text).replace("Z", "+00:00"))
        return t if t.tzinfo else t.replace(tzinfo=timezone.utc)
    except ValueError:
        return None


def one_line(text):
    """Meta refuses line breaks, tabs and long gaps inside a template's blanks."""
    return re.sub(r"\s+", " ", str(text or "")).strip()


def short(text, size):
    text = one_line(text)
    return text if len(text) <= size else text[:size - 3].rsplit(" ", 1)[0] + "..."


FIELD = {"description": "Description", "services": "Services", "additional categories": "Additional category", "main category": "Main category",
         "hours": "Opening hours", "phone": "Phone", "website": "Website", "attributes": "Shop details", "service area": "Areas you serve"}


def choose(message, owner):
    """Which approved template says this, and its blanks in order: (name, blanks, picture) or (None, why not, "")."""
    kind, mid, media = message.get("template") or "", str(message.get("message_id") or ""), str(message.get("media_url") or "")
    shop = (bm.rows("Businesses", filters={"owner_id": owner["owner_id"]}) or [{}])[0].get("name")
    if message.get("blanks"):
        # The flow that wrote this message already named its template and blanks.
        given = json.loads(message["blanks"])
        return given["template"], given["values"], ""
    if kind != "approval_request" or not mid.startswith("APR-"):
        return None, "no template for this kind of message", ""
    item, version = None, ""
    for m in re.finditer(r"-v(\d+)(?=-|$)", mid):
        item, version = (bm.rows("Work Items", filters={"work_item_id": mid[4:m.start()]}) or [None])[0], m.group(1)
        if item:
            break
    if not item or item.get("owner_id") != owner["owner_id"]:
        return None, "draft not found", ""
    if item.get("status") != "Awaiting approval" or str(int(item.get("current_version") or 1)) != version:
        return None, "draft is settled or has a newer version", ""
    if item.get("type") == "Post":
        # The approved template has a picture on top, so it cannot go without one.
        if not media.startswith("https://"):
            return None, "the post template needs its picture", ""
        return "vyabix_post_approval", [shop, item.get("draft_text")], media
    if item.get("type") == "Review reply":
        review = (bm.rows("Reviews", filters={"review_id": item["work_item_id"][3:]}) or [None])[0]
        if review is None:
            return None, "review not found", ""
        return "vyabix_review_alert", [str(int(float(review.get("stars") or 0))), shop, "a customer",
                                       short(review.get("text"), 300) or "(no words)", item.get("draft_text")], ""
    if item.get("type") == "Profile fix":
        return "vyabix_profile_change", [shop, FIELD.get(item.get("profile_field"), item.get("profile_field")),
                                         short(item.get("old_value"), 200) or "Not on your profile", item.get("new_value")], ""
    return None, "no template for this kind of draft", ""


def template(message, to, owner):
    """(what to send, template name) when an approved template fits, else (None, why not). It is never cut short: owners approve exact words."""
    name, blanks, picture = choose(message, owner)
    if name is None:
        return None, blanks
    row = (bm.rows("Message Templates", filters={"template_name": name}) or [None])[0]
    if row is None or str(row.get("active")) != "Yes" or row.get("meta_status") != "Approved":
        return None, name + " is not approved and active"
    blanks = [one_line(b) for b in blanks]
    if not all(blanks):
        return None, name + " has an empty blank"
    if len(blanks) != len(set(re.findall(r"\{\{(\d+)\}\}", str(row.get("wording"))))):
        return None, name + " does not match its saved wording"
    if len(str(row.get("wording"))) + sum(map(len, blanks)) > 1024:
        return None, name + " would be too long"
    parts = [{"type": "header", "parameters": [{"type": "image", "image": {"link": picture}}]}] if picture else []
    parts.append({"type": "body", "parameters": [{"type": "text", "text": b} for b in blanks]})
    return {"messaging_product": "whatsapp", "recipient_type": "individual", "to": to, "type": "template",
            "template": {"name": name, "language": {"code": row.get("language") or "en"}, "components": parts}}, name


def media_link(media, site, key):
    """(link, video or image). The owner's own file gets a signed link through our website that stops working after 6 hours."""
    media = str(media or "")
    if not media.startswith("meta-media:"):
        return (media if media.startswith("https://") else ""), "image"
    # The owner's message that brought this file says what it is.
    came = bm.rows("Messages", filters=[{"column": "media_url", "op": "eq", "value": media}, {"column": "direction", "op": "eq", "value": "In"}], limit=50)
    video = any(m.get("template") == "video" for m in came)
    name, kind, until = media[len("meta-media:"):], "video" if video else "photo", str(int(time.time()) + 6 * 3600)
    sign = hmac.new(key.encode(), f"media.{kind}.{name}.{until}".encode(), hashlib.sha256).hexdigest()
    return f"{site}/vyabix-media/{kind}/{name}/{until}/{sign}", "video" if video else "image"


def payload(message, to, shape="image"):
    kind, body, media = message.get("template") or "", str(message.get("body") or ""), str(message.get("media_url") or "")
    base = {"messaging_product": "whatsapp", "recipient_type": "individual", "to": to}
    if kind in BUTTONS:
        inner = {"type": "button", "body": {"text": body[:1024]},
                 "action": {"buttons": [{"type": "reply", "reply": {"id": f"{kind}:{n}", "title": t}}
                                        for n, t in enumerate(BUTTONS[kind], 1)]}}
        if media.startswith("https://"):
            inner["header"] = {"type": shape, shape: {"link": media}}
        return {**base, "type": "interactive", "interactive": inner}
    if media.startswith("https://"):
        return {**base, "type": shape, shape: {"link": media, "caption": body[:1024]}}
    return {**base, "type": "text", "text": {"preview_url": False, "body": body[:4096]}}


def main(**kwargs):
    start = kwargs.get("prev_data") or {}
    doc = str(start.get("doc_id") or start.get("document_id") or kwargs.get("document_id") or "")
    job = (bm.rows("Agent Jobs", filters=[{"column": "_docId", "op": "eq", "value": doc or "none"}], limit=2) or [None])[0]
    if job is not None and str(job.get("job_status") or "New") != "New":
        job = None
    if job is None:
        print("No send job for this run")
        return {"rows": [], "jobs": []}
    # One run per job and one job per message, so a message cannot go out twice.
    message_id = job["job_id"].split("~")[0][len("SEND-"):]
    found = bm.rows("Messages", filters={"message_id": message_id})
    now = datetime.now(timezone.utc)
    stamp = now.isoformat(timespec="seconds")

    def done(result, code, change=None, note=""):
        if found and change:
            bm.update_rows("Messages", {found[0]["_uid"]: change}, reason="WhatsApp sender", run_agents=False)
        bm.update_rows("Agent Jobs", {job["_uid"]: {"job_status": {"ok": "Done", "retry": "Try later"}.get(result, "Not sent"), "note": code or "Sent"}},
                       reason="WhatsApp sender", run_agents=False)
        print("Result", result, code)
        # The team hears about it at once, but once a day for each problem, however many messages it stops.
        jobs = []
        if result in ("error", "retry") or code == "needs_template":
            who = str(job.get("owner_id")) if code in PERSON else "all"
            fid = f"FAIL-SEND-{code}-{who}-{now:%Y%m%d}"
            if not bm.rows("Agent Jobs", filters={"job_id": fid}):
                jobs.append({"job_id": fid, "job": "record_failure", "owner_id": job.get("owner_id"), "asked_by": "WhatsApp sender", "asked_at": stamp, "job_status": "New",
                             "work": json.dumps({"step": "send_message", "severity": "Critical", "what": f"A WhatsApp message to the owner was not sent ({code})"}), "note": ""})
        return {"jobs": jobs, "rows": [{"event_id": "EVT-" + job["job_id"], "owner_id": job.get("owner_id"), "step": "message_sent",
                          "name": "WhatsApp message sent" if result == "ok" else "WhatsApp message not sent",
                          "agent": "WhatsApp sender", "at": stamp, "result": result, "error_code": code,
                          "details": json.dumps({"message_id": message_id, "kind": (found or [{}])[0].get("template"), "note": note[:200]})}]}

    if not found or found[0].get("status") != "Queued" or found[0].get("direction") != "Out":
        return done("skipped", "nothing_to_send")
    message = found[0]
    owner = (bm.rows("Owners", filters={"owner_id": message.get("owner_id")}) or [None])[0]
    if owner is None or len(digits(owner.get("whatsapp_number"))) < 11:
        return done("error", "no_whatsapp_number", {"status": "Failed"})
    to = digits(owner["whatsapp_number"])
    if owner.get("language") == "Tamil + English":
        message = {**message, "body": tanglish(message.get("body"))}
    if owner.get("state") == "Stopped":
        return done("skipped", "owner_said_stop", {"status": "Failed"})

    mode = setting(kwargs, "WHATSAPP_MODE").lower()
    if mode not in ("test", "live"):
        return done("skipped", "whatsapp_off")
    if mode == "test" and to not in [digits(n) for n in setting(kwargs, "WHATSAPP_TEST_NUMBERS").split(",")]:
        return done("skipped", "not_a_test_number")
    url, key = setting(kwargs, "WHATSAPP_SEND_URL"), setting(kwargs, "WHATSAPP_SEND_KEY")
    if not url.startswith("https://"):
        return done("error", "send_address_missing")
    if len(key) < 40:
        # Says only what is wrong with the shared password, never anything of it.
        seen = str(kwargs.get("WHATSAPP_SEND_KEY") or "").strip()
        return done("error", "send_key_empty" if not seen else "send_key_not_filled_in" if not key else "send_key_too_short")

    link, shape = media_link(message.get("media_url"), "/".join(url.split("/")[:3]), key)
    message = {**message, "media_url": link}
    # Meta lets us write freely only within 24 hours of the owner's last message.
    since = (now - timedelta(hours=24)).isoformat(timespec="seconds")
    last = max([t for t in (when(m.get("at")) for m in bm.rows("Messages", filters=[{"column": "owner_id", "op": "eq", "value": owner["owner_id"]},
               {"column": "direction", "op": "eq", "value": "In"}, {"column": "at", "op": "gte", "value": since}], limit=5000)) if t], default=None)
    if last and now - last < timedelta(hours=23, minutes=55):
        body, used = payload(message, to, shape), "free text"
    else:
        body, used = template(message, to, owner)
    if body is None:
        return done("skipped", "needs_template", note=used)
    if message_id.startswith(ACKS):
        # The quick answer may have dropped this one because the real reply was ready first.
        mine = (bm.rows("Agent Jobs", filters={"job_id": job["job_id"]}) or [{}])[0]
        if str(mine.get("job_status") or "New") != "New" or (bm.rows("Messages", filters={"message_id": message_id}) or [{}])[0].get("status") != "Queued":
            print("Not needed: the reply went instead")
            return {"rows": [], "jobs": []}
    elif message_id.startswith("RE-"):
        # A "Got your photo" not sent yet is dropped; one going out now is waited for, so the reply never arrives first.
        clear_acks(owner["owner_id"])
    # From here it may have gone out. If this run breaks now, the catch-up reports it and never sends it again.
    bm.update_rows("Agent Jobs", {job["_uid"]: {"job_status": "Sending"}}, reason="WhatsApp sender", run_agents=False)
    # Signed, so the website knows it is from us. The key itself is never sent.
    raw, at = json.dumps({"message_id": message_id, "message": body}, ensure_ascii=False), str(int(time.time()))
    sign = hmac.new(key.encode(), (at + "." + raw).encode(), hashlib.sha256).hexdigest()
    try:
        r = requests.post(url, data=raw.encode(), timeout=30, allow_redirects=False,
                          headers={"Content-Type": "application/json", "X-Vyabix-Time": at, "X-Vyabix-Signature": sign})
        answer = r.json()
        if not isinstance(answer, dict) or "ok" not in answer:
            raise ValueError("not our website's answer")
    except Exception as e:
        # Safe to ask again: the website keeps each message's result and never sends the same one twice.
        return done("retry", "website_not_reached", note=type(e).__name__)
    if answer.get("ok") and answer.get("id"):
        return done("ok", "", {"status": "Sent", "wa_message_id": answer["id"], "at": stamp, **({"body": message["body"]} if message["body"] != found[0].get("body") and used == "free text" else {})}, used)
    if answer.get("why") == "meta":
        code, later = KNOWN.get(answer.get("code"), ("meta_error_" + str(answer.get("code")), False))
    else:
        code, later = WEBSITE.get(answer.get("why"), ("website_error", True))
    return done("retry" if later else "error", code, None if later else {"status": "Failed"})
