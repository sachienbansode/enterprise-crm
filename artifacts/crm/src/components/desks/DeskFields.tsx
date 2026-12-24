import { dateBounds, todayIST } from "../../lib/fieldRules";
import { titleCase, NAME_FIELD } from "../../lib/titleCase";
import { useFullForm, ExpandToggle, formBox, SectionNav, type NavItem } from "../FormLayout";
import type { RefObject } from "react";
import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Plus, Trash2, Search, Building2, Check, X } from "lucide-react";

// Field controls for business-line desks. Phone-first: 16px inputs (no iOS zoom), 44px targets, pills for short option lists.
/** Conditional field (showIf): shown when the other field has one of the values, or when it already holds something. */
export const fieldVisible = (f: { k: string; showIf?: { k: string; in: string[] } }, vals: Record<string, any>) =>
  !f.showIf || f.showIf.in.includes(String(vals?.[f.showIf.k] ?? "")) || (vals?.[f.k] != null && String(vals[f.k]).trim() !== "");
export type DeskField = { k: string; label: string; kind: string; options?: string[]; section: string; core?: string; required?: boolean; help?: string; list?: boolean; card?: boolean; computed?: boolean; placeholder?: string; showIf?: { k: string; in: string[] }; requiredIf?: boolean; };

export const inputCls = "w-full h-11 px-3 text-base sm:text-sm rounded-xl border border-slate-300 dark:border-gray-700 bg-white dark:bg-gray-950 text-slate-900 dark:text-gray-100 placeholder:text-slate-400 dark:placeholder:text-gray-500 focus:outline-none focus:ring-2 focus:ring-blue-500";
export const areaCls = inputCls.replace("h-11", "min-h-[88px] py-2.5");
export const cr = (v: any) => { const n = Number(v); return v == null || v === "" || !isFinite(n) ? "—" : `₹${n.toLocaleString("en-IN", { maximumFractionDigits: 2 })} Cr`; };
export const fmtDate = (s?: string | null) => (s ? new Date(`${String(s).slice(0, 10)}T00:00:00`).toLocaleDateString("en-IN", { day: "2-digit", month: "short", year: "numeric" }) : "—");

/** Read-only text for a field value. */
export function showValue(f: DeskField, v: any, team: any[] = []): string {
  if (v == null || v === "" || (Array.isArray(v) && !v.length)) return "—";
  switch (f.kind) {
    case "money": return cr(v);
    case "pct": return `${v}%`;
    case "date": return fmtDate(v);
    case "company": return titleCase(v?.name) || "—";
    case "user": return team.find(u => u.id === v)?.name || "—";
    case "multi": return (v as string[]).join(", ");
    case "lenders": return `${v.length} Lender${v.length === 1 ? "" : "s"}`;
    case "tranches": return `${v.length} Disbursement${v.length === 1 ? "" : "s"}`;
    default: return f.kind === "text" && NAME_FIELD.test(f.k) ? titleCase(String(v)) : String(v);
  }
}

/** Company: search accounts already in the CRM, or type a new name (created on save). */
export function CompanyPicker({ value, onChange, label }: { value: any; onChange: (v: any) => void; label: string }) {
  const [q, setQ] = useState(value?.name || ""); const [hits, setHits] = useState<any[]>([]); const [open, setOpen] = useState(false);
  const timer = useRef<any>(null);
  useEffect(() => { setQ(value?.name || ""); }, [value?.id, value?.name]);
  const search = (s: string) => {
    setQ(s); onChange(s.trim() ? { name: s } : null); setOpen(true);
    clearTimeout(timer.current);
    timer.current = setTimeout(() => s.trim().length >= 2 ? fetch(`/api/lines/companies/search?q=${encodeURIComponent(s.trim())}`).then(r => r.json()).then(d => setHits(Array.isArray(d) ? d : [])).catch(() => {}) : setHits([]), 250);
  };
  return (
    <div className="relative">
      <div className="relative">
        <Building2 className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
        <input value={q} onChange={e => search(e.target.value)} onFocus={() => setOpen(true)} onBlur={() => setTimeout(() => setOpen(false), 200)}
          placeholder={`Search or Type a New ${label}`} className={`${inputCls} pl-9`} aria-label={label} />
        {value?.id && <Check className="w-4 h-4 text-emerald-500 absolute right-3 top-1/2 -translate-y-1/2" />}
      </div>
      {open && q.trim().length >= 2 && (
        <div className="absolute z-30 left-0 right-0 mt-1 rounded-xl border border-slate-200 dark:border-gray-700 bg-white dark:bg-gray-900 shadow-xl overflow-hidden">
          {hits.map(h => (
            <button type="button" key={h.id} onMouseDown={e => e.preventDefault()} onClick={() => { onChange({ id: h.id, name: h.name, sector: h.sector, city: h.hq_city, website: h.website }); setQ(h.name); setOpen(false); }}
              className="w-full text-left px-3 py-2.5 hover:bg-slate-50 dark:hover:bg-gray-800 border-b border-slate-100 dark:border-gray-800">
              <div className="text-sm font-medium text-slate-900 dark:text-white">{h.name}</div>
              <div className="text-[11px] text-slate-500">{[h.client_code, h.sector, h.hq_city].filter(Boolean).join(" · ")}</div>
            </button>
          ))}
          {!hits.some(h => h.name.toLowerCase() === q.trim().toLowerCase()) && (
            <button type="button" onMouseDown={e => e.preventDefault()} onClick={() => { onChange({ name: q.trim() }); setOpen(false); }} className="w-full text-left px-3 py-2.5 text-sm text-blue-600 dark:text-blue-400 flex items-center gap-2">
              <Plus className="w-4 h-4" /> New Company “{q.trim()}”</button>
          )}
        </div>
      )}
    </div>
  );
}

