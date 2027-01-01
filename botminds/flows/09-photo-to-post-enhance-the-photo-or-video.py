import difflib
import hashlib
import hmac
import json
import re
import requests
import time
from datetime import datetime, timezone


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


def set_job(job, **change):
    bm.update_rows("Agent Jobs", {job["_uid"]: change}, reason="Vyabix flow", run_agents=False)


def base_id(job):
    """The job's own name, without the retry number the catch-up adds."""
    return job["job_id"].split("~")[0]



def first(table, **match):
    return (bm.rows(table, filters=match) or [None])[0]


def setting(kwargs, name):
    """A project variable; empty when nobody has filled it in yet."""
    value = str(kwargs.get(name) or "").strip()
    return "" if value.startswith("{{") or value.startswith("<") else value


def website(url, key, body):
    """Ask our own website to do something. Signed, so it knows the request is from us; the key itself is never sent."""
    raw, at = json.dumps(body, ensure_ascii=False), str(int(time.time()))
    sign = hmac.new(key.encode(), (at + "." + raw).encode(), hashlib.sha256).hexdigest()
    try:
        got = requests.post(url, data=raw.encode(), timeout=60, allow_redirects=False,
                            headers={"Content-Type": "application/json", "X-Vyabix-Time": at, "X-Vyabix-Signature": sign}).json()
        return got if isinstance(got, dict) and "ok" in got else {"ok": False}
    except Exception as e:
        print("Website not reached:", type(e).__name__)
        return {"ok": False}


# The image step. The agent chooses the design; the name, place, address and phone come only from the shop's own record.
# MEDIA_ENHANCER switches it on: "openai" (or its old name, "nano-banana"). Anything else, and every photo goes on as the owner sent it.
STYLES, LOOKS = ("evening", "gold", "split", "clean", "card", "bold"), ("natural", "evening", "tidy", "none")
FIXES = ("crop", "straighten", "brighten", "fix colour", "sharpen", "reduce noise", "clean the background", "remove clutter")


def what_happened(got, style):
    """The Media Versions note: only what was really done to the photo, the thrown-out tries apart, and the validator's verdict."""
    if not isinstance(got.get("changed"), list):  # an image maker without the validator yet
        return f"Style: {style}. " + "; ".join(str(n) for n in got.get("notes") or [])[:300]
    check, parts = got.get("check") or {}, [f"Style: {style}."]
    parts.append("Changed: " + ("; ".join(str(c) for c in got["changed"]) or "nothing") + ".")
    if check.get("missed"):
        parts.append("Asked but not seen: " + ", ".join(str(m) for m in check["missed"]) + ".")
    if got.get("refused"):
        parts.append("Thrown out: " + " | ".join(str(r).rstrip(".") for r in got["refused"])[:220] + ".")
    parts.append("Check: passed" + (f", better {check['better']}/3" if isinstance(check.get("better"), int) else "") + ".")
    return " ".join(parts)[:600]


def is_concept(work):
    ask = work["draft_ask"]
    return bool(re.search(r"\bconcept\b", " ".join([ask["owner_words"], ask["change"], str(work["answer"].get("caption") or "")]).lower()))


