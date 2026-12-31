import hashlib
import hmac
import json
import re
import requests
import time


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


def first(table, **match):
    return (bm.rows(table, filters=match) or [None])[0]


def eq(column, value):
    return {"column": column, "op": "eq", "value": value}


def shop_of(owner):
    s = first("Businesses", owner_id=owner["owner_id"]) or {}
    return {"name": s.get("name"), "category": owner.get("category"), "city": owner.get("city"),
            "language": s.get("post_language") or owner.get("language") or "English", "tone": s.get("tone"),
            "never_say": s.get("never_say"), "idea_time": s.get("idea_time") or "7:30 AM", "place_id": s.get("place_id")}


def likes_of(oid):
    rows = bm.rows("Style Preferences", filters=[eq("owner_id", oid), eq("active", "Yes")], limit=1000)
    rows.sort(key=lambda r: (float(r.get("times_seen") or 1), str(r.get("first_seen"))))
    return [r["preference"] for r in rows[-20:] if r.get("preference")]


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


def look_at(kwargs, job, media, trade):
    """What the photo shows, from the website's AI: ({"shows", "signs"}, why it cannot be used). Nothing when the photo step is off or did not answer."""
    if setting(kwargs, "MEDIA_ENHANCER").lower() not in ("openai", "nano-banana") or not str(media).startswith("meta-media:"):
        return {}, ""
    site, key = "/".join(setting(kwargs, "WHATSAPP_SEND_URL").split("/")[:3]), setting(kwargs, "WHATSAPP_SEND_KEY")
    if not site.startswith("https://") or len(key) < 40:
        return {}, ""
    # The same photo always has the same name, so a change or a second try costs nothing.
    ask = {"kind": "look", "photo": media[len("meta-media:"):], "trade": str(trade or "shop")[:60], "job_id": "LOOK-" + str(job.get("owner_id"))[:80] + "-" + media[len("meta-media:"):][:60]}
    for turn in range(20):
        got = website(site + "/image-out", key, ask)
        if got.get("ok") and got.get("state") == "NOT_USABLE":
            return {}, str(got.get("why") or "not_useful")
        if got.get("ok") and got.get("state") == "READY":
            return {"shows": str(got.get("shows") or "")[:400], "signs": [str(x)[:60] for x in got.get("signs") or []][:6]}, ""
        if not got.get("ok") and (got.get("why") or turn >= 3):
            print("Photo not looked at:", got.get("why"))
            return {}, ""
        time.sleep(3)
    return {}, ""


def boxes(data, start, end):
    """The parts of an MP4 file, one level deep: (name, where its content starts, where it ends)."""
    while start + 8 <= end:
        size, name, head = int.from_bytes(data[start:start + 4], "big"), data[start + 4:start + 8], 8
        if size == 1:
            size, head = int.from_bytes(data[start + 8:start + 16], "big"), 16
        size = size or end - start
        if size < head or start + size > end:
            return
        yield name, start + head, start + size
        start += size


def video_facts(data):
    """(seconds, short side in pixels) of an MP4 video, or None when the file does not say."""
    seconds, sides = 0, []
    for name, a, b in boxes(data, 0, len(data)):
        if name != b"moov":
            continue
        for part, c, d in boxes(data, a, b):
            if part == b"mvhd":
                at, n = (c + 20, 8) if data[c] == 1 else (c + 12, 4)
                scale = int.from_bytes(data[at:at + 4], "big")
                seconds = int.from_bytes(data[at + 4:at + 4 + n], "big") / scale if scale else 0
            elif part == b"trak":
                for sub, _, f in boxes(data, c, d):
                    if sub == b"tkhd":
                        sides.append(min(int.from_bytes(data[f - 8:f - 6], "big"), int.from_bytes(data[f - 4:f - 2], "big")))
    side = max(sides, default=0)
    return (seconds, side) if seconds and side else None


def video_maker_on():
    """Karthik, 31 Dec: our video maker improves the owner's video, so the owner is never asked for HD.
    The "Video maker" switch stays Off until the website's video maker (change 26) is live."""
    return (first("Module Switches", switch="Video maker") or {}).get("state") == "On"


