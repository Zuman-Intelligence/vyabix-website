import difflib
import hashlib
import hmac
import ipaddress
import json
import re
import requests
import socket
import time
import urllib.robotparser
from datetime import datetime, timezone
from html.parser import HTMLParser
from urllib.parse import unquote, urljoin, urlparse



def this_job(kwargs):
    start = kwargs.get("prev_data") if isinstance(kwargs.get("prev_data"), dict) else {}
    doc = str(kwargs.get("document_id") or start.get("doc_id") or start.get("document_id") or "none")
    found = bm.rows("Google Reads", filters=[{"column": "_docId", "op": "eq", "value": doc}], limit=2)
    return found[0] if found else None


def work_of(job):
    try:
        w = json.loads(job.get("work") or "{}")
        return w if isinstance(w, dict) else {}
    except ValueError:
        return {}


def set_job(job, **change):
    bm.update_rows("Google Reads", {job["_uid"]: change}, reason="Vyabix flow", run_agents=False)


def eq(column, value):
    return {"column": column, "op": "eq", "value": value}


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


# Reads the owner's own website in plain page text, and compares it with Google.
# It never judges looks. A page made by scripts has no text to read here, and then nothing is said about it.
NOT_OWN = ("facebook.", "instagram.", "justdial.", "indiamart.", "google.", "wa.me", "whatsapp.", "linktr.ee", "youtube.", "twitter.", "x.com", "linkedin.", "tradeindia.", "sulekha.", "goo.gl", "bit.ly")
SOCIAL = {"facebook.com": "Facebook", "instagram.com": "Instagram", "twitter.com": "Twitter", "x.com": "X", "linkedin.com": "LinkedIn", "youtube.com": "YouTube"}
WANT = ("contact", "about", "service", "product", "what-we", "interior", "exterior", "work", "menu", "treatment", "price")
DAY = r"(?:mon|tue|wed|thu|fri|sat|sun)[a-z]*"


class Page(HTMLParser):
    def __init__(self):
        super().__init__(convert_charrefs=True)
        self.text, self.heads, self.links, self.skip, self.head, self.link = [], [], [], 0, None, None

    def handle_starttag(self, tag, attrs):
        a = dict(attrs)
        if tag in ("script", "style", "noscript", "template", "svg"):
            self.skip += 1
        if tag == "br" or tag in ("p", "div", "li", "td", "h1", "h2", "h3", "h4", "h5", "h6", "footer", "section", "address"):
            self.text.append("\n" if tag != "br" else " ")
        if re.fullmatch(r"h[1-6]", tag):
            self.head = []
        if tag == "a":
            self.link = [str(a.get("href") or "").strip(), [str(a.get("aria-label") or a.get("title") or "")]]

    def handle_endtag(self, tag):
        if tag in ("script", "style", "noscript", "template", "svg"):
            self.skip = max(0, self.skip - 1)
        if re.fullmatch(r"h[1-6]", tag) and self.head is not None:
            self.heads.append(" ".join(" ".join(self.head).split()))
            self.head = None
        if tag == "a" and self.link:
            self.links.append((self.link[0], " ".join(" ".join(self.link[1]).split())))
            self.link = None

    def handle_data(self, data):
        if self.skip:
            return
        self.text.append(data)
        if self.head is not None:
            self.head.append(data)
        if self.link:
            self.link[1].append(data)


def public(host):
    """Only a real public address: a website field must never lead us to an internal machine."""
    try:
        found = {i[4][0] for i in socket.getaddrinfo(host, 443, proto=socket.IPPROTO_TCP)}
    except OSError:
        return False
    return bool(found) and all(ipaddress.ip_address(ip.split("%")[0]).is_global for ip in found)


def bare(host):
    return host.lower().removeprefix("www.")


