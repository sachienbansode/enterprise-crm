import json, urllib.request, os, time
import random, string
RUN="".join(random.choice(string.ascii_uppercase) for _ in range(6))
# Group client master — one identity, a relationship per business. Run after each deploy:
#   export CRM_URL=https://crm-uat.niytri.com ; read -rsp "Password: " CRM_PASSWORD; export CRM_PASSWORD; echo
#   python3 scripts/tests/group_master_test.py ; unset CRM_PASSWORD
# Creates ZZTEST clients / investors (named with a run number); remove them afterwards with Client Registry → Duplicates or Admin if needed.
B=os.environ.get("CRM_URL","http://localhost:8090").rstrip("/")+"/api"; PW=os.environ.get("CRM_PASSWORD") or os.environ.get("P")
def _login(e):
    r=urllib.request.Request(B+"/auth/login",method="POST",data=json.dumps({"email":e,"password":PW}).encode(),headers={"Content-Type":"application/json"})
    with urllib.request.urlopen(r) as x: return json.loads(x.read())["token"]
T=_login("niytri.uat.superadmin@yopmail.com"); RM=_login("niytri.uat.ib.srm@yopmail.com"); RET=_login("niytri.uat.retail.srm@yopmail.com")
def call(m,p,body=None,tok=T):
    r=urllib.request.Request(B+p,method=m,data=json.dumps(body).encode() if body is not None else None,headers={"Content-Type":"application/json","Authorization":"Bearer "+tok})
    try:
        with urllib.request.urlopen(r) as x: return x.status, json.loads(x.read() or b"null")
    except urllib.error.HTTPError as e:
        try: return e.code, json.loads(e.read() or b"null")
        except Exception: return e.code, None
res=[]
def check(n,ok,info=""): ok=bool(ok); res.append(ok); print("PASS" if ok else "FAIL", n, "" if ok else str(info)[:300])
s,cl=call("GET","/ib/companies?search=Peregrine"); rows=cl if isinstance(cl,list) else cl.get("data",cl.get("companies",[]))
comp=rows[0]["id"]; 
s,c360=call("GET",f"/ib/companies/{comp}"); ppl=c360["people"]; p0=ppl[0]
s,pv=call("GET",f"/parties/{comp}")
check("Company party view: IB issuer relationship + people", s==200 and any(r["role"]=="Company / Issuer" for r in pv["relationships"]) and len(pv["people"])==len(ppl), pv)
# individual client = same human as a company person
email=(p0.get("email") or "zz.person.test@yopmail.com").lower()
if not p0.get("email"): call("PATCH",f"/ib/people/{p0['id']}",{"email":email})
# a re-run reuses the individual client an earlier run created (the same person is never linked to two clients)
prev=next((x for x in pv["people"] if x["id"]==p0["id"] and (x.get("also_client") or {}).get("name","").startswith(p0["name"]+" ZZTEST")), None)
if prev: s,icid=200,prev["also_client"]["id"]; ic={"id":icid}
else:
    s,ic=call("POST","/clients",{"name":p0["name"]+" ZZTEST"+RUN,"type":"Individual","category":"HNI","email":email,"mobile":"9000099991","verticals":["retail"]})
    icid=(ic or {}).get("id") or (ic or {}).get("client",{}).get("id")
check("Individual client created (or reused from an earlier run)", s in (200,201) and icid, (s,ic))
import time; time.sleep(0.5)
s,pv=call("GET",f"/parties/{comp}"); me=[x for x in pv["people"] if x["id"]==p0["id"]][0]
check("Company person shows 'also a client' (same e-mail) — one identity", me["also_client"] and me["also_client"].get("id")==icid, me)
s,pv2=call("GET",f"/parties/{icid}")
check("Individual client shows roles at companies", any(r["company_id"]==comp for r in pv2["roles_at_companies"]) and any(r["business"]=="Retail Broking" for r in pv2["relationships"]), pv2)
# same person at a second company
other=rows[1]["id"] if len(rows)>1 else None
s,all_=call("GET","/ib/companies"); allrows=all_ if isinstance(all_,list) else all_.get("data",all_.get("companies",[]))
other=[x for x in allrows if x["id"]!=comp][0]["id"]
s,np=call("POST",f"/ib/companies/{other}/people",{"name":p0["name"],"designation":"Independent Director","role_type":"Board","email":email})
s,pv3=call("GET",f"/parties/{other}"); np_=[x for x in pv3["people"] if x["id"]==np["id"]][0]
check("Same person at a second company → linked (other companies listed)", any(o["company_id"]==comp for o in np_["other_companies"]) and np_["person_id"]==me["person_id"], np_)
# investor: existing client name → no duplicate
s,fc=call("POST","/clients",{"name":f"ZZTEST Beta{RUN} Capital Fund","type":"Non-Individual","category":"Institutional","verticals":["corporate"]})
fcid=(fc or {}).get("id") or (fc or {}).get("client",{}).get("id")
s,inv=call("POST","/ib/investors",{"name":f"ZZTEST Beta{RUN} Capital Fund Pvt Ltd","investor_type":"AIF","ticket_min_cr":10,"ticket_max_cr":100,"sectors":["Healthcare"],"deal_types":["IPO"]})
s,lk=call("GET",f"/parties/investor/{inv['id']}")
check("New investor links to the existing client (same name, Pvt Ltd ignored) — no duplicate", lk.get("client_id")==fcid, (lk,fcid))
s,pv4=call("GET",f"/parties/{fcid}")
roles={r["role"]+"@"+r["business"] for r in pv4["relationships"]}
check("One party, two relationships: Corporate client + IB investor", "Client@Corporate Broking" in roles and "Investor@Investment Banking" in roles, roles)
s,inv2=call("POST","/ib/investors",{"name":f"ZZTEST Gamma{RUN} Ventures","investor_type":"PE / VC"})
s,lk2=call("GET",f"/parties/investor/{inv2['id']}")
check("New investor with no client → organisation created in the master", lk2.get("client_id"), lk2)
# access
s,_=call("GET",f"/parties/{icid}",tok=RM)
check("IB user can't open a Retail-only client's party", s==404, s)
s,pv5=call("GET",f"/parties/{comp}",tok=RM); me5=[x for x in pv5["people"] if x["id"]==p0["id"]][0]
check("IB user sees the person is a client elsewhere but no details", me5["also_client"]=={"hidden":True}, me5)
s,_=call("GET",f"/parties/{comp}",tok=RET)
check("Retail user can't open an IB-only company", s==404, s)
s,pv6=call("GET",f"/parties/{fcid}",tok=RM)
check("IB user sees only the IB relationship of a multi-business party (+1 other)", all(r["business"]=="Investment Banking" for r in pv6["relationships"]) and pv6["other_businesses"]==1, pv6)
# cleanup
call("DELETE",f"/ib/people/{np['id']}")
for iid in (inv["id"],inv2["id"]): call("DELETE",f"/ib/investors/{iid}")
import sys
n=sum(res); print(f"\n{n}/{len(res)} passed" + (" — all good" if n==len(res) else "")); print("test clients created:", icid, fcid, lk2.get("client_id")); sys.exit(0 if n==len(res) else 1)