const LENDER_STATUS = ["To Approach", "Approached", "Interested", "Meeting Held", "Heads of Terms", "Due Diligence", "Sanctioned", "Declined"];
export function LendersEditor({ value, onChange }: { value: any[]; onChange: (v: any[]) => void }) {
  const list = Array.isArray(value) ? value : [];
  const [name, setName] = useState("");
  const add = () => { if (!name.trim()) return; onChange([...list, { name: name.trim(), status: "To Approach" }]); setName(""); };
  return (
    <div className="space-y-2">
      {list.map((l, i) => (
        <div key={i} className="rounded-xl border border-slate-200 dark:border-gray-800 p-2.5 space-y-2">
          <div className="flex items-center gap-2">
            <input value={l.name} onChange={e => onChange(list.map((x, j) => j === i ? { ...x, name: e.target.value } : x))} className={`${inputCls} h-10`} aria-label="Lender" />
            <button type="button" onClick={() => onChange(list.filter((_, j) => j !== i))} aria-label="Remove lender" className="w-10 h-10 flex-shrink-0 rounded-xl text-red-500 hover:bg-red-500/10 flex items-center justify-center"><Trash2 className="w-4 h-4" /></button>
          </div>
          <div className="flex flex-wrap gap-1.5">
            {LENDER_STATUS.map(s => <button type="button" key={s} onClick={() => onChange(list.map((x, j) => j === i ? { ...x, status: s } : x))}
              className={`flex-shrink-0 text-xs px-2.5 py-1.5 rounded-full border ${l.status === s ? (s === "Declined" ? "bg-red-600 border-red-600 text-white" : "bg-blue-600 border-blue-600 text-white") : "border-slate-200 dark:border-gray-700 text-slate-600 dark:text-gray-300"}`}>{s}</button>)}
          </div>
          <input value={l.note || ""} onChange={e => onChange(list.map((x, j) => j === i ? { ...x, note: e.target.value } : x))} placeholder="Note (Pricing, Ticket, Feedback…)" className={`${inputCls} h-10`} />
        </div>
      ))}
      <div className="flex gap-2">
        <input value={name} onChange={e => setName(e.target.value)} onKeyDown={e => { if (e.key === "Enter") { e.preventDefault(); add(); } }} placeholder="Add a Lender / Investor" className={inputCls} />
        <button type="button" onClick={add} disabled={!name.trim()} className="h-11 px-4 rounded-xl bg-blue-600 text-white text-sm font-semibold disabled:opacity-40 flex-shrink-0">Add</button>
      </div>
    </div>
  );
}

