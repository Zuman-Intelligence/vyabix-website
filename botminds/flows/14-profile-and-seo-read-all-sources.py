import json
import re
from datetime import datetime, timedelta, timezone

IST = timezone(timedelta(hours=5, minutes=30))


flat = lambda t: " ".join(re.sub(r"[^\w%\u20b9]+", " ", str(t or "").lower()).split())
words_of = lambda t: {w for w in flat(t).split() if len(w) > 3 or w.isdigit()}


def is_weak(old, city, category):
    """Same rule as in Check facts: a weak description may be rewritten freely."""
    text, words = flat(old), flat(old).split()
    if not old.strip():
        return "it is empty"
    if len(old.strip()) < 250:
        return "it is short"
    if flat(city) and flat(city) not in text:
        return "it does not name the town"
    if category and not words_of(category) & set(words):
        return "it does not say what the shop does"
    marks, ends = len(re.findall(r"[,|/]", old)), len(re.findall(r"[.!?](?:\s|$)", old))
    if marks >= 8 and marks > 3 * max(ends, 1):
        return "it is a list of keywords"
    common = [w for w in set(words) if len(w) > 3 and words.count(w) >= 5]
    if common:
        return f"it repeats \"{common[0]}\""
    return ""


STRONG = 80  # health score, in 100 of the points that can be measured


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


def likes_of(oid):
    rows = bm.rows("Style Preferences", filters=[eq("owner_id", oid), eq("active", "Yes")], limit=1000)
    rows.sort(key=lambda r: (float(r.get("times_seen") or 1), str(r.get("first_seen"))))
    return [r["preference"] for r in rows[-20:] if r.get("preference")]


# What a program can see for itself on the profile, without AI. Each finding says what to fix and who can fix it.
# Never a number or a word that is not in the facts, and never a promise about results.
# Looked for in this order, so the clearest promise is the one quoted.
# Only real promotions, the same rules as the website's score (rules 1.3, after Siva's review): "We offer interior design"
# or "We guarantee neat work" are plain lines and pass.
PROMISE = (r"money[\s-]*back", r"\d+\s*%\s*(?:off|discount)", r"\bdiscount(?:s|ed)?\b", r"\bfree\s+trial\b", r"\bfree\s+\w+\s+offer\b",
           r"\b(?:special|limited|festive|festival|launch|introductory|new\s+year|diwali|pongal|combo|seasonal)\s+offers?\b",
           r"\boffers?\s+(?:valid|ends?|price|till|until|for\s+a\s+limited)\b")
# A direct call to action, which Google does not allow in the listing.
ACTION = r"\b(?:call|whatsapp|message|contact|book|order|visit|enquire|dm)\s+(?:us\s+)?(?:now|today|immediately)\b"
SAY = {
    "website": ("Your website link on Google does not open properly, so customers who tap it may leave. Please check it, or tell us the right address.",
                "Google-இல் உள்ள உங்கள் இணையதள இணைப்பு சரியாகத் திறக்கவில்லை. அதைச் சரிபார்க்கவும், அல்லது சரியான முகவரியைச் சொல்லவும்."),
    "name": ("Your Google name has extra words after the business name: \"{extra}\". Google allows only the real name. What is the exact name of your business?",
             "Google-இல் உங்கள் பெயருக்குப் பின் கூடுதல் வார்த்தைகள் உள்ளன: \"{extra}\". Google உண்மையான பெயரை மட்டுமே அனுமதிக்கிறது. உங்கள் தொழிலின் சரியான பெயர் என்ன?"),
    "promise": ("Your description has {what}. Google wants offers in posts and no calls to action in the description, so we will suggest moving them to the right places on your listing, without losing any detail.",
                "உங்கள் விவரத்தில் {what} உள்ளது. சலுகைகள் பதிவுகளில் இருக்க வேண்டும், விவரத்தில் \"இப்போதே அழைக்கவும்\" போன்ற அழைப்புகள் கூடாது என்று Google கேட்கிறது. எந்த விவரத்தையும் இழக்காமல், அவற்றை உங்கள் பக்கத்தின் சரியான இடங்களுக்கு மாற்றப் பரிந்துரைப்போம்."),
    "reviews": ("{n} of your latest reviews {have} no reply yet. A short thank-you shows new customers that you care.",
                "உங்கள் சமீபத்திய மதிப்புரைகளில் {n} இன்னும் பதில் இல்லாமல் உள்ளது. ஒரு சிறிய நன்றி, புதிய வாடிக்கையாளர்களுக்கு உங்கள் அக்கறையைக் காட்டும்."),
    "missing": ("Your listing has no {what} yet. Customers look for this before they call.",
                "உங்கள் பக்கத்தில் இன்னும் {what} இல்லை. அழைப்பதற்கு முன் வாடிக்கையாளர்கள் இதைப் பார்க்கிறார்கள்."),
    "posts": ("Your last Google post was on {date}. Regular posts show customers that you are open and active.",
              "உங்கள் கடைசி Google பதிவு {date} அன்று. தொடர்ந்து பதிவிடுவது நீங்கள் செயலில் இருப்பதைக் காட்டும்."),
    "category": ("Your listing has only one category. One more that matches your main work can help the right customers find you.",
                 "உங்கள் பக்கத்தில் ஒரே ஒரு வகை மட்டுமே உள்ளது. உங்கள் முக்கிய வேலைக்குப் பொருந்தும் இன்னொரு வகை சரியான வாடிக்கையாளர்கள் உங்களைக் கண்டறிய உதவும்."),
    "photos": ("Your newest photo on Google is from {date}. New photos show customers what you do today.",
               "Google-இல் உங்கள் புதிய புகைப்படம் {date} அன்றையது. புதிய புகைப்படங்கள் இன்றைய உங்கள் வேலையைக் காட்டும்."),
}
MISSING = {"hours": ("opening hours", "திறந்திருக்கும் நேரம்"), "phone": ("phone number", "தொலைபேசி எண்"),
           "services": ("list of services", "சேவைகள் பட்டியல்"), "description": ("description", "விவரம்")}
