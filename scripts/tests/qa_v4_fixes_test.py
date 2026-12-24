# QA v4 fixes + enhancements (24 Dec 2026): ECM pending "Other" note, ECM "why no current work", meeting summary edit, notification targets,
# desk search across all records / other desks / short codes, task history on the opportunity.
#   export CRM_URL=https://crm-uat.niytri.com ; read -rsp "Password: " CRM_PASSWORD; export CRM_PASSWORD; echo
#   python3 scripts/tests/qa_v4_fixes_test.py ; unset CRM_PASSWORD
# Creates one ZZTEST task on an ECM record (completed) and edits nothing else permanently except the pending item / no-work fields of that record.
import json, os, sys, datetime, urllib.request, urllib.error
B = os.environ.get("CRM_URL", "http://localhost:8090").rstrip("/") + "/api"; PW = os.environ.get("CRM_PASSWORD")
if not PW: sys.exit("Set CRM_PASSWORD (see the header).")
def call(p, tok, b=None, m=None):
    r = urllib.request.Request(B + p, method=m or ("POST" if b is not None else "GET"), data=json.dumps(b).encode() if b is not None else None, headers={"Authorization": f"Bearer {tok}", "Content-Type": "application/json"})
    try:
        with urllib.request.urlopen(r, timeout=60) as x: return x.status, json.loads(x.read() or b"{}")
    except urllib.error.HTTPError as e: return e.code, json.loads(e.read() or b"{}")
login = lambda e: call("/auth/login", "", {"email": e, "password": PW})[1].get("token")
RM, CMP, RET = (login(f"niytri.uat.{x}@yopmail.com") for x in ["ib.srm", "compliance", "retail.srm"])
res = []
def check(n, ok, info=""): res.append(bool(ok)); print(("PASS " if ok else "FAIL ") + n + ("" if ok else f"  {str(info)[:200]}"))
cfg = call("/lines/ib_ecm/config", RM)[1]; f = {x["k"]: x for x in cfg["fields"]}
check("ECM: pending note appears only for 'Other'", f.get("pending_note", {}).get("showIf", {}).get("in") == ["Other"], f.get("pending_note"))
check("ECM: 'Why no current work' + comments fields", "no_work_reason" in f and "no_work_comment" in f, list(f)[:5])
check("Equity: comments box next to the reason", "no_work_comment" in {x["k"] for x in call("/lines/ib_eq/config", RM)[1]["fields"]})
rows = call("/lines/ib_ecm/records?view=all", RM)[1]["rows"]; rec = rows[0]
s, d = call(f"/lines/records/{rec['id']}", RM, {"fields": {"pending_item": "Other", "pending_note": ""}}, "PATCH"); check("Pending 'Other' without details refused", s == 400, (s, d))
s, d = call(f"/lines/records/{rec['id']}", RM, {"fields": {"pending_item": "Other", "pending_note": "Board resolution copy"}}, "PATCH"); check("Pending 'Other' with details saved", s == 200, (s, d))
s, d = call(f"/lines/records/{rec['id']}", RM, {"fields": {"no_work_reason": "Timing not right", "no_work_comment": "Revisit after results"}}, "PATCH"); check("ECM no-work reason + comment saved", s == 200, (s, d))
# search
lost = [r for r in call("/lines/ib_ecm/records?view=closed", RM)[1]["rows"]] or [r for r in rows if r.get("lost") or r.get("hold")]
if lost:
    d = call(f"/lines/ib_ecm/records?q={lost[0]['code']}", RM)[1]; check("Search finds a closed / lost / on-hold record by code", any(r["code"] == lost[0]["code"] for r in d["rows"]), d.get("total"))
short = rec["code"].split("-")[0] + "-" + str(int(rec["code"].split("-")[1]) - 1000)
d = call(f"/lines/ib_ecm/records?q={short}", RM)[1]; check(f"Short code {short} finds {rec['code']}", any(r["code"] == rec["code"] for r in d["rows"]), [r["code"] for r in d["rows"]][:3])
d = call(f"/lines/ib_eq/records?q={rec['code']}", RM)[1]; check("Search on another desk points to the right desk", any(e["code"] == rec["code"] and e["desk"] == "ib_ecm" for e in d.get("elsewhere", [])), d.get("elsewhere"))
# notification target
s, d = call(f"/search/record?type=lead&id={rec['id']}", RM); check("Notification target: opportunity resolves", s == 200 and d.get("kind") == "lead", (s, d))
s, d = call(f"/search/record?type=lead&id={rec['id']}", RET); check("Notification target: hidden from a retail user", s == 404, s)
# task history
due = (datetime.date.today() + datetime.timedelta(days=3)).isoformat()
s, t = call("/tasks", RM, {"title": "ZZTEST QA v4 task", "due_date": due, "lead_id": rec["id"]})
tid = t.get("id"); check("Task on the opportunity created", s in (200, 201) and tid, (s, t))
call(f"/workspace/tasks/{tid}", RM, {"comment": "ZZTEST comment from My Workspace"}, "PATCH")
call(f"/workspace/tasks/{tid}", RM, {"status": "Done", "comment": "ZZTEST done with a note"}, "PATCH")
r = call(f"/lines/records/{rec['id']}", RM)[1]
check("Opportunity: Tasks list with trail", any(x["id"] == tid and len(x["trail"]) >= 2 for x in r.get("tasks", [])), [x["title"] for x in r.get("tasks", [])][:3])
check("Opportunity History shows the Workspace comment", any(e.get("action") == "task" and e.get("comment") == "ZZTEST comment from My Workspace" for e in r["events"]))
items = call(f"/activity/lead/{rec['id']}", RM)[1]["items"]
check("Activity shows task completion with comment", any(i["kind"] == "task_event" and i.get("comment") == "ZZTEST done with a note" for i in items))
# meeting summary edit
ms = call("/meetings", RM)[1]; m = next((x for x in ms if x.get("status") == "transcribed"), None) if isinstance(ms, list) else None
if m:
    s, d = call(f"/meetings/{m['id']}/summary", CMP, {"summary": "x y z"}, "PATCH"); check("Meeting summary: view-only role refused", s in (403, 404), s)
    s, d = call(f"/meetings/{m['id']}/title", CMP, {"title": "x"}, "PATCH"); s2, _ = call(f"/meetings/{m['id']}", CMP, {"title": "x"}, "PATCH"); check("Meeting rename: view-only role refused", s2 in (403, 404), s2)
else: print("SKIP meeting checks — no transcribed meeting visible to the IB RM")
print(f"\n{sum(res)}/{len(res)} passed" + (" — all good" if all(res) else ""))
sys.exit(0 if all(res) else 1)
