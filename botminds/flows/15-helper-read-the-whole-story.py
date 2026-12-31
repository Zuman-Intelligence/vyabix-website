import json
import re
from datetime import datetime, timedelta, timezone

IST = timezone(timedelta(hours=5, minutes=30))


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


def set_job(job, **change):
    bm.update_rows("Agent Jobs", {job["_uid"]: change}, reason="Vyabix flow", run_agents=False)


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

# Always for the team, whatever the agent thinks. The agent also reports these, in any language.
RULES = (("delete data or close the account", r"\b(delete|erase|remove)\b.{0,25}\b(data|account|details|information|me)\b|\b(close|cancel)\b.{0,15}\baccount\b|(தகவல்|கணக்).{0,25}(நீக்|அழி|மூட)|(நீக்|அழி|மூட).{0,25}(தகவல்|கணக்)"),
         ("money", r"\b(refund|money back|payment|invoice|charged|debited|autopay)\b|பணத்தைத் திரும்ப|பணம் திரும்ப"),
         ("legal", r"\b(lawyer|advocate|legal|court|police|sue|lawsuit|legal notice)\b|வழக்கறிஞர்|நீதிமன்ற|போலீஸ்|வழக்கு"))
PERSON = r"\b(person|human|someone|call me|phone me|speak|talk to|wants a call)\b|அழை|பேச வேண்டும்|பேசணும்"
AGAIN = ("make_post", "review_reply", "profile_review", "owner_message", "next_step")
MAX_TRIES = 2


def main(**kwargs):
    job = this_job(kwargs)
    if job is None or str(job.get("job_status") or "New") != "New":
        print("Nothing to do")
        return {"ok": True}
    work, now = work_of(job), datetime.now(timezone.utc)
    case, oid = first("Failures", failure_id=work.get("failure_id")), job.get("owner_id")
    stop = lambda why: (set_job(job, job_status="Done", note=why), print(why), {"ok": True})[2]
    if case is None or case.get("status") in ("Fixed", "Won't fix"):
        return stop("Already closed")
    if case.get("assigned_to") not in (None, "", "Helper agent"):
        return stop("The team has this one")
    owner = first("Owners", owner_id=oid) if oid else None
    asked = case.get("step") == "owner_asked_for_help"
    if owner and owner.get("state") == "Stopped":
        bm.update_rows("Failures", {case["_uid"]: {"status": "Won't fix", "fixed_by": "Helper agent", "fixed_at": now.isoformat(timespec="seconds"),
                                                   "fix": "The owner said STOP, so nothing more is sent"}}, reason="Helper agent", run_agents=False)
        return stop("Owner said STOP")
    since = (now - timedelta(hours=24)).isoformat(timespec="seconds")
    others = [f for f in bm.rows("Failures", filters=[eq("owner_id", oid), {"column": "opened_at", "op": "gte", "value": since}], limit=1000)
              if f["_uid"] != case["_uid"]] if oid else []
    # The same owner asking again within a day is the same story, so earlier tries count.
    before = [f for f in others if asked and f.get("step") == "owner_asked_for_help" and f.get("status") not in ("Fixed", "Won't fix")]
    n = max(int(work.get("try") or 1), 1 + sum(int(f.get("helper_tries") or 0) for f in before))
    chat = [m for m in newest("Messages", [eq("owner_id", oid)], 24 * 7, "at") if m.get("status") not in ("Failed", "Not needed")][-15:] if oid else []
    hour_ago = now - timedelta(hours=1)
    words = " \n".join([str(case.get("what_happened") or "")] + [str(m.get("body") or "") for m in chat if asked and m.get("direction") == "In"
                                                                  and (when(m.get("at")) or now) >= hour_ago][-3:])
    must = next((why for why, rule in RULES if asked and re.search(rule, words, re.I)), "")
    if (owner or {}).get("state") == "Access Lost":
        must = "lost Google access"
    elif not must and any(f.get("assigned_to") == "Team" for f in before):
        must = "the team already has this owner's request"
    elif not must and asked and n > 1 and re.search(PERSON, words, re.I):
        must = "asked for a person again"
    elif not must and n > MAX_TRIES:
        must = "not solved after two tries"
    elif not must and (first("Module Switches", switch="Helper agent") or {}).get("state") == "Off":
        must = "the helper agent is switched off"
    elif not must and owner is None:
        must = "no owner is linked to this problem"

    # What went wrong for this owner lately, and which of it may be started again.
    broken = []
    for f in ([case] if not asked else []) + [f for f in others if f.get("step") != "owner_asked_for_help" and f.get("status") not in ("Fixed", "Won't fix")]:
        j = first("Agent Jobs", job_id=str(f["failure_id"])[len("FAIL-"):]) or {}
        kind = "owner_message" if j.get("job") == "owner_message_live" else j.get("job") or f.get("step")
        broken.append({"id": f["failure_id"], "what": f.get("what_happened"), "job": kind, "can_start_again": bool(j) and kind in AGAIN and not (kind == "profile_review" and work_of(j).get("change"))})
    drafts = [{"id": w["work_item_id"], "what": w.get("type"), "text": str(w.get("draft_text") or "")[:300]}
              for w in bm.rows("Work Items", filters=[eq("owner_id", oid), eq("status", "Awaiting approval")], limit=1000)][-5:] if oid else []
    unsent = [m for m in chat if m.get("direction") == "Out" and m.get("status") == "Queued" and (when(m.get("at")) or now) < now - timedelta(minutes=5)]
    held = bm.rows("Agent Jobs", filters=[eq("owner_id", oid), eq("job", "publish"), eq("job_status", "Waiting for Google")], limit=1000) if oid else []
    shop = shop_of(owner) if owner else {}
    work.update(asked=asked, tries=n, must=must, stage=(owner or {}).get("stage"), before=[f["_uid"] for f in before], lang=shop.get("language") or "English")
    work["ask"] = {"now": now.astimezone(IST).strftime("%A %d %B %Y, %I:%M %p"), "who_reported": "the owner asked for help" if asked else "our own system",
                   "problem": case.get("what_happened"), "last_try": work.get("last") or "", "try": n,
                   "shop": {k: shop.get(k) for k in ("name", "category", "city", "language")}, "owner_name": (owner or {}).get("name"),
                   "status": {"google_access": "given" if (owner or {}).get("manager_confirmed_at") else "not given yet", "stage": (owner or {}).get("stage"),
                              "approved_but_not_live_yet": len(held), "messages_not_sent_yet": len(unsent)},
                   "broken": broken[:5], "drafts_waiting_for_owner": drafts,
                   "chat": [{"from": "us" if m.get("direction") != "In" else "owner tapped a button" if m.get("template") == "button" else "owner", "at": (when(m.get("at")) or now).astimezone(IST).strftime("%a %I:%M %p"),
                             "text": str(m.get("body") or "(photo or file)")[:400]} for m in chat]}
    bm.update_rows("Failures", {case["_uid"]: {"status": "Helping owner" if asked else "Fix decided", "assigned_to": "Helper agent"}}, reason="Helper agent", run_agents=False)
    set_job(job, job_status="Thinking", work=json.dumps(work, ensure_ascii=False))
    print("Case", case["failure_id"], "try", n, "must", must)
    return {"ok": True}