def fetch(url, home):
    """(what happened, final address, page source). Follows up to 3 moves, and only within the same website."""
    for _ in range(4):
        u = urlparse(url)
        if u.scheme not in ("http", "https") or u.port not in (None, 80, 443) or not u.hostname or bare(u.hostname) != home:
            return "moved_away", url, ""
        if not public(u.hostname):
            return "not_found", url, ""
        try:
            r = requests.get(url, timeout=12, allow_redirects=False, stream=True, headers={"User-Agent": "VyabixBot/1.0 (+https://vyabix.ai)", "Accept": "text/html"})
        except requests.exceptions.SSLError:
            return "not_secure", url, ""
        except requests.RequestException:
            return "no_answer", url, ""
        if r.status_code in (301, 302, 303, 307, 308) and r.headers.get("Location"):
            url = urljoin(url, r.headers["Location"])
            continue
        if r.status_code != 200:
            return "code_" + str(r.status_code), url, ""
        if "html" not in str(r.headers.get("Content-Type") or "html"):
            return "not_a_page", url, ""
        body = b""
        for part in r.iter_content(65536):
            body += part
            if len(body) > 2_000_000:
                break
        return "ok", url, body.decode(r.encoding if r.encoding and r.encoding.lower() != "iso-8859-1" else "utf-8", "replace")
    return "no_answer", url, ""


def ten(text):
    d = re.sub(r"\D", "", str(text or ""))
    return d[-10:] if len(d) >= 10 and re.fullmatch(r"(?:0|91|9191|\+)*\d{10}", d) and d[-10] in "6789" else ""


def addresses(text):
    """Pieces of text that end in an Indian pin code."""
    out = []
    for m in re.finditer(r"[^\n]{0,170}?\b([1-9]\d{2} ?\d{3})\b(?! ?\d)", text):
        piece = " ".join(m.group(0).split())
        if len(piece) > 25 and re.search(r"[A-Za-z]{4}", piece) and "," in piece:
            out.append(piece[-170:])
    return list(dict.fromkeys(out))


def read_site(address):
    first = str(address or "").strip()
    first = first if re.match(r"https?://", first, re.I) else "https://" + first
    host = urlparse(first).hostname or ""
    if "." not in host or any(n in host + "." for n in NOT_OWN):
        return {"state": "no_own_website"}
    home, pages, queue, seen = bare(host), [], [first], set()
    state, where, source = fetch(first, home)
    if state in ("no_answer", "not_found") or state.startswith("code_5"):
        time.sleep(20)  # A problem counts only when it is there twice.
        state, where, source = fetch(first, home)
    if state != "ok":
        return {"state": state, "address": first}
    robots = fetch(urljoin(where, "/robots.txt"), home)
    rules = urllib.robotparser.RobotFileParser()
    rules.parse(robots[2].splitlines() if robots[0] == "ok" else [])
    pages.append((where, source))
    seen.add(where.split("#")[0])
    p = Page()
    p.feed(source)
    inside = []
    for href, label in p.links:
        u = urljoin(where, href).split("#")[0]
        if urlparse(u).hostname and bare(urlparse(u).hostname) == home and u not in seen and not re.search(r"\.(pdf|jpe?g|png|zip|docx?)$", u, re.I):
            seen.add(u)
            rank = next((i for i, w in enumerate(WANT) if w in (u + " " + label).lower()), 99)
            if rank < 99:
                inside.append((rank, len(inside), u))
    for _, _, u in sorted(inside)[:7]:
        if rules.can_fetch("VyabixBot", u):
            got = fetch(u, home)
            if got[0] == "ok":
                pages.append((got[1], got[2]))
            time.sleep(1)
    out = {"state": "ok", "address": where, "pages": [], "phones": [], "addresses": [], "heads": [], "hours": [], "social": {}, "text": ""}
    for url, source in pages:
        p = Page()
        p.feed(source)
        text = "\n".join(" ".join(t.split()) for t in "".join(p.text).split("\n") if t.strip())
        out["pages"].append(url)
        out["phones"] += [ten(unquote(h[4:])) for h, _ in p.links if h.lower().startswith("tel:")] + [ten(m) for m in re.findall(r"(?:\+?91[\s-]?|0)?[6-9]\d{4}[\s-]?\d{5}", text)]
        out["addresses"] += addresses(text)
        out["heads"] += [h for h in p.heads if 3 < len(h) < 80] + [l for h, l in p.links if 3 < len(l) < 60 and urlparse(urljoin(url, h)).hostname and bare(urlparse(urljoin(url, h)).hostname) == home]
        out["hours"] += re.findall(rf"\b{DAY}\b[^\n]{{0,60}}?\d{{1,2}}(?:[:.]\d\d)?\s*(?:am|pm)[^\n]{{0,60}}", text, re.I)
        for h, _ in p.links:
            u = urlparse(h)
            name = SOCIAL.get(bare(u.hostname or ""))
            if name:
                out["social"][name] = out["social"].get(name) or bool(u.path.strip("/"))
        out["text"] += text[:4000] + "\n"
    for k in ("phones", "addresses", "heads", "hours"):
        out[k] = list(dict.fromkeys(x for x in out[k] if x))
    if len(out["text"].split()) < 60:
        return {"state": "no_text", "address": where}
    return out


