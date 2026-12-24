# Audit trail (24 Dec 2026): settings / roles / PII / meetings now logged with before → after; Audit Log filters; admins only.
#   export CRM_URL=https://crm-uat.niytri.com ; read -rsp "Password: " CRM_PASSWORD; export CRM_PASSWORD; echo
#   python3 scripts/tests/audit_trail_test.py ; unset CRM_PASSWORD
# Creates, changes and deletes one ZZTEST user role; toggles one PII field off and back on.
import json, os, sys, urllib.request, urllib.error
B = os.environ.get("CRM_URL", "http://localhost:8090").rstrip("/") + "/api"; PW = os.environ.get("CRM_PASSWORD")
if not PW: sys.exit("Set CRM_PASSWORD (see the header).")
def call(p, tok, b=None, m=None):
    r = urllib.request.Request(B + p, method=m or ("POST" if b is not None else "GET"), data=json.dumps(b).encode() if b is not None else None, headers={"Authorization": f"Bearer {tok}", "Content-Type": "application/json"})
    try:
        with urllib.request.urlopen(r, timeout=60) as x: return x.status, json.loads(x.read() or b"{}")
    except urllib.error.HTTPError as e: return e.code, json.loads(e.read() or b"{}")
login = lambda e: call("/auth/login", "", {"email": e, "password": PW})[1].get("token")
SA, RM = login("niytri.uat.superadmin@yopmail.com"), login("niytri.uat.ib.srm@yopmail.com")
res = []
def check(n, ok, info=""): res.append(bool(ok)); print(("PASS " if ok else "FAIL ") + n + ("" if ok else f"  {str(info)[:200]}"))
def latest(t, n=5): return call(f"/audit-logs?category={t}&limit={n}", SA)[1].get("data", [])
s, r = call("/admin/user-roles", SA, {"role_name": "ZZTEST Audit Role", "vertical": "Investment Banking", "description": "audit test", "permissions": {"Leads": True}})
rid = r.get("id"); check("Role created", s in (200, 201) and rid, (s, r))
call(f"/admin/user-roles/{rid}", SA, {"role_name": "ZZTEST Audit Role", "vertical": "Investment Banking", "description": "audit test changed", "permissions": {"Leads": True, "Deals": True}}, "PUT")
call(f"/admin/user-roles/{rid}", SA, m="DELETE")
rows = [x for x in latest("access", 20) if x["record_display"] == "ZZTEST Audit Role"]
kinds = {x["details"] for x in rows}
check("Role create / change / delete all in the Audit Log", {"CREATE", "UPDATE", "DELETE"} <= kinds, kinds)
up = next((x for x in rows if x["details"] == "UPDATE"), {})
check("Change shows before → after (description)", (up.get("old_value") or {}).get("description") == "audit test" and (up.get("new_value") or {}).get("description") == "audit test changed", up.get("changed_fields"))
fields = call("/pii-masking/fields", SA)[1]; f = (fields if isinstance(fields, list) else fields.get("data", []))[0]
call(f"/pii-masking/fields/{f['id']}/toggle", SA, {}, "PATCH"); call(f"/pii-masking/fields/{f['id']}/toggle", SA, {}, "PATCH")
pii = [x for x in latest("compliance", 10) if x["entity_type"] == "pii_masking"]
check("PII masking change logged twice (off and on)", len(pii) >= 2, len(pii))
s, d = call("/audit-logs?category=settings&limit=1", RM); check("Non-admin can't open the Audit Log", s in (401, 403), s)
d = call("/audit-logs?hide_logins=1&limit=50", SA)[1]; check("Sign-ins hidden by default filter", not any(x["entity_type"] == "User" for x in d["data"]), [x["entity_type"] for x in d["data"]][:5])
check("Names map returned for readable ids", isinstance(d.get("names"), dict))
s, p = call("/audit-logs/people", SA); check("People list for the 'who' filter", s == 200 and isinstance(p, list) and len(p) > 0, s)
print(f"\n{sum(res)}/{len(res)} passed" + (" — all good" if all(res) else ""))
sys.exit(0 if all(res) else 1)
