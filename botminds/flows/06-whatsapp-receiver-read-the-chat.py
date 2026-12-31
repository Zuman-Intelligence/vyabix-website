import json
import time
from datetime import datetime, timedelta, timezone

IST = timezone(timedelta(hours=5, minutes=30))
POST_LIMIT = 25


def when(value):
    try:
        t = datetime.fromisoformat(str(value).replace("Z", "+00:00"))
        return t if t.tzinfo else t.replace(tzinfo=timezone.utc)
    except ValueError:
        return None


def inbox_row(kwargs):
    start = kwargs.get("prev_data") if isinstance(kwargs.get("prev_data"), dict) else {}
    doc = str(kwargs.get("document_id") or start.get("doc_id") or "none")
    return (bm.rows("WhatsApp Inbox", filters=[{"column": "_docId", "op": "eq", "value": doc}], limit=2) or [None])[0]


def this_job(kwargs):
    """The job of the WhatsApp record this run was started for."""
    row = inbox_row(kwargs)
    return first("Agent Jobs", job_id="MSG-" + str(row.get("wa_message_id"))[-80:]) if row else None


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


def shop_of(owner):
    s = first("Businesses", owner_id=owner["owner_id"]) or {}
    return {"name": s.get("name"), "category": owner.get("category"), "city": owner.get("city"),
            "language": s.get("post_language") or owner.get("language") or "English", "tone": s.get("tone"),
            "never_say": s.get("never_say"), "idea_time": s.get("idea_time") or "7:30 AM", "place_id": s.get("place_id")}


def likes_of(oid):
    rows = bm.rows("Style Preferences", filters=[eq("owner_id", oid), eq("active", "Yes")], limit=1000)
    rows.sort(key=lambda r: (float(r.get("times_seen") or 1), str(r.get("first_seen"))))
    return [r["preference"] for r in rows[-20:] if r.get("preference")]

START = {"start", "தொடங்கு", "தொடங்குங்கள்"}


