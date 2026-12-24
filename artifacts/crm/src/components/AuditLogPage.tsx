import { useCallback, useEffect, useMemo, useState } from "react";
import { Search, Download, RefreshCw, X, ShieldCheck, ChevronRight, Loader2 } from "lucide-react";

// Admin → Audit Log: who changed what, and when — in plain sentences. Grouped by day, filter by area, person, kind of change and period;
// click an entry for every field's before → after. Ids are shown as names; keys and passwords only as "set · #fingerprint".

const AREAS: [string, string][] = [["", "All"], ["records", "Records"], ["ib", "Investment Banking"], ["compliance", "Compliance"], ["access", "Users & Access"], ["settings", "Settings"], ["ni", "NI"]];
const PERIODS: [string, string][] = [["today", "Today"], ["7", "7 days"], ["30", "30 days"], ["all", "All time"], ["custom", "Custom"]];
const ENTITY: Record<string, string> = {
  client: "Client / company", lead: "Opportunity", deal: "Deal / mandate", service_request: "Service request", interaction: "Call / meeting note", document: "Document",
  company_person: "Promoter / contact", meeting: "Meeting", calendar_event: "Calendar event", note: "Note", investor: "Investor", investor_link: "Investor mapping",
  milestone: "Mandate milestone", roadshow_meeting: "Roadshow meeting", call_audit: "Call audit", pii_masking: "PII masking", Export: "CSV download", Import: "Bulk upload",
  client_merge: "Client merge", user_signout: "Sign-out", User: "Sign-in", user_admin: "User", user_role: "User role", role_mapping: "Role mapping",
  dropdown_value: "Dropdown value", pipeline_stage: "Pipeline stage", app_settings: "App settings", sla_config: "SLA setting", workflow_stage: "Workflow stage",
  vertical_config: "Vertical", integration: "Integration", ai_config: "NI settings", ai_chat: "NI chat", ai_lesson: "NI lesson", desk_options: "Desk dropdown",
};
const TONE: Record<string, string> = { records: "text-blue-600 dark:text-blue-400", ib: "text-amber-600 dark:text-amber-400", compliance: "text-rose-600 dark:text-rose-400", access: "text-violet-600 dark:text-violet-400", settings: "text-teal-600 dark:text-teal-400", ni: "text-fuchsia-600 dark:text-fuchsia-400" };
const AREA_OF: Record<string, string> = {};
for (const [a, list] of Object.entries({ records: ["client", "lead", "deal", "service_request", "interaction", "document", "company_person", "meeting", "calendar_event", "note"], ib: ["investor", "investor_link", "milestone", "roadshow_meeting"],
  compliance: ["call_audit", "pii_masking", "Export", "Import", "client_merge"], access: ["User", "user_admin", "user_role", "role_mapping", "user_signout"],
  settings: ["dropdown_value", "pipeline_stage", "app_settings", "sla_config", "workflow_stage", "vertical_config", "integration", "desk_options"], ni: ["ai_chat", "ai_config", "ai_lesson"] })) for (const e of list) AREA_OF[e] = a;

