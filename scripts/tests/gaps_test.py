# Gap fixes (24 Dec 2026): IB-only areas, user / NI settings exposure, contact formats, calendar without M365, desk list investors, Title Case.
#   export CRM_URL=https://crm-uat.niytri.com ; read -rsp "Password: " CRM_PASSWORD; export CRM_PASSWORD; echo
#   python3 scripts/tests/gaps_test.py ; unset CRM_PASSWORD
# Bad values are refused (nothing saved). One ZZTEST company is created to check Title Case and is left marked ZZTEST.
import json, os, sys, urllib.request, urllib.error, random, string
B = os.environ.get("CRM_URL", "http://localhost:8090").rstrip("/") + "/api"; PW = os.environ.get("CRM_PASSWORD")
if not PW: sys.exit("Set CRM_PASSWORD (see the header).")
def call(p, tok, b=None, m=None):
    r = urllib.request.Request(B + p, method=m or ("POST" if b is not None else "GET"), data=json.dumps(b).encode() if b is not None else None, headers={"Authorization": f"Bearer {tok}", "Content-Type": "application/json"})
    try:
        with urllib.request.urlopen(r, timeout=60) as x: return x.status, json.loads(x.read() or b"{}")
    except urllib.error.HTTPError as e: return e.code, json.loads(e.read() or b"{}")
login = lambda e: call("/auth/login", "", {"email": e, "password": PW})[1].get("token")
SA, RM, RET, CS = (login(f"niytri.uat.{x}@yopmail.com") for x in ["superadmin", "ib.srm", "retail.srm", "csagent"])
res = []
def check(n, ok, info=""): res.append(bool(ok)); print(("PASS " if ok else "FAIL ") + n + ("" if ok else f"  {str(info)[:180]}"))
s, d = call("/ib/investors", RET); check("Retail user: IB investors refused (403)", s == 403, (s, d))
s, d = call("/ib/dashboard", RET); check("Retail user: IB dashboard refused (403)", s == 403, (s, d))
s, d = call("/ib/investors", RM); check("IB user: investors still listed", s == 200 and isinstance(d.get("data"), list), s)
s, d = call("/admin/users", CS); check("Non-admin: user list has no e-mail / mobile", s == 200 and d and not any("email" in u or "mobile" in u for u in d), str(d)[:120])
s, d = call("/admin/users", SA); check("Super Admin: user list has e-mail", s == 200 and any("email" in u for u in d), s)
s, d = call("/ai/config", RM); check("Non-admin: NI settings hidden (only on / off)", s == 200 and "endpoint_url" not in d and "table_access" not in d and "enabled" in d, list(d)[:6])
s, d = call("/teams/calendar?email=x@y.com", RM); check("Calendar: no error when M365 isn't set up (200 or events)", s == 200, (s, d))
bad = lambda n, sd: check(n, sd[0] == 400, sd)
bad("Client: mobile with 5 digits refused", call("/clients", SA, {"name": "ZZTEST Gap", "type": "Individual", "category": "Retail", "mobile": "12345"}))
bad("Client: bad e-mail refused", call("/clients", SA, {"name": "ZZTEST Gap", "type": "Individual", "category": "Retail", "email": "name@"}))
bad("Client: bad PAN refused", call("/clients", SA, {"name": "ZZTEST Gap", "type": "Individual", "category": "Retail", "pan": "ABC12"}))
bad("Company: bad website refused", call("/ib/companies", RM, {"name": "ZZTEST Gap Co", "website": "not a site"}))
bad("Company: promoter with bad e-mail refused", call("/ib/companies", RM, {"name": "ZZTEST Gap Co", "people": [{"name": "Test Person", "email": "bad@"}]}))
bad("Company: bad CIN refused", call("/ib/companies", RM, {"name": "ZZTEST Gap Co", "cin": "123"}))
bad("Investor: bad contact e-mail refused", call("/ib/investors", RM, {"name": "ZZTEST Gap Inv", "investor_type": "Other", "contact_email": "x@"}))
tag = "".join(random.choice(string.ascii_lowercase) for _ in range(5))
s, d = call("/ib/companies", RM, {"name": f"ZZTEST {tag} lower case industries pvt ltd", "hq_city": "navi mumbai", "website": "www.example.com", "people": [{"name": "rahul mehta", "designation": "chief financial officer", "mobile": "+91 98200 12345"}]})
check("Company with valid contacts saved", s in (200, 201), (s, d))
if s in (200, 201):
    cid = d.get("id") or d.get("company", {}).get("id")
    c = call(f"/ib/companies/{cid}", RM)[1]; c = c.get("company", c)
    check("Title Case: company name", c.get("name", "").endswith("Lower Case Industries Pvt Ltd"), c.get("name"))
    check("Title Case: city", c.get("hq_city") == "Navi Mumbai", c.get("hq_city"))
    check("Company page: last updated by is returned", "updated_by_name" in c, list(c)[:10])
rows = call("/lines/ib_ecm/records?view=all", RM)[1]["rows"]
check("Desk list: investors summary field present", all("inv" in r for r in rows), rows[0].keys() if rows else "no rows")
print(f"\n{sum(res)}/{len(res)} passed" + (" — all good" if all(res) else ""))
sys.exit(0 if all(res) else 1)