export function TranchesEditor({ value, onChange }: { value: any[]; onChange: (v: any[]) => void }) {
  const list = Array.isArray(value) ? value : [];
  const total = list.reduce((a, t) => a + (Number(t.amount_cr) || 0), 0);
  return (
    <div className="space-y-2">
      {list.map((t, i) => (
        <div key={i} className="grid grid-cols-[1fr_1fr_auto] gap-2 items-center">
          <input type="date" value={t.date || ""} min="2000-01-01" max={todayIST()} onChange={e => onChange(list.map((x, j) => j === i ? { ...x, date: e.target.value } : x))} className={inputCls} aria-label="Disbursement date" />
          <input inputMode="decimal" value={t.amount_cr ?? ""} onChange={e => { const v = e.target.value.replace(/[,\s₹]/g, ""); if (v === "" || /^\d{0,7}(\.\d{0,2})?$/.test(v)) onChange(list.map((x, j) => j === i ? { ...x, amount_cr: v } : x)); }} placeholder="₹ Cr" className={inputCls} aria-label="Amount ₹ Cr" />
          <button type="button" onClick={() => onChange(list.filter((_, j) => j !== i))} aria-label="Remove" className="w-11 h-11 rounded-xl text-red-500 hover:bg-red-500/10 flex items-center justify-center"><Trash2 className="w-4 h-4" /></button>
          <input value={t.lender || ""} onChange={e => onChange(list.map((x, j) => j === i ? { ...x, lender: e.target.value } : x))} placeholder="Lender" className={`${inputCls} col-span-3 h-10`} />
        </div>
      ))}
      <div className="flex items-center justify-between gap-2">
        <button type="button" onClick={() => onChange([...list, { date: new Date().toISOString().slice(0, 10), amount_cr: "" }])} className="h-10 px-3 rounded-xl border border-dashed border-slate-300 dark:border-gray-700 text-sm text-blue-600 dark:text-blue-400 flex items-center gap-1.5"><Plus className="w-4 h-4" /> Add Disbursement</button>
        {list.length > 0 && <span className="text-xs text-slate-500">Total {cr(total)}</span>}
      </div>
    </div>
  );
}

/** One input for any field kind. */
export function FieldInput({ f, value, onChange, team }: { f: DeskField; value: any; onChange: (v: any) => void; team: any[] }) {
  const opts = f.options || [];
  if (f.kind === "company") return <CompanyPicker value={value} onChange={onChange} label={f.label} />;
  if (f.kind === "lenders") return <LendersEditor value={value} onChange={onChange} />;
  if (f.kind === "tranches") return <TranchesEditor value={value} onChange={onChange} />;
  if (f.kind === "textarea") return <textarea value={value || ""} onChange={e => onChange(e.target.value)} placeholder={f.placeholder} className={areaCls} rows={3} />;
  if (f.kind === "yesno" || (f.kind === "select" && opts.length <= 4)) {
    const o = f.kind === "yesno" ? ["Yes", "No"] : opts;
    return (
      <div className="flex flex-wrap gap-1.5">
        {o.map(x => <button type="button" key={x} onClick={() => onChange(value === x ? null : x)}
          className={`min-h-[40px] px-3.5 rounded-xl text-sm border ${value === x ? "bg-blue-600 border-blue-600 text-white" : "border-slate-300 dark:border-gray-700 text-slate-700 dark:text-gray-200"}`}>{x}</button>)}
      </div>
    );
  }
  if (f.kind === "select") return (
    <select value={value || ""} onChange={e => onChange(e.target.value || null)} className={inputCls}>
      <option value="">—</option>{opts.map(o => <option key={o}>{o}</option>)}{value && !opts.includes(value) && <option>{value}</option>}
    </select>
  );
  if (f.kind === "multi") return (
    <div className="flex flex-wrap gap-1.5">{opts.map(x => { const on = (value || []).includes(x); return (
      <button type="button" key={x} onClick={() => onChange(on ? (value || []).filter((y: string) => y !== x) : [...(value || []), x])}
        className={`min-h-[36px] px-3 rounded-full text-xs border ${on ? "bg-blue-600 border-blue-600 text-white" : "border-slate-300 dark:border-gray-700 text-slate-700 dark:text-gray-200"}`}>{x}</button>); })}</div>
  );
  if (f.kind === "user") return (
    <select value={value || ""} onChange={e => onChange(e.target.value || null)} className={inputCls}>
      <option value="">— Me —</option>{team.map(u => <option key={u.id} value={u.id}>{u.name}</option>)}
    </select>
  );
  if (f.kind === "date") return (
    <div className="space-y-1.5">
      <input type="date" value={value || ""} {...dateBounds(f.k)} onChange={e => onChange(e.target.value || null)} className={inputCls} />
      {f.core === "next_action_date" && <div className="flex flex-wrap gap-1.5">{[["Tomorrow", 1], ["+3 Days", 3], ["+1 Week", 7], ["+2 Weeks", 14], ["+1 Month", 30]].map(([l, d]) => (
        <button type="button" key={l} onClick={() => onChange(new Date(Date.now() + Number(d) * 864e5).toISOString().slice(0, 10))} className="flex-shrink-0 text-xs px-2.5 py-1.5 rounded-full bg-slate-100 dark:bg-gray-800 text-slate-600 dark:text-gray-300">{l}</button>))}</div>}
    </div>
  );
  const type = f.kind === "email" ? "email" : f.kind === "phone" ? "tel" : f.kind === "url" ? "url" : "text";
  const mode = ["money", "pct", "number"].includes(f.kind) ? "decimal" : f.kind === "phone" ? "tel" : undefined;
  return (
    <div className="relative">
      <input type={type} inputMode={mode as any} value={value ?? ""} onChange={e => { const v = e.target.value; if (mode === "decimal") { const c = v.replace(/[,\s₹%]/g, ""); if (c === "" || /^\d{0,7}(\.\d{0,2})?$/.test(c)) onChange(c); } else onChange(v); }} placeholder={f.placeholder || (f.kind === "money" ? "crore" : f.kind === "pct" ? "" : "")}
        className={`${inputCls} ${f.kind === "money" ? "pl-7" : ""} ${f.kind === "pct" ? "pr-8" : ""}`} />
      {f.kind === "money" && <span className="absolute left-3 top-1/2 -translate-y-1/2 text-sm text-slate-400">₹</span>}
      {f.kind === "pct" && <span className="absolute right-3 top-1/2 -translate-y-1/2 text-sm text-slate-400">%</span>}
      {f.kind === "money" && value !== "" && value != null && isFinite(Number(value)) && <span className="absolute right-3 top-1/2 -translate-y-1/2 text-[11px] text-slate-400">Cr</span>}
    </div>
  );
}

