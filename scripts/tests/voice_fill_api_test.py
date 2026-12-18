#!/usr/bin/env python3
"""🎤 Speak to fill — automated API checks (standard-library Python).

Run against a deployment with NIYTRI Intelligence (LLM) set up. Audio transcription is optional (the checks send text,
plus one garbage clip to prove the fallback). Nothing is saved by voice fill itself; check V11 creates one test record and deletes it.

  CRM_URL=https://crm-uat.niytri.com CRM_TOKEN=<session token of an IB user with write access> python3 scripts/tests/voice_fill_api_test.py
  (or CRM_EMAIL + CRM_PASSWORD from environment variables — never on the command line)

Checks are tolerant of wording (a real model may phrase "said" differently) but strict on values: amounts, dates, drop-down
values, people and companies must come back valid for the form.
"""
import json, os, sys, urllib.request, urllib.error, datetime, base64

BASE = os.environ.get("CRM_URL", "http://localhost:8080").rstrip("/")
TOKEN = os.environ.get("CRM_TOKEN", "")
results = []

def call(method, path, body=None, token=True):
    req = urllib.request.Request(BASE + "/api" + path, method=method, data=json.dumps(body).encode() if body is not None else None,
                                 headers={"Content-Type": "application/json", **({"Authorization": "Bearer " + TOKEN} if token and TOKEN else {})})
    try:
        with urllib.request.urlopen(req, timeout=90) as r:
            raw = r.read(); return r.status, (json.loads(raw) if raw else None)
    except urllib.error.HTTPError as e:
        raw = e.read()
        try: return e.code, json.loads(raw)
        except Exception: return e.code, raw.decode()[:300]

def check(cid, name, ok, info=""):
    results.append((cid, ok)); print(f"  {'PASS' if ok else 'FAIL'}  {cid}  {name}" + ("" if ok else f"   → {str(info)[:300]}"))

def sign_in():
    global TOKEN
    if TOKEN: return
    email, pw = os.environ.get("CRM_EMAIL"), os.environ.get("CRM_PASSWORD")
    if not (email and pw): sys.exit("Set CRM_TOKEN, or CRM_EMAIL + CRM_PASSWORD (environment variables)")
    s, d = call("POST", "/auth/login", {"email": email, "password": pw}, token=False)
    if s != 200 or not isinstance(d, dict) or not d.get("token"): sys.exit(f"Sign-in failed: {s} {d}")
    TOKEN = d["token"]

def desk_fields(cfg, editing=False):
    """The same field list the app sends for a desk form (see DeskForm.tsx deskVoiceFields)."""
    stages = [s for s in cfg["stages"] if editing or not (s.get("hold") or s.get("lost") or s.get("won"))]
    out = [{"k": "__stage", "label": cfg.get("stageLabel") or "Stage", "kind": "select", "options": [{"value": s["id"], "label": s["label"]} for s in stages]}]
    for f in cfg["fields"]:
        if f.get("computed") or f["kind"] == "tranches": continue
        out.append({"k": f["k"], "label": f["label"], "kind": f["kind"], "required": bool(f.get("required")),
                    "options": [{"value": u["id"], "label": u["name"]} for u in cfg.get("team", [])] if f["kind"] == "user" else f.get("options")})
    return out

today = (datetime.datetime.now(datetime.timezone.utc) + datetime.timedelta(hours=5, minutes=30)).date().isoformat()

