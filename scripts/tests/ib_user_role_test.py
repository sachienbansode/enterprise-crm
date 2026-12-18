import json, urllib.request, os, sys
# IB User role checks — run after each deploy:
#   export CRM_URL=https://crm-uat.niytri.com ; read -rsp "Password: " CRM_PASSWORD; export CRM_PASSWORD; echo
#   python3 scripts/tests/ib_user_role_test.py ; unset CRM_PASSWORD
# Uses the UAT test users niytri.uat.ib.user@yopmail.com (role IB User) and niytri.uat.ib.srm@yopmail.com (Senior RM, for "unchanged" checks).
B=os.environ.get("CRM_URL","http://localhost:8090").rstrip("/")+"/api"
PW=os.environ.get("CRM_PASSWORD") or os.environ.get("P")
IB=os.environ.get("IB_USER_EMAIL","niytri.uat.ib.user@yopmail.com"); SRM=os.environ.get("SRM_EMAIL","niytri.uat.ib.srm@yopmail.com"); SA=os.environ.get("SA_EMAIL","niytri.uat.superadmin@yopmail.com")
def call(m, p, body=None, tok=None, extra=None):
    r=urllib.request.Request(B+p, method=m, data=json.dumps(body).encode() if body is not None else None, headers={"Content-Type":"application/json", **({"Authorization":"Bearer "+tok} if tok else {}), **(extra or {})})
    try:
        with urllib.request.urlopen(r) as x: return x.status, json.loads(x.read() or b"null")
    except urllib.error.HTTPError as e:
        try: return e.code, json.loads(e.read() or b"null")
        except Exception: return e.code, None
res=[]
def check(n, ok, info=""): ok=bool(ok); res.append(ok); print(("PASS" if ok else "FAIL"), n, "" if ok else info)
s,d=call("POST","/auth/login",{"email":IB,"password":PW})
tok=d.get("token") if isinstance(d,dict) else None
check("sign in", s==200 and tok, (s,d))
s,me=call("GET","/auth/me",tok=tok); pg=(me or {}).get("pages") or {}
check("role IB User, vertical IB, page limits on", me["user"]["role"]=="IB User" and me["user"]["vertical"]=="Investment Banking" and pg.get("PageLimits") and pg.get("OverallDashboard") is False and pg.get("AIAssistant") is True, me)
check("Service Requests refused", call("GET","/service-requests",tok=tok)[0]==403)
check("Overall Dashboard data refused", call("GET","/dashboard/analytics",tok=tok)[0]==403)
check("Duplicates (Client Registry tool) refused", call("GET","/clients/duplicates",tok=tok)[0] in (403,))
s,l=call("GET","/lines",tok=tok); check("4 IB desks", s==200 and len(l if isinstance(l,list) else l.get("lines",[]))==4, l)
s,ld=call("GET","/leads?limit=200",tok=tok); rows=ld if isinstance(ld,list) else (ld or {}).get("leads", (ld or {}).get("data",[]))
check("Opportunities: only Investment Banking", s==200 and rows and all(r.get("vertical")=="Investment Banking" for r in rows), {r.get("vertical") for r in rows} if rows else ld)
s,dl=call("GET","/deals?limit=200",tok=tok); rows=dl if isinstance(dl,list) else (dl or {}).get("deals",(dl or {}).get("data",[]))
check("Deals: only Investment Banking", s==200 and all(r.get("vertical")=="Investment Banking" for r in rows), {r.get("vertical") for r in rows})
s,sr=call("GET","/search?q=a",tok=tok); check("Search: no service requests", s==200 and sr.get("srs")==[], sr.get("srs") if isinstance(sr,dict) else sr)
s,g=call("GET","/guide",tok=tok); ids=[t["id"] for t in (g or {}).get("topics",[])]
nav=next((t["text"] for t in g["topics"] if t["id"]=="navigate"),"")
check("Guide: no SR / Client Registry topics, menu text without them", not any(i.startswith("sr-") or i in ("clients","client-new") for i in ids) and "Overall Dashboard" not in nav and "Service Requests" not in nav and "ib-desks" in ids, (ids, nav[:200]))
check("Guide: no other verticals' topics", not any(i in ("opp-new","opp-move","deal-convert") for i in ids), ids)
s,c=call("GET","/lines/ib_ecm/config",tok=tok)
s,r=call("POST","/lines/ib_ecm/records",{"fields":{"company":{"name":"ZZTEST IB Role Co Ltd"},"deal_size_cr":5}},tok=tok); rid=(r or {}).get("id")
check("Can create an IB desk record (write rights)", s in (200,201) and rid, (s,r))
if rid: print("   cleanup: test record deleted" if call("DELETE",f"/leads/{rid}",tok=tok)[0] in (200,204) else f"   note: delete test record {rid} (ZZTEST IB Role Co Ltd) manually")
s,w=call("GET","/workspace/summary",tok=tok); check("My Workspace works", s==200, s)
check("Admin changes refused", call("POST","/admin/user-roles",{"role_name":"ZZ"},tok=tok)[0]==403)
# regression: Senior RM unchanged
srm=(call("POST","/auth/login",{"email":SRM,"password":PW})[1] or {}).get("token")
s,me2=call("GET","/auth/me",tok=srm); check("Senior RM: no page limits (unchanged)", me2.get("pages") is None, me2.get("pages"))
check("Senior RM: Service Requests still open", call("GET","/service-requests",tok=srm)[0]==200)
check("Senior RM: Overall Dashboard data still open", call("GET","/dashboard/analytics",tok=srm)[0]==200)
# Super Admin "View as role"
sa=(call("POST","/auth/login",{"email":SA,"password":PW})[1] or {}).get("token")
VA={"X-View-As-Role":"IB%20User"}
s,me3=call("GET","/auth/me",tok=sa,extra=VA)
check("View as IB User: server applies the role (IB, page limits)", (me3 or {}).get("user",{}).get("role")=="IB User" and (me3 or {}).get("viewAs") and (me3.get("pages") or {}).get("OverallDashboard") is False, me3)
check("View as IB User: Service Requests refused", call("GET","/service-requests",tok=sa,extra=VA)[0]==403)
s,r=call("POST","/lines/ib_ecm/records",{"fields":{"company":{"name":"ZZTEST View As"}}},tok=sa,extra=VA)
check("View as: any change refused (preview only)", s==403 and (r or {}).get("code")=="VIEW_AS_READ_ONLY", (s,r))
s,ld=call("GET","/leads?limit=300",tok=sa,extra={"X-View-As-Role":"Senior%20RM","X-View-As-Vertical":"Retail%20Broking"}); rows=ld if isinstance(ld,list) else (ld or {}).get("leads",(ld or {}).get("data",[]))
check("View as Senior RM · Retail: only Retail data", s==200 and rows and all(x.get("vertical")=="Retail Broking" for x in rows), {x.get("vertical") for x in rows} if rows else ld)
check("Super Admin without View as: unchanged", call("GET","/service-requests",tok=sa)[0]==200)
s,me4=call("GET","/auth/me",tok=srm,extra={"X-View-As-Role":"Super%20Admin"})
check("Non-Super-Admin can't use View as", (me4 or {}).get("user",{}).get("role")=="Senior RM" and not (me4 or {}).get("viewAs"), me4)
n=sum(res); print(f"\n{n}/{len(res)} passed" + (" — all good" if n==len(res) else "")); sys.exit(0 if n==len(res) else 1)
