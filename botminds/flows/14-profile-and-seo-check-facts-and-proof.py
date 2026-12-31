import fnmatch
import json
import re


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

# How each part of the profile may be changed. Name and address are left out on purpose: the agent can only ask about them.
FIELDS = {"description": "replace", "services": "add", "additional categories": "add", "main category": "replace", "hours": "replace",
          "phone": "replace", "website": "replace", "attributes": "add", "service area": "add"}
flat = lambda t: " ".join(re.sub(r"[^\w%₹]+", " ", str(t or "").lower()).split())


def group_of(category, rules):
    """Which of our kinds of business a Google category falls in: the special words first, then the usual words, then the wide ones."""
    text = " ".join(str(category or "").lower().split())
    if not text:
        return None
    for column in ("first_words", "words", "wide_words"):
        for r in rules:
            if any(fnmatch.fnmatchcase(text, w.strip()) for w in str(r.get(column) or "").lower().split("|") if w.strip()):
                return r
    return None


def check_category(field, new, now, proof, rules):
    """Rules for categories that a program can check. Google's exact list is checked by the team when they update Google."""
    bad = []
    grp = group_of(new, rules)
    if grp and grp.get("status") == "On hold":
        bad.append("This category belongs to a kind of business Vyabix does not serve yet")
    owner_proof = any(str(p.get("source")) == "owner" for p in proof)
    if field == "additional categories":
        if len([x for x in re.split(r"[;\n]", now) if x.strip()]) >= 9:
            bad.append("Google allows at most 9 additional categories")
    if field == "main category":
        if len({str(p.get("source")) for p in proof}) < 2 and not owner_proof:
            bad.append("A new main category needs proof from two sources, or the owner's own words")
        here = group_of(now, rules)
        if here and grp and here.get("group") != grp.get("group") and not owner_proof:
            bad.append("This would make the shop another kind of business. Ask the owner first")
    return bad


# Where a part of the old description may go instead, and why a part may be left out at all.
HOMES = ("offer post", "services", "products", "dropped")
DROP_RULES = ("call to action", "link", "email", "phone number", "repeated")
words_of = lambda t: {w for w in flat(t).split() if len(w) > 3 or w.isdigit()}


# Only real promotions, the same rules as the website's score (rules 1.3, after Siva's review).
OFFERS = (r"money[\s-]*back", r"\d+\s*%\s*(?:off|discount)", r"\bdiscount(?:s|ed)?\b", r"\bfree\s+trial\b", r"\bfree\s+\w+\s+offer\b",
          r"\b(?:special|limited|festive|festival|launch|introductory|new\s+year|diwali|pongal|combo|seasonal)\s+offers?\b",
          r"\boffers?\s+(?:valid|ends?|price|till|until|for\s+a\s+limited)\b")


def is_weak(old, city, category):
    """A weak description may be rewritten freely: short, missing what the shop does or the town, a keyword list, or one word again and again."""
    text, words = flat(old), flat(old).split()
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


def check_moves(old, moves):
    bad, moved = [], []
    for m in moves:
        piece, to, text, rule = str(m.get("piece") or ""), str(m.get("to") or "").lower().strip(), str(m.get("text") or ""), str(m.get("rule") or "").lower()
        if to not in HOMES:
            bad.append(f"A moved part must go to one of: {', '.join(HOMES)}")
        elif flat(piece) and flat(piece) not in flat(old):
            bad.append(f"These words are not in the old description: {piece[:80]}")
        elif to == "dropped" and not any(r in rule for r in DROP_RULES):
            bad.append(f"A part may be left out only for one of these Google rules: {', '.join(DROP_RULES)}. Move it instead: {piece[:80]}")
        elif to != "dropped" and not text.strip():
            bad.append(f"Say what goes into {to} for: {piece[:80]}")
        elif to == "services" and (len(text) > 120 or re.search(r"[;\n]", text)):
            bad.append("A service is one short name")
        else:
            moved.append((to, piece + " " + text))
    return bad, moved


def check_description(old, new, moves, weak=""):
    """A strong description loses nothing: every part is kept, moved to its own field, or left out for a Google rule.
    A weak one may be rewritten freely, but its numbers stay and its offers move to an offer post."""
    bad, moved = check_moves(old, moves)
    landed_text = new + " " + " ".join(t for _, t in moved)
    if weak:
        offer_text = flat(" ".join(t for to, t in moved if to == "offer post"))
        for m in [re.search(p, old, re.I) for p in OFFERS]:
            if m and flat(m.group(0)) not in offer_text:
                bad.append(f"The old description has an offer (\"{m.group(0)}\"). Move it to an offer post with its terms")
                break
    else:
        landed = words_of(landed_text)
        for part in [p for p in re.split(r"(?<=[.!?])\s+|\n+", old) if len(words_of(p)) >= 3]:
            w = words_of(part)
            if len(w & landed) < 0.6 * len(w):
                bad.append(f"This part of the old description would be lost: \"{part.strip()[:120]}\". Keep it, or move it to its own field")
    for n in set(re.findall(r"\d[\d,.]*\+?", old)):
        if flat(n) and flat(n) not in flat(landed_text):
            bad.append(f"The number {n} from the old description would be lost")
    return bad