def main(**kwargs):
    job = this_job(kwargs)
    if job is None or job.get("job") != "owner_message_live" or str(job.get("job_status") or "New") != "New":
        print("Nothing to do")
        return {"ok": True}
    oid, work, now = job.get("owner_id"), work_of(job), datetime.now(timezone.utc)
    owner = first("Owners", owner_id=oid)
    if owner is None or owner.get("state") == "Stopped":
        set_job(job, job_status="Done", note="Owner is stopped or not known")
        return {"ok": True}
    mine = "IN-" + base_id(job)[len("MSG-"):]
    row = inbox_row(kwargs)
    number, key = str(row.get("from_number")), (str(row.get("happened_at")), str(row.get("wa_message_id")))
    since = (now - timedelta(minutes=10)).isoformat(timespec="seconds")
    place = lambda r: (str(r.get("happened_at")), str(r.get("wa_message_id")))
    for _ in range(8):
        near = [r for r in bm.rows("WhatsApp Inbox", filters=[eq("from_number", number), eq("kind", "message"),
                {"column": "happened_at", "op": "gte", "value": since}], limit=500)]
        if not any(place(r) != key and not r.get("record_status") for r in near):
            break
        # Another message of this owner is still being saved: wait for it, so both are answered once.
        time.sleep(1)
    later = [r for r in near if place(r) > key and str(r.get("text") or "").lower().strip(" .!") not in START]
    # A newer message is already here. Its own run answers both, unless that run has started answering.
    # Messages answered by rule (a tap, a sticker) have no such job, so they never take this one over.
    for r in sorted(later, key=place, reverse=True):
        next_job = first("Agent Jobs", job_id="MSG-" + str(r["wa_message_id"])[-80:])
        if next_job is None and r.get("record_status"):
            continue
        if next_job is not None and str(next_job.get("job_status") or "New") != "New":
            break
        set_job(job, job_status="Done", note="Answered together with another message")
        return {"ok": True}
    waiting = newest("Messages", [eq("owner_id", oid), eq("direction", "In"), eq("status", "Received")], 72, "at")
    if mine not in [m["message_id"] for m in waiting]:
        set_job(job, job_status="Done", note="Answered together with another message")
        return {"ok": True}
    work["new"] = [m["message_id"] for m in waiting]
    # Saved on the job first, so a retry still knows which messages it has to answer.
    set_job(job, work=json.dumps(work))
    bm.update_rows("Messages", {m["_uid"]: {"status": "Read"} for m in waiting}, reason="Being answered", run_agents=False)

    # The chat: everything since yesterday, or the last 15 messages if that is more.
    rows = [m for m in newest("Messages", [eq("owner_id", oid)], 24 * 14, "at") if m.get("status") not in ("Failed", "Not needed")]
    yesterday = (now.astimezone(IST) - timedelta(days=1)).replace(hour=0, minute=0, second=0, microsecond=0)
    recent = [m for m in rows if (when(m.get("at")) or now) >= yesterday]
    rows = (recent if len(recent) > 15 else rows[-15:])[-40:]
    photos = [m["message_id"] for m in rows if m.get("media_url")]
    seen = {p["media_id"]: p for p in bm.rows("Media Items", filters=[{"column": "media_id", "op": "in", "values": photos}])} if photos else {}

    def line(m):
        out = {"id": m["message_id"], "from": "owner" if m.get("direction") == "In" else "us",
               "at": (when(m.get("at")) or now).astimezone(IST).strftime("%a %d %b %I:%M %p"), "text": str(m.get("body") or "")[:600]}
        kind = {"audio": "voice note", "sticker": "sticker"}.get(m.get("template")) if m.get("direction") == "In" else None
        if kind:
            out["sent_a"] = kind + " (we cannot use it yet)"
        elif m.get("media_url"):
            out["photo"] = (seen.get(m["message_id"]) or {}).get("what_it_shows") or ("a video" if m.get("template") == "video" else "a photo") + ", not described yet"
        if m.get("reply_to"):
            out["reply_to"] = m["reply_to"]
        return out

    drafts, reviews = [], []
    pending = bm.rows("Approvals", filters=[eq("owner_id", oid), eq("decision", "Pending")], limit=500)
    items = {w["work_item_id"]: w for w in bm.rows("Work Items", filters=[{"column": "work_item_id", "op": "in",
             "values": sorted({p["work_item_id"] for p in pending})}])} if pending else {}
    for w in items.values():
        if w.get("status") != "Awaiting approval":
            continue
        if w.get("type") == "Review reply":
            r = first("Reviews", review_id=w["work_item_id"][len("RV-"):]) or {}
            reviews.append({"id": w["work_item_id"], "stars": r.get("stars"), "text": str(r.get("text") or "")[:500], "draft": w.get("draft_text")})
        else:
            drafts.append({"id": w["work_item_id"], "caption": w.get("draft_text"), "round": int(w.get("revision_round") or 0)})
    today = now.astimezone(IST).date()
    ideas = [m for m in rows if m.get("template") == "daily_idea" and (when(m.get("at")) or now).astimezone(IST).date() == today]
    shop, month = shop_of(owner), now.astimezone(IST).strftime("%Y-%m")
    used = sum(1 for w in bm.rows("Work Items", filters=[eq("owner_id", oid), {"column": "type", "op": "in", "values": ["Post", "Reel"]},
               {"column": "status", "op": "in", "values": ["Approved", "Published", "Verified live"]}], limit=5000)
               if (when(w.get("created_at")) or now).astimezone(IST).strftime("%Y-%m") == month)
    checks = bm.rows("Presence Checks", filters={"place_id": shop["place_id"]}) if shop.get("place_id") else []
    last = max(checks, key=lambda c: float(c.get("version") or 0)) if checks else {}
    chat = [line(m) for m in rows]
    work["ask"] = {"now": now.astimezone(IST).strftime("%A %d %B %Y, %I:%M %p"), "shop": {k: v for k, v in shop.items() if k != "place_id"},
                   "owner_name": owner.get("name"), "likes": likes_of(oid), "summary": "",
                   "chat": [c for c in chat if c["id"] not in work["new"]], "new": [c for c in chat if c["id"] in work["new"]],
                   "open": {"idea": ideas[-1].get("body") if ideas else "", "drafts": drafts, "reviews": reviews},
                   "facts": {"posts_used_this_month": used, "posts_per_month": POST_LIMIT, "health_score": last.get("score"),
                             "google_access": "given" if owner.get("manager_confirmed_at") else "not given yet"}}
    set_job(job, job_status="Thinking", work=json.dumps(work, ensure_ascii=False))
    bm.update_rows("WhatsApp Inbox", {row["_uid"]: {"note": "Answering"}}, reason="Owner conversation", run_agents=False)
    print("New", len(work["new"]), "chat", len(chat), "drafts", len(drafts), "reviews", len(reviews))
    return {"ok": True}
