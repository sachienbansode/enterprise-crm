import { useCallback, useEffect, useState } from "react";
import { Plus, Star, Trash2, X, Loader2, Landmark, Building2 } from "lucide-react";
import { appConfirm, appToast } from "../../lib/dialog";
import { openRecord } from "../../lib/openRecord";

// Investors linked to companies and their transactions (opportunities), with a ★ Final investor tag.
//   mode "investor" → this investor's companies / transactions      (Investor page)
//   mode "company"  → investors linked to this company              (Company 360 → Investors)
//   mode "lead"     → investors on this opportunity                  (desk record)
type Mode = { mode: "investor"; investorId: string } | { mode: "company"; companyId: string } | { mode: "lead"; leadId: string; companyId: string };
const api = async (p: string, method = "GET", body?: any) => {
  const r = await fetch(`/api/ib${p}`, { method, headers: { "Content-Type": "application/json" }, body: body ? JSON.stringify(body) : undefined });
  const j = await r.json().catch(() => ({})); if (!r.ok) throw new Error(j.error || `Error ${r.status}`); return j;
};
const TONE: Record<string, string> = { Committed: "bg-emerald-100 text-emerald-700 dark:bg-emerald-900/40 dark:text-emerald-300", Invested: "bg-emerald-100 text-emerald-700 dark:bg-emerald-900/40 dark:text-emerald-300",
  "Term sheet": "bg-blue-100 text-blue-700 dark:bg-blue-900/40 dark:text-blue-300", "Due diligence": "bg-blue-100 text-blue-700 dark:bg-blue-900/40 dark:text-blue-300",
  Declined: "bg-red-100 text-red-700 dark:bg-red-900/40 dark:text-red-300" };

