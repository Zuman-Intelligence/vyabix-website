import hashlib
import hmac
import json
import time
from datetime import datetime, timezone, timedelta

import requests

# Flow 7 stays the full sender. This step only sends a plain answer to an owner who has just written, so nobody waits for flow 7 to start.
# Anything else, or any doubt, is left for flow 7 or the catch-up.
FIXED = {
    "One step first: make Vyabix.ai a manager of your Google listing. It takes one tap: https://vyabix.ai/register After that we can start your posts right away.": "Mudhalla oru step: unga Google page-ku Vyabix.ai-a manager-a add pannunga. Ore oru tap thaan: https://vyabix.ai/register Adhukkapuram udane posts start pannalaam.",
    "Which one do you mean? Please reply on that post itself.": "Edha solreenga? Andha post-kke reply pannunga.",
    "Sure. What should I change?": "Sari. Enna maathanum?",
    "Thank you, noted. I'll tell you once it is live.": "Thanks, note pannikitten. Live aanadhum solren.",
    "No problem, I won't use this one.": "Paravaailla, idha use panna maatten.",
    "Okay, I'm starting again with a new version.": "Sari, pudhusa oru version ready pannuren.",
    "You have used all 25 posts for this month. New posts start on the 1st.": "Indha maasathoda 25 posts-um mudinjuduchu. Adutha maasam 1st-la irundhu thirumba podalaam.",
    "Please send me the photo you want to use.": "Use panna vendiya photo-va anuppunga.",
}


def unwrap(saved):
    # "Already exists" means a retry saved the same row before, which is fine; anything else stops here.
    if saved.get("failed"):
        errors = saved.get("errors") or []
        if not errors or any("unique key already exists" not in str(e) for e in errors):
            raise RuntimeError(f"{saved['failed']} rows could not be saved: {str(errors)[:300]}")
    given = saved.get("rows_input")
    if not isinstance(given, dict):
        raise RuntimeError("The data was not passed on")
    return dict(given)


def one(table, **match):
    return (bm.rows(table, filters=match) or [None])[0]


def setting(kwargs, name):
    value = str(kwargs.get(name) or "").strip()
    return "" if value.startswith(("{{", "<")) else value


def digits(text):
    return "".join(c for c in str(text or "") if c.isdigit())


ACKS = ("NOW-photo-", "NOW-video-")


def clear_acks(owner_id):
    """A quick "Got your photo" that has not gone out yet is dropped once the real reply is ready, so the two can never arrive
    the wrong way round. One that is already going out is waited for. True when the reply may go now."""
    since = (datetime.now(timezone.utc) - timedelta(minutes=3)).isoformat(timespec="seconds")
    waiting = bm.rows("Messages", filters=[{"column": "owner_id", "op": "eq", "value": owner_id}, {"column": "direction", "op": "eq", "value": "Out"},
                                           {"column": "status", "op": "eq", "value": "Queued"}, {"column": "at", "op": "gte", "value": since}], limit=20)
    for m in [m for m in waiting if str(m.get("message_id") or "").startswith(ACKS)]:
        job = one("Agent Jobs", job_id="SEND-" + m["message_id"])
        if str((job or {}).get("job_status") or "New") in ("New", "Try later"):
            if job:
                bm.update_rows("Agent Jobs", {job["_uid"]: {"job_status": "Done", "note": "Not needed: the reply went instead"}}, reason="Quick answer", run_agents=False)
            bm.update_rows("Messages", {m["_uid"]: {"status": "Not needed"}}, reason="Not needed: the reply went instead", run_agents=False)
            continue
        for _ in range(10):
            time.sleep(1)
            if str((one("Messages", message_id=m["message_id"]) or {}).get("status")) != "Queued":
                break
        else:
            return False
    return True


def quick(kwargs, job):
    age = (datetime.now(timezone.utc) - datetime.fromisoformat(job["asked_at"])).total_seconds()
    mid = job["job_id"][len("SEND-"):]
    if age > 15 or not mid.startswith("RE-"):
        return "left for flow 7"
    m, owner = one("Messages", message_id=mid), one("Owners", owner_id=job["owner_id"])
    if not m or m.get("status") != "Queued" or m.get("template") != "text" or m.get("media_url") or not owner or owner.get("state") == "Stopped":
        return "left for flow 7"
    to, body = digits(owner.get("whatsapp_number")), str(m.get("body") or "")
    if owner.get("language") == "Tamil + English":
        body = FIXED.get(body, body)
    mode, url, key = setting(kwargs, "WHATSAPP_MODE").lower(), setting(kwargs, "WHATSAPP_SEND_URL"), setting(kwargs, "WHATSAPP_SEND_KEY")
    if mode not in ("test", "live") or not url.startswith("https://") or len(key) < 40 or len(to) < 11 or not body or len(body) > 4096:
        return "left for flow 7"
    if mode == "test" and to not in [digits(n) for n in setting(kwargs, "WHATSAPP_TEST_NUMBERS").split(",")]:
        return "left for flow 7"
    row = one("Agent Jobs", job_id=job["job_id"])
    if not row or row.get("job_status") != "New":
        return "already taken"
    if not clear_acks(job["owner_id"]):
        return "left for flow 7"
    row = one("Agent Jobs", job_id=job["job_id"])
    if not row or row.get("job_status") != "New":
        return "already taken"
    # Taken first, so flow 7 finds nothing left to do.
    bm.update_rows("Agent Jobs", {row["_uid"]: {"job_status": "Sending"}}, reason="Quick answer", run_agents=False)
    raw = json.dumps({"message_id": mid, "message": {"messaging_product": "whatsapp", "recipient_type": "individual", "to": to, "type": "text",
                                                      "text": {"preview_url": False, "body": body}}}, ensure_ascii=False)
    at, answer = str(int(time.time())), {}
    sign = hmac.new(key.encode(), (at + "." + raw).encode(), hashlib.sha256).hexdigest()
    try:
        answer = requests.post(url, data=raw.encode(), timeout=20, allow_redirects=False,
                               headers={"Content-Type": "application/json", "X-Vyabix-Time": at, "X-Vyabix-Signature": sign}).json()
    except Exception as e:
        print("No answer from the website", type(e).__name__)
    ok = isinstance(answer, dict) and answer.get("ok") and answer.get("id")
    if ok:
        bm.update_rows("Messages", {m["_uid"]: {"status": "Sent", "wa_message_id": answer["id"], "body": body,
                       "at": datetime.now(timezone.utc).isoformat(timespec="seconds")}}, reason="Quick answer", run_agents=False)
    # Not sent: the full sender tries again through the catch-up. The website never sends the same message twice.
    bm.update_rows("Agent Jobs", {row["_uid"]: {"job_status": "Done" if ok else "Try later", "note": "Sent at once" if ok else "quick_send_failed"}},
                   reason="Quick answer", run_agents=False)
    return "sent" if ok else "not sent"


def main(**kwargs):
    data = unwrap(kwargs.get("prev_data") or {})
    for job in data.get("sends") or []:
        try:
            print("Quick answer:", quick(kwargs, job))
        except Exception as e:
            # The rest of the flow must go on, whatever happens here.
            print("Quick answer failed:", type(e).__name__)
    data["rows"] = data.get("prefs") or []
    return data
