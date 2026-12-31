import hashlib
import json
import re
from datetime import datetime, timedelta, timezone

IST = timezone(timedelta(hours=5, minutes=30))

POST_LIMIT = 25

def when(value):
    try:
        t = datetime.fromisoformat(str(value).replace("Z", "+00:00"))
        return t if t.tzinfo else t.replace(tzinfo=timezone.utc)
    except ValueError:
        return None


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


def first(table, **match):
    return (bm.rows(table, filters=match) or [None])[0]


def newest(table, filters, since, column, cap=1000):
    """Rows since a time. If a very busy owner has more than the cap, look at a shorter time instead of failing."""
    for hours in (since, since / 4, since / 24):
        cut = (datetime.now(timezone.utc) - timedelta(hours=hours)).isoformat(timespec="seconds")
        try:
            rows = bm.rows(table, filters=filters + [{"column": column, "op": "gte", "value": cut}], limit=cap)
            return sorted(rows, key=lambda r: (str(r.get(column)), str(r.get("message_id"))))
        except Exception as e:
            if "more than" not in str(e):
                raise
    raise RuntimeError("Too many rows in " + table)


def eq(column, value):
    return {"column": column, "op": "eq", "value": value}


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

BY = "Day planner"
IMPACT = "vyabix_silent_impact"


def idea_minutes(text):
    """'7:30 AM' or '07:30' as minutes after midnight; 7:30 in the morning when it cannot be read."""
    m = re.match(r"\s*(\d{1,2})[:.](\d{2})\s*([AaPp]?)", str(text or ""))
    if not m or int(m.group(1)) > 23 or int(m.group(2)) > 59:
        return 450
    h = int(m.group(1))
    if m.group(3):
        h = h % 12 + (12 if m.group(3).lower() == "p" else 0)
    return h * 60 + int(m.group(2))


def clean_google(now):
    """Empties Google's data that is past its date, for every shop, and at once for an owner who has stopped."""
    late = bm.rows("Profile Facts", filters=[{"column": "delete_by", "op": "lt", "value": now}], limit=5000)
    gone = [o["owner_id"] for o in bm.rows("Owners", filters={"state": "Stopped"}, limit=5000)]
    if gone:
        late += bm.rows("Profile Facts", filters=[{"column": "owner_id", "op": "in", "values": gone}, {"column": "source", "op": "in", "values": ["google", "google activity", "ai insights"]}], limit=5000)
    todo = {f["_uid"]: {"value": ""} for f in late if f.get("value")}
    if todo:
        bm.update_rows("Profile Facts", todo, reason="Google's data past its date, or the owner has left", run_agents=False)