def look_at_video_ai(kwargs, job, media, trade):
    """What the video shows, from the website's video maker: ({"shows", "signs", "video"}, why it cannot be used). None when it did not answer."""
    site, key = "/".join(setting(kwargs, "WHATSAPP_SEND_URL").split("/")[:3]), setting(kwargs, "WHATSAPP_SEND_KEY")
    if not str(media).startswith("meta-media:") or not site.startswith("https://") or len(key) < 40:
        return None, ""
    name = media[len("meta-media:"):]
    # The same video always has the same name, so a second try costs nothing.
    ask = {"kind": "look_video", "video": name, "trade": str(trade or "shop")[:60], "job_id": "LOOKV-" + str(job.get("owner_id"))[:80] + "-" + name[:60]}
    for turn in range(30):
        got = website(site + "/image-out", key, ask)
        if got.get("ok") and got.get("state") in ("READY", "NOT_USABLE"):
            look = {"shows": str(got.get("shows") or "")[:400], "signs": [str(x)[:60] for x in got.get("signs") or []][:6], "video": str(got.get("was") or "")[:40]}
            why = str(got.get("why") or "not_useful") if got["state"] == "NOT_USABLE" else ""
            # Over 2 minutes gets its own words: the owner is asked for a shorter one, never for HD.
            return look, "video_over_2_min" if why == "video_long" else "video_tiny" if why == "video_small" else why
        if not got.get("ok") and (got.get("why") or turn >= 3):
            print("Video not looked at:", got.get("why"))
            return None, ""
        time.sleep(7)
    return None, ""


def look_at_video(kwargs, media, maker=False):
    """Google takes videos of up to 30 seconds, in 720p or better: ("14 s, 720p", why it cannot be used). Nothing when the file could not be read.
    With the video maker on, only a video over 2 minutes is sent back: the maker cuts and improves the rest."""
    site, key = "/".join(setting(kwargs, "WHATSAPP_SEND_URL").split("/")[:3]), setting(kwargs, "WHATSAPP_SEND_KEY")
    if not str(media).startswith("meta-media:") or not site.startswith("https://") or len(key) < 40:
        return "", ""
    name, until = media[len("meta-media:"):], str(int(time.time()) + 600)
    sign = hmac.new(key.encode(), f"media.video.{name}.{until}".encode(), hashlib.sha256).hexdigest()
    try:
        got = requests.get(f"{site}/vyabix-media/video/{name}/{until}/{sign}", timeout=60, allow_redirects=False)
        facts = video_facts(got.content) if got.status_code == 200 else None
    except Exception as e:
        print("Video not read:", type(e).__name__)
        return "", ""
    if not facts:
        print("Video not read:", got.status_code)
        return "", ""
    seconds, side = facts
    if maker:
        return f"{seconds:.0f} s, {side}p", "video_over_2_min" if seconds > 121 else ""
    return f"{seconds:.0f} s, {side}p", "video_long" if seconds > 31 else "video_small" if side < 700 else ""


def services_of(owner, place):
    """What this shop is known to offer: from the owner, its search plan, its Google profile and its website. Nothing else may be put on an image."""
    found = [p.get("service") for p in sorted(bm.rows("Search Plan", filters=[eq("owner_id", owner["owner_id"])], limit=1000), key=lambda p: float(p.get("priority") or 3))]
    for f in bm.rows("Profile Facts", filters=[eq("owner_id", owner["owner_id"])], limit=1000):
        if f.get("field") in ("services", "additional categories", "main category") and f.get("place_id") == place:
            found += re.split(r"[;,\n]|\.\s|:\s", str(f.get("value") or ""))
    # What the owner typed at sign-up comes first: "ACP cladding: 350; Glass partition".
    sold = str((first("Businesses", owner_id=owner["owner_id"]) or {}).get("prices") or "")
    found = [p.rsplit(": ", 1)[0] for p in sold.split("; ") if p.strip()] + found
    out = {}
    for s in found:
        s = " ".join(str(s or "").split()).strip(" .")
        if 3 <= len(s) <= 60:
            out.setdefault(s.lower(), s)
    return list(out.values())[:40]


def public_language(owner):
    """The language customers read, Tamil or English. Empty when the owner still has to choose."""
    chosen = (first("Businesses", owner_id=owner["owner_id"]) or {}).get("image_language")
    return chosen or ("" if owner.get("language") == "Tamil + English" else owner.get("language") or "English")


