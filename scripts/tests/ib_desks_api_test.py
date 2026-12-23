#!/usr/bin/env python3
"""
NIYTRI CRM — automated API test suite: IB business-line desks (Ashika BRD, IB release 1) + desk tables.

Covers: desk list & config, create / edit / stage rules on all four desks (Equity Fundraising, Debt Syndication,
Real Estate Debt, ECM & Merchant Banking), validations, fee & disbursement calculations, lenders and disbursement
child tables, mandate conversion, views / filters / search, history trail, CSV export, admin dropdowns,
My Workspace follow-ups, permissions (signed-out request refused).

Python 3.8+, standard library only. Nothing to install.

Run (the password is read from an environment variable — never put it on the command line):
    export CRM_URL=https://crm-uat.niytri.com          # or http://localhost:8080
    export CRM_EMAIL=<test admin e-mail>               # a TEST user with MFA off and IB access (Super Admin for the dropdown test)
    read -rsp "Password: " CRM_PASSWORD; export CRM_PASSWORD; echo
    python3 scripts/tests/ib_desks_api_test.py
    unset CRM_PASSWORD

  Alternatively give an existing session token:  export CRM_TOKEN=<token>
  Options:  --keep   keep the test records (default: they are deleted at the end)
            -v       print every response body on failure

Every record this suite creates is named "ZZTEST <run id> …" so it is easy to spot. Test companies created in the
account master are not deleted (the CRM has no company delete) — they are named the same way.
Exit code 0 = all passed, 1 = failures.
"""
import json, os, ssl, sys, time, random, urllib.request, urllib.error
from datetime import date, timedelta

BASE = os.environ.get("CRM_URL", "http://localhost:8080").rstrip("/")
KEEP = "--keep" in sys.argv
VERBOSE = "-v" in sys.argv
RUN = f"{int(time.time()) % 100000:05d}{random.randint(10, 99)}"
CTX = ssl.create_default_context()
TOKEN = os.environ.get("CRM_TOKEN", "")
results, created_leads, created_deals = [], [], []


def call(method, path, body=None, auth=True, raw=False):
    data = json.dumps(body).encode() if body is not None else None
    req = urllib.request.Request(BASE + path, data=data, method=method)
    req.add_header("Content-Type", "application/json")
    if auth and TOKEN:
        req.add_header("Authorization", f"Bearer {TOKEN}")
    try:
        with urllib.request.urlopen(req, context=CTX, timeout=60) as r:
            txt = r.read().decode("utf-8-sig")
            return r.status, (txt if raw else (json.loads(txt) if txt else {}))
    except urllib.error.HTTPError as e:
        txt = e.read().decode("utf-8", "ignore")
        try:
            return e.code, json.loads(txt)
        except Exception:
            return e.code, {"raw": txt[:300]}


def check(tid, name, cond, info=None):
    results.append((tid, name, bool(cond)))
    print(f"  {'PASS' if cond else 'FAIL'}  {tid}  {name}")
    if not cond and info is not None:
        print("        ", json.dumps(info, default=str)[:600] if VERBOSE else str(info)[:220])


def login():
    global TOKEN
    if TOKEN:
        return
    email, pw = os.environ.get("CRM_EMAIL"), os.environ.get("CRM_PASSWORD")
    if not email or not pw:
        sys.exit("Set CRM_TOKEN, or CRM_EMAIL and CRM_PASSWORD (see the header of this file).")
    s, d = call("POST", "/api/auth/login", {"email": email, "password": pw}, auth=False)
    if s == 200 and d.get("requiresOtp"):
        otp = os.environ.get("CRM_OTP") or input("OTP sent to the test user's e-mail: ").strip()
        s, d = call("POST", "/api/auth/verify-otp", {"email": email, "otp": otp}, auth=False)
    if s != 200 or not d.get("token"):
        sys.exit(f"Sign-in failed ({s}): {d.get('error') or d}")
    TOKEN = d["token"]


def ensure_signed_in():
    s, d = call("GET", "/api/auth/me")
    if s != 200:
        sys.exit(f"Not signed in ({s}): {d.get('error') if isinstance(d, dict) else d}. Check CRM_TOKEN / CRM_EMAIL / CRM_PASSWORD.")


def new(desk, fields, stage=None, **extra):
    body = {"fields": fields}
    if stage:
        body["stage"] = stage
    body.update(extra)
    s, d = call("POST", f"/api/lines/{desk}/records", body)
    if s == 201:
        created_leads.append(d["id"])
    return s, d