def brief_of(work, owner, shop):
    """(what goes on the image, what is wrong with the design)."""
    d, ask = work["answer"].get("design"), work["draft_ask"]
    if not isinstance(d, dict):
        return None, ["The design is missing"]
    wrong, line = [], lambda v: " ".join(str(v or "").replace("<", " ").replace(">", " ").split())
    known = {line(s).lower() for s in ask["design_facts"]["services"]}
    said = " ".join([ask["owner_words"], ask["change"]]).lower()
    services, seen = [], set()
    for s in (d.get("services") if isinstance(d.get("services"), list) else [])[:6]:
        s = s if isinstance(s, dict) else {}
        name, source = line(s.get("name")), line(s.get("from")).lower()
        if not 2 <= len(name) <= 34:
            wrong.append(f"Image service name must be 2 to 34 letters: {name[:40]}")
        elif source not in known and not (len(source) > 3 and source in said):
            wrong.append(f"Image service is not known for this shop: {name}")
        elif name.lower() not in seen:
            seen.add(name.lower())
            services.append({"name": name, "icon": line(s.get("icon"))[:20]})
    head = line(d.get("headline"))
    if not 4 <= len(head) <= 70:
        wrong.append("The image headline must be 4 to 70 letters")
    words = " ".join([head] + [s["name"] for s in services])
    if re.search(r"https?:|www\.|#|@|\d[\d\s-]{6,}\d", words):
        wrong.append("No links, hashtags or phone numbers in the image words")
    wrong += [f"The number {n} on the image was not given by the owner" for n in re.findall(r"\d+", words.replace(",", "")) if n not in said.replace(",", "") and not any(n in k for k in known)]
    wrong += [f"The owner never wants: {w}" for w in (x.strip() for x in str(ask["shop"].get("never_say") or "").split(",")) if w and w.lower() in words.lower()]
    if not services:
        wrong.append("The image needs at least 1 known service")
    name, address, city = line(shop.get("name")), line(shop.get("address")), line(owner.get("city"))
    # One spelling of the town on one image: "Tirupur" in the address becomes "Tiruppur" when that is the shop's city.
    address = re.sub(r"[^\W\d_]{5,}", lambda m: city if city and m.group()[0].lower() == city[0].lower() and difflib.SequenceMatcher(None, m.group().lower(), city.lower()).ratio() > 0.9 else m.group(), address)
    if not name or len(name) > 60:
        wrong.append("The shop name does not fit on an image")
    if wrong:
        return None, wrong
    phone = re.sub(r"[^\d+ ]", " ", line(shop.get("phone")))
    phone = " ".join(phone.split())
    colour, style = line(d.get("colour")).lower(), line(d.get("style")).lower()
    try:
        focus = min(1.0, max(0.0, float(d.get("focus", 0.5))))
    except (TypeError, ValueError):
        focus = 0.5
    # A line that does not fit is left out, never cut: half an address is a wrong address.
    return {"style": style if style in STYLES else "card", "headline": head, "name": name, "city": city if len(city) <= 24 else "", "address": address if len(address) <= 120 else "",
            "phone": phone if re.fullmatch(r"[+\d][\d ]{7,15}", phone) else "", "colour": colour if re.fullmatch(r"#[0-9a-f]{6}", colour) else "#1f3a5f", "focus": focus, "services": services,
            # A design idea must never look like finished work, so the picture itself says so.
            **({"label": "concept"} if is_concept(work) else {})}, []


def keep_services(job, work):
    """A second try often names fewer services. The ones of the first try are added again, so the design is not lost."""
    design = work["answer"].get("design")
    if int(work.get("attempt") or 1) < 2 or not isinstance(design, dict):
        return
    now = [s for s in (design.get("services") if isinstance(design.get("services"), list) else []) if isinstance(s, dict)]
    known = [str(k).lower() for k in work["draft_ask"]["design_facts"]["services"]]
    name = base_id(job)[:-len("-T2")] if base_id(job).endswith("-T2") else base_id(job)
    for old in bm.rows("Agent Jobs", filters=[{"column": "job_id", "op": "in", "values": [name, name + "~L", name + "~1"]}], limit=5):
        was = (work_of(old).get("answer") or {}).get("design")
        for s in (was.get("services") if isinstance(was, dict) and isinstance(was.get("services"), list) else []):
            if isinstance(s, dict) and len(now) < 4 and str(s.get("from")).lower() in known and str(s.get("from")).lower() not in [str(n.get("from")).lower() for n in now]:
                now.append(s)
    design["services"] = now


def make_image(kwargs, job, work, brief, owner, shop):
    """The website's answer once the image is finished, or {"ok": False}."""
    site, key = "/".join(setting(kwargs, "WHATSAPP_SEND_URL").split("/")[:3]), setting(kwargs, "WHATSAPP_SEND_KEY")
    if not site.startswith("https://") or len(key) < 40:
        return {"ok": False, "why": "not_set_up"}
    file = lambda v: str(v or "")[len("meta-media:"):] if str(v or "").startswith("meta-media:") else ""
    look = "none" if brief.get("label") else str(work["answer"]["design"].get("look") or "natural")
    ask = {"kind": "poster" if work["kind"] == "poster" else "photo", "photo": file(work.get("media")), "logo": str(shop["logo_url"]) if re.fullmatch(r"site:[\w-]{6,80}", str(shop.get("logo_url") or "")) else file(shop.get("logo_url")), "look": look if look in LOOKS else "natural",
           "trade": str(owner.get("category") or "shop")[:60], "brief": brief}
    # D5's photo fixes go along, so the image maker can do them (crop and straighten by its own program). None: the request stays as before.
    fixes = [str(f).lower().strip() for f in (work["answer"].get("photo_fixes") or []) if str(f).lower().strip() in FIXES][:4]
    if fixes and ask["kind"] == "photo":
        ask["fixes"] = fixes
    # The same request always has the same name, so asking again never makes a second image.
    ask["job_id"] = "IMG-" + base_id(job)[:150] + "-" + hashlib.sha256(json.dumps(ask, sort_keys=True).encode()).hexdigest()[:12]
    got = {"ok": False}
    for turn in range(60):
        got = website(site + "/image-out", key, ask)
        if got.get("ok") and got.get("state") != "WORKING":
            return got
        if not got.get("ok") and (got.get("why") or turn >= 3):
            return got
        time.sleep(7)
    return {"ok": False, "why": "too_slow"}


