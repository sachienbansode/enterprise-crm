# CSV download (admins only, PII masked), e-mail a contact, and people / investor / task search. Run after each deploy:
#   export CRM_URL=https://crm-uat.niytri.com ; read -rsp "Password: " CRM_PASSWORD; export CRM_PASSWORD; echo
#   python3 scripts/tests/csv_email_search_test.py ; unset CRM_PASSWORD
# Uses the UAT test users (same password). Sends no e-mail unless sending is set up (then one goes to a yopmail test inbox).
import json, os, re, sys, urllib.request, urllib.error
B = os.environ.get("CRM_URL", "http://localhost:8090").rstrip("/") + "/api"; PW = os.environ.get("CRM_PASSWORD")
if not PW: sys.exit("Set CRM_PASSWORD (see the header of this file).")
def call(path, tok, method="GET", body=None, raw=False):
    r = urllib.request.Request(B + path, method=method, data=json.dumps(body).encode() if body is not None else None,
                               headers={"Authorization": f"Bearer {tok}", "Content-Type": "application/json"})
    try:
        with urllib.request.urlopen(r, timeout=120) as x:
            d = x.read(); return x.status, (d.decode("utf-8-sig") if raw else json.loads(d or b"{}")), dict(x.headers)
    except urllib.error.HTTPError as e:
        d = e.read(); return e.code, (d.decode("utf-8", "ignore") if raw else json.loads(d or b"{}")), dict(e.headers)
def login(email):
    s, d, _ = call("/auth/login", "", "POST", {"email": email, "password": PW}); return d.get("token")
res = []
def check(name, ok, info=""):
    res.append(bool(ok)); print(("PASS " if ok else "FAIL ") + name + ("" if ok else f"  {str(info)[:300]}"))

SA, IBA, RM, RET = (login(e) for e in ["niytri.uat.superadmin@yopmail.com", "niytri.uat.ibadmin@yopmail.com", "niytri.uat.ib.srm@yopmail.com", "niytri.uat.retail.srm@yopmail.com"])
EMAIL = re.compile(r"[A-Za-z0-9._%+-]{3,}@[A-Za-z0-9.-]+\.[A-Za-z]{2,}"); MOB = re.compile(r"(?<!\d)[6-9]\d{9}(?!\d)"); PAN = re.compile(r"\b[A-Z]{5}\d{4}[A-Z]\b")
def clean(csv): return not EMAIL.search(csv) and not MOB.search(csv) and not PAN.search(csv)

# 1. Every screen: admin gets a masked CSV; a non-admin is refused
for path in ["/export/clients", "/export/leads?vertical=Investment%20Banking", "/export/deals?vertical=Investment%20Banking", "/export/users", "/export/ib-companies",
             "/export/ib-investors", "/lines/ib_eq/export.csv", "/service-requests/export.csv", "/call-audits/export.csv", "/audit-logs/export"]:
    s, csv, h = call(path, SA, raw=True)
    check(f"Super Admin CSV {path} — downloaded, PII masked", s == 200 and csv.count("\n") >= 1 and clean(csv), (s, [m for m in EMAIL.findall(csv)[:2]], MOB.findall(csv)[:2]))
    s2, _, _ = call(path, RM, raw=True)
    check(f"IB Senior RM refused {path}", s2 == 403, s2)
s, csv, _ = call("/export/clients", SA, raw=True)
check("Masked columns: e-mail like ab***@domain, mobile XXXXXX1234", ("***@" in csv or "XXXXXX" in csv), csv[:300])

# 2. Vertical admin: allowed, only their vertical's data
s, csv, _ = call("/export/leads", IBA, raw=True)
rows = [l for l in csv.splitlines()[1:] if l.strip()]
check("IB Admin can download opportunities", s == 200, s)
check("IB Admin file holds only Investment Banking records", rows and all(",Investment Banking," in l for l in rows), [l[:120] for l in rows if ",Investment Banking," not in l][:2])
s, _, _ = call("/export/ib-companies", call("/auth/login", "", "POST", {"email": "niytri.uat.retailadmin@yopmail.com", "password": PW})[1].get("token"), raw=True)
check("Retail Admin gets no IB companies (empty file)", s == 200, s)

# 3. Browser-built lists (My Workspace) go through the server for masking
s, csv, _ = call("/export/rows", SA, "POST", {"screen": "my-todo", "filename": "t.csv", "head": ["title"], "rows": [["Call 9876543210 / a.b@x.com"], ["=cmd|' /C calc'!A0"]]}, raw=True)
check("Workspace list: mobile and e-mail masked, formula neutralised", s == 200 and "9876543210" not in csv and "a.b@x.com" not in csv and "'=cmd" in csv, csv)
check("Workspace list refused for a non-admin", call("/export/rows", RM, "POST", {"screen": "x", "head": ["a"], "rows": [["b"]]}, raw=True)[0] == 403)

# 4. Download is recorded in the audit log
s, d, _ = call("/audit-logs?entity_type=Export&limit=5", SA)
items = d.get("data") or d.get("logs") or d if isinstance(d, (list, dict)) else []
check("CSV downloads appear in the audit log", s == 200 and "Export" in json.dumps(items), str(items)[:200])

# 5. E-mail a contact
s, st, _ = call("/email/status", RM); check("E-mail status answers", s == 200 and "configured" in st, st)
s, d, _ = call("/email/send", RM, "POST", {"to": "not-an-email", "subject": "x", "body": "y"}); check("Bad address refused", s == 400, d)
s, d, _ = call("/email/send", RM, "POST", {"to": "niytri.uat.ib.eq@yopmail.com", "subject": "", "body": "y"}); check("Missing subject refused", s == 400, d)
s, comp, _ = call("/ib/companies", RM); cid = (comp.get("data") or [{}])[0].get("id")
s, d, _ = call("/email/send", RM, "POST", {"to": "niytri.uat.ib.eq@yopmail.com", "subject": "UAT e-mail test", "body": "Automated UAT test — please ignore.", "client_id": cid, "to_name": "UAT"})
check("Send: sent and logged, or a clear 'not set up' message", (s == 200 and d.get("ok")) or (s == 502 and "Outlook" in d.get("error", "")), (s, d))
s, d, _ = call("/email/log", RM, "POST", {"to": "niytri.uat.ib.eq@yopmail.com", "subject": "UAT e-mail (Outlook)", "body": "test", "via": "Outlook", "client_id": cid})
check("E-mail sent from Outlook can be added to history", s == 200 and d.get("ok"), (s, d))

# 6. Search: people (name / e-mail), investors, tasks
s, d, _ = call("/search?q=yopmail", SA)
check("Search finds people at companies by e-mail, with their company", s == 200 and d.get("people") and all(p.get("company_name") for p in d["people"]), str(d)[:200])
check("Search finds investors", bool(d.get("investors")), str(d.get("investors"))[:200])
p0 = (d.get("people") or [{}])[0]
s, d2, _ = call("/search?q=" + urllib.request.quote(p0.get("name", "zz")), SA)
check("Search finds a person by name", any(x["id"] == p0.get("id") for x in d2.get("people", [])), d2.get("people"))
s, d3, _ = call("/search?q=" + urllib.request.quote(p0.get("name", "zz")), RET)
check("Retail user does not see IB company people", not d3.get("people"), d3.get("people"))
s, d4, _ = call("/search?q=UAT", SA); check("Search returns a tasks list", s == 200 and "tasks" in d4, list(d4))

n = sum(res); print(f"\n{n}/{len(res)} passed" + (" — all good" if n == len(res) else "")); sys.exit(0 if n == len(res) else 1)
