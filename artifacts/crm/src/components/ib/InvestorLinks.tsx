import { useCallback, useEffect, useMemo, useState } from "react";
import { Plus, Star, Trash2, X, Loader2, Landmark, Building2, Send, Pencil, Check } from "lucide-react";
import { appConfirm, appToast } from "../../lib/dialog";
import { openRecord } from "../../lib/openRecord";
import { todayIST } from "../../lib/fieldRules";

// Investor / lender mapping for IB transactions (all desks): who was pitched, who rejected and why, who approved how much
// (partial or the full amount), commitments and money in — with totals against the amount being raised and a ★ Final tag.
//   mode "lead"     → one opportunity (desk record): summary + pitch to many investors + desk lenders not yet mapped
//   mode "company"  → Company 360 → Investors: grouped by transaction, with each transaction's totals
//   mode "investor" → Investor page: every company / transaction this investor was pitched for
type Mode = { mode: "investor"; investorId: string } | { mode: "company"; companyId: string } | { mode: "lead"; leadId: string; companyId: string };
const api = async (p: string, method = "GET", body?: any) => {
  const r = await fetch(`/api/ib${p}`, { method, headers: { "Content-Type": "application/json" }, body: body ? JSON.stringify(body) : undefined });
  const j = await r.json().catch(() => ({})); if (!r.ok) throw Object.assign(new Error(j.error || `Error ${r.status}`), { code: j.code, candidates: j.candidates }); return j;
};
const cr = (v: any) => (v == null || v === "" ? "—" : `₹${Number(v).toLocaleString("en-IN", { maximumFractionDigits: 2 })} Cr`);
const d = (v: any) => (v ? new Date(v).toLocaleDateString("en-IN", { day: "2-digit", month: "short", year: "2-digit" }) : "");
const TONE: Record<string, string> = {
  "Approved – full": "bg-emerald-600 text-white", "Approved – partial": "bg-emerald-100 text-emerald-800 dark:bg-emerald-900/40 dark:text-emerald-300",
  Committed: "bg-teal-600 text-white", "Invested / Disbursed": "bg-teal-700 text-white", Rejected: "bg-red-100 text-red-700 dark:bg-red-900/40 dark:text-red-300",
  "Term sheet": "bg-blue-100 text-blue-700 dark:bg-blue-900/40 dark:text-blue-300", "Due diligence": "bg-blue-100 text-blue-700 dark:bg-blue-900/40 dark:text-blue-300",
  "Under evaluation": "bg-indigo-100 text-indigo-700 dark:bg-indigo-900/40 dark:text-indigo-300", "Meeting held": "bg-indigo-100 text-indigo-700 dark:bg-indigo-900/40 dark:text-indigo-300",
  Withdrawn: "bg-gray-200 text-gray-600 dark:bg-gray-800 dark:text-gray-400",
};
const pill = (s: string) => `text-[10.5px] px-1.5 py-0.5 rounded font-medium ${TONE[s] || "bg-gray-100 text-gray-700 dark:bg-gray-800 dark:text-gray-300"}`;
type Opts = { statuses: string[]; reasons: string[]; instruments: string[] };

function Summary({ s }: { s: any }) {
  if (!s) return null;
  const pct = Math.min(100, s.coverage_pct || 0);
  return (
    <div className="rounded-xl bg-gray-50 dark:bg-gray-800/60 p-3 space-y-2">
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-xs">
        <div><div className="text-gray-500">Raising</div><div className="font-semibold text-gray-900 dark:text-white">{cr(s.requested)}</div></div>
        <div><div className="text-gray-500">Approved</div><div className="font-semibold text-emerald-600">{cr(s.approved)}{s.coverage_pct != null ? ` · ${s.coverage_pct}%` : ""}</div>
          {s.coverage_pct > 100 && <div className="text-[11px] font-semibold text-amber-600" title="Investors approved more than the raise (oversubscribed). Commitments stay capped at the deal size.">Oversubscribed {(s.coverage_pct / 100).toFixed(2).replace(/\.?0+$/, "")}×</div>}</div>
        <div><div className="text-gray-500">Committed</div><div className="font-semibold text-teal-600">{cr(s.committed)}</div></div>
        <div><div className="text-gray-500">Still to raise</div><div className={`font-semibold ${s.shortfall ? "text-amber-600" : "text-emerald-600"}`}>{s.shortfall == null ? "—" : s.shortfall ? cr(s.shortfall) : "Fully covered"}</div>
          {s.coverage_pct > 100 && s.requested > 0 && <div className="text-[11px] text-gray-500">Commit up to {cr(s.requested)} in total</div>}</div>
      </div>
      {s.requested ? <div className="h-1.5 rounded-full bg-gray-200 dark:bg-gray-700 overflow-hidden"><div className="h-full bg-emerald-500" style={{ width: `${pct}%` }} /></div> : null}
      <div className="flex flex-wrap gap-1.5 text-[10.5px]">
        <span className="px-1.5 py-0.5 rounded bg-white dark:bg-gray-900 border border-gray-200 dark:border-gray-700">Pitched {s.pitched}</span>
        <span className="px-1.5 py-0.5 rounded bg-indigo-50 text-indigo-700 dark:bg-indigo-900/30 dark:text-indigo-300">In play {s.in_play}</span>
        <span className="px-1.5 py-0.5 rounded bg-emerald-50 text-emerald-700 dark:bg-emerald-900/30 dark:text-emerald-300">Approved full {s.approved_full} · partial {s.approved_partial}</span>
        <span className="px-1.5 py-0.5 rounded bg-teal-50 text-teal-700 dark:bg-teal-900/30 dark:text-teal-300">Committed {s.committed_n}</span>
        <span className="px-1.5 py-0.5 rounded bg-red-50 text-red-700 dark:bg-red-900/30 dark:text-red-300">Rejected {s.rejected}</span>
      </div>
    </div>
  );
}