COMMON = set("no the and road street st rd main near opp opposite india tamil nadu tamilnadu district dist floor building shop door".split())


def same_place(a, b, town):
    """How much two addresses share, without the town, the state and the small words."""
    w = lambda t: {x for x in re.findall(r"[a-z0-9]{2,}", str(t).lower()) if x not in COMMON and not re.fullmatch(r"\d{3}|\d{6}", x) and difflib.SequenceMatcher(None, x, town).ratio() < 0.85}
    x, y = w(a), w(b)
    return 1.0 if not x or not y else len(x & y) / min(len(x), len(y))


def compare(google, site, town):
    """(facts that match, what differs, what to tell about the website), each only from exact text."""
    match, differ, web, town = [], [], [], re.sub(r"[^a-z]", "", str(town or "").lower())
    say = lambda rank, key, what, proof: web.append({"rank": rank, "key": key, "what": what, "proof": proof})
    if site["state"] in ("no_answer", "not_found") or site["state"].startswith("code_"):
        say(1, "not_opening", "Your website did not open when we tried it twice.", site.get("address", ""))
    if site["state"] == "not_secure":
        say(2, "not_secure", "Your website's security certificate has a problem, so phones may show a warning.", site.get("address", ""))
    if site["state"] != "ok":
        return match, differ, web
    mine = ten(google.get("phone"))
    if mine and site["phones"]:
        if mine in site["phones"]:
            match.append("phone")
        else:
            differ.append({"field": "phone", "google": google["phone"], "website": ", ".join(site["phones"][:3])})
            say(1, "phone", "The phone number on your website is different from Google.", site["phones"][0])
    places = []
    for a in site["addresses"]:
        if not any(same_place(a, b, town) >= 0.5 for b in places):
            places.append(a)
    there = google.get("address")
    fits = [a for a in places if there and same_place(a, there, town) >= 0.5]
    if len(places) > 1:
        differ.append({"field": "address", "google": there or "", "website": " | ".join(places[:3])})
        # Two branches are possible, so this is a question for the owner, never a verdict.
        say(3, "two_addresses", "Your website shows more than one address." + (" One of them matches Google." if fits else ""), " | ".join(places[:2]))
    elif places and there and not fits:
        differ.append({"field": "address", "google": there, "website": places[0]})
        say(2, "address", "The address on your website is different from Google.", places[0])
    elif fits:
        match.append("address")
    empty = [n for n, own in site["social"].items() if not own]
    if empty:
        say(4, "social", "The " + (" and ".join([", ".join(empty[:-1]), empty[-1]]) if len(empty) > 1 else empty[0]) + (" icons don't" if len(empty) > 1 else " icon doesn't") + " open your own page.", ", ".join(empty))
    if google.get("hours") and not site["hours"] and any("contact" in p.lower() for p in site["pages"]):
        say(5, "hours", "We didn't find your opening hours on your website. They are on Google.", google["hours"][:200])
    if not google.get("website"):
        differ.append({"field": "website", "google": "", "website": site["address"]})
    return match, differ, sorted(web, key=lambda x: x["rank"])


