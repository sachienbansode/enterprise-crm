# Field validation: dates (no future / no past / order), amounts (no negatives, within the deal), percentages, investor mapping caps.
#   export CRM_URL=https://crm-uat.niytri.com ; read -rsp "Password: " CRM_PASSWORD; export CRM_PASSWORD; echo
#   python3 scripts/tests/validation_test.py ; unset CRM_PASSWORD
# Every check sends a bad value and expects it to be refused (nothing is saved). One valid follow-up date is saved on an ECM record.
import json, os, sys, datetime, urllib.request, urllib.error
B = os.environ.get("CRM_URL", "http://localhost:8090").rstrip("/") + "/api"; PW = os.environ.get("CRM_PASSWORD")
if not PW: sys.exit("Set CRM_PASSWORD (see the header).")
def call(p, tok, b=None, m=None):
    r = urllib.request.Request(B + p, method=m or ("POST" if b is not None else "GET"), data=json.dumps(b).encode() if b is not None else None, headers={"Authorization": f"Bearer {tok}", "Content-Type": "application/json"})
    try:
        with urllib.request.urlopen(r, timeout=60) as x: return x.status, json.loads(x.read() or b"{}")
    except urllib.error.HTTPError as e: return e.code, json.loads(e.read() or b"{}")
login = lambda e: call("/auth/login", "", {"email": e, "password": PW})[1].get("token")
RM, SA = login("niytri.uat.ib.srm@yopmail.com"), login("niytri.uat.superadmin@yopmail.com")
res = []
def refused(n, sd): s, d = sd; ok = s == 400; res.append(ok); print(("PASS " if ok else "FAIL ") + n + ("" if ok else f"  ({s}) {str(d)[:160]}") + (f"  → {d.get('error','')[:80]}" if ok else ""))
fut = (datetime.date.today() + datetime.timedelta(days=30)).isoformat(); past = (datetime.date.today() - datetime.timedelta(days=30)).isoformat()
ecm = call("/lines/ib_ecm/records?view=all", RM)[1]["rows"][0]
eq = next(r for r in call("/lines/ib_eq/records?view=all", RM)[1]["rows"] if r["fields"].get("potential_raise_cr") and r.get("client_id"))
debt = next(r for r in call("/lines/ib_debt/records?view=all", RM)[1]["rows"] if r["fields"].get("mandate_amount_cr"))
P = lambda rid, f: call(f"/lines/records/{rid}", RM, {"fields": f}, "PATCH")
refused("Desk: lead received date in the future", P(ecm["id"], {"lead_received": fut}))
refused("Desk: next follow-up in the past", P(ecm["id"], {"next_action_date": past}))
refused("Desk: fee % above 25", P(ecm["id"], {"fee_pct": 40}))
refused("Desk: first interaction before the lead was received", P(ecm["id"], {"lead_received": "2026-12-10", "first_interaction": "2026-12-01"}))
refused("Desk: negative deal size", P(ecm["id"], {"deal_size_cr": -5}))
refused("Desk: funds received more than the raise", P(eq["id"], {"funds_received_cr": float(eq["fields"]["potential_raise_cr"]) + 5}))
refused("Desk: disbursement dated in the future", P(debt["id"], {"tranches": [{"date": fut, "amount_cr": 5}]}))
refused("Desk: total disbursed more than the mandate", P(debt["id"], {"tranches": [{"date": past, "amount_cr": float(debt["fields"]["mandate_amount_cr"]) + 1}]}))
s, _ = P(ecm["id"], {"next_action_date": fut}); res.append(s == 200); print(("PASS " if s == 200 else "FAIL ") + "Desk: a future follow-up is accepted")
iid = call("/ib/investors", RM)[1]["data"][0]["id"]; deal = float(eq["fields"]["potential_raise_cr"])
refused("Mapping: pitch date in the future", call("/ib/investor-links/bulk", RM, {"investor_ids": [iid], "client_id": eq["client_id"], "lead_id": eq["id"], "pitched_on": fut}))
refused("Mapping: amount pitched more than the deal size", call("/ib/investor-links/bulk", RM, {"investor_ids": [iid], "client_id": eq["client_id"], "lead_id": eq["id"], "requested_cr": deal + 10}))
call("/ib/investor-links/bulk", RM, {"investor_ids": [iid], "client_id": eq["client_id"], "lead_id": eq["id"]})
lk = next(x for x in call(f"/ib/leads/{eq['id']}/investors", RM)[1]["data"] if x["investor_id"] == iid)
refused("Mapping: approval more than the deal / amount pitched", call(f"/ib/investor-links/{lk['id']}", RM, {"status": "Approved – partial", "approved_cr": deal + 1}, "PATCH"))
refused("Mapping: decision before the pitch", call(f"/ib/investor-links/{lk['id']}", RM, {"decision_on": "2020-01-01", "status": "Rejected", "reject_reason": "Timing"}, "PATCH"))
refused("Mapping: decision date in the future", call(f"/ib/investor-links/{lk['id']}", RM, {"decision_on": fut, "status": "Rejected", "reject_reason": "Timing"}, "PATCH"))
refused("Mapping: next step in the past", call(f"/ib/investor-links/{lk['id']}", RM, {"next_step_date": past}, "PATCH"))
call(f"/ib/investor-links/{lk['id']}", RM, m="DELETE")
lead = call("/leads?vertical=Retail%20Broking&limit=1", SA)[1]["data"][0]["id"]
refused("Opportunity: expected close in the past", call(f"/leads/{lead}", SA, {"expected_close": past}, "PATCH"))
cl = call("/clients?limit=1", SA)[1]["data"][0]["id"]
refused("Client: date of birth in the future", call(f"/clients/{cl}", SA, {"date_of_birth": fut}, "PATCH"))
refused("Task: due date in the past", call("/tasks", RM, {"title": "ZZ validation", "due_date": past}))
refused("Quick Log: a call dated in the future", call("/interactions", RM, {"summary": "ZZ", "occurred_at": fut + "T10:00:00Z", "client_id": eq["client_id"]}))
refused("Investor: ticket min more than max", call("/ib/investors", RM, {"name": "Zq Ticket Check", "ticket_min_cr": 100, "ticket_max_cr": 10}))
refused("Company: incorporated in the future", call(f"/ib/companies/{eq['client_id']}", RM, {"date_of_incorporation": fut}, "PATCH"))
n = sum(res); print(f"\n{n}/{len(res)} passed" + (" — all good" if n == len(res) else "")); sys.exit(0 if n == len(res) else 1)