export default function InvestorLinks(props: Mode) {
  const [data, setData] = useState<any>(null);
  const [edit, setEdit] = useState<any>(null); const [pitch, setPitch] = useState(false); const [linkCo, setLinkCo] = useState(false);
  const url = props.mode === "investor" ? `/investors/${props.investorId}/links` : props.mode === "company" ? `/companies/${props.companyId}/investors` : `/leads/${props.leadId}/investors`;
  const load = useCallback(() => api(url).then(setData).catch(() => setData({ data: [] })), [url]);
  useEffect(() => { load(); }, [load]);
  const opts: Opts = { statuses: data?.statuses || [], reasons: data?.reasons || [], instruments: data?.instruments || [] };
  const rows: any[] = data?.data || [];
  const patch = async (x: any, b: any) => { try { await api(`/investor-links/${x.id}`, "PATCH", b); load(); if (b.is_final) appToast(`${x.investor_name} tagged as Final investor`, "success"); } catch (e: any) { appToast(e.message, "error"); } };
  const del = async (x: any) => { if (await appConfirm({ title: "Remove from the mapping?", message: `${x.investor_name}${x.lead_code ? ` — ${x.lead_code}` : ""}. Its history notes stay.`, confirmLabel: "Remove", tone: "danger" })) { await api(`/investor-links/${x.id}`, "DELETE").catch(() => {}); load(); } };
  // a lender typed on the desk form → the investor-list entry it is (matched), one the user picks among close names, or a new entry
  const mapLender = async (l: any, use?: { id?: string; force?: boolean }) => {
    const approve = l.maps_to.startsWith("Approved");
    try {
      const inv = await api("/investors/quick", "POST", { name: l.lender_name, investor_type: "Bank / NBFC", use_id: use?.id || l.match?.id, force: use?.force });
      const row = await api("/investor-links", "POST", { investor_id: inv.id, client_id: (props as any).companyId, lead_id: (props as any).leadId, status: approve ? "Term sheet" : l.maps_to,
        note: l.note || undefined, reject_reason: l.maps_to === "Rejected" ? "Other" : undefined });
      await load(); if (approve) setEdit({ ...row, status: "Approved – full", __focus: "approved" });
    } catch (e: any) { appToast(e.message, "error"); load(); }
  };
  const groups = useMemo(() => {
    if (props.mode !== "company") return [{ key: "all", rows }];
    const m = new Map<string, any[]>(); for (const r of rows) { const k = r.lead_id || "company"; if (!m.has(k)) m.set(k, []); m.get(k)!.push(r); }
    return [...m.entries()].map(([key, rs]) => ({ key, rows: rs }));
  }, [rows, props.mode]);

  const Row = ({ x }: { x: any }) => (
    <div className={`rounded-lg border px-3 py-2 text-xs ${x.is_final ? "border-amber-400 bg-amber-50/60 dark:bg-amber-900/10" : x.status === "Rejected" ? "border-gray-200 dark:border-gray-800 opacity-75" : "border-gray-200 dark:border-gray-800"}`}>
      <div className="flex items-center gap-2 flex-wrap">
        {props.mode === "investor"
          ? <button onClick={() => window.dispatchEvent(new CustomEvent("company:open", { detail: { id: x.client_id } }))} className="font-semibold text-gray-900 dark:text-white hover:underline flex items-center gap-1"><Building2 className="w-3 h-3" />{x.company_name}</button>
          : <span className="font-semibold text-gray-900 dark:text-white flex items-center gap-1"><Landmark className="w-3 h-3" />{x.investor_name}<span className="font-normal text-gray-500">{x.investor_type ? ` · ${x.investor_type}` : ""}</span></span>}
        {x.lead_code && props.mode === "investor" && <button onClick={() => openRecord("lead", { id: x.lead_id, vertical: x.lead_vertical })} className="font-mono text-violet-600 dark:text-violet-300 underline decoration-dotted">{x.lead_code}</button>}
        <span className={pill(x.status)}>{x.status}</span>
        <span className="ml-auto flex items-center gap-1">
          <button onClick={() => patch(x, { is_final: !x.is_final })} title={x.is_final ? `Final investor${x.final_by ? ` — tagged by ${x.final_by}` : ""} (tap to remove)` : "Tag as Final investor"}
            className={`px-1.5 py-0.5 rounded flex items-center gap-0.5 ${x.is_final ? "bg-amber-500 text-white" : "border border-gray-300 dark:border-gray-700 text-gray-500 hover:border-amber-500 hover:text-amber-600"}`}>
            <Star className="w-3 h-3" fill={x.is_final ? "currentColor" : "none"} />{x.is_final ? "Final" : ""}</button>
          <button onClick={() => setEdit(x)} aria-label="Update" title="Update decision / amounts" className="p-1 text-gray-400 hover:text-indigo-600"><Pencil className="w-3 h-3" /></button>
          <button onClick={() => del(x)} aria-label="Remove" className="p-1 text-gray-400 hover:text-red-500"><Trash2 className="w-3 h-3" /></button>
        </span>
      </div>
      <div className="mt-1 flex flex-wrap gap-x-3 gap-y-0.5 text-gray-600 dark:text-gray-300">
        {x.requested_cr != null && x.approved_cr == null && x.status !== "Rejected" && <span>Pitched for {cr(x.requested_cr)}</span>}
        {x.approved_cr != null && <span className="text-emerald-700 dark:text-emerald-400 font-medium">Approved {cr(x.approved_cr)}{x.requested_cr ? ` of ${cr(x.requested_cr)}` : ""}</span>}
        {x.status === "Rejected" && <span className="text-red-600">Rejected: {x.reject_reason || "—"}</span>}
        {x.instrument && <span>{x.instrument}</span>}{x.valuation_cr != null && <span>Valuation {cr(x.valuation_cr)}</span>}
        {x.pitched_on && <span className="text-gray-500">Pitched {d(x.pitched_on)}</span>}{x.decision_on && <span className="text-gray-500">Decision {d(x.decision_on)}</span>}
        {x.contact_person && <span className="text-gray-500">Contact {x.contact_person}</span>}
      </div>
      {x.terms && <div className="mt-0.5 text-gray-500">Terms: {x.terms}</div>}
      {x.next_step && x.status !== "Rejected" && <div className="mt-0.5 text-indigo-600 dark:text-indigo-300">→ {x.next_step}{x.next_step_date ? ` · ${d(x.next_step_date)}` : ""}</div>}
      {x.note && <div className="mt-0.5 text-gray-500">“{x.note}”</div>}
      {props.mode !== "investor" && x.status !== "Rejected" && !["Approved – full", "Committed", "Invested / Disbursed"].includes(x.status) && (
        <div className="mt-1.5 flex gap-1.5">
          <button onClick={() => setEdit({ ...x, status: "Approved – partial", __focus: "approved" })} className="text-[10.5px] px-2 py-0.5 rounded border border-emerald-300 text-emerald-700 dark:text-emerald-400">Approved…</button>
          <button onClick={() => setEdit({ ...x, status: "Rejected", __focus: "reason" })} className="text-[10.5px] px-2 py-0.5 rounded border border-red-300 text-red-600">Rejected…</button>
        </div>)}
    </div>
  );

  return (
    <div className="space-y-2.5">
      <div className="flex items-center gap-2 flex-wrap">
        <div className="text-xs font-semibold text-gray-700 dark:text-gray-200 flex-1">{props.mode === "investor" ? "Companies & transactions pitched" : "Investor / lender mapping"} ({rows.length})</div>
        {props.mode !== "investor" && <button onClick={() => setPitch(true)} className="text-xs px-2.5 py-1 rounded-lg bg-indigo-600 text-white flex items-center gap-1"><Send className="w-3 h-3" /> Pitch to investors</button>}
        {props.mode === "investor" && <button onClick={() => setLinkCo(true)} className="text-xs text-indigo-600 dark:text-indigo-400 flex items-center gap-1"><Plus className="w-3 h-3" /> Link a company</button>}
      </div>
      {props.mode === "lead" && <Summary s={data?.summary} />}
      {!data ? <div className="text-xs text-gray-500">Loading…</div> : !rows.length && <div className="text-xs text-gray-500">{props.mode === "investor" ? "Not pitched for any company yet." : "No investors pitched yet — use Pitch to investors."}</div>}
      {groups.map(g => (
        <div key={g.key} className="space-y-1.5">
          {props.mode === "company" && <div className="pt-1">
            <div className="text-[11px] font-semibold text-gray-600 dark:text-gray-300">{g.key === "company" ? "Company level (no specific transaction)" : <button onClick={() => openRecord("lead", { id: g.key, vertical: g.rows[0].lead_vertical })} className="hover:underline"><span className="font-mono text-violet-600 dark:text-violet-300">{g.rows[0].lead_code}</span> {g.rows[0].opportunity_name}</button>}</div>
            {g.key !== "company" && data?.summaries?.[g.key] && <div className="mt-1"><Summary s={data.summaries[g.key]} /></div>}
          </div>}
          {g.rows.map((x: any) => <Row key={x.id} x={x} />)}
        </div>
      ))}
      {props.mode === "lead" && (data?.desk_lenders || []).length > 0 && (
        <div className="rounded-lg border border-dashed border-gray-300 dark:border-gray-700 p-2.5 space-y-1.5">
          <div className="text-[11px] text-gray-500">Lenders typed on the desk form, not in this mapping yet:</div>
          {data.desk_lenders.map((l: any) => (
            <div key={l.lender_name} className="text-xs space-y-1 py-1 border-b border-gray-100 dark:border-gray-800 last:border-0">
              <div className="flex items-center gap-2 flex-wrap"><span className="flex-1 text-gray-800 dark:text-gray-200">{l.lender_name} <span className="text-gray-500">· {l.status}</span>
                {l.also_typed?.length ? <span className="text-amber-600"> · also typed as {l.also_typed.join(", ")}</span> : null}</span>
                {l.match ? <button onClick={() => mapLender(l, { id: l.match.id })} className="text-[11px] px-2 py-0.5 rounded border border-indigo-300 text-indigo-600">Add “{l.match.name}” as {l.maps_to}</button>
                  : !l.similar?.length && <button onClick={() => mapLender(l, { force: true })} className="text-[11px] px-2 py-0.5 rounded border border-indigo-300 text-indigo-600">Add as new · {l.maps_to}</button>}
              </div>
              {l.match && l.match.name.toLowerCase() !== l.lender_name.toLowerCase() && <div className="text-[11px] text-gray-500">Matched to “{l.match.name}” in the investor list (same firm — spelling differs).</div>}
              {!l.match && l.similar?.length > 0 && <div className="flex items-center gap-1.5 flex-wrap text-[11px]"><span className="text-amber-600">Looks like:</span>
                {l.similar.map((c: any) => <button key={c.id} onClick={() => mapLender(l, { id: c.id })} className="px-2 py-0.5 rounded border border-amber-400 text-amber-700 dark:text-amber-300">{c.name} ({c.score}%)</button>)}
                <button onClick={() => mapLender(l, { force: true })} className="px-2 py-0.5 rounded border border-gray-300 dark:border-gray-700 text-gray-600 dark:text-gray-300">No — add as new</button></div>}
            </div>))}
        </div>)}
      {edit && <EditLink x={edit} opts={opts} requestedDefault={data?.summary?.requested} onClose={() => setEdit(null)} onSaved={() => { setEdit(null); load(); }} />}
      {pitch && props.mode !== "investor" && <PitchForm companyId={(props as any).companyId} leadId={props.mode === "lead" ? props.leadId : undefined} opts={opts} onClose={() => setPitch(false)} onSaved={() => { setPitch(false); load(); }} />}
      {linkCo && props.mode === "investor" && <LinkCompany investorId={props.investorId} opts={opts} onClose={() => setLinkCo(false)} onSaved={() => { setLinkCo(false); load(); }} />}
    </div>
  );
}

