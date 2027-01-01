import json
from datetime import datetime, timedelta, timezone


def this_job(kwargs):
    start = kwargs.get("prev_data") if isinstance(kwargs.get("prev_data"), dict) else {}
    doc = str(kwargs.get("document_id") or start.get("doc_id") or start.get("document_id") or "none")
    found = bm.rows("Agent Jobs", filters=[{"column": "_docId", "op": "eq", "value": doc}], limit=2)
    return found[0] if found else None


def work_of(job):
    try:
        w = json.loads(job.get("work") or "{}")
        return w if isinstance(w, dict) else {}
    except ValueError:
        return {}


def base_id(job):
    """The job's own name, without the retry number the catch-up adds."""
    return job["job_id"].split("~")[0]


def first(table, **match):
    return (bm.rows(table, filters=match) or [None])[0]


def eq(column, value):
    return {"column": column, "op": "eq", "value": value}


def find_json(value, key):
    """The agent's answer, wherever the platform put it: the first JSON object that has this key."""
    if isinstance(value, dict):
        if key in value:
            return value
        value = list(value.values())
    if isinstance(value, str) and '"' + key + '"' in value:
        # Tolerant on purpose: line breaks inside the text, or words before and after the object, are fine.
        reader = json.JSONDecoder(strict=False)
        for at in [i for i, c in enumerate(value) if c == "{"][:20]:
            try:
                got = reader.raw_decode(value[at:])[0]
            except ValueError:
                continue
            if isinstance(got, dict) and key in got:
                return got
        return None
    if isinstance(value, list):
        for v in value:
            got = find_json(v, key)
            if got:
                return got
    return None


def message(mid, oid, body, kind="text", media="", stamp=""):
    return {"message_id": mid[:200], "owner_id": oid, "direction": "Out", "template": kind, "body": body,
            "media_url": media or "", "status": "Queued", "at": stamp}


def new_job(jid, job, oid, by, stamp, work=None, status="New", note=""):
    return {"job_id": jid[:200], "job": job, "owner_id": oid, "asked_by": by, "asked_at": stamp, "job_status": status,
            "work": json.dumps(work or {}, ensure_ascii=False), "note": note}


def event(eid, oid, step, name, by, stamp, details, result="ok", code=""):
    text = json.dumps(details, ensure_ascii=False)
    return {"event_id": eid[:200], "owner_id": oid, "step": step, "name": name, "agent": by, "at": stamp, "result": result,
            "error_code": code, "details": text if len(text) < 440 else json.dumps({"note": "too long to keep"})}

BY = "D5 Image Agent"
ASK = {"English": "Here is your post. Shall I put it on Google?", "Tamil": "உங்கள் பதிவு தயார். Google-இல் வெளியிடலாமா?"}
# While Google posting is off, the owner must not think the post will go up.
TRY = {"English": "Here is your post. This is a test, so it will not go on Google. Does it look right?",
       "Tamil": "உங்கள் பதிவு தயார். இது ஒரு சோதனை, அதனால் Google-இல் வெளியிடப்படாது. சரியாக உள்ளதா?"}
SORRY = {"English": "I could not make a good post from this yet. Could you send another photo, or tell me a little more about it?",
         "Tamil": "இதிலிருந்து நல்ல பதிவு தயார் செய்ய முடியவில்லை. வேறு படம் அனுப்ப முடியுமா, அல்லது இதைப் பற்றி இன்னும் கொஞ்சம் சொல்லுங்களேன்?"}

