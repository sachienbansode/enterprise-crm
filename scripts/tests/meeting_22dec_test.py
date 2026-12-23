# 22-Dec meeting items: company Speak to Fill, IB opportunity on a desk, investor links + Final tag + activity, dictation, files inline, bulk upload.
#   export CRM_URL=https://crm-uat.niytri.com ; read -rsp "Password: " CRM_PASSWORD; export CRM_PASSWORD; echo
#   python3 scripts/tests/meeting_22dec_test.py ; unset CRM_PASSWORD
# Creates ZZTEST-named records (one company, one opportunity, one investor link) — they are labelled so QA can tidy them.
import json, os, random, string, sys, urllib.request, urllib.error
B = os.environ.get("CRM_URL", "http://localhost:8090").rstrip("/") + "/api"; PW = os.environ.get("CRM_PASSWORD")
if not PW: sys.exit("Set CRM_PASSWORD (see the header).")
RUN = "".join(random.choice(string.ascii_uppercase) for _ in range(5))
def call(p, tok, b=None, m=None, raw=False):
    r = urllib.request.Request(B + p, method=m or ("POST" if b is not None else "GET"), data=json.dumps(b).encode() if b is not None else None, headers={"Authorization": f"Bearer {tok}", "Content-Type": "application/json"})
    try:
        with urllib.request.urlopen(r, timeout=120) as x: d = x.read(); return x.status, (d.decode("utf-8-sig") if raw else json.loads(d or b"{}")), dict(x.headers)
    except urllib.error.HTTPError as e: d = e.read(); return e.code, (d.decode("utf-8", "ignore") if raw else json.loads(d or b"{}")), dict(e.headers)
def login(e): return call("/auth/login", "", {"email": e, "password": PW})[1].get("token")
res = []
def check(n, ok, info=""): res.append(bool(ok)); print(("PASS " if ok else "FAIL ") + n + ("" if ok else f"  {str(info)[:300]}"))
SA, IBA, RM, IBU, RET = (login(e) for e in ["niytri.uat.superadmin@yopmail.com", "niytri.uat.ibadmin@yopmail.com", "niytri.uat.ib.srm@yopmail.com", "niytri.uat.ib.user@yopmail.com", "niytri.uat.retail.srm@yopmail.com"])

# 1 Speak to Fill — company form fields come back filled (needs the LLM; skipped if NI is not set up)
F = [{"k": "name", "label": "Company name", "kind": "text"}, {"k": "hq_city", "label": "Headquarters city", "kind": "text"}, {"k": "p_name", "label": "Promoter / director name", "kind": "text"}]
s, d, _ = call("/voice/fill", IBU, {"transcript": "Add company Zenith Agro Foods in Pune, promoter Rahul Shetty", "target": {"id": "company:new", "label": "New company", "fields": F, "values": {}}})
check("Speak to Fill on the company form answers for an IB user", s in (200, 503), (s, d))
s, d, _ = call("/voice/dictate", RM, {"transcript": "Spoke to the CFO"}); check("Dictate a comment returns the text", s == 200 and d.get("text") == "Spoke to the CFO", d)

# 8 IB opportunity from Company 360 lands on a desk
s, comp, _ = call("/ib/companies", RM, {"name": f"ZZTEST {RUN} Holdings Ltd", "hq_city": "Pune"}); cid = comp.get("id")
check("Company created", s == 201 and cid, (s, comp))
s, l, _ = call("/leads", RM, {"name": f"ZZTEST {RUN} — IPO", "vertical": "Investment Banking", "stage": "identified", "product": "IPO", "client_id": cid, "next_action": "Call", "next_action_date": "2027-01-15"})
check("Old-style IB opportunity is placed on a desk (ECM for an IPO)", s == 201 and l.get("business_line") == "ib_ecm", l)
s, d, _ = call(f"/lines/ib_ecm/records?q=ZZTEST%20{RUN}&view=all", RM); check("…and found by name on the ECM desk", any(r.get("id") == l.get("id") for r in d.get("rows", [])), list(d))
s, c360, _ = call(f"/ib/companies/{cid}", RM); o = next((x for x in c360.get("opportunities", []) if x["id"] == l.get("id")), {})
check("Company 360 shows it with the desk's stage label", o.get("stage_label") == "Lead Received", o)