const inp = "w-full px-3 py-2 rounded-lg border border-gray-200 dark:border-gray-700 bg-white dark:bg-gray-800 text-sm text-gray-900 dark:text-white outline-none focus:ring-2 focus:ring-indigo-500";
/** ₹ Cr amount box: plain text (no spinner, the mouse wheel can't change it), digits with up to 2 decimals, commas allowed while typing. */
function Amount({ value, onChange, placeholder, autoFocus, invalid }: { value: any; onChange: (v: string) => void; placeholder?: string; autoFocus?: boolean; invalid?: boolean }) {
  return <input type="text" inputMode="decimal" autoComplete="off" autoFocus={autoFocus} value={value ?? ""} placeholder={placeholder}
    onChange={e => { const v = e.target.value.replace(/[,\s₹]/g, ""); if (v === "" || /^\d{0,7}(\.\d{0,2})?$/.test(v)) onChange(v); }}
    className={`${inp} ${invalid ? "border-red-400 focus:ring-red-400" : ""}`} />;
}
const amountOk = (v: any) => v === "" || v == null || (/^\d{1,7}(\.\d{1,2})?$/.test(String(v)) && Number(v) > 0);
const L = ({ l, children, span }: any) => <label className={`block ${span ? "col-span-2" : ""}`}><span className="text-xs text-gray-500">{l}</span>{children}</label>;
const Sheet = ({ title, onClose, children }: any) => (
  <div className="fixed inset-0 z-[80] bg-black/40 flex items-end sm:items-center justify-center" onMouseDown={e => { if (e.target === e.currentTarget) onClose(); }}>
    <div className="w-full sm:max-w-2xl bg-white dark:bg-gray-900 rounded-t-2xl sm:rounded-2xl p-4 sm:p-5 space-y-3 max-h-[92vh] overflow-y-auto">
      <div className="flex items-center"><div className="flex-1 font-semibold text-gray-900 dark:text-white">{title}</div><button onClick={onClose} aria-label="Close" className="p-1.5 text-gray-500"><X className="w-4 h-4" /></button></div>
      {children}
    </div>
  </div>
);