# Why a photo cannot be used, said kindly.
NOT_USED = {"on_hold": ("We are still checking the advertising rules for your kind of business, so I can't make posts yet. Our team will tell you when it is ready.", "உங்கள் தொழிலுக்கான விளம்பர விதிகளை நாங்கள் இன்னும் சரிபார்க்கிறோம், அதனால் இப்போது பதிவு செய்ய முடியாது. தயாரானதும் எங்கள் குழு சொல்லும்.",
                        "Unga business-ku vilambara rules innum check pannitu irukkom, adhanaala ippo post panna mudiyaadhu. Ready aanadhum enga team solluvaanga."),
            "children": ("I can't post photos where children can be recognised. Could you send one without them?", "குழந்தைகள் அடையாளம் தெரியும் படங்களைப் பதிவிட முடியாது. அவர்கள் இல்லாத வேறு படம் அனுப்ப முடியுமா?"),
            "private": ("This photo seems to show private details, so I won't post it. Could you send another one?", "இந்தப் படத்தில் தனிப்பட்ட விவரங்கள் தெரிகின்றன, அதனால் பதிவிட மாட்டேன். வேறு படம் அனுப்ப முடியுமா?"),
            "unsafe": ("This photo is not suitable for a public post on Google. Could you send another one?", "இந்தப் படம் Google-இல் பொதுவாக வெளியிட ஏற்றதல்ல. வேறு படம் அனுப்ப முடியுமா?"),
            "video_long": ("Google takes videos of up to 30 seconds. Could you send a shorter one? In WhatsApp you can cut it before you send it.", "Google 30 வினாடி வரை உள்ள வீடியோக்களை மட்டுமே ஏற்கும். சின்ன வீடியோ அனுப்ப முடியுமா? WhatsApp-இல் அனுப்பும் முன் வெட்டிக் கொள்ளலாம்.",
                           "Google 30 seconds varaikkum thaan video edukkum. Konjam chinna video anuppa mudiyuma? WhatsApp-la anuppradhukku munnaadi cut pannikalaam."),
            "video_small": ("This video came in low quality, and Google needs HD. Could you send it again and tap HD before you send it?", "இந்த வீடியோ குறைந்த தரத்தில் வந்துள்ளது, Google-க்கு HD தேவை. அனுப்பும் முன் HD-ஐத் தட்டி மீண்டும் அனுப்ப முடியுமா?",
                            "Indha video low quality-la vandhurukku, Google-ku HD venum. Anuppradhukku munnaadi HD tap pannitu thirumba anuppa mudiyuma?"),
            # With the video maker on (Karthik, 31 Dec): we cut and improve videos of up to 2 minutes, and never ask for HD.
            "video_over_2_min": ("This video is over 2 minutes. Could you send a shorter one? I'll pick the best part for the post.", "இந்த வீடியோ 2 நிமிடத்துக்கு மேல் உள்ளது. சின்ன வீடியோ அனுப்ப முடியுமா? பதிவுக்கு சிறந்த பகுதியை நான் எடுத்துக்கொள்கிறேன்.",
                                 "Indha video 2 nimishathukku mela irukku. Konjam chinna video anuppa mudiyuma? Post-ku best part-a naane edukkuren."),
            "video_tiny": ("This video came in at very low quality, so I can't make it clear enough for Google. Could you send it again?", "இந்த வீடியோ மிகக் குறைந்த தரத்தில் வந்துள்ளது, அதனால் Google-க்கு தெளிவாக்க முடியவில்லை. மீண்டும் அனுப்ப முடியுமா?",
                           "Indha video romba low quality-la vandhurukku, Google-ku clear-a panna mudiyala. Thirumba anuppa mudiyuma?"),
            "video_wait": ("Your video needs a little more work. Our team will send you the post soon.", "உங்கள் வீடியோவுக்கு இன்னும் கொஞ்சம் வேலை தேவை. எங்கள் குழு விரைவில் பதிவை அனுப்பும்.",
                           "Unga video-ku innum konjam velai irukku. Enga team seekiram post anuppuvaanga."),
            "not_useful": ("I can't make a good post from this photo. Could you send a clear photo of your shop, product or work?", "இந்தப் படத்திலிருந்து நல்ல பதிவு செய்ய முடியவில்லை. உங்கள் கடை, பொருள் அல்லது வேலையின் தெளிவான படம் அனுப்ப முடியுமா?")}
MADE = {"English": "You were busy today, so I made this image for you.", "Tamil": "இன்று நீங்கள் பிஸியாக இருந்ததால், இந்தப் படத்தை நானே தயார் செய்தேன்."}


# What the owner may post but should think about once. It is their business, so they decide. English, Tamil, Tanglish.
CAUTION = {"results": ("a promised result", "முடிவு பற்றிய உறுதி", "result promise"),
           "money_back": ("a money-back promise", "பணம் திரும்பத் தரும் உறுதி", "money back promise"),
           "best": ("a \"best\" or \"No. 1\" claim", "\"சிறந்த\" அல்லது \"No. 1\" என்ற சொல்", "\"best\" illa \"No. 1\" claim"),
           "price": ("a lowest-price claim", "மிகக் குறைந்த விலை என்ற சொல்", "lowest price claim"),
           "warranty": ("a warranty or lifetime claim", "வாரண்டி அல்லது ஆயுள் உறுதி", "warranty claim"),
           "certified": ("a quality or certificate claim", "தரம் அல்லது சான்றிதழ் பற்றிய சொல்", "quality illa certificate claim"),
           "consent": ("a person or a client's work, so please be sure they are fine with it", "ஒருவர் அல்லது வாடிக்கையாளரின் வேலை; அவர்களுக்குச் சம்மதமா என்று பாருங்கள்", "oruthar illa client-oda velai, avangaluku okay-va nu paathukonga"),
           "other": ("a claim customers may ask you to prove", "வாடிக்கையாளர் ஆதாரம் கேட்கக்கூடிய சொல்", "customer proof kekka koodiya claim")}