# Reads one shop's Google profile and keeps it as facts. Google allows 30 days, so every fact carries its delete date,
# each new read replaces the old one, and whatever is past its date is emptied here.
# "google" is what the profile says; "google activity" is what happens on it, which is never proof of a service.
def saved_as(got):
    text = lambda v: json.dumps(v, ensure_ascii=False)
    rows = [("google", k, v) for k, v in (got.get("facts") or {}).items()]
    for key, field in (("reviews", "reviews"), ("photos", "photos"), ("posts", "posts"), ("last_30_days", "last 30 days"), ("searches", "searches"), ("score", "health score")):
        if got.get(key) is not None:
            rows.append(("google activity", field, text(got[key])))
    return rows


def main(**kwargs):
    job = this_job(kwargs)
    if job is None or str(job.get("job_status") or "New") != "New":
        print("Nothing to do")
        return {"rows": []}
    oid, now = job.get("owner_id"), datetime.now(timezone.utc)
    stamp = now.isoformat(timespec="seconds")
    old = bm.rows("Profile Facts", filters=[eq("owner_id", oid)], limit=1000)
    late = {f["_uid"]: {"value": ""} for f in old if f.get("value") and f.get("delete_by") and datetime.fromisoformat(str(f["delete_by"]).replace("Z", "+00:00")) < now}
    if late:
        bm.update_rows("Profile Facts", late, reason="Google's 30 days are over", run_agents=False)

    def stop(why):
        set_job(job, job_status="Done", note=why, work="{}")
        print(why)
        return {"rows": []}

    shop = (bm.rows("Businesses", filters={"owner_id": oid}) or [{}])[0]
    owner = (bm.rows("Owners", filters={"owner_id": oid}) or [{}])[0]
    if owner.get("state") != "Active" or not owner.get("manager_confirmed_at") or not shop.get("place_id"):
        return stop("Google access not given")
    site, key = "/".join(setting(kwargs, "WHATSAPP_SEND_URL").split("/")[:3]), setting(kwargs, "WHATSAPP_SEND_KEY")
    if not site.startswith("https://") or len(key) < 40:
        return stop("Not set up")
    # Every day only the reviews; everything once a week, or when the job asks for it.
    parts = "reviews" if work_of(job).get("parts") == "reviews" else "all"
    # The score counts the website link only if it opens, so the website is told what our last check of it found.
    ask_for = {"place_id": shop["place_id"], "parts": parts}
    if parts == "all":
        last = next((f for f in old if f.get("fact_id") == "W-" + oid + "-check" and f.get("value")), None)
        try:
            state = str(json.loads(last["value"]).get("state") or "") if last else ""
        except ValueError:
            state = ""
        if state == "ok":
            ask_for["site"] = "opens"
        elif state in ("no_answer", "not_found", "not_secure", "parked", "moved_away") or state.startswith("code_"):
            ask_for["site"] = "broken"
    got = website(site + "/google-read", key, ask_for)
    if not got.get("ok"):
        # The last good copy stays until its own date.
        return stop("Google could not be read: " + str(got.get("why") or "website_not_reached"))
    have, new = {f["fact_id"]: f["_uid"] for f in old}, []
    fresh, kept = {}, set()
    for source, field, value in saved_as(got):
        fid = "G-" + oid + "-" + re.sub(r"[^a-z0-9]+", "-", field.lower())
        kept.add(fid)
        row = {"value": value, "read_at": got["read_at"], "delete_by": got["delete_by"]}
        if fid in have:
            fresh[have[fid]] = row
        else:
            new.append({"fact_id": fid, "owner_id": oid, "place_id": shop["place_id"], "source": source, "field": field, "from_where": "Google Business Profile", **row})
    # Gone from the profile: gone here too. A part Google did not give this time keeps its last copy.
    given = {"photos": "media", "posts": "posts", "reviews": "reviews", "searches": "searches", "last 30 days": "performance"}
    for f in old if parts == "all" else []:
        if str(f["fact_id"]).startswith("G-" + oid) and f["fact_id"] not in kept and f.get("value") and given.get(f.get("field")) not in (got.get("missing") or []):
            fresh[f["_uid"]] = {"value": "", "read_at": got["read_at"]}
    if fresh:
        bm.update_rows("Profile Facts", fresh, reason="Daily read of Google", run_agents=False)
    if parts == "reviews":
        set_job(job, job_status="Done", note=f"Reviews: {len((got.get('reviews') or {}).get('latest') or [])}", work="{}")
        return {"rows": new}
    seen = read_site(got["facts"].get("website") or shop.get("website"))
    match, differ, problems = compare(got["facts"], seen, owner.get("city"))
    note = {"state": seen["state"], "pages": seen.get("pages") or [], "matches": match, "differs": differ, "problems": problems}
    text = seen.get("text") or ""
    for field, value in (("pages", text[:12000]), ("services", "; ".join((seen.get("heads") or [])[:120])[:3000]), ("check", json.dumps(note, ensure_ascii=False))):
        # A site that could not be read this time keeps its last text, but never an old list of problems.
        if not value and seen["state"] != "no_own_website":
            continue
        fid, row = "W-" + oid + "-" + field, {"value": value, "read_at": stamp}
        if fid in have:
            bm.update_rows("Profile Facts", {have[fid]: row}, reason="Weekly read of the website", run_agents=False)
        elif value:
            new.append({"fact_id": fid, "owner_id": oid, "place_id": shop["place_id"], "source": "website" if field == "services" else "website check", "field": field, "from_where": seen.get("address") or "", **row})
    if "AI-" + oid + "-insights" not in have:
        # An empty place for the insights, so the checking step only has to fill it.
        new.append({"fact_id": "AI-" + oid + "-insights", "owner_id": oid, "place_id": shop["place_id"], "source": "ai insights", "field": "insights", "from_where": "Joined by AI from two or more sources, each quote checked", "value": "", "read_at": stamp, "delete_by": got["delete_by"]})
    mine = {str(f.get("field")): str(f.get("value"))[:2000] for f in old if f.get("source") == "owner" and f.get("value")}
    ask = {"today": now.strftime("%d %B %Y"), "shop": {"name": shop.get("name"), "category": owner.get("category"), "city": owner.get("city")},
           "profile": got["facts"], "reviews": got.get("reviews") and {**got["reviews"], "latest": [{k: v for k, v in r.items() if k != "first_name"} for r in got["reviews"]["latest"][:50]]}, "searches": got.get("searches"), "photos": got.get("photos"), "posts": got.get("posts"),
           "last_30_days": got.get("last_30_days"), "not_given_by_google": got.get("missing") or [], "owner_says": mine,
           "website": {"text": text[:9000], "services": (seen.get("heads") or [])[:80]}, "checked": {"matches": match, "differs": differ, "website_problems": [p["what"] for p in problems]}}
    set_job(job, job_status="Thinking", work=json.dumps({"ask": ask, "delete_by": got["delete_by"]}, ensure_ascii=False))
    print("Read", len(got["facts"]), "facts,", len((got.get("reviews") or {}).get("latest") or []), "reviews,", len(got.get("searches") or []), "searches, missing", got.get("missing"))
    return {"rows": new}