def rec(i):
    return call("GET", f"/api/lines/records/{i}")


def patch(i, body):
    return call("PATCH", f"/api/lines/records/{i}", body)


def main():
    print(f"NIYTRI CRM — IB desks API test suite · {BASE} · run {RUN}\n")
    login()
    ensure_signed_in()
    co = lambda s: f"ZZTEST {RUN} {s}"
    soon = (date.today() + timedelta(days=7)).isoformat()

    print("A. Access and configuration")
    s, _ = call("GET", "/api/lines?vertical=ib", auth=False)
    check("A01", "Signed-out request is refused", s in (401, 403), s)
    s, desks = call("GET", "/api/lines?vertical=ib")
    ids = [x["id"] for x in desks] if isinstance(desks, list) else []
    check("A02", "Four IB desks are listed", set(ids) >= {"ib_eq", "ib_debt", "ib_re", "ib_ecm"}, desks)
    s, cfg = call("GET", "/api/lines/ib_re/config")
    st = [x["id"] for x in cfg.get("stages", [])]
    check("A03", "Real Estate stages are as in the BRD", st[:8] == ["lead", "mandate", "data_received", "teaser", "investor_meeting", "term_sheet", "dd_done", "disbursement"], st)
    s, cfg = call("GET", "/api/lines/ib_ecm/config")
    keys = {f["k"] for f in cfg.get("fields", [])}
    check("A04", "ECM tracker fields present (BRD Part E)", {"transaction_type", "deal_size_cr", "valuation_cr", "fee_pct", "est_fee_cr", "other_advisors", "mandate_status", "pipeline_category", "pending_with"} <= keys, sorted(keys))
    s, _ = call("GET", "/api/lines/ib_unknown/config")
    check("A05", "Unknown desk returns 404", s == 404, s)

    print("\nB. Debt Syndication (non-real estate)")
    ref = f"ZZT/{RUN}/1"
    s, d = new("ib_debt", {"company": {"name": co("Steel Pvt Ltd")}, "sector": "Manufacturing", "facility_type": "Working capital",
                           "mandate_amount_cr": 75, "mandate_ref": ref, "fee_pct": 1.25, "priority": "High",
                           "contact_name": "Test Contact", "contact_designation": "CFO", "next_action": "Collect borrowing sheet", "next_action_date": soon})
    check("B01", "Create with a new company", s == 201 and str(d.get("code", "")).startswith("DS-"), d)
    debt = d.get("id")
    s, d = new("ib_debt", {"company": {"name": co("Other Co")}, "mandate_ref": ref.lower()})
    check("B02", "Duplicate mandate reference refused (case-insensitive)", s == 409, d)
    s, d = new("ib_debt", {})
    check("B03", "Company is required", s == 400, d)
    s, d = patch(debt, {"fields": {"facility_type": "Not an option"}})
    check("B04", "Value outside the dropdown refused", s == 400, d)
    s, d = patch(debt, {"fields": {"fee_pct": 150}})
    check("B05", "Percentage above 100 refused", s == 400, d)
    s, d = patch(debt, {"stage": "hold"})
    check("B06", "On hold without a reason refused", s == 400, d)
    s, d = patch(debt, {"stage": "mandate", "fields": {"mandate_status": "Signed", "lenders": [{"name": "Lender A", "status": "Interested"}, {"name": "Lender B"}, {"name": ""}]}})
    check("B07", "Move to Mandate signed with lenders (blank lender ignored)", s == 200 and d.get("stage") == "mandate" and len(d["fields"]["lenders"]) == 2, d)
    check("B07b", "Lower-case input stored in Title Case (Working Capital, To Approach)", d.get("fields", {}).get("facility_type") == "Working Capital" and d["fields"]["lenders"][1]["status"] == "To Approach", d.get("fields", {}).get("facility_type"))
    s, d = patch(debt, {"stage": "disbursed"})
    check("B08", "Disbursed refused without a first disbursement", s == 400, d)
    earlier = (date.today() - timedelta(days=3)).isoformat()   # disbursement dates can't be in the future
    s, d = patch(debt, {"stage": "disbursed", "fields": {"tranches": [{"date": date.today().isoformat(), "amount_cr": 40, "lender": "Lender A"}, {"date": earlier, "amount_cr": "20"}]}})
    f = d.get("fields", {})
    check("B09", "Disbursed with two tranches → status Won", s == 200 and d.get("status") == "Won", d)
    check("B10", "Disbursed total 60, first disbursement = earliest date", f.get("disbursed_cr") == 60 and f.get("first_disbursement") == earlier, f)
    check("B11", "Success fee = disbursed × fee % (0.75 Cr)", abs((f.get("success_fee_cr") or 0) - 0.75) < 1e-6 and d.get("expected_fee") == 7500000, f)
    s, d = rec(debt)
    ev = [e["action"] for e in d.get("events", [])]
    check("B12", "History has created, edits and stage moves", "created" in ev and ev.count("stage") >= 2 and "edited" in ev, ev)
    check("B13", "Lenders read back from the lenders table", [x["name"] for x in d.get("fields", {}).get("lenders", [])] == ["Lender A", "Lender B"], d.get("fields", {}).get("lenders"))

    s, cfg2 = call("GET", "/api/lines/ib_re/config")
    check("A06", "Names shown in Title Case (desk, stages, options)", cfg2.get("short") == "Real Estate" and any(x["label"] == "Teaser / One-Pager Shared with Investors" for x in cfg2.get("stages", []))
          and "Construction Finance" in next((f["options"] for f in cfg2.get("fields", []) if f["k"] == "type_of_deal"), []), cfg2.get("short"))

    print("\nC. Real Estate Debt")
    s, d = new("ib_re", {"company": {"name": co("Realty LLP")}, "deal_size_cr": 200, "type_of_deal": "Construction Finance", "expected_fee_pct": 1.5,
                         "mandate_signed": "Yes", "project": f"Project {RUN}, Pune"}, stage="data_received")
    check("C01", "Create at Data received", s == 201 and str(d.get("code", "")).startswith("RE-"), d)
    re_id = d.get("id")
    s, d = patch(re_id, {"stage": "hold", "reason": "Waiting for results / financials", "comment": "RERA approval pending"})
    check("C02", "On hold with a reason → status On Hold, reason kept", s == 200 and d.get("status") == "On Hold" and str(d.get("hold_reason")).lower() == "waiting for results / financials", d)
    s, d = call("GET", f"/api/lines/ib_re/records?view=hold&q=Project%20{RUN}")
    check("C03", "On hold view + search finds it", s == 200 and any(r["id"] == re_id for r in d.get("rows", [])), d.get("total"))
    s, d = rec(re_id)
    check("C04", "Yes/No field stored and read back", d.get("fields", {}).get("mandate_signed") == "Yes", d.get("fields"))
    s, d = patch(re_id, {"stage": "investor_meeting", "comment": "Resumed"})
    check("C05", "Leaving On hold clears the hold reason", s == 200 and not d.get("hold_reason") and d.get("status") == "Active", d)

    print("\nD. ECM & Merchant Banking")
    s, d = new("ib_ecm", {"company": {"name": co("Foods Ltd")}, "transaction_type": "IPO", "deal_size_cr": 500, "fee_pct": 2, "advisor_share_pct": 25,
                          "pipeline_category": "Live", "origination": "Direct Approach", "next_action": "Share proposal", "next_action_date": soon}, stage="pitch")
    check("D01", "Create at Proposal submitted", s == 201 and str(d.get("code", "")).startswith("ECM-"), d)
    ecm = d.get("id")
    s, d = rec(ecm)
    f = d.get("fields", {})
    check("D02", "Estimated fee = 500 × 2% = 10 Cr", f.get("est_fee_cr") == 10, f)
    check("D03", "Fee retained after 25% advisor share = 7.5 Cr", f.get("retained_fee_cr") == 7.5 and d.get("expected_fee") == 75000000, f)
    check("D04", "Not convertible before Mandate signed", d.get("can_convert") is False, d.get("can_convert"))
    s, d = patch(ecm, {"stage": "lost"})
    check("D05", "Lost without a reason refused", s == 400, d)
    s, d = call("GET", "/api/lines/ib_ecm/records?view=live")
    check("D06", "Live view contains it", any(r["id"] == ecm for r in d.get("rows", [])), d.get("views"))
    s, d = patch(ecm, {"fields": {"deal_size_cr": 800}})
    s, d = rec(ecm)
    check("D07", "Fee recalculated after deal size change (16 Cr)", d.get("fields", {}).get("est_fee_cr") == 16, d.get("fields"))
    ch = [e for e in d.get("events", []) if e.get("field") == "deal_size_cr"]
    check("D08", "Field change logged from → to", ch and "500" in (ch[0].get("from_value") or "") and "800" in (ch[0].get("to_value") or ""), ch)

    print("\nE. Equity Fundraising + mandate")
    s, d = new("ib_eq", {"company": {"name": co("Solar Pvt Ltd")}, "sector": "Renewable Energy / BESS", "transaction_type": "Primary Fundraise", "potential_raise_cr": 120,
                         "coverage_status": "Active Coverage", "work_status": "Pitching", "fee_pct": 2.5, "next_action": "Share IM draft", "next_action_date": soon})
    check("E01", "Create in coverage", s == 201 and str(d.get("code", "")).startswith("EQ-"), d)
    eq = d.get("id")
    s, d = call("GET", "/api/lines/ib_eq/records?view=potential")
    check("E02", "Appears under Potential fundraises (work status Pitching)", any(r["id"] == eq for r in d.get("rows", [])), d.get("views"))
    s, d = call("POST", f"/api/lines/records/{eq}/convert")
    check("E03", "Mandate refused before Mandate signed", s == 400, d)
    patch(eq, {"stage": "mandate", "comment": "Engagement letter signed"})
    s, d = call("POST", f"/api/lines/records/{eq}/convert")
    check("E04", "Mandate created after Mandate signed", s == 201 and d.get("deal_code"), d)
    if d.get("id"):
        created_deals.append(d["id"])
    s, d = call("POST", f"/api/lines/records/{eq}/convert")
    check("E05", "Second mandate refused", s == 409, d)
    s, d = call("GET", f"/api/workspace/todo?type=follow_up&search=ZZTEST%20{RUN}")
    titles = [x.get("title") for x in d.get("items", [])] if isinstance(d, dict) else []
    check("E06", "Desk follow-ups appear in My Workspace", "Share IM draft" in titles or "Share proposal" in titles, titles[:5])

    print("\nF. Lists, export, admin")
    s, d = call("GET", "/api/lines/ib_debt/records?view=disbursed")
    check("F01", "Disbursed view lists the debt record", any(r["id"] == debt for r in d.get("rows", [])), d.get("views"))
    s, d = call("GET", "/api/lines/ib_debt/records?view=all&due=overdue")
    check("F02", "Overdue filter answers", s == 200 and "rows" in d, s)
    s, d = call("GET", "/api/lines/ib_debt/export.csv?view=disbursed", raw=True)
    check("F03", "CSV export has headers and the record", s == 200 and isinstance(d, str) and "mandate amount" in d.lower() and ref in d, str(d)[:200])
    s, d = call("GET", f"/api/lines/companies/search?q={RUN}")
    check("F04", "Company search finds the test companies", s == 200 and len(d) >= 3, d)
    s, cfg = call("GET", "/api/lines/ib_re/config")
    if cfg.get("can_admin"):
        orig = next(f["options"] for f in cfg["fields"] if f["k"] == "type_of_deal")
        s, d = call("PUT", "/api/lines/ib_re/options/type_of_deal", {"options": orig + [f"ZZTEST {RUN}"]})
        s2, c2 = call("GET", "/api/lines/ib_re/config")
        check("F05", "Admin adds a dropdown value", s == 200 and f"ZZTEST {RUN}" in next(f["options"] for f in c2["fields"] if f["k"] == "type_of_deal"), d)
        call("PUT", "/api/lines/ib_re/options/type_of_deal", {"options": orig})
    else:
        print("  SKIP  F05  Admin dropdown edit (test user is not an administrator)")

    print("\nG. Clean-up")
    if KEEP:
        print(f"  kept {len(created_leads)} records (run {RUN})")
    else:
        ok = all(call("DELETE", f"/api/leads/{i}")[0] in (200, 204) for i in created_leads)
        ok = ok and all(call("DELETE", f"/api/deals/{i}")[0] in (200, 204) for i in created_deals)
        check("G01", f"Test records deleted ({len(created_leads)} opportunities, {len(created_deals)} mandates)", ok)

    passed = sum(1 for r in results if r[2]); failed = [r for r in results if not r[2]]
    print(f"\n{passed}/{len(results)} passed" + (f" — FAILED: {', '.join(r[0] for r in failed)}" if failed else " — all good"))
    sys.exit(1 if failed else 0)


if __name__ == "__main__":
    main()