LINE = ("Note: this post has {}. Customers may ask about it, and Google sometimes removes such posts. It is your choice: post it as it is, or ask me to change it.",
        "குறிப்பு: இந்தப் பதிவில் {} உள்ளது. வாடிக்கையாளர் இதைப் பற்றிக் கேட்கலாம், Google சில நேரம் இப்படிப்பட்ட பதிவை நீக்கலாம். உங்கள் விருப்பம்: அப்படியே போடலாம், அல்லது மாற்றச் சொல்லுங்கள்.",
        "Note: indha post-la {} irukku. Customer idha kekkalaam, Google-um sila neram ippadi posts-a remove pannalaam. Unga viruppam: appadiye podalaam, illa maatha sollunga.")


def cautions_of(check, oid):
    """The claims to mention once. A claim this owner was told about in the last 90 days is not mentioned again."""
    named = [str(c).strip().lower() for c in check.get("cautions") or [] if isinstance(c, str)]
    named = list(dict.fromkeys(c if c in CAUTION else "other" for c in named))[:2]
    if not named:
        return []
    told, cut = set(), (datetime.now(timezone.utc) - timedelta(days=90)).isoformat(timespec="seconds")
    for e in bm.rows("Events", filters=[eq("owner_id", oid), eq("step", "caution_shown"), {"column": "at", "op": "gte", "value": cut}], limit=500):
        try:
            told.update(json.loads(e.get("details") or "{}").get("claims") or [])
        except ValueError:
            continue
    return [c for c in named if c not in told]


