import { useMemo, useState } from "react";
import { ChevronDown, RefreshCw, AlertTriangle } from "lucide-react";
import { appToast } from "../../lib/dialog";
import { FieldInput, Sheet, inputCls, type DeskField } from "./DeskFields";

// Create / edit a desk record. Phones: one scrolling page of collapsible sections, the first open; only the company is required.
export function DeskForm({ cfg, record, onClose, onSaved }: { cfg: any; record?: any; onClose: () => void; onSaved: (id: string) => void }) {
  const editing = !!record;
  const fields: DeskField[] = cfg.fields;
  const initial = useMemo(() => {
    const v: Record<string, any> = {};
    for (const f of fields) v[f.k] = record?.fields?.[f.k] ?? (f.kind === "lenders" || f.kind === "tranches" || f.kind === "multi" ? [] : f.core === "priority" ? "Medium" : null);
    return v;
  }, [record, fields]);
  const [v, setV] = useState<Record<string, any>>(initial);
  const [stage, setStage] = useState<string>(cfg.stages.find((s: any) => !s.hold && !s.lost)?.id);
  const [open, setOpen] = useState<Record<string, boolean>>(() => Object.fromEntries(cfg.sections.map((s: string, i: number) => [s, i < 2 || !editing && i < 2])));
  const [busy, setBusy] = useState(false); const [err, setErr] = useState("");
  const set = (k: string, x: any) => setV(o => {
    const n = { ...o, [k]: x };
    const c = fields.find(f => f.kind === "company");   // picking an existing company fills sector / city / website if blank
    if (c && k === c.k && x?.id) for (const [a, b] of [["sector", "sector"], ["city", "city"], ["website", "website"]]) if (!n[a] && x[b] && fields.some(f => f.k === a)) n[a] = x[b];
    return n;
  });
  const companyF = fields.find(f => f.kind === "company")!;
  // live computed values shown under the fields (the server stores them)
  const calc = useMemo(() => {
    const out: Record<string, string> = {};
    const size = Number(v.deal_size_cr), pct = Number(v.fee_pct), share = Number(v.advisor_share_pct) || 0;
    if (cfg.id === "ib_ecm" && v.deal_size_cr && v.fee_pct) { const fee = size * pct / 100; out.est_fee_cr = `₹${fee.toFixed(2)} Cr`; out.retained_fee_cr = `₹${(fee * (100 - share) / 100).toFixed(2)} Cr`; }
    return out;
  }, [v, cfg.id]);
  const changed = () => {
    const o: Record<string, any> = {};
    for (const f of fields) if (!f.computed && JSON.stringify(v[f.k] ?? null) !== JSON.stringify(initial[f.k] ?? null)) o[f.k] = v[f.k];
    return o;
  };
  const save = async () => {
    setErr("");
    if (!v[companyF.k] || !(v[companyF.k].id || String(v[companyF.k].name || "").trim())) { setErr(`${companyF.label} is required`); setOpen(o => ({ ...o, [companyF.section]: true })); return; }
    const body = editing ? { fields: changed() } : { fields: v, stage };
    if (editing && !Object.keys(body.fields).length) { onClose(); return; }
    setBusy(true);
    try {
      const r = await fetch(editing ? `/api/lines/records/${record.id}` : `/api/lines/${cfg.id}/records`, { method: editing ? "PATCH" : "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
      const d = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(d.error || "Could not save");
      appToast(editing ? "Saved" : `${d.code} created`, "success"); onSaved(editing ? record.id : d.id);
    } catch (e: any) { setErr(e.message); } finally { setBusy(false); }
  };
  return (
    <Sheet title={editing ? `Edit ${record.code}` : `New — ${cfg.label}`} sub={editing ? record.company : "Only the company is required — add the rest as you learn it"} onClose={onClose}
      footer={<div className="space-y-2">
        {err && <div className="text-sm text-red-600 dark:text-red-400 flex items-center gap-1.5"><AlertTriangle className="w-4 h-4 flex-shrink-0" />{err}</div>}
        <div className="flex gap-2">
          <button onClick={onClose} className="h-12 px-5 rounded-xl text-slate-600 dark:text-gray-300 text-[15px]">Cancel</button>
          <button onClick={save} disabled={busy} className="flex-1 h-12 rounded-xl bg-blue-600 active:bg-blue-700 text-white text-[15px] font-semibold disabled:opacity-60 flex items-center justify-center gap-2">
            {busy && <RefreshCw className="w-4 h-4 animate-spin" />}{editing ? "Save Changes" : "Create"}</button>
        </div>
      </div>}>
      <div className="p-3 sm:p-4 space-y-3">
        {!editing && (
          <div className="rounded-2xl bg-white dark:bg-gray-900 border border-slate-200 dark:border-gray-800 p-3.5">
            <label className="block text-[13px] font-medium text-slate-600 dark:text-gray-300 mb-1.5">{cfg.stageLabel || "Stage"}</label>
            <select value={stage} onChange={e => setStage(e.target.value)} className={inputCls}>
              {cfg.stages.filter((s: any) => !s.hold && !s.lost && !s.won).map((s: any) => <option key={s.id} value={s.id}>{s.label}</option>)}
            </select>
          </div>
        )}
        {cfg.sections.map((sec: string) => {
          const fs = fields.filter(f => f.section === sec);
          if (!fs.length) return null;
          const filled = fs.filter(f => { const x = v[f.k]; return x != null && x !== "" && !(Array.isArray(x) && !x.length); }).length;
          return (
            <div key={sec} className="rounded-2xl bg-white dark:bg-gray-900 border border-slate-200 dark:border-gray-800 overflow-hidden">
              <button type="button" onClick={() => setOpen(o => ({ ...o, [sec]: !o[sec] }))} className="w-full flex items-center justify-between px-3.5 h-12 text-left">
                <span className="text-[15px] font-semibold text-slate-900 dark:text-white">{sec}</span>
                <span className="flex items-center gap-2 text-xs text-slate-400">{filled ? `${filled}/${fs.length}` : ""}<ChevronDown className={`w-4 h-4 transition-transform ${open[sec] ? "rotate-180" : ""}`} /></span>
              </button>
              {open[sec] && (
                <div className="px-3.5 pb-4 grid grid-cols-1 sm:grid-cols-2 gap-x-3 gap-y-3.5">
                  {fs.map(f => (
                    <div key={f.k} className={["textarea", "lenders", "tranches", "multi", "company"].includes(f.kind) || (f.kind === "select" && (f.options || []).length <= 4) || f.kind === "yesno" ? "sm:col-span-2" : ""}>
                      <label className="block text-[13px] font-medium text-slate-600 dark:text-gray-300 mb-1.5">{f.label}{f.required && <span className="text-red-500"> *</span>}</label>
                      {f.computed
                        ? <div className="h-11 px-3 rounded-xl bg-slate-100 dark:bg-gray-800 text-sm text-slate-700 dark:text-gray-200 flex items-center">{calc[f.k] || record?.fields?.[f.k] != null && `₹${record.fields[f.k]} Cr` || "—"}</div>
                        : <FieldInput f={f} value={v[f.k]} onChange={x => set(f.k, x)} team={cfg.team || []} />}
                      {f.help && <div className="text-[11.5px] text-slate-400 mt-1">{f.help}</div>}
                    </div>
                  ))}
                </div>
              )}
            </div>
          );
        })}
      </div>
    </Sheet>
  );
}