/** Update one investor's position on the transaction: status, amounts, decision, reason, terms, next step. */
function EditLink({ x, opts, requestedDefault, onClose, onSaved }: { x: any; opts: Opts; requestedDefault?: number | null; onClose: () => void; onSaved: () => void }) {
  const [f, setF] = useState<any>({ ...x, requested_cr: x.requested_cr ?? requestedDefault ?? "", approved_cr: x.approved_cr ?? "", pitched_on: x.pitched_on?.slice?.(0, 10) || "", decision_on: x.decision_on?.slice?.(0, 10) || "", next_step_date: x.next_step_date?.slice?.(0, 10) || "" });
  const [busy, setBusy] = useState(false); const set = (k: string, v: any) => setF((o: any) => ({ ...o, [k]: v }));
  const approvedish = ["Approved – partial", "Approved – full", "Committed", "Invested / Disbursed"].includes(f.status);
  const save = async () => {
    if (![f.requested_cr, f.approved_cr, f.valuation_cr].every(amountOk)) return appToast("Amounts must be numbers above 0 (₹ Cr, up to 2 decimals)", "error");
    if (approvedish && !f.approved_cr) return appToast("Enter the amount approved", "error");
    const t = todayIST(), req = f.requested_cr ? Number(f.requested_cr) : null, ap = f.approved_cr ? Number(f.approved_cr) : null;
    if (f.pitched_on && f.pitched_on > t) return appToast("Pitch date can't be in the future", "error");
    if (f.decision_on && f.decision_on > t) return appToast("Decision date can't be in the future", "error");
    if (f.decision_on && f.pitched_on && f.decision_on < f.pitched_on) return appToast("Decision date can't be before the pitch date", "error");
    if (f.next_step_date && f.next_step_date !== (x.next_step_date || "").slice(0, 10) && f.next_step_date < t) return appToast("Next step date can't be in the past", "error");
    if (requestedDefault != null && req != null && req > requestedDefault) return appToast(`Amount pitched can't be more than the deal size (₹${requestedDefault} Cr)`, "error");
    if (requestedDefault != null && ap != null && ap > requestedDefault) return appToast(`Amount approved can't be more than the deal size (₹${requestedDefault} Cr)`, "error");
    if (req != null && ap != null && ap > req) return appToast(`Amount approved can't be more than the amount pitched (₹${req} Cr)`, "error");
    setBusy(true);
    try { await api(`/investor-links/${x.id}`, "PATCH", { status: f.status, requested_cr: f.requested_cr, approved_cr: f.approved_cr, pitched_on: f.pitched_on || null, decision_on: f.decision_on || null,
      reject_reason: f.reject_reason, instrument: f.instrument, valuation_cr: f.valuation_cr, terms: f.terms, contact_person: f.contact_person, next_step: f.next_step, next_step_date: f.next_step_date || null, note: f.note, is_final: !!f.is_final });
      appToast("Saved", "success"); onSaved(); } catch (e: any) { appToast(e.message, "error"); } finally { setBusy(false); }
  };
  return (
    <Sheet title={`${x.investor_name}${x.lead_code ? ` — ${x.lead_code}` : ""}`} onClose={onClose}>
      <div className="grid grid-cols-2 gap-2">
        <L l="Status" span><select value={f.status} onChange={e => set("status", e.target.value)} className={inp}>{opts.statuses.map(s => <option key={s}>{s}</option>)}</select></L>
        {f.status === "Rejected" && <L l="Why rejected *" span><select autoFocus={x.__focus === "reason"} value={f.reject_reason || ""} onChange={e => set("reject_reason", e.target.value)} className={inp}><option value="">— pick —</option>{opts.reasons.map(s => <option key={s}>{s}</option>)}</select></L>}
        <L l="Amount pitched / requested (₹ Cr)"><Amount value={f.requested_cr} onChange={v => set("requested_cr", v)} invalid={!amountOk(f.requested_cr)} /></L>
        <L l={`Amount approved (₹ Cr)${approvedish ? " *" : ""}`}><Amount autoFocus={x.__focus === "approved"} value={f.approved_cr} onChange={v => set("approved_cr", v)} placeholder={approvedish ? "required" : ""} invalid={!amountOk(f.approved_cr)} /></L>
        {approvedish && f.requested_cr && f.approved_cr && <div className="col-span-2 text-[11px] text-emerald-700 dark:text-emerald-400">{Number(f.approved_cr) >= Number(f.requested_cr) ? "Full amount — saved as Approved – full" : `Partial — ${Math.round(Number(f.approved_cr) / Number(f.requested_cr) * 100)}% of the amount requested`}</div>}
        <L l="Pitched on"><input type="date" value={f.pitched_on} min="2000-01-01" max={todayIST()} onChange={e => set("pitched_on", e.target.value)} className={inp} /></L>
        <L l="Decision on"><input type="date" value={f.decision_on} min={f.pitched_on || "2000-01-01"} max={todayIST()} onChange={e => set("decision_on", e.target.value)} className={inp} /></L>
        <L l="Instrument"><select value={f.instrument || ""} onChange={e => set("instrument", e.target.value)} className={inp}><option value="">—</option>{opts.instruments.map(s => <option key={s}>{s}</option>)}</select></L>
        <L l="Valuation / pricing (₹ Cr)"><Amount value={f.valuation_cr ?? ""} onChange={v => set("valuation_cr", v)} invalid={!amountOk(f.valuation_cr)} /></L>
        <L l="Terms / conditions" span><input value={f.terms || ""} onChange={e => set("terms", e.target.value)} className={inp} placeholder="e.g. 11.5% p.a., 5 yrs, security cover 1.5x / board seat" /></L>
        <L l="Contact person at investor"><input value={f.contact_person || ""} onChange={e => set("contact_person", e.target.value)} className={inp} /></L>
        <L l="Next step date"><input type="date" value={f.next_step_date} min={todayIST()} onChange={e => set("next_step_date", e.target.value)} className={inp} /></L>
        <L l="Next step" span><input value={f.next_step || ""} onChange={e => set("next_step", e.target.value)} className={inp} placeholder="e.g. Share data room access" /></L>
        <L l="Note" span><input value={f.note || ""} onChange={e => set("note", e.target.value)} className={inp} /></L>
        <label className="col-span-2 flex items-center gap-2 text-sm text-gray-700 dark:text-gray-300"><input type="checkbox" checked={!!f.is_final} onChange={e => set("is_final", e.target.checked)} />★ Final investor for this transaction</label>
      </div>
      <button onClick={save} disabled={busy} className="w-full py-2.5 rounded-xl bg-indigo-600 text-white text-sm font-semibold flex items-center justify-center gap-2 disabled:opacity-60">{busy ? <Loader2 className="w-4 h-4 animate-spin" /> : <Check className="w-4 h-4" />}Save</button>
    </Sheet>
  );
}