def main(**kwargs):
    job = this_job(kwargs)
    if job is None or job.get("job_status") != "Checking":
        raise RuntimeError("This job is not waiting for a check")
    work, oid, name = work_of(job), job.get("owner_id"), base_id(job)
    stamp = datetime.now(timezone.utc).isoformat(timespec="seconds")
    answer, wi, tries = work["answer"], work["wi"], int(work.get("attempt") or 1)
    lang = work["lang"] if work["lang"] in ASK else "English"
    out = {"rows": [], "approvals": [], "messages": [], "events": [], "jobs": [], "updates": {"Work Items": {}, "Approvals": {}}}

    def tell(mid, body, kind="text", media=""):
        out["messages"].append(message(mid, oid, body, kind, media, stamp))
        out["jobs"].append(new_job("SEND-" + mid, "send_message", oid, BY, stamp))

    auto = work.get("kind") == "poster"
    if work.get("refused") == "video_wait":
        # The owner was told our team will send the post, so the team must hear about this one.
        out["jobs"].append(new_job(f"FAIL-VID-{oid}-{name}"[:200], "record_failure", oid, BY, stamp,
                                   {"step": "make_video", "severity": "Major", "what": "The video maker did not work (" + str(work.get("image_trouble")) + ") and the owner's video does not fit Google as it is. The owner was told the team will send the post."}))
    elif work.get("image_trouble"):
        out["jobs"].append(new_job(f"FAIL-IMG-{work['image_trouble']}-{stamp[:10]}", "record_failure", oid, BY, stamp,
                                   {"step": "make_image", "severity": "Minor", "what": "The image maker did not work: " + work["image_trouble"]}))
    if work.get("refused") and str(wi).startswith("WI-AUTO-"):
        # The owner did not ask for this one.
        return out
    if work.get("refused"):
        # The third wording is Tanglish. For the older lines, the sender changes the English one.
        words = NOT_USED.get(work["refused"], NOT_USED["not_useful"])
        tell("ASK-" + name, words[1] if lang == "Tamil" else words[2] if work["lang"] == "Tamil + English" and len(words) > 2 else words[0])
        out["events"].append(event("EVT-" + name, oid, "photo_not_used", "Photo or video not suitable for a post", BY, stamp, {"why": work["refused"], **({"video": work["video"]} if work.get("video") else {})}))
        return out
    if auto and (answer["decision"] != "draft" or not (work.get("media_out") or work.get("found"))):
        # The owner did not ask for this one, so nothing is said when it does not work out.
        out["events"].append(event("EVT-" + name, oid, "post_question", "No image could be made today", BY, stamp, {"decision": answer["decision"]}, "skipped"))
        return out
    if answer["decision"] != "draft":
        tell("ASK-" + name, str(answer.get("say") or SORRY[lang])[:900])
        out["events"].append(event("EVT-" + name, oid, "post_question", "Asked the owner about a post", BY, stamp, {"decision": answer["decision"]}))
        return out
    check = find_json(kwargs.get("prev_data"), "result")
    if not check:
        raise RuntimeError("The policy check gave no usable answer")
    problems = work["found"] + ([str(p)[:200] for p in check.get("problems") or ["Policy check failed"]] if check["result"] != "passed" else [])
    if problems:
        out["events"].append(event(f"EVT-{name}", oid, "policy_check", "Draft failed our check", "D8 Policy Check", stamp, {"try": tries, "problems": problems[:3]}, "retry"))
        if tries < 2:
            again = {k: work[k] for k in ("wi", "photo", "detail", "change", "round", "previous", "idea", "shows") if work.get(k)}
            again.update(attempt=tries + 1, problems=problems + ["Last draft: " + str(answer["caption"])[:400]])
            out["jobs"].append(new_job(name + "-T2", "make_post", oid, BY, stamp, again))
        else:
            # When the helper started this one, the owner has been told already.
            if not work.get("helper") and not auto:
                tell("ASK-" + name, SORRY[lang])
            out["jobs"].append(new_job("FAIL-" + name, "record_failure", oid, BY, stamp,
                                       {"step": "make_image" if auto else "make_post", "severity": "Minor", "what": "Two drafts failed our check: " + "; ".join(problems)[:300]}))
        return out
    old = first("Work Items", work_item_id=wi)
    version = int((old or {}).get("current_version") or 0) + 1
    row = {"current_version": version, "draft_text": answer["caption"], "policy_check": "Passed", "policy_attempts": tries,
           "status": "Awaiting approval", "revision_round": int(work.get("round") or 0), "media_url": work.get("media_out") or work.get("media")}
    if old:
        out["updates"]["Work Items"][old["_uid"]] = row
        for a in bm.rows("Approvals", filters=[eq("work_item_id", wi), eq("decision", "Pending")]):
            out["updates"]["Approvals"][a["_uid"]] = {"decision": "Change", "decided_by": "Owner on WhatsApp", "decided_at": stamp}
    else:
        out["rows"].append({"work_item_id": wi, "owner_id": oid, "place_id": work.get("place_id"), "type": "Reel" if work.get("kind") == "video" else "Post", "channel": "Google",
                            "media_items_used": work.get("photo"), "approval_route": "Owner approval", "created_at": stamp, **row})
    mid = f"APR-{wi}-v{version}"
    out["approvals"].append({"approval_id": mid, "work_item_id": wi, "owner_id": oid, "version": version, "sent_at": stamp,
                             "decision": "Pending", "change_round": int(work.get("round") or 0)})
    mode, shops = str(kwargs.get("GOOGLE_MODE") or "").strip().lower(), [p.strip() for p in str(kwargs.get("GOOGLE_TEST_PLACES") or "").split(",")]
    posting = mode == "live" or (mode == "test" and str(work.get("place_id") or "none") in shops)
    claims, way = cautions_of(check, oid), 1 if lang == "Tamil" else 2 if work["lang"] == "Tamil + English" else 0
    note = "\n\n" + LINE[way].format(("; " if way == 0 else ", ").join(CAUTION[c][way] for c in claims)) if claims else ""
    if claims:
        out["events"].append(event(f"EVT-CAUTION-{mid}", oid, "caution_shown", "Owner told about a claim and decides", BY, stamp, {"work_item_id": wi, "version": version, "claims": claims}))
    tell(mid, (MADE[lang] + "\n\n" if auto and version == 1 else "") + answer["caption"] + note + "\n\n" + (ASK if posting else TRY)[lang], "approval_request", work.get("media_out") or work.get("media"))
    out["events"].append(event("EVT-" + mid, oid, "approval_sent", "Post ready for approval", BY, stamp,
                               {"work_item_id": wi, "version": version, "tries": tries, "enhanced": bool(work.get("enhanced"))}))
    print("Ready", mid)
    return out