def main(**kwargs):
    job = this_job(kwargs)
    if job is None or str(job.get("job_status") or "New") != "New":
        print("Nothing to do")
        return {"ok": True}
    oid, work = job.get("owner_id"), work_of(job)
    owner, item = first("Owners", owner_id=oid), first("Work Items", work_item_id=work.get("wi"))
    if owner is None or owner.get("state") == "Stopped" or (work.get("change") and item and item.get("status") != "Awaiting approval"):
        set_job(job, job_status="Done", note="No longer needed")
        return {"ok": True}
    if not owner.get("manager_confirmed_at"):
        # Nothing can be posted without manager access, so no money is spent on a draft.
        set_job(job, job_status="Done", note="Google access not given yet")
        return {"ok": True}
    if not public_language(owner):
        if str(work.get("wi")).startswith("WI-AUTO-"):
            set_job(job, job_status="Done", note="Post language not chosen yet")
            return {"ok": True}
        # The question went out with the photo. Their answer starts this post again.
        set_job(job, job_status="Waiting for language", note="Asked: Tamil or English")
        if not public_language(owner):
            return {"ok": True}
        # They answered in this very moment, so nothing needs to wait.
        set_job(job, job_status="New", note="")
    photo_id = work.get("photo") or (item or {}).get("media_items_used")
    # A service image, made because the owner did not answer the day's idea. It has no photo of the owner.
    poster = str(work.get("wi")).startswith("WI-AUTO-")
    sent = first("Messages", message_id=photo_id) or {}
    seen = first("Media Items", media_id=photo_id) or {}
    shop = {**shop_of(owner), "language": public_language(owner)}
    posts = bm.rows("Work Items", filters=[eq("owner_id", oid), eq("type", "Post"), {"column": "status", "op": "in",
                    "values": ["Awaiting approval", "Approved", "Published", "Verified live"]}], limit=5000)
    posts.sort(key=lambda w: str(w.get("created_at")))
    words = work.get("detail") or str(sent.get("body") or "")
    work.update(photo=photo_id, media=sent.get("media_url") or (item or {}).get("media_url") or "", words=words,
                kind="video" if sent.get("template") == "video" or (item or {}).get("type") == "Reel" else "photo", place_id=shop["place_id"], lang=owner.get("language") or "English")
    if work["kind"] == "photo" and not poster:
        look, refused = look_at(kwargs, job, work["media"], owner.get("category"))
        work.update({k: v for k, v in (("shows", look.get("shows")), ("signs", look.get("signs")), ("refused", refused)) if v})
    if work["kind"] == "video" and not work.get("change"):
        maker = video_maker_on()
        look, refused = look_at_video_ai(kwargs, job, work["media"], owner.get("category")) if maker else (None, "")
        if look is None:
            about, refused = look_at_video(kwargs, work["media"], maker)
            look = {"video": about}
        work.update({k: v for k, v in (("shows", look.get("shows")), ("signs", look.get("signs")), ("video", look.get("video")), ("refused", refused), ("video_maker", maker)) if v})
        print("Video", look.get("video"), refused, "maker on" if maker else "maker off")
    services = services_of(owner, shop["place_id"])
    if poster:
        if not services:
            set_job(job, job_status="Done", note="Not enough known services for an image")
            return {"ok": True}
        work["kind"] = "poster"
    made = sorted(bm.rows("Media Versions", filters=[eq("owner_id", oid), eq("stage", "Processed")], limit=5000), key=lambda v: str(v.get("created_at")))
    styles = [m.group(1) for m in (re.match(r"Style: (\w+)", str(v.get("what_changed"))) for v in made[-4:]) if m]
    # For a change, the agent sees the design it made before.
    n, wi = int(work.get("round") or 0), work.get("wi")
    ids = [j + t for j in ([f"POST-{wi}"] + [f"POST-{wi}-R{i}" for i in range(1, n)]) for t in ("", "-T2")] if work.get("change") else []
    before = [work_of(j).get("answer", {}).get("design") for j in sorted(bm.rows("Agent Jobs", filters=[{"column": "job_id", "op": "in", "values": ids}], limit=50), key=lambda j: str(j.get("asked_at")))] if ids else []
    work["ask"] = {"design_facts": {"services": services, "last_styles": styles, "previous_design": next((d for d in reversed(before) if d), None)}, "shop": {k: shop[k] for k in ("name", "category", "city", "tone", "never_say")}, "post_language": shop["language"],
                   "photo": {"kind": work["kind"], "shows": work.get("shows") or seen.get("what_it_shows") or ("no photo: write a general post about the shop's services; our own AI-made image goes with it" if poster else "not described; only the owner's words are known"), "signs": work.get("signs") or []},
                   "owner_language": owner.get("language") or shop["language"],
                   "owner_words": words, "idea": work.get("idea") or "", "likes": likes_of(oid),
                   "last_captions": [w.get("draft_text") for w in posts if w["work_item_id"] != work.get("wi")][-3:],
                   "previous": work.get("previous") or ((item or {}).get("draft_text") if work.get("change") else "") or "",
                   "change": work.get("change") or "", "problems": work.get("problems") or []}
    set_job(job, job_status="Thinking", work=json.dumps(work, ensure_ascii=False))
    print("Post", work.get("wi"), "try", work.get("attempt") or 1)
    return {"ok": True}