GOOD = {"stars": ("{avg} stars from {total} reviews", "{total} மதிப்புரைகளில் {avg} நட்சத்திரங்கள்"),
        "verified": ("your listing is verified", "உங்கள் பக்கம் சரிபார்க்கப்பட்டது"),
        "hours": ("your opening hours are there", "திறந்திருக்கும் நேரம் உள்ளது"),
        "photos": ("{total} photos", "{total} புகைப்படங்கள்")}
TOP = ("Here is a quick check of {shop}'s Google listing.", "{shop}-இன் Google பக்கத்தின் ஒரு சிறிய சோதனை.")
WELL = ("Going well: {good}.", "நன்றாக உள்ளவை: {good}.")
FIX = ("Worth fixing:", "சரிசெய்ய வேண்டியவை:")
END = ("We will send one change at a time for your approval. Nothing changes on Google until you say yes.",
       "ஒவ்வொரு மாற்றத்தையும் தனியாக உங்கள் ஒப்புதலுக்கு அனுப்புவோம். நீங்கள் சரி என்று சொல்லும் வரை Google-இல் எதுவும் மாறாது.")


def as_json(text, default):
    try:
        return json.loads(text) if text else default
    except ValueError:
        return default


def findings_of(oid, google, activity, check, now, city=""):
    """(findings, what is going well). A finding: key, rank (1 = loses customers), who can fix it, and the facts for the owner's words."""
    found, good = [], []
    add = lambda key, rank, who, **facts: found.append({"key": key, "rank": rank, "who": who, **facts})
    site = as_json(check.get("check"), {})
    state = str(site.get("state") or "")
    if state in ("no_answer", "not_found", "not_secure", "parked", "moved_away") or state.startswith("code_"):
        add("website", 1, "owner", state=state)
    name = str(google.get("name") or "")
    cut = re.split(r"\s*[|｜]\s*|\s+[-–—]\s+", name, maxsplit=1)
    # A "|" is never part of a real name; after a dash, the shop's own town or area is fine ("Sri Murugan Stores - Tiruppur").
    place = set(re.findall(r"\w+", (str(google.get("address") or "") + " " + str(city or "")).lower()))
    town_only = not re.search(r"[|｜]", name) and len(cut) == 2 and set(re.findall(r"\w+", cut[1].lower())) <= place
    if len(cut) == 2 and len(cut[1].split()) >= 1 and cut[0].strip() and not town_only:
        add("name", 2, "owner", extra=cut[1].strip()[:60])
    text = str(google.get("description") or "")
    word = next((m for m in (re.search(p, text, re.I) for p in PROMISE) if m), None)
    act = re.search(ACTION, text, re.I)
    if word or act:
        add("promise", 3, "vyabix", offer=word.group(0)[:40] if word else "", action=act.group(0)[:40] if act else "")
    reviews = as_json(activity.get("reviews"), {}) if isinstance(as_json(activity.get("reviews"), {}), dict) else {}
    open_ = [r for r in reviews.get("latest") or [] if isinstance(r, dict) and r.get("id") and r.get("replied") is False]
    if open_:
        add("reviews", 4, "owner", n=len(open_))
    gone = [f for f in MISSING if not str(google.get(f) or "").strip()]
    if gone:
        add("missing", 5, "vyabix", fields=gone)
    posts = [when(p.get("at")) for p in as_json(activity.get("posts"), []) if isinstance(p, dict) and when(p.get("at"))]
    posts += [when(c.get("published_at")) for c in bm.rows("Published Changes", filters=[eq("owner_id", oid)], limit=1000) if when(c.get("published_at"))]
    if not posts or now - max(posts) > timedelta(days=14):
        add("posts", 6, "vyabix", date=f"{max(posts).astimezone(IST):%d %B %Y}" if posts else "")
    if str(google.get("main category") or "").strip() and not str(google.get("additional categories") or "").strip():
        add("category", 7, "vyabix")
    photos = as_json(activity.get("photos"), {})
    photos = photos if isinstance(photos, dict) else {}
    newest = when(photos.get("newest"))
    if newest and now - newest > timedelta(days=60):
        add("photos", 8, "vyabix", date=f"{newest.astimezone(IST):%d %B %Y}")
    try:
        avg, total = float(reviews.get("average")), int(reviews.get("total"))
        if avg >= 4.5 and total >= 5:
            good.append(("stars", {"avg": f"{avg:.1f}".rstrip("0").rstrip("."), "total": total}))
    except (TypeError, ValueError):
        pass
    if google.get("verified") == "Yes":
        good.append(("verified", {}))
    if str(google.get("hours") or "").strip():
        good.append(("hours", {}))
    if int(photos.get("total") or 0) >= 10:
        good.append(("photos", {"total": int(photos["total"])}))
    return sorted(found, key=lambda f: f["rank"]), good


