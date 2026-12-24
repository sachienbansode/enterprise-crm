import { checkValues, todayIST } from "../../lib/fieldRules";
import { TaskHistory } from "../TaskHistory";
import NotesTrail from "../NotesTrail";
import { useEffect, useMemo, useRef, useState } from "react";
import { ChevronDown, RefreshCw, AlertTriangle } from "lucide-react";
import { appToast } from "../../lib/dialog";
import { FieldInput, Sheet, inputCls, fieldVisible, type DeskField } from "./DeskFields";
import { useVoiceTarget, type VoiceResult, type VField, type VoiceTarget } from "../../lib/voice";
import { VoiceBanner } from "../VoiceFill";

/** The desk form's fields as the 🎤 voice fill sees them (stage + reason as extra choices). */
export function deskVoiceFields(cfg: any, editing: boolean): VField[] {
  const stageOpts = cfg.stages.filter((s: any) => editing || (!s.hold && !s.lost && !s.won));
  const reasons: string[] = [...new Set<string>(cfg.stages.flatMap((s: any) => s.reasons || []))];
  return [
    { k: "__stage", label: cfg.stageLabel || "Stage", kind: "select", options: stageOpts.map((s: any) => ({ value: s.id, label: s.label })) },
    ...(editing ? [{ k: "__reason", label: "Reason (only for On Hold / Lost / Dropped)", kind: "select", options: reasons }] : []),
    ...cfg.fields.filter((f: any) => !f.computed && f.kind !== "tranches").map((f: any) => ({
      k: f.k, label: f.label, kind: f.kind, required: !!f.required, help: f.help,
      options: f.kind === "user" ? (cfg.team || []).map((u: any) => ({ value: u.id, label: u.name })) : f.options,
    })),
  ];
}