export default function InvestorLinks(props: Mode & { compact?: boolean }) {
  const [rows, setRows] = useState<any[] | null>(null); const [statuses, setStatuses] = useState<string[]>([]);
  const [adding, setAdding] = useState(false);
  const url = props.mode === "investor" ? `/investors/${props.investorId}/links` : props.mode === "company" ? `/companies/${props.companyId}/investors` : `/leads/${props.leadId}/investors`;
  const load = useCallback(() => api(url).then(d => { setRows(d.data); setStatuses(d.statuses || []); }).catch(() => setRows([])), [url]);
  useEffect(() => { load(); }, [load]);

  const patch = async (x: any, b: any) => { try { await api(`/investor-links/${x.id}`, "PATCH", b); load(); if (b.is_final) appToast(`${x.investor_name} tagged as Final investor`, "success"); } catch (e: any) { appToast(e.message, "error"); } };
  const del = async (x: any) => { if (await appConfirm({ title: "Remove link?", message: `${x.investor_name} ↔ ${x.company_name}${x.lead_code ? ` (${x.lead_code})` : ""}`, confirmLabel: "Remove", tone: "danger" })) { await api(`/investor-links/${x.id}`, "DELETE").catch(() => {}); load(); } };
  const finals = (rows || []).filter(r => r.is_final);

  return (
    <div className="space-y-2">
      <div className="flex items-center gap-2">
        <div className="text-xs font-semibold text-gray-700 dark:text-gray-200 flex-1">{props.mode === "investor" ? "Companies & transactions" : "Investors"} ({rows?.length ?? "…"})
          {finals.length > 0 && <span className="ml-2 text-[10.5px] px-1.5 py-0.5 rounded bg-amber-100 text-amber-700 dark:bg-amber-900/40 dark:text-amber-300">★ {finals.length} final</span>}</div>
        <button onClick={() => setAdding(true)} className="text-xs text-indigo-600 dark:text-indigo-400 flex items-center gap-1"><Plus className="w-3 h-3" /> {props.mode === "investor" ? "Link a company" : "Link an investor"}</button>
      </div>
      {rows && !rows.length && <div className="text-xs text-gray-500">{props.mode === "investor" ? "Not linked to any company yet." : "No investors linked yet."}</div>}
      {(rows || []).map(x => (
        <div key={x.id} className={`rounded-lg border px-3 py-2 text-xs ${x.is_final ? "border-amber-400 bg-amber-50/60 dark:bg-amber-900/10" : "border-gray-200 dark:border-gray-800"}`}>
          <div className="flex items-center gap-2 flex-wrap">
            {props.mode === "investor"
              ? <button onClick={() => window.dispatchEvent(new CustomEvent("company:open", { detail: { id: x.client_id } }))} className="font-semibold text-gray-900 dark:text-white hover:underline flex items-center gap-1"><Building2 className="w-3 h-3" />{x.company_name}</button>
              : <span className="font-semibold text-gray-900 dark:text-white flex items-center gap-1"><Landmark className="w-3 h-3" />{x.investor_name}<span className="font-normal text-gray-500">{x.investor_type ? ` · ${x.investor_type}` : ""}</span></span>}
            {x.lead_code && props.mode !== "lead" && <button onClick={() => openRecord("lead", { id: x.lead_id, vertical: x.lead_vertical })} className="font-mono text-violet-600 dark:text-violet-300 underline decoration-dotted">{x.lead_code}</button>}
            {!x.lead_code && props.mode !== "lead" && <span className="text-gray-400">company level</span>}
            <span className="ml-auto flex items-center gap-1">
              <button onClick={() => patch(x, { is_final: !x.is_final })} title={x.is_final ? `Final investor${x.final_by ? ` — tagged by ${x.final_by}` : ""} (tap to remove)` : "Tag as Final investor"}
                className={`px-1.5 py-0.5 rounded flex items-center gap-0.5 ${x.is_final ? "bg-amber-500 text-white" : "border border-gray-300 dark:border-gray-700 text-gray-500 hover:border-amber-500 hover:text-amber-600"}`}>
                <Star className="w-3 h-3" fill={x.is_final ? "currentColor" : "none"} />{x.is_final ? "Final" : "Final?"}</button>
              <button onClick={() => del(x)} aria-label="Remove link" className="p-1 text-gray-400 hover:text-red-500"><Trash2 className="w-3 h-3" /></button>
            </span>
          </div>
          <div className="flex items-center gap-2 mt-1.5 flex-wrap">
            <select value={x.status} onChange={e => patch(x, { status: e.target.value })} aria-label="Status" className={`text-[11px] rounded px-1.5 py-0.5 border-0 ${TONE[x.status] || "bg-gray-100 text-gray-700 dark:bg-gray-800 dark:text-gray-300"}`}>
              {statuses.map(s => <option key={s}>{s}</option>)}</select>
            {x.amount_cr != null && <span className="text-gray-600 dark:text-gray-300">₹{Number(x.amount_cr).toLocaleString("en-IN")} Cr</span>}
            {x.note && <span className="text-gray-500 truncate max-w-full">“{x.note}”</span>}
          </div>
        </div>
      ))}
      {adding && <LinkForm {...props} statuses={statuses} onClose={() => setAdding(false)} onSaved={() => { setAdding(false); load(); }} />}
    </div>
  );
}