def video_fits_google(work):
    """True when the owner's own video can go on Google as it is: 30 seconds at most, 720p or better."""
    m = re.fullmatch(r"(\d+) s, (\d+)p", str(work.get("video") or ""))
    return bool(m) and int(m.group(1)) <= 30 and int(m.group(2)) >= 720


def make_video(kwargs, job, work, owner):
    """The video maker's answer once the owner's video is improved and cut to its best 15 seconds, or {"ok": False}."""
    site, key = "/".join(setting(kwargs, "WHATSAPP_SEND_URL").split("/")[:3]), setting(kwargs, "WHATSAPP_SEND_KEY")
    if not site.startswith("https://") or len(key) < 40:
        return {"ok": False, "why": "not_set_up"}
    name = str(work.get("media"))[len("meta-media:"):]
    ask = {"kind": "video", "video": name, "trade": str(owner.get("category") or "shop")[:60], "plan": {"speed": "auto", "sound": "music", "mood": "calm", "shape": "wide"}}
    # The same video always gets the same name, so a change to the caption never makes the video again.
    ask["job_id"] = "VID-" + str(job.get("owner_id"))[:80] + "-" + name[:60] + "-" + hashlib.sha256(json.dumps(ask, sort_keys=True).encode()).hexdigest()[:12]
    got = {"ok": False}
    for turn in range(70):
        got = website(site + "/image-out", key, ask)
        if got.get("ok") and got.get("state") != "WORKING":
            return got
        if not got.get("ok") and (got.get("why") or turn >= 3):
            return got
        time.sleep(7)
    return {"ok": False, "why": "too_slow"}