const FIELD: Record<string, string> = {
  assigned_rm_id: "Owner", rm_id: "RM", owner_id: "Owner", client_id: "Client", lead_id: "Opportunity", deal_id: "Deal", user_id: "User", value_estimate: "Value", expected_close: "Expected close",
  next_action: "Next action", next_action_date: "Next follow-up", role_name: "Role name", permissions: "Permissions", is_active: "Active", mfa_enabled: "MFA", auth_type: "Sign-in type",
  stage_id: "Stage", stage_label: "Stage name", is_won: "Won stage", is_lost: "Lost stage", field_key: "Field", field_label: "Field name", in_sample: "In sample", call_date: "Call date",
  hq_city: "City", cin: "CIN", pan: "PAN", approved_cr: "Approved (₹ Cr)", requested_cr: "Pitched (₹ Cr)", amount_cr: "Amount (₹ Cr)", key_points: "Key points", allow_admin_view: "Admins can see PII",
  allow_owner_view: "Owners can see PII", apply_to_ai: "Mask PII for NI", apply_to_exports: "Mask PII in exports", apply_to_reports: "Mask PII in reports", log_access: "Log PII access",
};
const label = (k: string) => FIELD[k] || k.replace(/_/g, " ").replace(/\b(cr)\b/i, "(₹ Cr)").replace(/^./, c => c.toUpperCase());
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const ISO = /^\d{4}-\d{2}-\d{2}(T[\d:.]+(Z|[+-]\d{2}:?\d{2})?)?$/;
function show(v: any, names: Record<string, string>): string {
  if (v === null || v === undefined || v === "") return "—";
  if (typeof v === "boolean") return v ? "Yes" : "No";
  if (typeof v === "string") {
    if (UUID.test(v)) return names[v] || "(record)";
    if (ISO.test(v)) return v.length <= 10 ? new Date(v).toLocaleDateString("en-IN", { day: "2-digit", month: "short", year: "numeric" }) : new Date(v).toLocaleString("en-IN", { day: "2-digit", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" });
    return v.length > 240 ? v.slice(0, 240) + "…" : v;
  }
  if (Array.isArray(v)) return v.length ? v.map(x => (typeof x === "object" ? (x?.name || x?.title || JSON.stringify(x)) : show(x, names))).join(", ") : "—";
  if (typeof v === "object") {
    const on = Object.entries(v).filter(([, x]) => x === true).map(([k]) => k), off = Object.entries(v).filter(([, x]) => x === false).map(([k]) => k);
    if (on.length + off.length === Object.keys(v).length && Object.keys(v).length) return on.length ? `On: ${on.join(", ")}` : "All off";
    const s = JSON.stringify(v); return s.length > 240 ? s.slice(0, 240) + "…" : s;
  }
  return String(v);
}
const parse = (x: any) => { if (!x) return null; if (typeof x === "object") return x; try { return JSON.parse(x); } catch { return null; } };
function diff(r: any): { k: string; from: any; to: any }[] {
  const a = parse(r.old_value) || {}, b = parse(r.new_value) || {};
  const keys = [...new Set([...Object.keys(a), ...Object.keys(b)])].filter(k => !["id", "created_at", "created_by", "updated_by", "result"].includes(k));
  if (r.details === "CREATE") return keys.filter(k => b[k] !== null && b[k] !== "" && b[k] !== undefined).map(k => ({ k, from: undefined, to: b[k] }));
  if (r.details === "DELETE") return keys.filter(k => a[k] !== null && a[k] !== "" && a[k] !== undefined).map(k => ({ k, from: a[k], to: undefined }));
  return keys.filter(k => JSON.stringify(a[k] ?? null) !== JSON.stringify(b[k] ?? null)).map(k => ({ k, from: a[k], to: b[k] }));
}
function verb(r: any) {
  const d = String(r.details || ""); const t = r.entity_type;
  if (t === "User" && /session/i.test(d)) return "signed in";
  if (t === "Export") return "downloaded a CSV"; if (t === "Import") return "ran a bulk upload";
  if (t === "user_signout") return "signed a user out";
  return d === "CREATE" ? "created" : d === "DELETE" ? "deleted" : d === "UPDATE" ? "changed" : (String(r.action || "").toLowerCase().includes("delete") ? "deleted" : "changed");
}
const dayKey = (d: string) => new Date(d).toDateString();
const dayTitle = (d: string) => { const x = new Date(d), t = new Date(); const y = new Date(); y.setDate(t.getDate() - 1);
  return x.toDateString() === t.toDateString() ? "Today" : x.toDateString() === y.toDateString() ? "Yesterday" : x.toLocaleDateString("en-IN", { weekday: "short", day: "2-digit", month: "short", year: "numeric" }); };
const time = (d: string) => new Date(d).toLocaleTimeString("en-IN", { hour: "2-digit", minute: "2-digit" });
const ymd = (d: Date) => d.toISOString().slice(0, 10);

export default function AuditLogPage() {
  const [area, setArea] = useState(""); const [q, setQ] = useState(""); const [who, setWho] = useState(""); const [change, setChange] = useState("");
  const [period, setPeriod] = useState("30"); const [from, setFrom] = useState(""); const [to, setTo] = useState(""); const [logins, setLogins] = useState(false);
  const [rows, setRows] = useState<any[] | null>(null); const [names, setNames] = useState<Record<string, string>>({}); const [total, setTotal] = useState(0);
  const [page, setPage] = useState(1); const [pages, setPages] = useState(1); const [people, setPeople] = useState<string[]>([]); const [open, setOpen] = useState<any>(null);
  useEffect(() => { fetch("/api/audit-logs/people").then(r => r.json()).then(d => setPeople(Array.isArray(d) ? d : [])).catch(() => {}); }, []);
  const params = useCallback((p: number) => {
    const x = new URLSearchParams({ limit: "50", page: String(p) });
    if (area) x.set("category", area); if (q.trim()) x.set("search", q.trim()); if (who) x.set("user_name", who); if (change) x.set("change", change);
    if (!logins) x.set("hide_logins", "1");
    const now = new Date();
    if (period === "today") x.set("from_date", ymd(now));
    else if (period === "7" || period === "30") { const d = new Date(); d.setDate(d.getDate() - Number(period)); x.set("from_date", ymd(d)); }
    else if (period === "custom") { if (from) x.set("from_date", from); if (to) x.set("to_date", to); }
    return x;
  }, [area, q, who, change, logins, period, from, to]);
  const load = useCallback((p = 1) => {
    setRows(null);
    fetch(`/api/audit-logs?${params(p)}`).then(r => r.json()).then(d => { setRows(d.data || []); setNames(d.names || {}); setTotal(d.total || 0); setPages(d.totalPages || 1); setPage(p); })
      .catch(() => setRows([]));
  }, [params]);
  useEffect(() => { const h = setTimeout(() => load(1), q ? 350 : 0); return () => clearTimeout(h); }, [load]); // eslint-disable-line
  const csv = () => { const x = params(1); x.delete("limit"); x.delete("page"); window.open(`/api/audit-logs/export?${x}`, "_blank"); };
  const groups = useMemo(() => { const g: { day: string; items: any[] }[] = []; for (const r of rows || []) { const k = dayKey(r.created_at); if (!g.length || g[g.length - 1].day !== k) g.push({ day: k, items: [] }); g[g.length - 1].items.push(r); } return g; }, [rows]);
  const chip = (on: boolean) => `h-8 px-3 rounded-full text-[12.5px] border whitespace-nowrap ${on ? "bg-blue-600 border-blue-600 text-white" : "border-slate-300 dark:border-gray-700 text-slate-700 dark:text-gray-300 hover:border-blue-400"}`;
  const sel = "h-9 px-2.5 rounded-lg border border-slate-300 dark:border-gray-700 bg-white dark:bg-gray-900 text-[13px] text-slate-800 dark:text-gray-200";

  return (
    <div className="p-3 sm:p-5 space-y-3 max-w-6xl mx-auto" data-audit-page>
      <div className="flex flex-wrap items-start gap-2">
        <div className="min-w-0 flex-1">
          <h1 className="text-lg font-bold text-slate-900 dark:text-white flex items-center gap-2"><ShieldCheck className="w-5 h-5 text-emerald-600" /> Audit Log</h1>
          <div className="text-[12.5px] text-slate-500">Who changed what, and when — every record, setting, access and download. {total ? `${total.toLocaleString("en-IN")} entries` : ""}</div>
        </div>
        <button onClick={() => load(page)} className="h-9 w-9 rounded-lg border border-slate-300 dark:border-gray-700 flex items-center justify-center text-slate-500" aria-label="Refresh"><RefreshCw className="w-4 h-4" /></button>
        <button onClick={csv} className="h-9 px-3 rounded-lg border border-emerald-500 text-emerald-700 dark:text-emerald-400 text-[13px] font-semibold flex items-center gap-1.5"><Download className="w-4 h-4" /> CSV</button>
      </div>
      <div className="flex flex-wrap gap-1.5">{AREAS.map(([k, l]) => <button key={k} onClick={() => setArea(k)} className={chip(area === k)}>{l}</button>)}</div>
      <div className="flex flex-wrap gap-2 items-center">
        <div className="flex items-center gap-2 h-9 px-3 rounded-lg border border-slate-300 dark:border-gray-700 bg-white dark:bg-gray-900 flex-1 min-w-[200px]">
          <Search className="w-4 h-4 text-slate-400" /><input value={q} onChange={e => setQ(e.target.value)} placeholder="Search a record, code, person…" className="bg-transparent outline-none text-[13px] flex-1 text-slate-800 dark:text-gray-200" />
        </div>
        <select value={who} onChange={e => setWho(e.target.value)} className={sel} aria-label="Who"><option value="">Anyone</option>{people.map(p => <option key={p} value={p}>{p}</option>)}</select>
        <select value={change} onChange={e => setChange(e.target.value)} className={sel} aria-label="Change"><option value="">Any change</option><option value="CREATE">Created</option><option value="UPDATE">Changed</option><option value="DELETE">Deleted</option></select>
        <label className="flex items-center gap-1.5 text-[12.5px] text-slate-600 dark:text-gray-300"><input type="checkbox" checked={logins} onChange={e => setLogins(e.target.checked)} /> Show sign-ins</label>
      </div>
      <div className="flex flex-wrap gap-1.5 items-center">
        {PERIODS.map(([k, l]) => <button key={k} onClick={() => setPeriod(k)} className={chip(period === k)}>{l}</button>)}
        {period === "custom" && <><input type="date" value={from} onChange={e => setFrom(e.target.value)} className={sel} /><span className="text-slate-400 text-xs">to</span><input type="date" value={to} onChange={e => setTo(e.target.value)} className={sel} /></>}
      </div>

      {rows === null ? <div className="py-12 flex justify-center"><Loader2 className="w-6 h-6 animate-spin text-slate-400" /></div>
        : !rows.length ? <div className="py-12 text-center text-sm text-slate-500">Nothing matches these filters.</div>
        : groups.map(g => (
          <div key={g.day}>
            <div className="text-[12px] font-semibold uppercase tracking-wide text-slate-500 mb-1.5 mt-2">{dayTitle(g.items[0].created_at)}</div>
            <div className="rounded-2xl border border-slate-200 dark:border-gray-800 bg-white dark:bg-gray-900 divide-y divide-slate-100 dark:divide-gray-800">
              {g.items.map(r => {
                const ch = diff(r); const a = AREA_OF[r.entity_type] || "records";
                const what = ENTITY[r.entity_type] || label(String(r.entity_type || "record"));
                const isLog = r.entity_type === "Export" || r.entity_type === "Import" || (r.entity_type === "User" && !["CREATE", "UPDATE", "DELETE"].includes(r.details));
                return (
                  <button key={r.id} onClick={() => setOpen(r)} className="w-full text-left px-3.5 py-2.5 flex gap-3 hover:bg-slate-50 dark:hover:bg-gray-800/50" data-audit-row>
                    <div className="w-8 h-8 rounded-full bg-gradient-to-br from-blue-500 to-violet-600 text-white text-[11px] font-bold flex items-center justify-center flex-shrink-0">{String(r.user_name || "S").split(" ").map((x: string) => x[0]).join("").slice(0, 2)}</div>
                    <div className="min-w-0 flex-1">
                      <div className="text-[13.5px] text-slate-800 dark:text-gray-200">
                        <b className="text-slate-900 dark:text-white">{r.user_name || "System"}</b>{r.user_role ? <span className="text-slate-400 text-[12px]"> · {r.user_role}</span> : null}{" "}
                        {verb(r)}{!isLog && <> <span className={`font-semibold ${TONE[a]}`}>{what}</span>{r.record_display ? <> “<span className="text-slate-900 dark:text-white">{r.record_display}</span>”</> : null}{r.entity_code ? <span className="font-mono text-[11.5px] text-slate-500"> {r.entity_code}</span> : null}</>}
                      </div>
                      {isLog ? <div className="text-[12.5px] text-slate-500 truncate">{r.details}</div>
                        : ch.length > 0 && r.details === "UPDATE" ? <div className="flex flex-wrap gap-1 mt-1">{ch.slice(0, 3).map(c => (
                          <span key={c.k} className="text-[12px] rounded-md bg-slate-100 dark:bg-gray-800 px-1.5 py-0.5 text-slate-700 dark:text-gray-300 max-w-full truncate"><b className="font-medium">{label(c.k)}:</b> {show(c.from, names)} → {show(c.to, names)}</span>))}
                          {ch.length > 3 && <span className="text-[12px] text-slate-500">+{ch.length - 3} more</span>}</div>
                        : null}
                    </div>
                    <div className="text-[12px] text-slate-400 whitespace-nowrap flex items-center gap-1">{time(r.created_at)}<ChevronRight className="w-3.5 h-3.5" /></div>
                  </button>);
              })}
            </div>
          </div>))}
      {pages > 1 && <div className="flex items-center justify-between text-[12.5px] text-slate-500 pt-1">
        <span>Page {page} of {pages}</span>
        <div className="flex gap-1.5"><button disabled={page <= 1} onClick={() => load(page - 1)} className="h-8 px-3 rounded-lg border border-slate-300 dark:border-gray-700 disabled:opacity-40">Previous</button>
          <button disabled={page >= pages} onClick={() => load(page + 1)} className="h-8 px-3 rounded-lg border border-slate-300 dark:border-gray-700 disabled:opacity-40">Next</button></div></div>}

      {open && (() => { const ch = diff(open); return (
        <div className="fixed inset-0 z-[80] bg-black/50 flex justify-end" onMouseDown={e => { if (e.target === e.currentTarget) setOpen(null); }}>
          <div className="w-full max-w-xl h-full bg-white dark:bg-gray-950 shadow-2xl flex flex-col" data-audit-detail>
            <div className="px-4 py-3 border-b border-slate-200 dark:border-gray-800 flex items-start gap-2">
              <div className="min-w-0 flex-1">
                <div className="text-[15px] font-semibold text-slate-900 dark:text-white">{ENTITY[open.entity_type] || label(open.entity_type)}{open.record_display ? ` · ${open.record_display}` : ""}</div>
                <div className="text-[12.5px] text-slate-500">{open.user_name || "System"}{open.user_role ? ` (${open.user_role})` : ""} {verb(open)} · {new Date(open.created_at).toLocaleString("en-IN", { weekday: "short", day: "2-digit", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit", second: "2-digit" })}</div>
              </div>
              <button onClick={() => setOpen(null)} aria-label="Close" className="p-1.5 text-slate-400"><X className="w-5 h-5" /></button>
            </div>
            <div className="flex-1 overflow-y-auto p-4 space-y-3">
              {!["CREATE", "UPDATE", "DELETE"].includes(open.details) && <div className="text-[13px] text-slate-700 dark:text-gray-300">{open.details}</div>}
              {ch.length > 0 ? (
                <table className="w-full text-[13px]">
                  <thead><tr className="text-left text-[11.5px] uppercase tracking-wide text-slate-500"><th className="py-1.5 pr-2 w-[30%]">Field</th>{open.details !== "CREATE" && <th className="py-1.5 pr-2">Before</th>}{open.details !== "DELETE" && <th className="py-1.5">{open.details === "CREATE" ? "Value" : "After"}</th>}</tr></thead>
                  <tbody>{ch.map(c => (
                    <tr key={c.k} className="border-t border-slate-100 dark:border-gray-800 align-top">
                      <td className="py-1.5 pr-2 text-slate-500">{label(c.k)}</td>
                      {open.details !== "CREATE" && <td className="py-1.5 pr-2 text-red-700 dark:text-red-300 break-words">{show(c.from, names)}</td>}
                      {open.details !== "DELETE" && <td className="py-1.5 text-emerald-700 dark:text-emerald-300 break-words">{show(c.to, names)}</td>}
                    </tr>))}</tbody>
                </table>) : ["CREATE", "UPDATE", "DELETE"].includes(open.details) ? <div className="text-[13px] text-slate-500">No field details were recorded for this entry.</div> : null}
              <div className="text-[11.5px] text-slate-400 space-y-0.5 border-t border-slate-100 dark:border-gray-800 pt-2">
                {open.entity_code && <div>Code: {open.entity_code}</div>}
                <div>Record id: <span className="font-mono">{open.entity_id}</span></div>
                {open.ip_address && <div>IP: {open.ip_address}</div>}
                <div>Keys and passwords are never stored — a change shows as a new fingerprint (set · #…).</div>
              </div>
            </div>
          </div>
        </div>); })()}
    </div>
  );
}