/** Pitch the company / transaction to several investors at once; add a new investor or lender by name if missing. */
function PitchForm({ companyId, leadId, opts, onClose, onSaved }: { companyId: string; leadId?: string; opts: Opts; onClose: () => void; onSaved: () => void }) {
  const [q, setQ] = useState(""); const [all, setAll] = useState<any[]>([]); const [sel, setSel] = useState<Record<string, any>>({});
  const [opps, setOpps] = useState<any[]>([]); const [lead, setLead] = useState(leadId || "");
  const [f, setF] = useState<any>({ pitched_on: new Date().toISOString().slice(0, 10), requested_cr: "", instrument: "", next_step: "", next_step_date: "", note: "" });
  const [dealSize, setDealSize] = useState<number | null>(null);
  const [newType, setNewType] = useState("PE / VC"); const [busy, setBusy] = useState(false);
  useEffect(() => { fetch("/api/ib/investors").then(r => r.json()).then(dd => setAll(dd.data || [])).catch(() => {}); }, []);
  useEffect(() => {   // the transaction's deal size → default amount pitched
    if (!lead) { setDealSize(null); return; }
    fetch(`/api/ib/leads/${lead}/investors`).then(r => r.json()).then(dd => { const v = dd.summary?.requested ?? null; setDealSize(v); setF((o: any) => o.requested_cr ? o : { ...o, requested_cr: v != null ? String(v) : "" }); }).catch(() => {});
  }, [lead]);
  useEffect(() => { if (!leadId) fetch(`/api/ib/companies/${companyId}`).then(r => r.json()).then(dd => setOpps((dd.opportunities || []).filter((o: any) => String(o.business_line || "").startsWith("ib_")))).catch(() => {}); }, [companyId, leadId]);
  const list = all.filter(i => !q.trim() || `${i.name} ${i.investor_type} ${(i.sectors || []).join(" ")} ${i.city}`.toLowerCase().includes(q.toLowerCase())).slice(0, 60);
  const exact = all.some(i => i.name.toLowerCase() === q.trim().toLowerCase());
  const [similar, setSimilar] = useState<any[] | null>(null);
  const addNew = async (force = false) => {
    try {
      const inv = await api("/investors/quick", "POST", { name: q.trim(), investor_type: newType, force });
      if (inv.matched) appToast(`Already in the list as “${inv.name}” — selected`, "info");
      setAll(a => a.some(x => x.id === inv.id) ? a : [inv, ...a]); setSel(s => ({ ...s, [inv.id]: inv })); setQ(""); setSimilar(null);
    } catch (e: any) { if (e.code === "SIMILAR") setSimilar(e.candidates || []); else appToast(e.message, "error"); }
  };
  const save = async () => {
    const ids = Object.keys(sel); if (!ids.length) return appToast("Pick at least one investor", "error");
    if (!amountOk(f.requested_cr)) return appToast("Amount pitched must be a number above 0 (₹ Cr, up to 2 decimals)", "error");
    if (f.pitched_on > todayIST()) return appToast("Pitch date can't be in the future", "error");
    if (f.next_step_date && f.next_step_date < todayIST()) return appToast("Next step date can't be in the past", "error");
    if (dealSize != null && f.requested_cr && Number(f.requested_cr) > dealSize) return appToast(`Amount pitched can't be more than the deal size (₹${dealSize} Cr)`, "error");
    setBusy(true);
    try { const r = await api("/investor-links/bulk", "POST", { investor_ids: ids, client_id: companyId, lead_id: lead || null, ...f, requested_cr: f.requested_cr || null, next_step_date: f.next_step_date || null });
      appToast(`Pitched to ${r.added}${r.skipped ? ` (${r.skipped} already in the mapping)` : ""}`, "success"); onSaved(); } catch (e: any) { appToast(e.message, "error"); } finally { setBusy(false); }
  };
  return (
    <Sheet title="Pitch to investors" onClose={onClose}>
      {!leadId && <L l="Transaction"><select value={lead} onChange={e => setLead(e.target.value)} className={inp}><option value="">Company level (no specific transaction)</option>{opps.map(o => <option key={o.id} value={o.id}>{o.lead_code} — {o.name}</option>)}</select></L>}
      <input value={q} onChange={e => setQ(e.target.value)} placeholder="Search investors / lenders — name, type, sector, city" className={inp} />
      {q.trim().length > 2 && !exact && <div className="flex gap-2 items-center text-xs"><span className="flex-1 text-gray-500">Not in the list?</span>
        <select value={newType} onChange={e => setNewType(e.target.value)} className="text-xs border rounded px-1 py-1 dark:bg-gray-800 dark:border-gray-700">{["PE / VC", "AIF", "Family Office", "Bank / NBFC", "Mutual Fund", "Insurance", "FPI", "HNI", "Corporate", "Other"].map(x => <option key={x}>{x}</option>)}</select>
        <button onClick={() => addNew()} className="px-2 py-1 rounded border border-indigo-300 text-indigo-600">Add “{q.trim()}”</button></div>}
      {similar && <div className="rounded-lg border border-amber-300 bg-amber-50 dark:bg-amber-900/20 p-2 text-xs space-y-1.5">
        <div className="text-amber-800 dark:text-amber-300">Similar names are already in the list — is it one of these?</div>
        <div className="flex flex-wrap gap-1.5">{similar.map(c => <button key={c.id} onClick={() => { const it = all.find(x => x.id === c.id) || c; setSel(s => ({ ...s, [c.id]: it })); setQ(""); setSimilar(null); }} className="px-2 py-0.5 rounded border border-amber-400">{c.name} ({c.score}%)</button>)}
          <button onClick={() => addNew(true)} className="px-2 py-0.5 rounded border border-gray-300 dark:border-gray-700">No — add “{q.trim()}” as new</button></div></div>}
      {Object.keys(sel).length > 0 && <div className="flex flex-wrap gap-1">{Object.values(sel).map((i: any) => <button key={i.id} onClick={() => setSel(s => { const n = { ...s }; delete n[i.id]; return n; })} className="text-[11px] px-2 py-0.5 rounded-full bg-indigo-600 text-white">{i.name} ✕</button>)}</div>}
      <div className="max-h-52 overflow-y-auto rounded-lg border border-gray-200 dark:border-gray-800 divide-y divide-gray-100 dark:divide-gray-800">
        {list.map(i => <label key={i.id} className="flex items-center gap-2 px-3 py-2 text-sm cursor-pointer hover:bg-gray-50 dark:hover:bg-gray-800">
          <input type="checkbox" checked={!!sel[i.id]} onChange={e => setSel(s => { const n = { ...s }; if (e.target.checked) n[i.id] = i; else delete n[i.id]; return n; })} />
          <span className="flex-1 text-gray-900 dark:text-white">{i.name}<span className="text-xs text-gray-500"> · {i.investor_type}{i.ticket_min_cr != null || i.ticket_max_cr != null ? ` · ticket ${i.ticket_min_cr ?? "?"}–${i.ticket_max_cr ?? "?"} Cr` : ""}</span></span></label>)}
        {!list.length && <div className="px-3 py-3 text-xs text-gray-500">No match.</div>}
      </div>
      <div className="grid grid-cols-2 gap-2">
        <L l="Amount pitched (₹ Cr)"><Amount value={f.requested_cr} onChange={v => setF({ ...f, requested_cr: v })} placeholder={dealSize != null ? `Deal size ${dealSize}` : "e.g. 50"} invalid={!amountOk(f.requested_cr)} /></L>
        <L l="Pitched on"><input type="date" value={f.pitched_on} min="2000-01-01" max={todayIST()} onChange={e => setF({ ...f, pitched_on: e.target.value })} className={inp} /></L>
        <L l="Instrument" span><select value={f.instrument} onChange={e => setF({ ...f, instrument: e.target.value })} className={inp}><option value="">—</option>{opts.instruments.map(s => <option key={s}>{s}</option>)}</select></L>
        <L l="Next step" span><input value={f.next_step} onChange={e => setF({ ...f, next_step: e.target.value })} className={inp} placeholder="e.g. Follow up on teaser" /></L>
        <L l="Next step date"><input type="date" value={f.next_step_date} min={todayIST()} onChange={e => setF({ ...f, next_step_date: e.target.value })} className={inp} /></L>
        <L l="Note"><input value={f.note} onChange={e => setF({ ...f, note: e.target.value })} className={inp} /></L>
      </div>
      <button onClick={save} disabled={busy} className="w-full py-2.5 rounded-xl bg-indigo-600 text-white text-sm font-semibold flex items-center justify-center gap-2 disabled:opacity-60">{busy && <Loader2 className="w-4 h-4 animate-spin" />}Pitch to {Object.keys(sel).length || ""} investor{Object.keys(sel).length === 1 ? "" : "s"}</button>
    </Sheet>
  );
}