function LinkForm(p: Mode & { statuses: string[]; onClose: () => void; onSaved: () => void }) {
  const [q, setQ] = useState(""); const [hits, setHits] = useState<any[]>([]); const [pick, setPick] = useState<any>(null);
  const [opps, setOpps] = useState<any[]>([]);
  const [f, setF] = useState<any>({ status: "Approached", is_final: false, amount_cr: "", note: "", lead_id: p.mode === "lead" ? p.leadId : "" });
  const [busy, setBusy] = useState(false);
  const findInvestor = p.mode !== "investor";
  useEffect(() => {
    const h = setTimeout(() => {
      if (q.trim().length < 2) { setHits([]); return; }
      fetch(findInvestor ? `/api/ib/investors?search=${encodeURIComponent(q)}` : `/api/ib/companies?search=${encodeURIComponent(q)}`).then(r => r.json()).then(d => setHits((d.data || []).slice(0, 8))).catch(() => {});
    }, 250); return () => clearTimeout(h);
  }, [q, findInvestor]);
  const companyId = p.mode === "investor" ? pick?.id : p.companyId;
  useEffect(() => {
    if (!companyId || p.mode === "lead") { setOpps([]); return; }
    fetch(`/api/ib/companies/${companyId}`).then(r => r.json()).then(d => setOpps((d.opportunities || []).filter((o: any) => String(o.business_line || "").startsWith("ib_")))).catch(() => setOpps([]));
  }, [companyId, p.mode]);
  const save = async () => {
    if (!pick) return appToast(findInvestor ? "Pick the investor" : "Pick the company", "error");
    setBusy(true);
    try {
      await api("/investor-links", "POST", { ...f, investor_id: p.mode === "investor" ? p.investorId : pick.id, client_id: companyId, lead_id: f.lead_id || null });
      appToast("Linked", "success"); p.onSaved();
    } catch (e: any) { appToast(e.message, "error"); } finally { setBusy(false); }
  };
  const inp = "w-full px-3 py-2 rounded-lg border border-gray-200 dark:border-gray-700 bg-white dark:bg-gray-800 text-sm text-gray-900 dark:text-white outline-none focus:ring-2 focus:ring-indigo-500";
  return (
    <div className="fixed inset-0 z-[80] bg-black/40 flex items-end sm:items-center justify-center" onMouseDown={e => { if (e.target === e.currentTarget) p.onClose(); }}>
      <div className="w-full sm:max-w-md bg-white dark:bg-gray-900 rounded-t-2xl sm:rounded-2xl p-4 space-y-3 max-h-[90vh] overflow-y-auto">
        <div className="flex items-center"><div className="flex-1 font-semibold text-gray-900 dark:text-white">{findInvestor ? "Link an investor" : "Link a company"}</div><button onClick={p.onClose} aria-label="Close" className="p-1.5 text-gray-500"><X className="w-4 h-4" /></button></div>
        {pick ? <div className="flex items-center gap-2 px-3 py-2 rounded-lg bg-indigo-50 dark:bg-indigo-900/20 text-sm"><span className="flex-1 font-medium text-gray-900 dark:text-white">{pick.name}</span><button onClick={() => setPick(null)} className="text-xs text-indigo-600">Change</button></div> : <>
          <input autoFocus value={q} onChange={e => setQ(e.target.value)} placeholder={findInvestor ? "Search investors…" : "Search companies…"} className={inp} />
          <div className="space-y-1">{hits.map(h => <button key={h.id} onClick={() => setPick(h)} className="w-full text-left px-3 py-2 rounded-lg hover:bg-gray-100 dark:hover:bg-gray-800 text-sm text-gray-900 dark:text-white">{h.name}<span className="text-xs text-gray-500">{h.investor_type ? ` · ${h.investor_type}` : h.client_code ? ` · ${h.client_code}` : ""}</span></button>)}</div>
        </>}
        {p.mode !== "lead" && <label className="block"><span className="text-xs text-gray-500">Transaction / opportunity (optional)</span>
          <select value={f.lead_id} onChange={e => setF({ ...f, lead_id: e.target.value })} className={inp} disabled={!companyId}><option value="">Company level (no specific transaction)</option>{opps.map(o => <option key={o.id} value={o.id}>{o.lead_code} — {o.name}</option>)}</select></label>}
        <div className="grid grid-cols-2 gap-2">
          <label className="block"><span className="text-xs text-gray-500">Status</span><select value={f.status} onChange={e => setF({ ...f, status: e.target.value })} className={inp}>{p.statuses.map(s => <option key={s}>{s}</option>)}</select></label>
          <label className="block"><span className="text-xs text-gray-500">Amount (₹ Cr)</span><input type="number" value={f.amount_cr} onChange={e => setF({ ...f, amount_cr: e.target.value })} className={inp} /></label>
        </div>
        <label className="block"><span className="text-xs text-gray-500">Note</span><input value={f.note} onChange={e => setF({ ...f, note: e.target.value })} className={inp} /></label>
        <label className="flex items-center gap-2 text-sm text-gray-700 dark:text-gray-300"><input type="checkbox" checked={f.is_final} onChange={e => setF({ ...f, is_final: e.target.checked })} />★ Final investor for this transaction</label>
        <button onClick={save} disabled={busy} className="w-full py-2.5 rounded-xl bg-indigo-600 text-white text-sm font-semibold flex items-center justify-center gap-2 disabled:opacity-60">{busy && <Loader2 className="w-4 h-4 animate-spin" />}Save</button>
      </div>
    </div>
  );
}