def finding_text(f, t):
    if f["key"] == "missing":
        what = (" and " if not t else ", ").join(MISSING[x][t] for x in f["fields"])
        return SAY["missing"][t].format(what=what)
    if f["key"] == "reviews":
        n = f["n"]
        return SAY["reviews"][t].format(n=n, have="have" if n > 1 else "has")
    if f["key"] == "promise":
        parts = ([("an offer (\"%s\")", "ஒரு சலுகை (\"%s\")")[t] % f["offer"]] if f["offer"] else []) + \
                ([("a call to action (\"%s\")", "ஒரு அழைப்பு (\"%s\")")[t] % f["action"]] if f["action"] else [])
        return SAY["promise"][t].format(what=(" and " if not t else ", ").join(parts))
    if f["key"] == "posts" and not f.get("date"):
        return ("There are no Google posts on your listing yet. Regular posts show customers that you are open and active.",
                "உங்கள் பக்கத்தில் இன்னும் Google பதிவுகள் இல்லை. தொடர்ந்து பதிவிடுவது நீங்கள் செயலில் இருப்பதைக் காட்டும்.")[t]
    return SAY[f["key"]][t].format(**{k: v for k, v in f.items() if k not in ("key", "rank", "who")})


# The owner's own Google numbers and the health score: facts that show why a fix matters, never a promise.
SEEN = ("Last 30 days on Google: {views} people saw your listing, {calls} called, {directions} asked for directions and {clicks} opened your website.",
        "கடந்த 30 நாட்களில் Google-இல்: {views} பேர் உங்கள் பக்கத்தைப் பார்த்தனர், {calls} பேர் அழைத்தனர், {directions} பேர் வழி கேட்டனர், {clicks} பேர் இணையதளத்தைத் திறந்தனர்.")
SEARCHED = ("{people} people searched \"{words}\".", "{people} பேர் \"{words}\" என்று தேடினர்.")
SCORE = ("Your Vyabix score: {score} out of {out_of}. Each fix below shows the points it adds.",
         "உங்கள் Vyabix பக்க மதிப்பெண்: {out_of}-இல் {score}. ஒவ்வொரு திருத்தமும் சேர்க்கும் புள்ளிகள் கீழே உள்ளன.")
# Which fix of the health score each finding is. A finding with no points is a Google rule, shown without points.
GAIN_OF = {"website": "website", "name": "name", "promise": "description", "reviews": "review_replies", "posts": "post", "category": "category", "photos": "photo"}