let openSheets = 0;
/** Full-screen on phones, centred card on desktop; sticky header + footer.
 *  form: a long form — wide (5xl/6xl, 92vh), full-screen toggle (remembered), optional section rail (nav) and scroller ref for it. */
export function Sheet({ title, sub, onClose, children, footer, wide, form, nav, scroller }: { title: any; sub?: any; onClose: () => void; children: any; footer?: any; wide?: boolean;
  form?: boolean; nav?: NavItem[]; scroller?: RefObject<HTMLDivElement | null> }) {
  const [full, toggle] = useFullForm();
  useEffect(() => {
    const h = (e: KeyboardEvent) => { if (e.key === "Escape") onClose(); };
    window.addEventListener("keydown", h); openSheets++; document.body.style.overflow = "hidden";
    return () => { window.removeEventListener("keydown", h); if (--openSheets <= 0) { openSheets = 0; document.body.style.overflow = ""; } };
  }, [onClose]);
  const box = form ? formBox(full) : `w-full h-full sm:h-auto sm:max-h-[92vh] ${wide ? "sm:max-w-3xl lg:max-w-5xl xl:max-w-6xl" : "sm:max-w-xl"} sm:rounded-2xl`;
  return createPortal(
    <div className={`fixed inset-0 z-[70] bg-black/50 flex sm:items-center justify-center ${form && full ? "" : "sm:p-4"}`} onMouseDown={e => { if (e.target === e.currentTarget) onClose(); }}>
      <div className={`${box} bg-slate-50 dark:bg-gray-950 shadow-2xl flex flex-col overflow-hidden animate-in slide-in-from-bottom-4 duration-200`}>
        <div className="flex items-start gap-2 px-4 pt-[max(12px,env(safe-area-inset-top))] pb-3 bg-white dark:bg-gray-900 border-b border-slate-200 dark:border-gray-800">
          <div className="min-w-0 flex-1">
            <div className="text-[17px] sm:text-base font-semibold text-slate-900 dark:text-white leading-snug break-words">{title}</div>
            {sub && <div className="text-xs text-slate-500 mt-0.5">{sub}</div>}
          </div>
          {form && <ExpandToggle full={full} onToggle={toggle} className="-mr-1" />}
          <button onClick={onClose} aria-label="Close" className="w-10 h-10 -mr-2 rounded-xl flex items-center justify-center text-slate-500 hover:bg-slate-100 dark:hover:bg-gray-800 flex-shrink-0"><X className="w-5 h-5" /></button>
        </div>
        <div className="flex-1 flex min-h-0">
          {nav && scroller && <SectionNav items={nav} scroller={scroller} />}
          <div ref={scroller} className="flex-1 overflow-y-auto overscroll-contain">{children}</div>
        </div>
        {footer && <div className="px-4 pt-3 pb-[max(12px,env(safe-area-inset-bottom))] bg-white dark:bg-gray-900 border-t border-slate-200 dark:border-gray-800">{form ? <div className="sm:max-w-md sm:ml-auto">{footer}</div> : footer}</div>}
      </div>
    </div>, document.body);
}

export function SearchBox({ value, onChange, placeholder }: { value: string; onChange: (s: string) => void; placeholder: string }) {
  return (
    <div className="relative flex-1 min-w-0">
      <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
      <input value={value} onChange={e => onChange(e.target.value)} placeholder={placeholder} className={`${inputCls} pl-9 pr-9`} />
      {value && <button onClick={() => onChange("")} aria-label="Clear" className="absolute right-2 top-1/2 -translate-y-1/2 w-7 h-7 rounded-lg text-slate-400 flex items-center justify-center"><X className="w-4 h-4" /></button>}
    </div>
  );
}