def check(answer, ask):
    """Exact rules, checked by the program. The policy agent judges the rest."""
    bad, field, new = [], str(answer.get("field") or "").lower().strip(), " ".join(str(answer.get("new") or "").split())
    if field not in FIELDS:
        return [f"The field must be one of: {', '.join(FIELDS)}"], field, new, ""
    google, sources = ask["google_profile_now"], {"google": ask["google_profile_now"], "website": ask["website_says"], "owner": ask["owner_said"]}
    now = str(google.get(field) or "")
    if not new:
        bad.append("The new value is empty")
    if flat(new) == flat(now) or (FIELDS[field] == "add" and flat(new) in [flat(x) for x in re.split(r"[;\n]", now)]):
        bad.append("The profile already says this")
    proof = [p for p in answer.get("proof") or [] if isinstance(p, dict)]
    if not proof:
        bad.append("Proof is missing")
    for p in proof[:8]:
        where, quote = str(p.get("source")), flat(p.get("quote"))
        if where not in sources:
            bad.append("Similar shops are never proof. Use google, website or owner")
        elif len(quote) < 3 or not any(quote in flat(v) for v in sources[where].values()):
            bad.append(f"These words are not in {where}: {str(p.get('quote'))[:80]}")
    everything = flat(" ".join(v for s in sources.values() for v in s.values()) + " " + ask["change"])
    for n in re.findall(r"\d[\d,.]*", new):
        if flat(n) and flat(n) not in everything:
            bad.append(f"The number {n} is not in any source")
    limit = {"description": 750, "hours": 400}.get(field, 120)
    if len(new) > limit:
        bad.append(f"The new value must be at most {limit} characters")
    if FIELDS[field] == "add" and re.search(r"[;\n]", new):
        bad.append("Add one thing only")
    if field == "description":
        moves = [m for m in answer.get("moves") or [] if isinstance(m, dict)]
        answer["moves"] = moves[:10]
        if now.strip():
            weak = is_weak(now, ask["shop"].get("city"), google.get("main category"))
            answer["old_description"] = "weak: " + weak if weak else "strong"
            bad += check_description(now, new, moves, weak)
        if len(new) < 150:
            bad.append("The description is too short to be useful")
        if re.search(r"https?:|www\.|@|\d[\d\s-]{8,}\d", new):
            bad.append("No links, email or phone numbers in the description")
        for word in [ask["shop"].get("city")] + [s.get("search") for s in answer.get("search_plan") or [] if isinstance(s, dict)]:
            if word and flat(new).count(flat(word)) > 2:
                bad.append(f"'{word}' is repeated too often")
    # A guarantee may be named in the reason (it is moved to an offer post), never promised in the new text.
    rank = r"\b(no\.?\s*1|number one|top rank\w*|rank\w* higher|first page)\b"
    if re.search(rank, (new + " " + str(answer.get("reason"))).lower()) or re.search(r"\bguarantee\w*", new.lower()):
        bad.append("No promises about rank or results")
    for p in ask["skipped_before"] + ask["approved_before"]:
        if p["field"] == field and p["new"] and flat(p["new"]) == flat(new)[:len(flat(p["new"]))]:
            bad.append("The owner has already decided on this one")
    never = [w.strip() for w in str(ask["shop"].get("never_say") or "").split(",") if w.strip()]
    bad += [f"The owner never wants: {w}" for w in never if w.lower() in new.lower()]
    if len(str(answer.get("reason") or "").strip()) < 15:
        bad.append("The reason for the owner is missing")
    if field in ("main category", "additional categories") and ask.get("category_rest"):
        bad.append(str(ask["category_rest"])[:200])
    if field in ("main category", "additional categories"):
        rules = sorted(bm.rows("Category Rules", filters={"active": "Yes"}, limit=200), key=lambda r: float(r.get("order") or 99))
        bad += check_category(field, new, now, proof, rules)
    return bad, field, new, now


def main(**kwargs):
    job = this_job(kwargs)
    if job is None or job.get("job_status") != "Thinking":
        raise RuntimeError("This job is not waiting for an answer")
    work, ask = work_of(job), work_of(job)["ask"]
    answer = find_json(kwargs.get("prev_data"), "decision")
    if not answer or answer.get("decision") not in ("suggest", "ask", "nothing"):
        raise RuntimeError("The agent gave no usable answer")
    if work.get("summary_only"):
        # The short list goes alone today; the agent's search plan is kept, its change waits for another day.
        answer = {"decision": "nothing", "why": "Only the short list goes today", "search_plan": answer.get("search_plan") or []}
    problems, known = [], flat(" ".join(v for s in ("google_profile_now", "website_says", "owner_said") for v in ask[s].values()))
    if answer["decision"] == "suggest":
        problems, answer["field"], answer["new"], answer["now"] = check(answer, ask)
    # Only searches for something the shop really does are kept.
    plan = []
    for s in answer.get("search_plan") or []:
        if isinstance(s, dict) and s.get("search") and flat(s.get("service")) and flat(s.get("service")) in known:
            s["on_profile"] = "Yes" if flat(s["service"]) in flat(" ".join(ask["google_profile_now"].values())) else "No"
            s["on_website"] = "Yes" if flat(s["service"]) in flat(" ".join(ask["website_says"].values())) else "No"
            plan.append(s)
    answer["search_plan"] = plan[:12]
    facts = {"google": ask["google_profile_now"], "website": ask["website_says"], "owner": ask["owner_said"]}
    work.update(answer=answer, found=problems)
    # The policy agent gets the answer and the sources, not the first agent's reasoning.
    work["ask"] = {"kind": "profile_change", "field": answer.get("field"), "now": answer.get("now"), "text": answer.get("new"), "reason": answer.get("reason"),
                   "shop": ask["shop"], "facts": facts, "previous": ask["previous"], "change": ask["change"]}
    set_job(job, job_status="Checking", work=json.dumps(work, ensure_ascii=False))
    print("Decision", answer["decision"], answer.get("field"), "plan", len(plan), "problems", problems)
    return work["ask"]