// Create / edit a desk record. Phones: one scrolling page of collapsible sections, the first open; only the company is required.
export function DeskForm({ cfg, record, onClose, onSaved, voiceInit, preset }: { cfg: any; record?: any; preset?: Record<string, any>; onClose: () => void; onSaved: (id: string) => void; voiceInit?: { values: Record<string, any>; result: VoiceResult } | null }) {
  const editing = !!record;
  const fields: DeskField[] = cfg.fields;
  const initial = useMemo(() => {
    const v: Record<string, any> = {};
    for (const f of fields) v[f.k] = record && f.core === "notes" ? null : record?.fields?.[f.k] ?? (f.kind === "lenders" || f.kind === "tranches" || f.kind === "multi" ? [] : f.core === "priority" ? "Medium" : null);
    if (!record && preset) {   // e.g. opened from Company 360: the company (and its sector / city / website when the desk accepts them)
      const c = fields.find(f => f.kind === "company");
      if (c && preset.company) v[c.k] = preset.company;
      for (const [k, x] of Object.entries(preset)) if (k !== "company" && x != null && x !== "" && fields.some(f => f.k === k && (f.kind !== "select" || !f.options?.length || f.options.includes(x)))) v[k] = x;
    }
    return v;
  }, [record, fields]);
  const [v, setV] = useState<Record<string, any>>(initial);
  const [stage, setStage] = useState<string>(record?.stage || cfg.stages.find((s: any) => !s.hold && !s.lost)?.id);
  // computers: every section open (the rail jumps between them); phones: first two open, tap to expand
  const [open, setOpen] = useState<Record<string, boolean>>(() => Object.fromEntries(cfg.sections.map((s: string, i: number) => [s, (typeof window !== "undefined" && window.innerWidth >= 1024) || i < 2])));
  const scroller = useRef<HTMLDivElement>(null);
  const [busy, setBusy] = useState(false); const [err, setErr] = useState("");
  const [fieldErr, setFieldErr] = useState<Record<string, string>>({});   // dates / amounts / order — same rules as the server
  // 🎤 Speak to fill: this form is the voice target while open; filled fields are highlighted until edited
  // a company's own value is copied into the desk only if the desk accepts it (company sectors use another list than desk sectors)
  const fits = (k: string, x: any) => { const f = fields.find(y => y.k === k); return !!f && (f.kind !== "select" || !f.options?.length || f.options.includes(x)); };
  const [voice, setVoice] = useState<VoiceResult | null>(null); const [voiceKeys, setVoiceKeys] = useState<Set<string>>(new Set());
  const [reason, setReason] = useState(""); const [usedVoice, setUsedVoice] = useState(false);
  const stageOpts = cfg.stages.filter((s: any) => editing || (!s.hold && !s.lost && !s.won));
  const vFields: VField[] = useMemo(() => deskVoiceFields(cfg, editing), [cfg, editing]);
  const target: VoiceTarget = {
    id: editing ? `desk-record:${record.id}` : `desk:${cfg.id}`, label: editing ? `${record.code} ${record.company || ""} — edit` : `New — ${cfg.label}`, fields: vFields,
    getValues: () => ({ ...v, __stage: stage }), close: onClose,
    apply: (vals, res) => {
      const keys = new Set(Object.keys(vals));
      if (vals.__stage) setStage(vals.__stage);
      if (vals.__reason) setReason(vals.__reason);
      setV(o => {
        const n = { ...o }; for (const [k, x] of Object.entries(vals)) if (!k.startsWith("__")) n[k] = x;
        const c = fields.find(f => f.kind === "company"); const x = c ? n[c.k] : null;   // existing company → its sector / city / website if blank
        if (x?.id) for (const a of ["sector", "city", "website"]) if (!n[a] && x[a] && fits(a, x[a])) n[a] = x[a];
        return n;
      });
      const secs = new Set(fields.filter(f => keys.has(f.k)).map(f => f.section));
      setOpen(o => ({ ...o, ...Object.fromEntries([...secs].map(sx => [sx, true])) }));
      setVoiceKeys(old => new Set([...old, ...keys])); setVoice(res); setUsedVoice(true); setErr("");
    },
  };
  useVoiceTarget(target);
  useEffect(() => { if (voiceInit) target.apply(voiceInit.values, voiceInit.result); }, []); // eslint-disable-line react-hooks/exhaustive-deps
  const set = (k: string, x: any) => { setFieldErr(o => { if (!o[k]) return o; const n = { ...o }; delete n[k]; return n; }); setVoiceKeys(o => { if (!o.has(k)) return o; const n = new Set(o); n.delete(k); return n; }); setV(o => {
    const n = { ...o, [k]: x };
    const c = fields.find(f => f.kind === "company");   // picking an existing company fills sector / city / website if blank
    if (c && k === c.k && x?.id) for (const [a, b] of [["sector", "sector"], ["city", "city"], ["website", "website"]]) if (!n[a] && x[b] && fits(a, x[b])) n[a] = x[b];
    return n;
  }); };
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
    const stageMove = editing && stage && stage !== record.stage;
    const st = cfg.stages.find((x: any) => x.id === stage);
    if (stageMove && (st?.hold || st?.lost) && !reason) { setErr(`Pick a reason for "${st.label}"`); return; }
    // dates / amounts / percentages / order / disbursements — shown under each field before anything is sent
    const needed = fields.find(f => f.showIf && f.requiredIf && f.showIf.in.includes(String(v[f.showIf.k] ?? "")) && !String(v[f.k] ?? "").trim());
    if (needed) { setErr(`${needed.label.replace(/ — please specify$/i, "")}: please specify`); setOpen(o => ({ ...o, [needed.section]: true })); setFieldErr(o => ({ ...o, [needed.k]: "Please specify" })); return; }
    const toCheck = editing ? changed() : v;
    const vals: Record<string, any> = {};
    for (const f of fields) if (f.k in toCheck && !f.computed && !["company", "lenders", "tranches", "user", "select", "multi"].includes(f.kind)) vals[f.k] = toCheck[f.k];
    const probs = checkValues(vals, fields.map(f => ({ k: f.k, label: f.label, kind: f.kind })), editing ? record.fields || {} : {});
    const tr = fields.find(f => f.kind === "tranches");
    if (tr && Array.isArray(v[tr.k]) && (!editing || tr.k in toCheck)) {
      const tt = todayIST(); let total = 0;
      (v[tr.k] as any[]).forEach((x, i) => { const a = Number(x.amount_cr); if (!(a > 0)) probs.push({ k: tr.k, message: `Disbursement ${i + 1}: enter an amount above 0` }); else total += a;
        if (!x.date) probs.push({ k: tr.k, message: `Disbursement ${i + 1}: enter the date` }); else if (String(x.date) > tt) probs.push({ k: tr.k, message: `Disbursement ${i + 1}: date can't be in the future` }); });
      const cap = fields.find(f => f.core === "value"); const cv = cap ? Number(v[cap.k]) : NaN;
      if (Number.isFinite(cv) && cv > 0 && total > cv) probs.push({ k: tr.k, message: `Total disbursed (₹${total} Cr) can't be more than the ${cap!.label.replace(/\s*\(.*\)/, "")} (₹${cv} Cr)` });
    }
    if (probs.length) {
      const m: Record<string, string> = {}; for (const pr of probs) if (!m[pr.k]) m[pr.k] = pr.message;
      setFieldErr(m); setErr(probs.length === 1 ? probs[0].message : `${probs.length} fields need a fix — see the red messages`);
      const secs = new Set(fields.filter(f => m[f.k]).map(f => f.section)); setOpen(o => ({ ...o, ...Object.fromEntries([...secs].map(x => [x, true])) }));
      setTimeout(() => document.querySelector("[data-field-error]")?.scrollIntoView({ behavior: "smooth", block: "center" }), 50);
      return;
    }
    const body: any = editing ? { fields: changed(), ...(stageMove ? { stage, reason: reason || undefined } : {}) } : { fields: v, stage };
    if (usedVoice) body.via = "voice";
    if (editing && !Object.keys(body.fields).length && !stageMove) { onClose(); return; }
    setBusy(true);
    try {
      const r = await fetch(editing ? `/api/lines/records/${record.id}` : `/api/lines/${cfg.id}/records`, { method: editing ? "PATCH" : "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
      const d = await r.json().catch(() => ({}));
      if (!r.ok) { if (Array.isArray(d.errors)) { const m: Record<string, string> = {}; for (const pr of d.errors) if (!m[pr.k]) m[pr.k] = pr.message; setFieldErr(m); } throw new Error(d.error || "Could not save"); }
      appToast(editing ? "Saved" : `${d.code} created`, "success"); onSaved(editing ? record.id : d.id);
    } catch (e: any) { setErr(e.message); } finally { setBusy(false); }
  };
  const filledOf = (fs: DeskField[]) => fs.filter(f => { const x = v[f.k]; return x != null && x !== "" && !(Array.isArray(x) && !x.length); }).length;
  const navItems = [
    ...((!editing || stage !== record?.stage) ? [{ id: "stage", label: cfg.stageLabel || "Stage" }] : []),
    ...cfg.sections.map((sec: string) => { const fs = fields.filter(f => f.section === sec && fieldVisible(f, v)); return fs.length ? { id: sec.replace(/\W+/g, "-").toLowerCase(), label: sec, filled: filledOf(fs), total: fs.length, required: fs.some(f => f.kind === "company"), error: fs.some(f => fieldErr[f.k]) } : null; }).filter(Boolean) as any[],
    ...(editing ? [{ id: "task-history", label: "Task History" }] : []),
  ];
  return (
    <Sheet form scroller={scroller} nav={navItems} title={editing ? `Edit ${record.code}` : `New — ${cfg.label}`} sub={editing ? `${record.company} · ${cfg.label}` : "Only the company is required — add the rest as you learn it"} onClose={onClose}
      footer={<div className="space-y-2">
        {err && <div className="text-sm text-red-600 dark:text-red-400 flex items-center gap-1.5"><AlertTriangle className="w-4 h-4 flex-shrink-0" />{err}</div>}
        <div className="flex gap-2">
          <button onClick={onClose} className="h-12 px-5 rounded-xl text-slate-600 dark:text-gray-300 text-[15px]">Cancel</button>
          <button onClick={save} disabled={busy} className="flex-1 h-12 rounded-xl bg-blue-600 active:bg-blue-700 text-white text-[15px] font-semibold disabled:opacity-60 flex items-center justify-center gap-2">
            {busy && <RefreshCw className="w-4 h-4 animate-spin" />}{editing ? "Save Changes" : "Create"}</button>
        </div>
      </div>}>
      <div className="p-3 sm:p-5 space-y-3 sm:space-y-4">
        <VoiceBanner result={voice} onDismiss={() => { setVoice(null); setVoiceKeys(new Set()); }} />
        {(!editing || stage !== record.stage) && (
          <div id="sec-stage" className="rounded-2xl bg-white dark:bg-gray-900 border border-slate-200 dark:border-gray-800 p-3.5 sm:p-4 sm:grid sm:grid-cols-[minmax(0,1fr)_minmax(0,2fr)] sm:gap-4 sm:items-start">
            <label className="block text-[13px] font-medium text-slate-600 dark:text-gray-300 mb-1.5 sm:pt-3">{cfg.stageLabel || "Stage"}</label><div>
            <select value={stage} onChange={e => setStage(e.target.value)} className={`${inputCls} ${voiceKeys.has("__stage") ? "ring-2 ring-violet-500" : ""}`}>
              {stageOpts.map((s: any) => <option key={s.id} value={s.id}>{s.label}</option>)}
            </select>
            {editing && <div className="text-[11.5px] text-violet-600 mt-1">Moves from {record.stage_label} when you save.</div>}
            {editing && (cfg.stages.find((x: any) => x.id === stage)?.hold || cfg.stages.find((x: any) => x.id === stage)?.lost) && (
              <select value={reason} onChange={e => setReason(e.target.value)} className={`${inputCls} mt-2`}>
                <option value="">Pick a reason…</option>{(cfg.stages.find((x: any) => x.id === stage)?.reasons || []).map((r: string) => <option key={r}>{r}</option>)}
              </select>)}
          </div></div>
        )}
        {cfg.sections.map((sec: string) => {
          const fs = fields.filter(f => f.section === sec && fieldVisible(f, v));
          if (!fs.length) return null;
          const filled = fs.filter(f => { const x = v[f.k]; return x != null && x !== "" && !(Array.isArray(x) && !x.length); }).length;
          return (
            <div key={sec} id={`sec-${sec.replace(/\W+/g, "-").toLowerCase()}`} className="rounded-2xl bg-white dark:bg-gray-900 border border-slate-200 dark:border-gray-800 overflow-hidden">
              <button type="button" onClick={() => setOpen(o => ({ ...o, [sec]: !o[sec] }))} className="w-full flex items-center justify-between px-3.5 sm:px-4 h-12 text-left border-b border-transparent">
                <span className="text-[15px] font-semibold text-slate-900 dark:text-white">{sec}</span>
                <span className="flex items-center gap-2 text-xs text-slate-400">{filled ? `${filled}/${fs.length}` : ""}<ChevronDown className={`w-4 h-4 transition-transform ${open[sec] ? "rotate-180" : ""}`} /></span>
              </button>
              {open[sec] && (
                <div className="px-3.5 sm:px-4 pb-4 grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-3 gap-x-4 gap-y-3.5">
                  {fs.map(f => (
                    <div key={f.k} className={`${["textarea", "lenders", "tranches", "multi"].includes(f.kind) ? "col-span-full" : f.kind === "company" || (f.kind === "select" && (f.options || []).length <= 4) || f.kind === "yesno" ? "sm:col-span-2" : ""} ${voiceKeys.has(f.k) ? "rounded-xl ring-2 ring-violet-500 ring-offset-4 ring-offset-white dark:ring-offset-gray-900" : ""}`}>
                      <label className="block text-[13px] font-medium text-slate-600 dark:text-gray-300 mb-1.5">{voiceKeys.has(f.k) && <span className="text-violet-600" title={voice?.fields?.[f.k]?.said ? `From “${voice.fields[f.k].said}”` : "Filled by voice"}>✨ </span>}{f.core === "notes" && editing ? `${f.label} — add a note` : f.label}{(f.required || f.requiredIf) && <span className="text-red-500"> *</span>}</label>
                      {f.computed
                        ? <div className="h-11 px-3 rounded-xl bg-slate-100 dark:bg-gray-800 text-sm text-slate-700 dark:text-gray-200 flex items-center">{calc[f.k] || record?.fields?.[f.k] != null && `₹${record.fields[f.k]} Cr` || "—"}</div>
                        : f.core === "notes" && editing
                          ? <div className="space-y-3">
                              <FieldInput f={{ ...f, help: undefined }} value={v[f.k]} onChange={x => set(f.k, x)} team={cfg.team || []} />
                              <div className="text-[11.5px] text-slate-400">Adds a new note — earlier notes stay as they are.</div>
                              <NotesTrail type="lead" id={record.id} compact />
                            </div>
                          : <FieldInput f={f} value={v[f.k]} onChange={x => set(f.k, x)} team={cfg.team || []} />}
                      {fieldErr[f.k] && <div data-field-error className="text-[12px] text-red-600 dark:text-red-400 mt-1 flex items-center gap-1"><AlertTriangle className="w-3.5 h-3.5 flex-shrink-0" />{fieldErr[f.k]}</div>}
                      {f.help && <div className="text-[11.5px] text-slate-400 mt-1">{f.help}</div>}
                    </div>
                  ))}
                </div>
              )}
            </div>
          );
        })}
        {editing && (
          <div id="sec-task-history" className="rounded-2xl bg-white dark:bg-gray-900 border border-slate-200 dark:border-gray-800 overflow-hidden">
            <div className="px-3.5 sm:px-4 h-12 flex items-center text-[14px] font-semibold text-slate-900 dark:text-white border-b border-slate-100 dark:border-gray-800">Task History{record.tasks?.length ? ` (${record.tasks.length})` : ""}</div>
            <div className="p-3.5 sm:p-4"><TaskHistory tasks={record.tasks} type="lead" id={record.id} empty="No tasks on this opportunity yet." /></div>
          </div>
        )}
      </div>
    </Sheet>
  );
}
