import { composeEmail } from "../EmailComposer";
import NotesTrail from "../NotesTrail";
import InvestorLinks from "../ib/InvestorLinks";
import { useCallback, useEffect, useState } from "react";
import { Pencil, ArrowRightLeft, MessageSquarePlus, ListTodo, Briefcase, Phone, Mail, ChevronRight, RefreshCw, History, PauseCircle, XCircle, CheckCircle2, Circle, Globe, CalendarClock, UserCheck, PlusCircle, MessageSquare, FileText, Activity, Info } from "lucide-react";
import { appToast } from "../../lib/dialog";
import { RecordActivity, RecordDocuments } from "../RecordActivity";
import { TaskHistory } from "../TaskHistory";
import { DeskForm, deskVoiceFields } from "./DeskForm";
import { useVoiceTarget, type VoiceResult } from "../../lib/voice";
import { Sheet, inputCls, areaCls, showValue, cr, fmtDate, fieldVisible, type DeskField } from "./DeskFields";

const stamp = (s?: string) => (s ? new Date(s).toLocaleString("en-IN", { day: "2-digit", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" }) : "");
const EV: Record<string, { icon: any; tone: string; label: string }> = {
  created: { icon: PlusCircle, tone: "text-blue-500", label: "Created" }, stage: { icon: ArrowRightLeft, tone: "text-violet-500", label: "Stage" },
  edited: { icon: Pencil, tone: "text-slate-500", label: "Updated" }, rescheduled: { icon: CalendarClock, tone: "text-amber-500", label: "Follow-Up Moved" },
  reassigned: { icon: UserCheck, tone: "text-indigo-500", label: "Reassigned" }, comment: { icon: MessageSquare, tone: "text-sky-500", label: "Comment" },
  mandate: { icon: Briefcase, tone: "text-emerald-600", label: "Mandate Created" },
  task: { icon: ListTodo, tone: "text-teal-500", label: "Task" },
};

/** Move the stage: next stage first, reasons for On hold / Dropped / Lost, optional comment. */
function StageSheet({ cfg, rec, onClose, onDone }: { cfg: any; rec: any; onClose: () => void; onDone: () => void }) {
  const flow = cfg.stages.filter((s: any) => !s.hold && !s.lost);
  const idx = flow.findIndex((s: any) => s.id === rec.stage);
  const [pick, setPick] = useState<string>(flow[idx + 1]?.id || ""); const [reason, setReason] = useState(""); const [comment, setComment] = useState("");
  const [busy, setBusy] = useState(false);
  const st = cfg.stages.find((s: any) => s.id === pick);
  const needsReason = st?.hold || st?.lost;
  const needsTranche = st?.won && cfg.countsOn === "first_disbursement" && !(rec.fields.tranches || []).some((t: any) => Number(t.amount_cr));
  const [tr, setTr] = useState({ date: new Date().toISOString().slice(0, 10), amount_cr: "", lender: "" });
  const go = async () => {
    setBusy(true);
    try {
      const body: any = { stage: pick, reason: reason || undefined, comment: comment || undefined };
      if (needsTranche) body.fields = { tranches: [{ ...tr }] };
      const r = await fetch(`/api/lines/records/${rec.id}`, { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
      const d = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(d.error || "Could not move");
      appToast(`Moved to ${st.label}`, "success"); onDone();
    } catch (e: any) { appToast(e.message, "error"); } finally { setBusy(false); }
  };
  const ok = pick && pick !== rec.stage && (!needsReason || reason) && (!needsTranche || (Number(tr.amount_cr) > 0 && tr.date));
  const Row = ({ s, i }: { s: any; i?: number }) => {
    const done = i != null && i < idx; const cur = s.id === rec.stage;
    return (
      <button onClick={() => setPick(s.id)} disabled={cur} className={`w-full min-h-[48px] px-3 rounded-xl flex items-center gap-3 text-left border ${pick === s.id ? "border-blue-600 bg-blue-50 dark:bg-blue-950/40" : "border-transparent"} ${cur ? "opacity-60" : "active:bg-slate-100 dark:active:bg-gray-800"}`}>
        {s.hold ? <PauseCircle className="w-5 h-5 text-yellow-500" /> : s.lost ? <XCircle className="w-5 h-5 text-red-500" /> : done ? <CheckCircle2 className="w-5 h-5 text-emerald-500" /> : <Circle className={`w-5 h-5 ${cur ? "text-blue-600 fill-blue-600/20" : "text-slate-300"}`} />}
        <span className={`text-[15px] flex-1 ${cur ? "font-semibold" : ""} text-slate-900 dark:text-gray-100`}>{s.label}</span>
        {cur && <span className="text-[11px] text-blue-600">Current</span>}
        {i === idx + 1 && <span className="text-[11px] text-emerald-600 font-medium">Next</span>}
      </button>
    );
  };
  return (
    <Sheet title={`Move ${cfg.stageLabel || "Stage"}`} sub={`${rec.code} · now: ${rec.stage_label}`} onClose={onClose}
      footer={<button onClick={go} disabled={!ok || busy} className="w-full h-12 rounded-xl bg-blue-600 text-white text-[15px] font-semibold disabled:opacity-50 flex items-center justify-center gap-2">{busy && <RefreshCw className="w-4 h-4 animate-spin" />}{st ? `Move to ${st.label}` : "Pick a Stage"}</button>}>
      <div className="p-3 space-y-1">
        {flow.map((s: any, i: number) => <Row key={s.id} s={s} i={i} />)}
        <div className="h-px bg-slate-200 dark:bg-gray-800 my-2" />
        {cfg.stages.filter((s: any) => s.hold || s.lost).map((s: any) => <Row key={s.id} s={s} />)}
        {needsReason && (
          <div className="pt-3 space-y-1.5">
            <label className="block text-[13px] font-medium text-slate-600 dark:text-gray-300">Reason *</label>
            <div className="flex flex-wrap gap-1.5">{(st.reasons || []).map((r: string) => <button key={r} onClick={() => setReason(r)} className={`min-h-[38px] px-3 rounded-full text-sm border ${reason === r ? "bg-blue-600 border-blue-600 text-white" : "border-slate-300 dark:border-gray-700 text-slate-700 dark:text-gray-200"}`}>{r}</button>)}</div>
          </div>
        )}
        {needsTranche && (
          <div className="pt-3 space-y-2 rounded-xl">
            <div className="text-[13px] font-medium text-slate-600 dark:text-gray-300">First Disbursement * <span className="font-normal text-slate-400">— the deal counts from this</span></div>
            <div className="grid grid-cols-2 gap-2"><input type="date" value={tr.date} onChange={e => setTr({ ...tr, date: e.target.value })} className={inputCls} />
              <input inputMode="decimal" placeholder="₹ Cr" value={tr.amount_cr} onChange={e => setTr({ ...tr, amount_cr: e.target.value })} className={inputCls} /></div>
            <input placeholder="Lender" value={tr.lender} onChange={e => setTr({ ...tr, lender: e.target.value })} className={inputCls} />
          </div>
        )}
        {pick && <div className="pt-3"><label className="block text-[13px] font-medium text-slate-600 dark:text-gray-300 mb-1.5">Comment</label>
          <textarea value={comment} onChange={e => setComment(e.target.value)} rows={2} className={areaCls} placeholder="What happened (optional)" /></div>}
      </div>
    </Sheet>
  );
}

function TaskSheet({ rec, cfg, onClose }: { rec: any; cfg: any; onClose: () => void }) {
  const [title, setTitle] = useState(rec.next_action || ""); const [due, setDue] = useState(rec.next_action_date || new Date(Date.now() + 864e5).toISOString().slice(0, 10));
  const [owner, setOwner] = useState(""); const [busy, setBusy] = useState(false);
  const save = async () => {
    setBusy(true);
    try {
      const r = await fetch("/api/tasks", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ title, due_date: due, lead_id: rec.id, client_id: rec.client_id, owner_id: owner || undefined, vertical: "Investment Banking" }) });
      if (!r.ok) throw new Error((await r.json()).error || "Could not add");
      appToast("Task added — it is in My Workspace", "success"); onClose();
    } catch (e: any) { appToast(e.message, "error"); } finally { setBusy(false); }
  };
  return (
    <Sheet title="Add a Task" sub={`${rec.code} · ${rec.company || ""}`} onClose={onClose}
      footer={<button onClick={save} disabled={!title.trim() || busy} className="w-full h-12 rounded-xl bg-blue-600 text-white text-[15px] font-semibold disabled:opacity-50">Add Task</button>}>
      <div className="p-4 space-y-3">
        <div><label className="block text-[13px] font-medium text-slate-600 dark:text-gray-300 mb-1.5">Task *</label><input value={title} onChange={e => setTitle(e.target.value)} className={inputCls} placeholder="e.g. Send teaser to Tata Capital" autoFocus /></div>
        <div><label className="block text-[13px] font-medium text-slate-600 dark:text-gray-300 mb-1.5">Due</label><input type="date" value={due} onChange={e => setDue(e.target.value)} className={inputCls} /></div>
        <div><label className="block text-[13px] font-medium text-slate-600 dark:text-gray-300 mb-1.5">Assign To</label>
          <select value={owner} onChange={e => setOwner(e.target.value)} className={inputCls}><option value="">Me</option>{(cfg.team || []).map((u: any) => <option key={u.id} value={u.id}>{u.name}</option>)}</select></div>
      </div>
    </Sheet>
  );
}

export function DeskRecord({ id, cfg, t, onClose, onChanged }: { id: string; cfg: any; t: any; onClose: () => void; onChanged: () => void }) {
  const [rec, setRec] = useState<any>(null); const [err, setErr] = useState("");
  const [tab, setTab] = useState<"details" | "history" | "tasks" | "activity" | "docs">("details");
  const [edit, setEdit] = useState(false); const [move, setMove] = useState(false); const [task, setTask] = useState(false);
  const [note, setNote] = useState(""); const [showEmpty, setShowEmpty] = useState(false); const [rk, setRk] = useState(0);
  const load = useCallback(() => fetch(`/api/lines/records/${id}`).then(async r => { const d = await r.json(); if (!r.ok) throw new Error(d.error); setRec(d); }).catch(e => setErr(e.message)), [id]);
  useEffect(() => { load(); }, [load]);
  useEffect(() => { const h = () => { load(); setRk(k => k + 1); }; window.addEventListener("quicklog:saved", h); return () => window.removeEventListener("quicklog:saved", h); }, [load]);
  const changed = () => { load(); onChanged(); };
  // 🎤 on an open record: what's said opens Edit with the changes filled in (and a stage move if one was said) — the user checks and saves
  const [voiceInit, setVoiceInit] = useState<{ values: Record<string, any>; result: VoiceResult } | null>(null);
  useVoiceTarget(rec && rec.can_edit && !edit ? {
    id: `desk-record:${rec.id}`, label: `${rec.code} ${rec.company || ""} — update`, fields: deskVoiceFields(cfg, true),
    getValues: () => ({ ...rec.fields, __stage: rec.stage }),
    apply: (values, result) => { setVoiceInit({ values, result }); setEdit(true); },
  } : null);
  const convert = async () => {
    const r = await fetch(`/api/lines/records/${id}/convert`, { method: "POST" }); const d = await r.json().catch(() => ({}));
    if (!r.ok) return appToast(d.error || "Could not create the mandate", "error");
    appToast(`Mandate ${d.deal_code} created — milestones and roadshow are on it`, "success"); changed();
  };
  const addNote = async () => {
    if (!note.trim()) return;
    const r = await fetch(`/api/lines/records/${id}`, { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ comment: note.trim() }) });
    if (r.ok) { setNote(""); load(); } else appToast("Could not add the comment", "error");
  };
  if (!rec) return <Sheet title={err || "Loading…"} onClose={onClose}><div className="p-6 text-sm text-slate-500">{err ? "" : "Loading…"}</div></Sheet>;
  const f = rec.fields || {};
  const fields: DeskField[] = cfg.fields;
  const overdue = rec.next_action_date && rec.next_action_date < new Date().toISOString().slice(0, 10) && !rec.won && !rec.lost;
  const Act = ({ icon: I, label, onClick, tone = "" }: any) => (
    <button onClick={onClick} className={`flex-1 min-w-[72px] h-[60px] rounded-2xl flex flex-col items-center justify-center gap-1 text-[12px] font-medium active:scale-95 transition ${tone || "bg-slate-100 dark:bg-gray-800 text-slate-700 dark:text-gray-200"}`}><I className="w-5 h-5" />{label}</button>
  );
  return (
    <Sheet wide onClose={onClose}
      title={<span className="flex items-center gap-2 flex-wrap">{cfg.fields?.some((f: any) => f.core === "name") ? rec.name : rec.company || rec.name}</span>}
      sub={<span className="flex items-center gap-1.5 flex-wrap"><span className="font-mono">{rec.code}</span>·{cfg.fields?.some((f: any) => f.core === "name") && rec.company && <><span>{rec.company}</span>·</>}<span>{cfg.label}</span>{rec.owner_name && <>·<span>{rec.owner_name}</span></>}</span>}>
      <div className="p-3 sm:p-4 space-y-3">
        {/* status card */}
        <div className="rounded-2xl bg-white dark:bg-gray-900 border border-slate-200 dark:border-gray-800 p-3.5">
          <button onClick={() => rec.can_edit && setMove(true)} className="w-full flex items-center gap-2 text-left">
            <span className={`w-2.5 h-2.5 rounded-full ${rec.stage_color || "bg-slate-400"}`} />
            <span className="text-[15px] font-semibold text-slate-900 dark:text-white flex-1">{cfg.stageLabel && <span className="block text-[11px] font-medium text-slate-500">{cfg.stageLabel}</span>}{rec.stage_label}</span>
            {rec.can_edit && <span className="text-xs text-blue-600 dark:text-blue-400 flex items-center">Move <ChevronRight className="w-4 h-4" /></span>}
          </button>
          {(rec.hold_reason || rec.lost_reason) && <div className="text-[13px] text-amber-700 dark:text-amber-300 mt-1">{rec.hold_reason || rec.lost_reason}</div>}
          <div className="flex gap-1 mt-2.5">{cfg.stages.filter((s: any) => !s.hold && !s.lost).map((s: any, i: number, arr: any[]) => {
            const ci = arr.findIndex((x: any) => x.id === rec.stage); return <span key={s.id} title={s.label} className={`h-1.5 flex-1 rounded-full ${rec.lost ? "bg-red-300/60" : i <= ci ? "bg-blue-600" : "bg-slate-200 dark:bg-gray-700"}`} />; })}</div>
          <div className="grid grid-cols-2 gap-3 mt-3">
            <div><div className="text-[11px] uppercase tracking-wide text-slate-400">{cfg.valueLabel}</div><div className="text-lg font-bold text-slate-900 dark:text-white">{cr(rec.value_cr)}</div></div>
            <div><div className="text-[11px] uppercase tracking-wide text-slate-400">{cfg.countsOn ? "Disbursed" : "Expected Fee"}</div>
              <div className="text-lg font-bold text-slate-900 dark:text-white">{cfg.countsOn ? cr(f.disbursed_cr) : rec.expected_fee ? cr(rec.expected_fee / 1e7) : "—"}</div></div>
          </div>
          {rec.won || rec.lost ? (   // closed: no next action to chase
            <div className={`mt-3 rounded-xl px-3 py-2.5 ${rec.won ? "bg-emerald-50 dark:bg-emerald-950/40" : "bg-red-50 dark:bg-red-950/40"}`}>
              <div className="text-[11px] uppercase tracking-wide text-slate-400">Outcome</div>
              <div className={`text-[14px] font-medium ${rec.won ? "text-emerald-700 dark:text-emerald-300" : "text-red-700 dark:text-red-300"}`}>{rec.won ? `Closed — ${rec.stage_label}` : `${rec.stage_label}${rec.lost_reason ? ` — ${rec.lost_reason}` : ""}`}</div>
            </div>
          ) : (
          <div className={`mt-3 rounded-xl px-3 py-2.5 ${overdue ? "bg-red-50 dark:bg-red-950/40" : "bg-slate-50 dark:bg-gray-800/60"}`}>
            <div className="text-[11px] uppercase tracking-wide text-slate-400">Next Action</div>
            <div className="text-[14px] text-slate-900 dark:text-gray-100">{rec.next_action || <span className="text-amber-600">None Set</span>}</div>
            {rec.next_action_date && <div className={`text-[12.5px] ${overdue ? "text-red-600 font-semibold" : "text-slate-500"}`}>{overdue ? "Overdue · " : ""}{fmtDate(rec.next_action_date)}</div>}
          </div>)}
          {rec.mandate && <div className="mt-2 text-[13px] text-emerald-700 dark:text-emerald-400 flex items-center gap-1.5"><Briefcase className="w-4 h-4" /> Mandate {rec.mandate.deal_code}</div>}
        </div>
        {/* actions */}
        {rec.can_edit && <div className="flex flex-wrap gap-2">
          <Act icon={ArrowRightLeft} label="Stage" onClick={() => setMove(true)} tone="bg-blue-600 text-white" />
          <Act icon={MessageSquarePlus} label="Log" onClick={() => window.dispatchEvent(new CustomEvent("quicklog:open", { detail: { client_id: rec.client_id, client_name: rec.company, lead_id: rec.id } }))} />
          <Act icon={ListTodo} label="Task" onClick={() => setTask(true)} />
          <Act icon={Pencil} label="Edit" onClick={() => setEdit(true)} />
          {rec.can_convert && <Act icon={Briefcase} label="Mandate" onClick={convert} tone="bg-emerald-600 text-white" />}
        </div>}
        {(f.contact_mobile || f.contact_email || f.website) && (
          <div className="flex flex-wrap gap-2">
            {f.contact_mobile && <a href={`tel:${f.contact_mobile}`} className="flex-shrink-0 h-10 px-3.5 rounded-full bg-emerald-50 dark:bg-emerald-950/40 text-emerald-700 dark:text-emerald-300 text-sm flex items-center gap-1.5"><Phone className="w-4 h-4" />{f.contact_name || "Call"}</a>}
            {f.contact_email && <button onClick={() => composeEmail({ to: f.contact_email, to_name: f.contact_name, client_id: rec.client_id, client_name: rec.company, lead_id: rec.id, subject: rec.name || rec.company })} className="flex-shrink-0 h-10 px-3.5 rounded-full bg-sky-50 dark:bg-sky-950/40 text-sky-700 dark:text-sky-300 text-sm flex items-center gap-1.5"><Mail className="w-4 h-4" />E-Mail</button>}
            {f.website && <a href={/^https?:/.test(f.website) ? f.website : `https://${f.website}`} target="_blank" rel="noreferrer" className="flex-shrink-0 h-10 px-3.5 rounded-full bg-slate-100 dark:bg-gray-800 text-slate-700 dark:text-gray-200 text-sm flex items-center gap-1.5"><Globe className="w-4 h-4" />Website</a>}
          </div>
        )}
        {/* tabs */}
        <div className="flex flex-wrap bg-white dark:bg-gray-900 border border-slate-200 dark:border-gray-800 rounded-2xl p-1">
          {([["details", "Details", Info], ["history", "History", History], ["tasks", `Tasks${rec.tasks?.length ? ` (${rec.tasks.length})` : ""}`, ListTodo], ["activity", "Activity", Activity], ["docs", "Files", FileText]] as const).map(([k, l, I]) => (
            <button key={k} onClick={() => setTab(k as any)} className={`flex-1 min-w-[4.5rem] h-10 rounded-xl text-[13px] font-medium flex items-center justify-center gap-1.5 ${tab === k ? "bg-blue-600 text-white" : "text-slate-600 dark:text-gray-300"}`}><I className="w-4 h-4" />{l}</button>
          ))}
        </div>
        {tab === "details" && <>
          <div className="grid lg:grid-cols-2 gap-3 items-start">
          {cfg.sections.map((sec: string) => {
            const fs = fields.filter(x => x.section === sec && fieldVisible(x, f) && (x.core === "notes" || showEmpty || showValue(x, f[x.k], cfg.team) !== "—" || x.kind === "lenders" && (f.lenders || []).length));
            if (!fs.length) return null;
            return (
              <div key={sec} className={`rounded-2xl bg-white dark:bg-gray-900 border border-slate-200 dark:border-gray-800 p-3.5 ${fs.some(x => x.core === "notes" || ["lenders", "tranches", "textarea"].includes(x.kind)) ? "lg:col-span-2" : ""}`}>
                <div className="text-[13px] font-semibold text-slate-500 uppercase tracking-wide mb-2">{sec}</div>
                <div className="space-y-2.5">{fs.map(x => x.core === "notes" ? (
                  <div key={x.k}><div className="text-[13px] text-slate-500 mb-1.5">{x.label}</div><NotesTrail type="lead" id={rec.id} canAdd refreshKey={rk} /></div>
                ) : x.kind === "lenders" ? (
                  <div key={x.k} className="space-y-1.5">{(f.lenders || []).map((l: any, i: number) => (
                    <div key={i} className="flex items-center gap-2 text-[14px]"><span className="flex-1 text-slate-900 dark:text-gray-100">{l.name}{l.note && <span className="block text-[12px] text-slate-500">{l.note}</span>}</span>
                      <span className={`text-[11px] px-2 py-0.5 rounded-full ${l.status === "Declined" ? "bg-red-100 text-red-700 dark:bg-red-950/50 dark:text-red-300" : l.status === "Sanctioned" ? "bg-emerald-100 text-emerald-700 dark:bg-emerald-950/50 dark:text-emerald-300" : "bg-slate-100 text-slate-600 dark:bg-gray-800 dark:text-gray-300"}`}>{l.status}</span></div>))}
                    {!(f.lenders || []).length && <div className="text-sm text-slate-400">No Lenders Yet</div>}</div>
                ) : x.kind === "tranches" ? (
                  <div key={x.k} className="space-y-1">{(f.tranches || []).map((tr: any, i: number) => <div key={i} className="flex justify-between text-[14px] text-slate-800 dark:text-gray-200"><span>{fmtDate(tr.date)}{tr.lender ? ` · ${tr.lender}` : ""}</span><span className="font-semibold">{cr(tr.amount_cr)}</span></div>)}
                    {f.disbursed_cr != null && <div className="flex justify-between text-[13px] border-t border-slate-100 dark:border-gray-800 pt-1 mt-1 text-slate-500"><span>Total · first {fmtDate(f.first_disbursement)}</span><span>{cr(f.disbursed_cr)}{f.success_fee_cr != null ? ` · fee ${cr(f.success_fee_cr)}` : ""}</span></div>}
                    {!(f.tranches || []).length && <div className="text-sm text-slate-400">No Disbursement Yet</div>}</div>
                ) : (
                  <div key={x.k} className="grid grid-cols-[minmax(0,42%)_1fr] gap-3 text-[14px]">
                    <span className="text-slate-500">{x.label}</span>
                    <span className="text-slate-900 dark:text-gray-100 break-words whitespace-pre-wrap">{x.kind === "url" && f[x.k] ? <a href={/^https?:/.test(f[x.k]) ? f[x.k] : `https://${f[x.k]}`} target="_blank" rel="noreferrer" className="text-blue-600 underline">{f[x.k]}</a> : showValue(x, f[x.k], cfg.team)}</span>
                  </div>))}</div>
              </div>
            );
          })}
          </div>
          {rec.client_id && <div className="rounded-2xl bg-white dark:bg-gray-900 border border-slate-200 dark:border-gray-800 p-3.5"><InvestorLinks mode="lead" leadId={rec.id} companyId={rec.client_id} /></div>}
          <button onClick={() => setShowEmpty(s => !s)} className="w-full h-10 text-sm text-blue-600 dark:text-blue-400">{showEmpty ? "Hide Empty Fields" : "Show All Fields"}</button>
          <div className="text-[12px] text-slate-400 text-center pb-2">{(() => {
            // one name when the same person created and last updated it; always show who updated last
            const by = rec.updated_by_name || rec.created_by_name; const same = !!by && by === rec.created_by_name;
            return same ? <>Created {stamp(rec.created_at)} · last updated {stamp(rec.updated_at)} · by {by}</>
              : <>Created {stamp(rec.created_at)}{rec.created_by_name ? ` by ${rec.created_by_name}` : ""} · last updated {stamp(rec.updated_at)}{by ? ` by ${by}` : ""}</>;
          })()}</div>
        </>}
        {tab === "history" && (
          <div className="rounded-2xl bg-white dark:bg-gray-900 border border-slate-200 dark:border-gray-800 p-3.5 space-y-3">
            {rec.can_edit && <div className="flex gap-2"><input value={note} onChange={e => setNote(e.target.value)} onKeyDown={e => e.key === "Enter" && addNote()} placeholder="Add a Comment…" className={inputCls} />
              <button onClick={addNote} disabled={!note.trim()} className="h-11 px-4 rounded-xl bg-blue-600 text-white text-sm font-semibold disabled:opacity-40">Add</button></div>}
            <ol className="relative border-l border-slate-200 dark:border-gray-800 ml-2 space-y-3.5">
              {rec.events.map((e: any, i: number) => { const E = EV[e.action] || EV.edited; return (
                <li key={i} className="ml-4">
                  <span className={`absolute -left-[10px] w-5 h-5 rounded-full bg-white dark:bg-gray-900 flex items-center justify-center ${E.tone}`}><E.icon className="w-4 h-4" /></span>
                  <div className="text-[12px] text-slate-500">{stamp(e.at)}{e.by_name ? ` · ${e.by_name}` : ""}</div>
                  <div className="text-[14px] text-slate-900 dark:text-gray-100"><b>{e.field_label && e.action !== "stage" ? e.field_label : E.label}</b>
                    {(e.from_value || e.to_value) && <span className="text-slate-600 dark:text-gray-300"> {e.from_value ? `${e.from_value} → ` : ""}{e.to_value || "—"}</span>}</div>
                  {e.comment && <div className="text-[13.5px] text-slate-700 dark:text-gray-300 whitespace-pre-wrap">“{e.comment}”</div>}
                </li>); })}
            </ol>
          </div>
        )}
        {tab === "tasks" && <div className="rounded-2xl bg-white dark:bg-gray-900 border border-slate-200 dark:border-gray-800 p-3"><TaskHistory tasks={rec.tasks || []} empty="No tasks yet — use Task above to add one." /></div>}
        {tab === "activity" && <div className="rounded-2xl bg-white dark:bg-gray-900 border border-slate-200 dark:border-gray-800 p-3"><RecordActivity type="lead" id={rec.id} t={t} refreshKey={rk} /></div>}
        {tab === "docs" && <div className="rounded-2xl bg-white dark:bg-gray-900 border border-slate-200 dark:border-gray-800 p-3"><RecordDocuments type="lead" id={rec.id} vertical="Investment Banking" clientId={rec.client_id} t={t} /></div>}
      </div>
      {edit && <DeskForm cfg={cfg} record={rec} voiceInit={voiceInit} onClose={() => { setEdit(false); setVoiceInit(null); }} onSaved={() => { setEdit(false); setVoiceInit(null); changed(); }} />}
      {move && <StageSheet cfg={cfg} rec={rec} onClose={() => setMove(false)} onDone={() => { setMove(false); changed(); }} />}
      {task && <TaskSheet rec={rec} cfg={cfg} onClose={() => setTask(false)} />}
    </Sheet>
  );
}