def health_of(activity):
    """The website's Presence Health Score from the last full Google read, or None."""
    h = as_json(activity.get("health score"), None)
    return h if isinstance(h, dict) and isinstance(h.get("score"), (int, float)) and h.get("out_of") else None


def numbers_of(activity, t):
    seen = as_json(activity.get("last 30 days"), None)
    out = []
    if isinstance(seen, dict) and seen.get("views") is not None:
        n = lambda k: int(seen.get(k) or 0)
        out.append(SEEN[t].format(views=n("views"), calls=n("calls"), directions=n("directions"), clicks=n("websiteClicks")))
    top = sorted([s for s in as_json(activity.get("searches"), []) if isinstance(s, dict) and s.get("words") and s.get("people")], key=lambda s: -int(s["people"]))[:1]
    if top:
        people = f"{'up to ' if top[0].get('under') and not t else ''}{int(top[0]['people'])}"
        out.append(SEARCHED[t].format(people=people, words=str(top[0]["words"])[:60]))
    return out


def summary_of(shop, found, good, t, health=None, activity=None):
    """The owner's short list of where and what to fix: at most 3, the ones that lose customers first, with their own numbers and the score."""
    if not found:
        return ""
    gains = {g.get("fix"): float(g.get("points") or 0) for g in (health or {}).get("gains") or [] if isinstance(g, dict)}
    plus = lambda f: f" (+{round(gains[GAIN_OF[f['key']]])})" if f["key"] in GAIN_OF and round(gains.get(GAIN_OF[f["key"]], 0)) >= 1 else ""
    lines = [TOP[t].format(shop=shop.get("name") or "your shop"), ""]
    seen = numbers_of(activity or {}, t)
    if seen:
        lines += [" ".join(seen), ""]
    if health:
        lines += [SCORE[t].format(score=int(round(health["score"])), out_of=int(health["out_of"])), ""]
    if good:
        lines += [WELL[t].format(good="; ".join(GOOD[k][t].format(**v) for k, v in good[:3])), ""]
    lines += [FIX[t]] + [f"{i}. {finding_text(f, t)}{plus(f)}" for i, f in enumerate(found[:3], 1)] + ["", END[t]]
    return "\n".join(lines)