def main():
    print(f"🎤 Speak to fill — API checks against {BASE}\n")
    s, _ = call("POST", "/voice/fill", {"transcript": "hello"}, token=False)
    check("V01", "Signed-out request refused", s == 401, s)
    sign_in()

    s, d = call("POST", "/voice/fill", {"transcript": "   "})
    check("V02", "Nothing said → friendly 400", s == 400 and "catch" in str(d).lower(), (s, d))

    s, cfg = call("GET", "/lines/ib_ecm/config")
    if s != 200: sys.exit(f"ECM desk not available to this user: {s} {cfg}")
    team_ids = {u["id"] for u in cfg.get("team", [])}
    before = call("GET", "/lines/ib_ecm/records?view=all")[1]["total"]
    phrase = ("New ECM lead for Peregrine Defence Systems, an IPO of around 80 crore. Met the CFO today, so it's at initial discussion. "
              "High priority. Next action: send the fee proposal by Friday. Riya will handle it. The deck is pending from our side.")
    target = {"id": "desk:ib_ecm", "label": "New — ECM & Merchant Banking", "fields": desk_fields(cfg), "values": {"priority": "Medium"}}
    s, d = call("POST", "/voice/fill", {"transcript": phrase, "target": target})
    f = (d or {}).get("fields", {}) if isinstance(d, dict) else {}
    print("     filled:", {k: v.get("display") for k, v in f.items()})
    check("V03a", "Desk form filled (200, fields + transcript returned)", s == 200 and len(f) >= 4 and d.get("transcript"), (s, d))
    comp = f.get("company", {}).get("value") or {}
    check("V03b", "Company matched to the existing company (has id)", bool(comp.get("id")) and "peregrine" in comp.get("name", "").lower(), comp)
    check("V03c", "Amount in ₹ crore: 80", f.get("deal_size_cr", {}).get("value") == 80, f.get("deal_size_cr"))
    tt = [o if isinstance(o, str) else o["value"] for o in next(x for x in cfg["fields"] if x["k"] == "transaction_type")["options"]]
    check("V03d", "Drop-down value is one of the options (Transaction Type = IPO)", f.get("transaction_type", {}).get("value") in tt and f["transaction_type"]["value"] == "IPO", f.get("transaction_type"))
    check("V03e", "Priority High", f.get("priority", {}).get("value") == "High", f.get("priority"))
    nad = f.get("next_action_date", {}).get("value", "")
    check("V03f", "Friday → a real date from today on", len(nad) == 10 and nad >= today and datetime.date.fromisoformat(nad).weekday() == 4, nad)
    check("V03g", "Person → a team member id (owner)", f.get("owner", {}).get("value") in team_ids, f.get("owner"))
    check("V03h", "Stage chosen from the desk's stages", f.get("__stage", {}).get("value") in {x["id"] for x in cfg["stages"]}, f.get("__stage"))
    check("V03i", "Only real field keys come back", all(k in {x["k"] for x in target["fields"]} for k in f), list(f))
    check("V03j", "Each filled field says which words it came from", all("said" in v for v in f.values()), [v.get("said") for v in f.values()])
    pi = f.get("pending_item", {}).get("value")
    check("V03k", "Pending Item, if filled, is a list value (PPT…)", pi is None or pi in ["PPT", "Report", "Company Valuation", "Investor Data", "Financial Model", "Meeting", "Other"], pi)

    # correction in the same session
    target2 = dict(target, values={**target["values"], "deal_size_cr": 80, "company": comp, "owner": f.get("owner", {}).get("value")})
    s, d2 = call("POST", "/voice/fill", {"transcript": "Actually make it 90 crore, and the owner is Arjun.", "prior": phrase, "target": target2})
    f2 = (d2 or {}).get("fields", {}) if isinstance(d2, dict) else {}
    print("     correction:", {k: v.get("display") for k, v in f2.items()})
    check("V04a", "Correction changes the amount to 90", f2.get("deal_size_cr", {}).get("value") == 90, f2)
    check("V04b", "Correction changes the owner", f2.get("owner", {}).get("value") in team_ids and f2["owner"]["value"] != f.get("owner", {}).get("value"), f2.get("owner"))

    # after every fill: what is still empty (to speak next), and speaking one asked-for field
    pend = (d2 or {}).get("pending") if isinstance(d2, dict) else None
    keys = [p.get("k") for p in (pend or [])]
    req_first = [p.get("required") for p in (pend or [])]
    check("V12", "Every fill lists the fields still empty (required first, filled ones left out)",
          isinstance(pend, list) and len(pend) > 0 and not ({"deal_size_cr", "owner", "company", "priority"} & set(keys))
          and req_first == sorted(req_first, reverse=True) and all(not k.startswith("__") for k in keys), keys[:8])
    fk = next((p["k"] for p in (pend or []) if next((x for x in target["fields"] if x["k"] == p["k"]), {}).get("kind") == "text"), None)
    if fk:
        s, d3 = call("POST", "/voice/fill", {"transcript": "Mumbai", "prior": phrase, "target": target2, "focus": [fk]})
        v3 = ((d3 or {}).get("fields", {}).get(fk) or {}).get("value") if isinstance(d3, dict) else None
        check("V13", f"Tap a pending field and say just the value → it fills that field ({fk} = Mumbai)", "mumbai" in str(v3).lower(), (s, d3))
    else:
        check("V13", "Tap a pending field and say just the value → it fills that field", False, "no empty text field to try")

    # client master
    client_fields = [{"k": "name", "label": "Client name", "kind": "text", "required": True}, {"k": "type", "label": "Client type", "kind": "select", "options": ["Individual", "Non-Individual"]},
                     {"k": "mobile", "label": "Mobile", "kind": "phone"}, {"k": "email", "label": "E-mail", "kind": "email"}, {"k": "pan", "label": "PAN", "kind": "text"},
                     {"k": "risk_profile", "label": "Risk profile", "kind": "select", "options": ["Low", "Moderate", "High", "Ultra-High"]},
                     {"k": "verticals", "label": "Verticals", "kind": "multi", "options": [{"value": "retail", "label": "Retail Broking"}, {"value": "aif", "label": "AIF"}, {"value": "ib", "label": "Investment Banking"}]}]
    s, d = call("POST", "/voice/fill", {"transcript": "Add a new individual client Kabir Mehra, mobile 98200 12345, email kabir dot test at yopmail dot com, retail and AIF, high risk.",
                                        "target": {"id": "client:new", "label": "New client", "fields": client_fields, "values": {}}})
    f = (d or {}).get("fields", {}) if isinstance(d, dict) else {}
    print("     client:", {k: v.get("display") for k, v in f.items()})
    check("V05a", "Client name filled", "kabir" in str(f.get("name", {}).get("value", "")).lower(), f.get("name"))
    check("V05b", "Spoken e-mail written properly", f.get("email", {}).get("value") == "kabir.test@yopmail.com", f.get("email"))
    check("V05c", "Mobile digits only", str(f.get("mobile", {}).get("value", "")).replace("+", "").isdigit(), f.get("mobile"))
    check("V05d", "Verticals → ids (retail, aif)", sorted(f.get("verticals", {}).get("value", [])) == ["aif", "retail"], f.get("verticals"))
    check("V05e", "Required name missing → listed as still needed (empty form, nothing said)",
          call("POST", "/voice/fill", {"transcript": "high risk profile", "target": {"id": "client:new", "label": "New client", "fields": client_fields, "values": {}}})[1].get("missing") == ["Client name"])

    # lead (rupee amounts)
    lead_fields = [{"k": "client", "label": "Linked client", "kind": "client"}, {"k": "value_estimate", "label": "Value", "kind": "money_rupees"},
                   {"k": "next_action", "label": "Next action", "kind": "text"}, {"k": "next_action_date", "label": "Next action date", "kind": "date"},
                   {"k": "priority", "label": "Priority", "kind": "select", "options": ["Critical", "High", "Medium", "Low"]}]
    s, d = call("POST", "/voice/fill", {"transcript": "Retail lead for Aarav Kulkarni, about 50 lakh, urgent, call back on Friday.",
                                        "target": {"id": "lead:retail", "label": "New Retail Broking lead", "fields": lead_fields, "values": {}}})
    f = (d or {}).get("fields", {}) if isinstance(d, dict) else {}
    print("     lead:", {k: v.get("display") for k, v in f.items()})
    check("V06a", "50 lakh → ₹50,00,000 in rupees", f.get("value_estimate", {}).get("value") == "5000000", f.get("value_estimate"))
    check("V06b", "Client matched (id) when it exists", bool((f.get("client", {}).get("value") or {}).get("id")), f.get("client"))

    # routing with no form open
    targets = [{"id": "desk:ib_ecm", "label": "New Investment Banking record — ECM & Merchant Banking desk"}, {"id": "client:new", "label": "New client"}, {"id": "lead:retail", "label": "New Retail Broking lead"}]
    s, d = call("POST", "/voice/fill", {"transcript": phrase, "targets": targets})
    check("V07a", "No form open: ECM sentence → ECM desk form", s == 200 and d.get("target") == "desk:ib_ecm", d)
    s, d = call("POST", "/voice/fill", {"transcript": "Add a client called Kabir Mehra, individual.", "targets": targets})
    check("V07b", "No form open: 'add a client' → client form", s == 200 and d.get("target") == "client:new", d)
    targets2 = targets + [{"id": "lead:retail", "label": "New Retail Broking lead / opportunity", "hint": "not yet won"}, {"id": "deal:retail", "label": "New Retail Broking deal", "hint": "won / being executed"}]
    s, d = call("POST", "/voice/fill", {"transcript": "Met Rahul Verma today, he wants to open a demat account and start trading, follow up on Monday.", "targets": targets2})
    rt = (d or {}).get("route") or {}
    check("V14", "No form open: says why — lead vs deal and the vertical, with other forms to switch to",
          s == 200 and d.get("target") == "lead:retail" and rt.get("reason") and rt.get("kind") == "lead" and "retail" in str(rt.get("vertical", "")).lower() and isinstance(rt.get("alternatives"), list), d)

    # audio fallback
    junk = base64.b64encode(b"not really audio" * 400).decode()
    s, d = call("POST", "/voice/fill", {"transcript": phrase, "audio_b64": junk, "mime": "audio/webm", "target": target})
    check("V08", "Clip can't be transcribed → falls back to the device's words (still fills)", s == 200 and len((d or {}).get("fields", {})) >= 3, (s, str(d)[:200]))
    s, d = call("POST", "/voice/fill", {"audio_b64": junk, "mime": "audio/webm", "target": target})
    check("V09", "Clip only and it fails → clear error (no crash)", s == 400 and isinstance(d, dict) and d.get("error"), (s, d))

    after = call("GET", "/lines/ib_ecm/records?view=all")[1]["total"]
    check("V10", "Voice fill saved nothing", before == after, (before, after))

    # voice-created record → history note; voice update → comment
    s, r = call("POST", "/lines/ib_ecm/records", {"fields": {"company": {"name": "ZZTEST Voice Co Ltd"}, "deal_size_cr": 12}, "via": "voice"})
    rid = (r or {}).get("id") if isinstance(r, dict) else None
    ok = False
    if rid:
        call("PATCH", f"/lines/records/{rid}", {"fields": {"deal_size_cr": 13}, "via": "voice"})
        s, h = call("GET", f"/lines/records/{rid}")
        ev = json.dumps((h or {}).get("events", h))
        ok = "Filled by voice" in ev and "Updated by voice" in ev
    check("V11", "History shows 'Filled by voice' (create) and 'Updated by voice' (edit)", ok, rid)
    if rid:   # clean up (admin delete if available, else leave a note)
        s, _ = call("DELETE", f"/leads/{rid}")
        if s not in (200, 204): print(f"     note: delete test record {rid} (ZZTEST Voice Co Ltd) manually")

    n = sum(1 for _, ok in results if ok)
    print(f"\n{n}/{len(results)} passed" + (" — all good" if n == len(results) else ""))
    sys.exit(0 if n == len(results) else 1)

main()
