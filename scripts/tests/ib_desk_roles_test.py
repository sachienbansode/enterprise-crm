# IB desk roles — each desk user sees only their desk everywhere. Run after each deploy:
#   export CRM_URL=https://crm-uat.niytri.com ; read -rsp "Password: " CRM_PASSWORD; export CRM_PASSWORD; echo
#   python3 scripts/tests/ib_desk_roles_test.py ; unset CRM_PASSWORD
# Uses niytri.uat.ib.{eq,debt,re,ecm}@yopmail.com (scripts/uat/ib-user-role.sql) and the IB Senior RM test user.
import json, os, sys, urllib.request
B = os.environ.get("CRM_URL", "http://localhost:8090").rstrip("/") + "/api"; PW = os.environ.get("CRM_PASSWORD") or os.environ.get("P")
def call(m, p, body=None, tok=None):
    r = urllib.request.Request(B + p, method=m, data=json.dumps(body).encode() if body is not None else None, headers={"Content-Type": "application/json", **({"Authorization": "Bearer " + tok} if tok else {})})
    try:
        with urllib.request.urlopen(r) as x: return x.status, json.loads(x.read() or b"null")
    except urllib.error.HTTPError as e:
        try: return e.code, json.loads(e.read() or b"null")
        except Exception: return e.code, None
res = []
def check(n, ok, info=""): ok = bool(ok); res.append(ok); print("PASS" if ok else "FAIL", n, "" if ok else str(info)[:250])
tok = lambda e: (call("POST", "/auth/login", {"email": e, "password": PW})[1] or {}).get("token")
srm = tok("niytri.uat.ib.srm@yopmail.com")
_, allr = call("GET", "/leads?vertical=Investment%20Banking&limit=100", tok=srm)
allrows = allr if isinstance(allr, list) else (allr or {}).get("leads", (allr or {}).get("data", []))
by = {}
for r in allrows: by.setdefault(r.get("business_line"), []).append(r)
for desk, email in [("ib_eq", "eq"), ("ib_debt", "debt"), ("ib_re", "re"), ("ib_ecm", "ecm")]:
    t = tok(f"niytri.uat.ib.{email}@yopmail.com")
    if not t: check(f"{desk}: sign in", False, "no token"); continue
    s, lines = call("GET", "/lines", tok=t); ids = [l["id"] for l in (lines if isinstance(lines, list) else lines.get("lines", []))]
    check(f"{desk}: desk list shows only its desk", ids == [desk], ids)
    other = next(d for d in ["ib_eq", "ib_debt", "ib_re", "ib_ecm"] if d != desk)
    check(f"{desk}: another desk's records refused", call("GET", f"/lines/{other}/records", tok=t)[0] in (403, 404))
    s, lr = call("GET", "/leads?vertical=Investment%20Banking&limit=100", tok=t); rows = lr if isinstance(lr, list) else (lr or {}).get("leads", (lr or {}).get("data", []))
    check(f"{desk}: IB opportunities = only its desk", rows and all(r.get("business_line") in (desk, None) for r in rows), {r.get("business_line") for r in rows})
    o = (by.get(other) or [None])[0]
    if o: check(f"{desk}: another desk's record by id → not found", call("GET", f"/leads/{o['id']}", tok=t)[0] == 404)
    s, sr = call("GET", "/search?q=Ltd", tok=t)
    check(f"{desk}: search finds only its desk's opportunities", all(x.get("lead_code", "").split("-")[0] in {"ib_eq": "EQ", "ib_debt": "DS", "ib_re": "RE", "ib_ecm": "ECM"}[desk] or not x.get("lead_code") or x.get("vertical") != "Investment Banking" for x in (sr or {}).get("leads", [])), [x.get("lead_code") for x in (sr or {}).get("leads", [])])
    s, d = call("GET", "/ib/dashboard", tok=t)
    check(f"{desk}: IB dashboard loads", s == 200, s)
    s, me = call("GET", "/auth/me", tok=t)
    check(f"{desk}: page limits (no Overall Dashboard / SRs)", (me.get("pages") or {}).get("OverallDashboard") is False and call("GET", "/service-requests", tok=t)[0] == 403)
s, lines = call("GET", "/lines", tok=srm)
check("Senior RM still sees all 4 desks", len(lines if isinstance(lines, list) else lines.get("lines", [])) == 4)
n = sum(res); print(f"\n{n}/{len(res)} passed" + (" — all good" if n == len(res) else "")); sys.exit(0 if n == len(res) else 1)