def main(**kwargs):
    job = this_job(kwargs)
    if job is None or str(job.get("job_status") or "New") != "New":
        print("Nothing to do")
        return {"ok": True}
    oid, work, now = job.get("owner_id"), work_of(job), datetime.now(timezone.utc)
    owner, stop = first("Owners", owner_id=oid), lambda why: (set_job(job, job_status="Done", note=why), print(why), {"ok": True})[2]
    if owner is None or owner.get("state") != "Active":
        return stop("Owner is not active")
    if not owner.get("manager_confirmed_at"):
        return stop("Google access not given yet")
    day = lambda v: (when(v) or now).astimezone(IST).date()
    today, change, retry = now.astimezone(IST).date(), work.get("change"), int(work.get("attempt") or 1) > 1
    items = bm.rows("Work Items", filters=[eq("owner_id", oid), eq("type", "Profile fix")], limit=5000)
    items.sort(key=lambda w: str(w.get("created_at")))
    work["wi"] = work.get("wi") or f"PF-{oid}-{today:%Y%m%d}"
    item = next((w for w in items if w["work_item_id"] == work["wi"]), None)
    if item and item.get("status") != "Awaiting approval":
        return stop("Already settled")
    recent = newest("Messages", [eq("owner_id", oid)], 24 * 30, "at")
    if not change and not retry:
        # One suggestion at a time, one a day.
        if any(w.get("status") == "Awaiting approval" for w in items):
            return stop("A suggestion is still waiting for the owner")
        if any(day(w.get("created_at")) == today for w in items) or any(str(m["message_id"]).startswith("ASK-PROF") and day(m.get("at")) == today for m in recent):
            return stop("Already suggested one today")
    facts = {"google": {}, "website": {}, "owner": {}, "similar": {}, "google activity": {}, "website check": {}}
    for f in bm.rows("Profile Facts", filters=[eq("owner_id", oid)], limit=1000):
        # Google's own data may be kept for 30 days at most, so older values are never used.
        if f.get("source") in facts and not (when(f.get("delete_by")) and when(f.get("delete_by")) < now):
            facts[f["source"]][str(f.get("field"))] = str(f.get("value") or "")[:3000 if f.get("source") != "google activity" else 12000]
    activity, site_check = facts.pop("google activity"), facts.pop("website check")
    if not facts["google"]:
        return stop("The Google profile has not been read yet")
    # A row "Profile asks for <owner id>" decides for that shop; without one, the row "Profile asks" decides for all.
    switch = first("Module Switches", switch="Profile asks for " + str(oid)) or first("Module Switches", switch="Profile asks") or {}
    hold = switch.get("state") != "On"
    health = health_of(activity)
    found, good = findings_of(oid, facts["google"], activity, site_check, now, owner.get("city"))
    said = [str(m.get("body")) for m in recent if m.get("direction") == "In" and m.get("template") == "text" and len(str(m.get("body") or "")) > 8][-15:]
    facts["owner"]["told us"] = "\n".join(likes_of(oid) + said)
    shop = shop_of(owner)
    t = 1 if shop["language"] == "Tamil" else 0
    # The short list of what to fix goes once a month, before the first change of that month.
    summed = any(str(m["message_id"]).startswith("PSUM-") and now - (when(m.get("at")) or now) < timedelta(days=30) for m in recent)
    work["summary"] = "" if summed or change else summary_of(shop, found, good, t, health, activity)
    # The short list goes on its own: the first change follows once the owner has answered it.
    work["summary_only"] = bool(work["summary"]) and not retry
    work["hold"] = hold
    checks = bm.rows("Presence Checks", filters={"place_id": shop["place_id"]}) if shop.get("place_id") else []
    last = max(checks, key=lambda c: float(c.get("version") or 0)) if checks else {}
    # One suggestion a day while the profile is not strong yet, then one a week to keep it up.
    week = now - timedelta(days=7)
    made = [w for w in items if (when(w.get("created_at")) or now) >= week and w.get("status") != "Draft"]
    # Strong means 80 in 100 of the points that can be measured: the website's score first, the last saved check if there is none.
    try:
        strong = health["score"] / health["out_of"] * 100 >= STRONG if health else float(last.get("score")) >= STRONG
    except (TypeError, ValueError, ZeroDivisionError):
        strong = False
    if not change and not retry and strong:
        asked = [m for m in recent if str(m["message_id"]).startswith("ASK-PROF") and (when(m.get("at")) or now) >= week]
        if made or asked:
            return stop("The profile is strong: one suggestion a week")
    # Google may review a listing again after many changes, so a category changes at most once a week.
    moved = [w for w in made if str(w.get("profile_field")) in ("main category", "additional categories")]
    plan = bm.rows("Search Plan", filters=[eq("owner_id", oid)], limit=1000)
    past = lambda *s: [{"field": w.get("profile_field"), "new": str(w.get("new_value") or "")[:200], "on": str(day(w.get("created_at")))} for w in items if w.get("status") in s][-30:]
    old = {"field": item.get("profile_field"), "new": item.get("new_value")} if item and change else work.get("previous") or {}
    work["ask"] = {"today": f"{today:%d %B %Y}", "shop": {k: shop[k] for k in ("name", "category", "city", "language", "never_say")},
                   "google_profile_now": facts["google"], "website_says": facts["website"], "owner_said": facts["owner"], "similar_shops": facts["similar"],
                   "health_check": {"gaps": "\n".join(health.get("gaps") or []), "score": health.get("score"), "out_of": health.get("out_of"), "gains": health.get("gains") or []} if health else {"gaps": last.get("gaps") or "", "score": last.get("score")},
                   "search_plan": [{k: p.get(k) for k in ("search", "service", "area", "priority")} for p in plan][:15],
                   "approved_before": past("Approved", "Published", "Verified live"), "skipped_before": past("Skipped"),
                   "asked_before": [str(m.get("body"))[:200] for m in recent if str(m["message_id"]).startswith("ASK-PROF")][-5:],
                   "previous": old, "change": change or "", "problems": work.get("problems") or [],
                   "findings": [{"what": finding_text(f, 0), "who": f["who"]} for f in found],
                   "searches_people_used": as_json(activity.get("searches"), [])[:15]}
    weak = is_weak(str(facts["google"].get("description") or ""), shop.get("city"), facts["google"].get("main category"))
    work["ask"]["description_is"] = "weak: " + weak if weak else "strong"
    if moved:
        work["ask"]["category_rest"] = f"A category was changed on {day(moved[-1].get('created_at')):%d %B}. Do not suggest a category change for 7 days after that."
    work.update(lang=shop["language"], place_id=shop["place_id"])
    set_job(job, job_status="Thinking", work=json.dumps(work, ensure_ascii=False))
    print("Profile", work["wi"], "facts", {k: len(v) for k, v in facts.items()})
    return {"ok": True}