def main(**kwargs):
    # Started by the clock's record. A test may name another time and a single owner in that record.
    test = work_of(this_job(kwargs) or {})
    now = when(test.get("test_now")) or datetime.now(timezone.utc)
    stamp, here = now.isoformat(timespec="seconds"), now.astimezone(IST)
    images = str(kwargs.get("MEDIA_ENHANCER") or "").strip().lower() in ("openai", "nano-banana")
    today, clock, day = here.date(), here.hour * 60 + here.minute, here.strftime("%Y%m%d")
    out = {"rows": [], "events": [], "jobs": [], "reads": []}
    if not test:
        clean_google(stamp)
    paused = {s["switch"] for s in bm.rows("Module Switches", filters={"state": "On"}) if str(s.get("switch")).startswith("Pause")}
    if "Pause nudges" in paused:
        print("Nudges are paused")
        return out
    approved = {t["template_name"] for t in bm.rows("Message Templates", filters={"active": "Yes"}) if t.get("meta_status") == "Approved"}
    owners = [o for o in bm.rows("Owners", filters={"state": "Active"}, limit=5000) if o.get("manager_confirmed_at")]
    if test.get("only_owner"):
        owners = [o for o in owners if o["owner_id"] == test["only_owner"]]
    if not owners:
        return out
    shops = {b["owner_id"]: b for b in bm.rows("Businesses", limit=5000) if b.get("owner_id")}
    # What this planner already did today, so a second run changes nothing.
    done = {j["job_id"].split("~")[0] for j in bm.rows("Agent Jobs", filters=[eq("job", "daily_idea"), {"column": "asked_at", "op": "gte",
            "value": (now - timedelta(hours=26)).isoformat(timespec="seconds")}], limit=5000)}
    pending = {}
    for a in bm.rows("Approvals", filters=[eq("decision", "Pending")], limit=5000):
        pending.setdefault(a["owner_id"], []).append(a)

    reading = str(kwargs.get("GOOGLE_READ") or "").strip().lower() == "on"
    # The profile check, once a day per shop. A row "Profile asks for <owner id>" decides for that shop; without one, "Profile asks" decides for all.
    switches = {r.get("switch"): r.get("state") for r in bm.rows("Module Switches", limit=200)}
    asks_on = lambda oid: switches.get("Profile asks for " + str(oid), switches.get("Profile asks")) == "On"
    def wrote_since(oid, t):
        """Has the owner written to us since this time? More than one message is fine: one is enough to know."""
        try:
            return bool(bm.rows("Messages", filters=[eq("owner_id", oid), eq("direction", "In"),
                                                     {"column": "at", "op": "gte", "value": t.isoformat(timespec="seconds")}], limit=1000))
        except Exception as e:
            if "more than" in str(e):
                return True
            raise

    profiled = {j["job_id"].split("~")[0] for j in bm.rows("Agent Jobs", filters=[eq("job", "profile_review"), {"column": "asked_at", "op": "gte",
                "value": (now - timedelta(hours=26)).isoformat(timespec="seconds")}], limit=5000)}
    reads = bm.rows("Google Reads", filters=[{"column": "asked_at", "op": "gte", "value": (now - timedelta(hours=50)).isoformat(timespec="seconds")}], limit=5000) if reading else []
    read = {r["job_id"] for r in reads}
    # The reader has its own table, so the catch-up does not see it. A read that is not finished after an hour is told to the team, once.
    for r in reads:
        late = when(r.get("asked_at"))
        if late and now - late > timedelta(hours=1) and (r.get("job_status") != "Done" or str(r.get("note")).startswith("Google could not be read")):
            fid = "FAIL-" + r["job_id"]
            if not bm.rows("Agent Jobs", filters={"job_id": fid}):
                out["jobs"].append(new_job(fid, "record_failure", r.get("owner_id"), BY, stamp, {"step": "read_google", "severity": "Minor", "what": "The daily read of Google did not work: " + str(r.get("note") or "it did not finish")[:200]}))

    agreed_to_wait = {}
    for w in bm.rows("Work Items", filters=[eq("type", "Review reply"), eq("old_value", "24h"), {"column": "status", "op": "in", "values": ["Awaiting approval", "Approved"]}], limit=5000):
        agreed_to_wait.setdefault(w["owner_id"], []).append(w)

    def after_a_day(oid):
        """Happy reviews whose reply the owner has not answered for 24 hours. Only when the message really reached them and said so."""
        if (first("Work Items", work_item_id="RV-MODE-" + oid) or {}).get("status") == "Skipped":
            return
        for w in agreed_to_wait.get(oid, []):
            wi = w["work_item_id"]
            if int(float(w.get("current_version") or 1)) != 1 or bm.rows("Agent Jobs", filters={"job_id": f"PUB-{wi}-v1"}):
                continue
            told = first("Messages", message_id=f"APR-{wi}-v1") or {}
            if told.get("status") not in ("Sent", "Delivered", "Read") or now - (when(told.get("at")) or now) < timedelta(hours=24):
                continue
            if w.get("status") == "Awaiting approval":
                bm.update_rows("Work Items", {w["_uid"]: {"status": "Approved", "approval_route": "Automatic (3-5 star)"}}, reason=BY, run_agents=False)
                open_ = {a["_uid"]: {"decision": "Auto", "decided_by": "No answer in 24 hours", "decided_at": stamp} for a in bm.rows("Approvals", filters=[eq("work_item_id", wi), eq("decision", "Pending")])}
                if open_:
                    bm.update_rows("Approvals", open_, reason=BY, run_agents=False)
            out["jobs"].append(new_job(f"PUB-{wi}-v1", "publish", oid, BY, stamp, {"work_item_id": wi}))

    def say(o, mid, body, kind, media="", blanks=None, step="", about=None):
        if bm.rows("Messages", filters={"message_id": mid[:200]}):
            return
        row = message(mid, o["owner_id"], body, kind, media, stamp)
        if blanks:
            row["blanks"] = json.dumps(blanks, ensure_ascii=False)
        out["rows"].append(row)
        out["jobs"].append(new_job("SEND-" + mid, "send_message", o["owner_id"], BY, stamp))
        out["events"].append(event("EVT-" + mid, o["owner_id"], step, step.replace("_", " ").capitalize(), BY, stamp, about or {}))

    for o in owners:
        oid, shop = o["owner_id"], shops.get(o["owner_id"]) or {}
        t = 1 if (shop.get("post_language") or o.get("language")) == "Tamil" else 0
        start = when(o["manager_confirmed_at"]).astimezone(IST).date()
        due = idea_minutes(shop.get("idea_time"))
        if 9 * 60 <= clock < 20 * 60 and "Pause publishing" not in paused:
            after_a_day(oid)
        # At 10 AM, 1:30 PM and 5 PM, because a new review can lead to a message to the owner. A new shop is read at once, but only in the daytime.
        part = "am" if 10 * 60 <= clock < 12 * 60 else "mid" if 13 * 60 + 30 <= clock < 15 * 60 + 30 else "pm" if 17 * 60 <= clock < 19 * 60 else "new" if start == today and 8 * 60 <= clock < 20 * 60 else ""
        if reading and part and f"GR-{oid}-{day}-{part}" not in read and not (part == "new" and any(r.startswith(f"GR-{oid}-{day}") for r in read)):
            # Reviews every time; everything once a week, in the morning of the shop's own weekday, and on a new shop's first read.
            whole = not any(r.startswith(f"GR-{oid}-") for r in read) or part == "am" and int(hashlib.sha1(oid.encode()).hexdigest(), 16) % 7 == today.weekday()
            out["reads"].append(new_job(f"GR-{oid}-{day}-{part}", "read_google", oid, BY, stamp, {"parts": "all" if whole else "reviews"}))
        # On the first day the idea comes as soon as the sign-up is finished, so the first post need not wait for tomorrow.
        new_today = start == today and o.get("stage") in ("Set-up Done", "Active") and 8 * 60 <= clock < 20 * 60
        if (new_today or start < today and due <= clock < due + 180) and f"IDEA-{oid}-{day}" not in done:
            out["jobs"].append(new_job(f"IDEA-{oid}-{day}", "daily_idea", oid, BY, stamp))
            continue
        # The profile idea comes after the day's post idea is done: the owner has written since it was sent, so WhatsApp lets us reply,
        # and nothing sent since then waits for their answer. One message at a time.
        if asks_on(oid) and 9 * 60 <= clock < 20 * 60 and f"PROF-{oid}-{day}" not in profiled:
            idea_sent = when((first("Daily Ideas", idea_id=f"{oid}-{day}") or {}).get("sent_at"))
            if idea_sent and not any((when(a.get("sent_at")) or now) >= idea_sent for a in pending.get(oid, [])) and wrote_since(oid, idea_sent):
                out["jobs"].append(new_job(f"PROF-{oid}-{day}", "profile_review", oid, BY, stamp))
                continue
        # Reminders go only in the daytime, one per owner in a run, and never to an owner who stopped them.
        if o.get("nudges_stopped") == "Yes" or not 9 * 60 <= clock < 20 * 60:
            continue
        chat = newest("Messages", [eq("owner_id", oid)], 24 * 30, "at")
        heard = [when(m.get("at")) for m in chat if m.get("direction") == "In" and when(m.get("at"))]
        if any(now - x < timedelta(hours=1) for x in heard) or any(m.get("direction") == "Out" and now - (when(m.get("at")) or now) < timedelta(hours=2) for m in chat):
            continue
        open_drafts = sorted((a for a in pending.get(oid, []) if when(a.get("sent_at"))), key=lambda a: str(a["sent_at"]), reverse=True)
        # No answer to today's idea for 2 hours: make a service image for approval. One a day, and it stops when 3 in a row got no answer.
        # It is made even while publishing is paused: the owner still approves it, and the post waits until publishing reopens (Karthik, 31 Dec).
        made = [w for w in (bm.rows("Work Items", filters=[eq("owner_id", oid), eq("type", "Post"), {"column": "created_at", "op": "gte",
                "value": (now - timedelta(days=35)).isoformat(timespec="seconds")}], limit=5000) if images else [])]
        auto = [w for w in made if str(w.get("work_item_id")).startswith("WI-AUTO-")]
        since = max(heard) if heard else None
        unanswered = {re.sub(r"(-F)+$", "", str(w["work_item_id"])) for w in auto if since is None or when(w.get("created_at")) > since}
        good = sum(1 for w in made if w.get("status") in ("Approved", "Published", "Verified live") and when(w.get("created_at")).astimezone(IST).strftime("%Y-%m") == here.strftime("%Y-%m"))
        idea = first("Daily Ideas", idea_id=f"{oid}-{day}")
        asked = when(idea.get("sent_at")) if idea and idea.get("status") == "Sent" else None
        wid = f"WI-AUTO-{oid}-{day}"
        fresh_draft = any(now - when(a["sent_at"]) < timedelta(hours=24) for a in open_drafts)
        # The 2 hours have passed without an answer, but a rule keeps the backup picture back: say which one, once a day, in Events (Karthik, 31 Dec).
        if asked and now - asked >= timedelta(hours=2) and not any(x > asked for x in heard) and not first("Agent Jobs", job_id="POST-" + wid):
            why = ("pictures are switched off (MEDIA_ENHANCER)" if not images else "the owner joined today" if start >= today
                   else "a draft sent in the last 24 hours still waits for an answer" if fresh_draft
                   else "3 backup pictures in a row got no answer" if len(unanswered) >= 3
                   else "this month's post limit is reached" if good >= POST_LIMIT else "")
            eid = f"EVT-NOBACKUP-{oid}-{day}"
            if why and not first("Events", event_id=eid):
                out["events"].append(event(eid, oid, "no_reply_image", "Backup picture not made", BY, stamp,
                                           {"why": why, "idea_sent": str(idea.get("sent_at"))}, result="skipped", code="held_back"))
        if (images and start < today and asked and now - asked >= timedelta(hours=2) and not any(x > asked for x in heard) and not fresh_draft
                and len(unanswered) < 3 and good < POST_LIMIT and not first("Agent Jobs", job_id="POST-" + wid)):
            out["jobs"].append(new_job("POST-" + wid, "make_post", oid, BY, stamp, {"wi": wid, "idea": idea.get("idea")}))
            out["events"].append(event("EVT-POST-" + wid, oid, "no_reply_image", "No answer to the idea, making an image", BY, stamp, {"idea": idea.get("idea")}))
            continue
        recent_auto = any(now - when(w.get("created_at")) < timedelta(days=3) for w in auto)
        spoken = False
        for a in open_drafts:
            age = now - when(a["sent_at"])
            stage = "imp" if timedelta(hours=48) <= age < timedelta(hours=96) else "rem" if timedelta(hours=4) <= age < timedelta(hours=24) else ""
            if not stage:
                continue
            item = first("Work Items", work_item_id=a["work_item_id"]) or {}
            version = int(item.get("current_version") or 1)
            mid = f"APR-{a['work_item_id']}-v{version}-{stage}"
            if item.get("status") != "Awaiting approval" or bm.rows("Messages", filters={"message_id": mid}):
                continue
            top = {"rem": ("This one is still waiting for your yes.", "இது உங்கள் ஒப்புதலுக்காகக் காத்திருக்கிறது."),
                   "imp": ("This has waited 2 days. Until you approve it, customers will not see it on your Google page.",
                           "இது 2 நாட்களாகக் காத்திருக்கிறது. நீங்கள் ஒப்புதல் தரும் வரை வாடிக்கையாளர்கள் இதை Google-இல் பார்க்க மாட்டார்கள்.")}[stage][t]
            say(o, mid, top + "\n\n" + str(item.get("draft_text") or ""), "approval_request", item.get("media_url") or "",
                step="draft_reminder" if stage == "rem" else "draft_impact", about={"work_item_id": a["work_item_id"]})
            spoken = True
            break
        if spoken or not 17 * 60 <= clock:
            continue
        last = max(heard).astimezone(IST).date() if heard else start
        quiet = (today - max(last, start)).days
        name, place = str(o.get("name") or "").strip(), shop.get("name")
        if quiet == 2:
            eid = f"EVT-QUIET-{oid}-{day}"
            if not first("Events", event_id=eid):
                out["events"].append(event(eid, oid, "owner_quiet", "Owner quiet for 2 days", BY, stamp, {"days": 2}))
        elif quiet and quiet % 7 == 0 and "vyabix_trial_continue" in approved and quiet <= 28:
            say(o, f"WHY-{oid}-{day}", (f"Hi {name}, we have not heard from you for {quiet} days. Is something not working for you? Do you want to continue with Vyabix?",
                f"வணக்கம் {name}, {quiet} நாட்களாக உங்களிடமிருந்து பதில் இல்லை. ஏதாவது சிரமமா? Vyabix-ஐத் தொடர விரும்புகிறீர்களா?")[t], "ask_why",
                blanks={"template": "vyabix_trial_continue", "values": [name, place, str(quiet)]}, step="asked_why_quiet", about={"days": quiet})
        elif quiet and quiet % 3 == 0 and not recent_auto and IMPACT in approved and quiet <= 28:
            say(o, f"IMPACT-{oid}-{day}", (f"Hi {name}, {place} has had no new photo from you for {quiet} days, so no new post was prepared. One photo is enough to start again.",
                f"வணக்கம் {name}, {quiet} நாட்களாகப் புதிய படம் வரவில்லை, அதனால் புதிய பதிவு தயாராகவில்லை. மீண்டும் தொடங்க ஒரு படம் போதும்.")[t], "silent_impact",
                blanks={"template": IMPACT, "values": [name, place, str(quiet)]}, step="silent_impact", about={"days": quiet})
    print("Owners", len(owners), "ideas", sum(j["job"] == "daily_idea" for j in out["jobs"]), "messages", len(out["rows"]))
    return out