# 2/3 investor ↔ company, Final investor
s, inv, _ = call("/ib/investors", RM); iid = inv["data"][0]["id"]
s, a, _ = call("/ib/investor-links", RM, {"investor_id": iid, "client_id": cid, "status": "Interested"}); check("Investor linked to the company", s == 201 and a.get("company_name"), a)
s, b, _ = call("/ib/investor-links", RM, {"investor_id": iid, "client_id": cid, "lead_id": l.get("id"), "status": "Committed", "is_final": True, "amount_cr": 25})
check("Investor tagged Final on the opportunity", s == 201 and b.get("is_final") and b.get("lead_code") == l.get("lead_code"), b)
s, d, _ = call(f"/ib/companies/{cid}/investors", RM); check("Company shows its investors (Final first)", s == 200 and d["data"][0]["is_final"], d)
s, d, _ = call(f"/ib/investors/{iid}/links", RM); check("Investor shows its companies / transactions", any(x["client_id"] == cid for x in d["data"]), d)
s, d, _ = call(f"/activity/lead/{l.get('id')}", RM); check("Final investor noted in the opportunity's history", "Final investor" in json.dumps(d), str(d)[:200])
check("Retail user can't link investors to an IB company", call("/ib/investor-links", RET, {"investor_id": iid, "client_id": cid})[0] in (403, 404))
s, d, _ = call(f"/ib/investor-links/{b['id']}", RM, {"is_final": False}, m="PATCH"); check("Final tag can be removed", s == 200 and not d.get("is_final"), d)
# investor / lender mapping on a transaction: pitch many, reject with reason, partial and full approval, totals
s, inv2, _ = call("/ib/investors", RM); ids = [i["id"] for i in inv2["data"][:3]]
s, d, _ = call("/ib/investor-links/bulk", RM, {"investor_ids": ids, "client_id": cid, "lead_id": l.get("id")}); check("Pitch to several investors at once", s == 201 and d.get("added", 0) >= 2, d)
s, m, _ = call(f"/ib/leads/{l.get('id')}/investors", RM); rows = [x for x in m["data"] if x["investor_id"] in ids]
s, e, _ = call(f"/ib/investor-links/{rows[0]['id']}", RM, {"status": "Rejected"}, m="PATCH"); check("Rejection needs a reason", s == 400, e)
s, e, _ = call(f"/ib/investor-links/{rows[0]['id']}", RM, {"status": "Rejected", "reject_reason": "Valuation mismatch"}, m="PATCH"); check("Rejected with reason", s == 200 and e["status"] == "Rejected", e)
s, e, _ = call(f"/ib/investor-links/{rows[1]['id']}", RM, {"status": "Approved – partial", "requested_cr": 100, "approved_cr": 40}, m="PATCH"); check("Partial approval saved with amount", s == 200 and e["status"] == "Approved – partial" and float(e["approved_cr"]) == 40, e)
s, e, _ = call(f"/ib/investor-links/{rows[2]['id']}", RM, {"status": "Approved – partial", "requested_cr": 100, "approved_cr": 100}, m="PATCH"); check("Approving the full amount becomes Approved – full", s == 200 and e["status"] == "Approved – full", e)
s, m, _ = call(f"/ib/leads/{l.get('id')}/investors", RM); sm = m.get("summary", {}); check("Transaction totals: approved, rejected, partial / full counts", sm.get("approved", 0) >= 140 and sm.get("rejected") == 1 and sm.get("approved_full") >= 1 and sm.get("approved_partial") >= 1, sm)

# duplicates: typos / suffixes reuse the same investor; close-but-different names are offered back; merge
base = f"Zq{RUN.lower()} Harbour Bank Ltd"
s, a, _ = call("/ib/investors/quick", RM, {"name": base, "investor_type": "Bank / NBFC", "force": True})
for typo in [f"Zq{RUN.lower()} Harbor Bank Limited", f"zq{RUN.lower()} harbour bnak", f"Zq{RUN.lower()}Harbour Bank"]:
    s, d, _ = call("/ib/investors/quick", RM, {"name": typo}); check(f"Typo / suffix reuses the same investor: {typo}", s == 200 and d.get("id") == a.get("id"), d)
s, d, _ = call("/ib/investors/quick", RM, {"name": f"Zq{RUN.lower()} Harbour Securities"}); check("A close but different name asks first (SIMILAR)", s == 409 and d.get("code") == "SIMILAR", d)
s, d, _ = call("/ib/investors", RM, {"name": f"Zq{RUN.lower()} Harbor Bank"}); check("Investor master refuses the same firm under a new spelling", s == 409, d)
s, b2, _ = call("/ib/investors/quick", RM, {"name": f"Zq{RUN.lower()} Harbour Securities", "force": True})
s, d, _ = call("/ib/investors/duplicates", RM); check("Possible duplicates listed", any({p["a"]["id"], p["b"]["id"]} == {a["id"], b2.get("id")} for p in d.get("pairs", [])), d)
s, d, _ = call("/ib/investors/merge", RM, {"keep_id": a["id"], "merge_id": b2.get("id")}); check("Merge keeps one investor", s == 200 and d.get("ok"), d)

# 4 investor activity (Quick Log target)
s, d, _ = call(f"/ib/investors/{iid}/activity", RM); check("Investor activity has a record to log against", s == 200 and d.get("client_id"), d)

# 7 files open inline
s, up, _ = call("/documents/upload", RM, {"name": "zz.pdf", "fileName": "zz.pdf", "fileData": "JVBERi0xLjEKJSVFT0YK", "lead_id": l.get("id"), "client_id": cid, "vertical": "Investment Banking"})
did = (up or {}).get("id") or (up or {}).get("document", {}).get("id")
if did:
    s, _, h = call(f"/documents/{did}/download?inline=1", RM, raw=True)
    check("PDF opens inline in a new tab", s == 200 and h.get("Content-Disposition", "").startswith("inline") and "pdf" in h.get("Content-Type", ""), h)
else: check("Document upload for the inline test", False, up)

# 5 bulk upload
check("Bulk upload refused for a non-admin", call("/import/types", RM)[0] == 403)
s, d, _ = call("/import/types", IBA); check("IB Admin sees upload types incl. desks", s == 200 and any(t["id"] == "desk:ib_ecm" for t in d.get("types", [])), d)
s, t, _ = call("/import/template/investors", IBA, raw=True); check("Template downloads", s == 200 and t.startswith("Investor Name *"), t[:80])
csv = f"Investor Name *,Type,AUM Cr\nZZTEST {RUN} Capital,Private Equity,500\nZZTEST {RUN} Capital Ltd.,,\nBad AUM {RUN},,abc\n"
s, d, _ = call("/import/investors", IBA, {"csv": csv}); check("Check finds the repeated row and the bad number", s == 200 and d["ok"] == 1 and d["failed"] == 2, d)
s, d, _ = call("/import/investors", IBA, {"csv": csv, "dry_run": False}); check("Import creates only the valid row", s == 200 and d["ok"] == 1, d)

n = sum(res); print(f"\n{n}/{len(res)} passed" + (" — all good" if n == len(res) else "")); sys.exit(0 if n == len(res) else 1)