/** From the Investor page: link this investor to a company (optionally one of its transactions). */
function LinkCompany({ investorId, opts, onClose, onSaved }: { investorId: string; opts: Opts; onClose: () => void; onSaved: () => void }) {
  const [q, setQ] = useState(""); const [hits, setHits] = useState<any[]>([]); const [pick, setPick] = useState<any>(null); const [opps, setOpps] = useState<any[]>([]);
  const [f, setF] = useState<any>({ status: "Pitched", lead_id: "", note: "" }); const [busy, setBusy] = useState(false);
  useEffect(() => { const h = setTimeout(() => { if (q.trim().length < 2) { setHits([]); return; } fetch(`/api/ib/companies?search=${encodeURIComponent(q)}`).then(r => r.json()).then(dd => setHits((dd.data || []).slice(0, 8))).catch(() => {}); }, 250); return () => clearTimeout(h); }, [q]);
  useEffect(() => { if (!pick) { setOpps([]); return; } fetch(`/api/ib/companies/${pick.id}`).then(r => r.json()).then(dd => setOpps((dd.opportunities || []).filter((o: any) => String(o.business_line || "").startsWith("ib_")))).catch(() => {}); }, [pick]);
  const save = async () => {
    if (!pick) return appToast("Pick the company", "error"); setBusy(true);
    try { await api("/investor-links", "POST", { investor_id: investorId, client_id: pick.id, lead_id: f.lead_id || null, status: f.status, note: f.note, reject_reason: f.status === "Rejected" ? f.reject_reason : undefined }); appToast("Linked", "success"); onSaved(); }
    catch (e: any) { appToast(e.message, "error"); } finally { setBusy(false); }
  };
  return (
    <Sheet title="Link a company" onClose={onClose}>
      {pick ? <div className="flex items-center gap-2 px-3 py-2 rounded-lg bg-indigo-50 dark:bg-indigo-900/20 text-sm"><span className="flex-1 font-medium text-gray-900 dark:text-white">{pick.name}</span><button onClick={() => setPick(null)} className="text-xs text-indigo-600">Change</button></div> : <>
        <input autoFocus value={q} onChange={e => setQ(e.target.value)} placeholder="Search companies…" className={inp} />
        <div className="space-y-1">{hits.map(h => <button key={h.id} onClick={() => setPick(h)} className="w-full text-left px-3 py-2 rounded-lg hover:bg-gray-100 dark:hover:bg-gray-800 text-sm text-gray-900 dark:text-white">{h.name}<span className="text-xs text-gray-500"> · {h.client_code}</span></button>)}</div></>}
      <L l="Transaction (optional)"><select value={f.lead_id} onChange={e => setF({ ...f, lead_id: e.target.value })} className={inp} disabled={!pick}><option value="">Company level</option>{opps.map(o => <option key={o.id} value={o.id}>{o.lead_code} — {o.name}</option>)}</select></L>
      <div className="grid grid-cols-2 gap-2">
        <L l="Status"><select value={f.status} onChange={e => setF({ ...f, status: e.target.value })} className={inp}>{opts.statuses.filter(s => !s.startsWith("Approved")).map(s => <option key={s}>{s}</option>)}</select></L>
        {f.status === "Rejected" ? <L l="Why rejected"><select value={f.reject_reason || ""} onChange={e => setF({ ...f, reject_reason: e.target.value })} className={inp}><option value="">—</option>{opts.reasons.map(s => <option key={s}>{s}</option>)}</select></L>
          : <L l="Note"><input value={f.note} onChange={e => setF({ ...f, note: e.target.value })} className={inp} /></L>}
      </div>
      <div className="text-[11px] text-gray-500">Approvals (with amounts) are recorded from the transaction's mapping — tap ✎ on the row after linking.</div>
      <button onClick={save} disabled={busy} className="w-full py-2.5 rounded-xl bg-indigo-600 text-white text-sm font-semibold flex items-center justify-center gap-2 disabled:opacity-60">{busy && <Loader2 className="w-4 h-4 animate-spin" />}Save</button>
    </Sheet>
  );
}