def main(**kwargs):
    job = this_job(kwargs)
    if job is None or job.get("job_status") != "Checking":
        raise RuntimeError("This job is not waiting for a check")
    work, on = work_of(job), setting(kwargs, "MEDIA_ENHANCER").lower() in ("openai", "nano-banana")
    answer, raw, kind = work["answer"], work.get("media") or "", work.get("kind") or "photo"
    if answer.get("decision") != "draft" or work.get("found") or not (raw or kind == "poster"):
        return {"rows": []}
    out, note, by = raw, "Nothing changed: used as the owner sent it.", "Owner"
    if on and kind in ("photo", "poster") and (kind == "poster" or raw.startswith("meta-media:")):
        owner, shop = first("Owners", owner_id=job.get("owner_id")) or {}, first("Businesses", owner_id=job.get("owner_id")) or {}
        keep_services(job, work)
        brief, wrong = brief_of(work, owner, shop)
        if wrong and int(work.get("attempt") or 1) < 2:
            # The agent gets one more try with these reasons.
            work["found"] = wrong
        elif wrong:
            note = "No design: " + "; ".join(wrong)[:300]
        else:
            got = make_image(kwargs, job, work, brief, owner, shop)
            work["shows"] = str(got.get("shows") or "")[:200]
            if got.get("ok") and got.get("state") == "READY" and not re.fullmatch(r"\d{5,40}", str(got.get("media_id_google") or "")):
                # The other picture shows the phone number, and Google may remove a post for that.
                note = "No picture for Google: " + "; ".join(str(n) for n in got.get("notes") or [])[:300]
                work["image_trouble"] = "no_google_picture"
            elif got.get("ok") and got.get("state") == "READY":
                # The owner sees and approves exactly the picture that goes to Google.
                out, by = "meta-media:" + got["media_id_google"], "image maker (" + str(got.get("made")) + ")"
                note = what_happened(got, brief["style"])
                # The policy check reads every word on the image too, and what the photo really shows.
                work["ask"]["image_words"] = [brief["headline"]] + [s["name"] for s in brief["services"]]
                work["ask"]["known_services"] = work["draft_ask"]["design_facts"]["services"]
            elif got.get("ok") and got.get("state") == "NOT_PASSED":
                # The validator stopped the finished picture: nothing was sent, and the owner's own photo is used as it is.
                problems = "; ".join(str(p) for p in (got.get("check") or {}).get("problems") or [])[:300]
                note = "The check stopped the edited picture (" + (problems or "no reason given") + "), so the owner's photo is used as it is."
                work["image_trouble"] = "check_failed"
            elif got.get("ok") and got.get("state") == "NOT_USABLE":
                work["refused"], note = str(got.get("why") or "not_useful"), "Photo not used: " + str(got.get("why"))
            else:
                # A failed image never stops a post: the owner's own photo is used.
                note = "No image was made (" + str(got.get("why") or "website_not_reached") + "), so the owner's photo is used as it is."
                work["image_trouble"] = str(got.get("why") or "website_not_reached")
            if work["shows"] and kind == "photo":
                # The writer saw the first description, so the checker gets both. Another wording alone is no reason to refuse.
                first_look = str((work["draft_ask"].get("photo") or {}).get("shows") or "")
                work["ask"]["photo"]["shows"] = (first_look + " | Second look: " + work["shows"]) if first_look and not first_look.startswith("not described") else work["shows"]
        if by == "Owner" and is_concept(work) and not work.get("found") and not work.get("refused"):
            # A design idea never goes out without its label.
            work["refused"], note = "not_useful", "A design concept needs its label. " + note
    # A change to a video post asks again under the same name, so the owner sees the same improved video.
    if kind == "video" and (work.get("video_maker") or (first("Module Switches", switch="Video maker") or {}).get("state") == "On") and raw.startswith("meta-media:") and not work.get("refused"):
        got = make_video(kwargs, job, work, first("Owners", owner_id=job.get("owner_id")) or {})
        if got.get("ok") and got.get("state") == "READY" and re.fullmatch(r"\d{5,40}", str(got.get("media_id") or "")):
            # The owner sees and approves exactly the video that goes to Google.
            out, by = "meta-media:" + got["media_id"], "video maker (" + str(got.get("made") or "own_video") + ")"
            note = (f"Video: {got.get('was') or work.get('video') or 'owner video'}, kept {got.get('seconds')} s from second {got.get('from', 0)}"
                    + (f", slowed {got.get('slow')}x" if str(got.get("slow")) not in ("1", "1.0", "None") else "") + ", made clearer, calm music.")[:600]
            work["video_made"] = {k: got.get(k) for k in ("seconds", "side", "slow", "from", "was")}
        elif got.get("ok") and got.get("state") == "NOT_USABLE":
            why = str(got.get("why") or "not_useful")
            work["refused"] = "video_over_2_min" if why == "video_long" else "video_tiny" if why == "video_small" else why
            note = "Video not used: " + why
        elif video_fits_google(work):
            # A failed video maker never stops a post when the owner's video already fits Google.
            note = "No video was made (" + str(got.get("why") or "website_not_reached") + "), so the owner's video is used as it is."
            work["image_trouble"] = "video_" + str(got.get("why") or "website_not_reached")
        else:
            # Too long or not clear enough for Google, and the maker did not answer: the team looks at it, the owner is not asked again.
            note = "No video was made (" + str(got.get("why") or "website_not_reached") + ") and the owner's video does not fit Google as it is."
            work["image_trouble"], work["refused"] = "video_" + str(got.get("why") or "website_not_reached"), "video_wait"
    work.update(media_out=out, enhanced=out != raw)
    set_job(job, work=json.dumps(work, ensure_ascii=False))
    print("Media", kind, "changed", out != raw, "|", note)
    if not out or work.get("found"):
        return {"rows": []}
    return {"rows": [{"version_id": ("MV-" + base_id(job))[:200], "media_id": work.get("photo") or "", "owner_id": job.get("owner_id"), "work_item_id": work.get("wi"),
                      "stage": "Processed" if out != raw else "Raw", "version": int(work.get("round") or 0) + 1, "made_from": raw or "no photo", "type": "Video" if kind == "video" else "Photo",
                      "file": out, "what_changed": note, "made_by": by, "message_id": work.get("photo") or "", "status": "Ready",
                      "created_at": datetime.now(timezone.utc).isoformat(timespec="seconds")}]}
