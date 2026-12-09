import { useEffect, useState } from "react";
import { GraduationCap, CheckCircle2, XCircle, PauseCircle, Play, RefreshCw, ThumbsUp, ThumbsDown, Pencil, Database, Download, Upload } from "lucide-react";
import { appToast } from "../lib/dialog";

// Admin → NI Settings → NI Learning: lessons NIYTRI Intelligence proposed from user feedback. Nothing is used until approved here.
//  • Correction lessons: a user marked an answer wrong and said why; the AI re-answered and wrote down the rule.
//  • Confirmed examples: a user marked an answer good; its query becomes a verified example for similar questions.
const STATUSES = [["pending", "To Review"], ["approved", "Approved"], ["rejected", "Rejected"], ["disabled", "Disabled"]] as const;
const inputCls = "w-full text-base sm:text-sm rounded-xl border border-slate-300 dark:border-gray-700 bg-white dark:bg-gray-950 text-slate-900 dark:text-gray-100 px-3 py-2 outline-none focus:ring-2 focus:ring-violet-500";
const stamp = (s?: string) => (s ? new Date(s).toLocaleString("en-IN", { day: "2-digit", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" }) : "");

function LessonCard({ l, onChanged }: { l: any; onChanged: () => void }) {
  const [edit, setEdit] = useState(false);
  const [f, setF] = useState({ title: l.title || "", rule: l.rule || "", question: l.question || "", sql: l.sql || "", review_note: "" });
  const [test, setTest] = useState<any[] | null>(null); const [busy, setBusy] = useState(false);
  const save = async (status?: string) => {
    setBusy(true);
    try {
      const r = await fetch(`/api/ai/lessons/${l.id}`, { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ ...f, ...(status ? { status } : {}) }) });
      const d = await r.json().catch(() => ({}));
      if (!r.ok) { if (d.results) setTest(d.results); throw new Error(d.error || "Could not save"); }
      appToast(status === "approved" ? "Approved — NIYTRI Intelligence uses it from the next question" : status === "rejected" ? "Rejected" : status === "disabled" ? "Disabled" : "Saved", "success");
      setEdit(false); onChanged();
    } catch (e: any) { appToast(e.message, "error"); } finally { setBusy(false); }
  };
  const runTest = async () => {
    setBusy(true);
    try { const r = await fetch("/api/ai/lessons/test", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ sql: f.sql }) }); setTest((await r.json()).results || []); }
    finally { setBusy(false); }
  };
  const correction = l.source === "correction";
  return (
    <div className="rounded-2xl bg-white dark:bg-gray-900 border border-slate-200 dark:border-gray-800 p-4 space-y-3">
      <div className="flex items-start gap-3">
        <div className={`w-9 h-9 rounded-xl flex items-center justify-center flex-shrink-0 ${correction ? "bg-amber-500/15 text-amber-600" : "bg-emerald-500/15 text-emerald-600"}`}>{correction ? <ThumbsDown className="w-4 h-4" /> : <ThumbsUp className="w-4 h-4" />}</div>
        <div className="min-w-0 flex-1">
          <div className="text-[15px] font-semibold text-slate-900 dark:text-white">{l.title || "Lesson"}</div>
          <div className="text-[12px] text-slate-500">{correction ? "Correction" : "Confirmed Good Answer"} · {l.proposed_by_name || "—"} · {stamp(l.created_at)}
            {l.status === "approved" && ` · used ${l.uses || 0}×`}{l.reviewed_by_name ? ` · reviewed by ${l.reviewed_by_name}` : ""}</div>
        </div>
        {!edit && <button onClick={() => setEdit(true)} className="p-2 rounded-lg text-slate-500 hover:bg-slate-100 dark:hover:bg-gray-800" aria-label="Edit"><Pencil className="w-4 h-4" /></button>}
      </div>
      {l.question && <div className="text-[13.5px]"><span className="text-slate-500">Question: </span><span className="text-slate-900 dark:text-gray-100">{l.question}</span></div>}
      {correction && (
        <div className="grid grid-cols-1 md:grid-cols-3 gap-2 text-[12.5px]">
          <div className="rounded-xl bg-red-50 dark:bg-red-950/30 p-2.5"><div className="font-semibold text-red-700 dark:text-red-300 mb-1">Wrong Answer</div><div className="text-slate-700 dark:text-gray-300 whitespace-pre-wrap line-clamp-6">{l.wrong_answer}</div></div>
          <div className="rounded-xl bg-amber-50 dark:bg-amber-950/30 p-2.5"><div className="font-semibold text-amber-700 dark:text-amber-300 mb-1">User's Correction</div><div className="text-slate-700 dark:text-gray-300 whitespace-pre-wrap">{l.user_comment}</div></div>
          <div className="rounded-xl bg-emerald-50 dark:bg-emerald-950/30 p-2.5"><div className="font-semibold text-emerald-700 dark:text-emerald-300 mb-1">Corrected Answer</div><div className="text-slate-700 dark:text-gray-300 whitespace-pre-wrap line-clamp-6">{l.corrected_answer}</div></div>
        </div>
      )}
      {edit ? (
        <div className="space-y-2">
          <input value={f.title} onChange={e => setF({ ...f, title: e.target.value })} className={inputCls} placeholder="Title" />
          <textarea value={f.rule} onChange={e => setF({ ...f, rule: e.target.value })} rows={3} className={inputCls} placeholder="Rule NIYTRI Intelligence must follow (optional if an example query is given)" />
          <input value={f.question} onChange={e => setF({ ...f, question: e.target.value })} className={inputCls} placeholder="Example question" />
          <textarea value={f.sql} onChange={e => setF({ ...f, sql: e.target.value })} rows={5} className={`${inputCls} font-mono text-[12px]`} placeholder="Example query (SELECT …)" />
          <input value={f.review_note} onChange={e => setF({ ...f, review_note: e.target.value })} className={inputCls} placeholder="Review note (optional)" />
        </div>
      ) : (<>
        {l.rule && <div className="rounded-xl border border-violet-200 dark:border-violet-900 bg-violet-50 dark:bg-violet-950/30 p-3 text-[13.5px] text-slate-900 dark:text-gray-100"><span className="font-semibold text-violet-700 dark:text-violet-300">Rule: </span>{l.rule}</div>}
        {l.sql && <pre className="rounded-xl bg-slate-50 dark:bg-gray-950 border border-slate-200 dark:border-gray-800 p-3 text-[11.5px] text-slate-700 dark:text-gray-300 overflow-x-auto whitespace-pre-wrap">{l.sql}</pre>}
      </>)}
      {test && <div className="space-y-1">{test.map((r, i) => (
        <div key={i} className={`text-[12px] rounded-lg px-2.5 py-1.5 ${r.ok ? "bg-emerald-50 text-emerald-700 dark:bg-emerald-950/40 dark:text-emerald-300" : "bg-red-50 text-red-700 dark:bg-red-950/40 dark:text-red-300"}`}>
          {r.ok ? `Runs — ${r.rowCount} row(s)${r.sample?.length ? `: ${JSON.stringify(r.sample[0]).slice(0, 160)}…` : ""}` : `Fails: ${r.error}`}</div>))}</div>}
      <div className="flex flex-wrap gap-2 pt-1">
        {(f.sql || "").trim() && <button onClick={runTest} disabled={busy} className="h-10 px-3 rounded-xl border border-slate-200 dark:border-gray-700 text-sm text-slate-700 dark:text-gray-200 flex items-center gap-1.5"><Play className="w-4 h-4" />Test Query</button>}
        {edit && <button onClick={() => save()} disabled={busy} className="h-10 px-3 rounded-xl border border-slate-200 dark:border-gray-700 text-sm text-slate-700 dark:text-gray-200">Save Changes</button>}
        {l.status !== "approved" && <button onClick={() => save("approved")} disabled={busy} className="h-10 px-4 rounded-xl bg-emerald-600 text-white text-sm font-semibold flex items-center gap-1.5"><CheckCircle2 className="w-4 h-4" />Approve</button>}
        {l.status === "pending" && <button onClick={() => save("rejected")} disabled={busy} className="h-10 px-4 rounded-xl bg-red-600 text-white text-sm font-semibold flex items-center gap-1.5"><XCircle className="w-4 h-4" />Reject</button>}
        {l.status === "approved" && <button onClick={() => save("disabled")} disabled={busy} className="h-10 px-4 rounded-xl bg-slate-600 text-white text-sm font-semibold flex items-center gap-1.5"><PauseCircle className="w-4 h-4" />Disable</button>}
        {busy && <RefreshCw className="w-4 h-4 animate-spin text-slate-400 self-center" />}
      </div>
    </div>
  );
}

export default function AdminAILearning() {
  const [status, setStatus] = useState("pending"); const [d, setD] = useState<any>(null); const [rev, setRev] = useState(0);
  const exportPack = async () => {
    try {
      const r = await fetch("/api/ai/lessons/export"); const j = await r.json();
      if (!r.ok) throw new Error(j.error || "Export failed");
      const url = URL.createObjectURL(new Blob([JSON.stringify(j, null, 2)], { type: "application/json" }));
      const a = document.createElement("a"); a.href = url; a.download = "ni-lessons.json"; a.click(); setTimeout(() => URL.revokeObjectURL(url), 2000);
      appToast(`Exported ${j.lessons.length} approved lesson(s)`, "success");
    } catch (e: any) { appToast(e.message, "error"); }
  };
  const importPack = async (file?: File) => {
    if (!file) return;
    try {
      const body = JSON.parse(await file.text());
      const r = await fetch("/api/ai/lessons/import", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }); const j = await r.json();
      if (!r.ok) throw new Error(j.error || "Import failed");
      appToast(`Imported ${j.added} lesson(s)${j.skipped ? ` · ${j.skipped} already here or not valid` : ""}`, j.errors?.length ? "error" : "success");
      setStatus("approved"); setRev(x => x + 1);
    } catch (e: any) { appToast(e.message?.includes("JSON") ? "This is not an NI lessons file" : e.message, "error"); }
  };
  useEffect(() => { setD(null); fetch(`/api/ai/lessons?status=${status}`).then(r => r.json()).then(setD).catch(() => setD({ rows: [], counts: {} })); }, [status, rev]);
  return (
    <div className="h-full overflow-y-auto bg-slate-50 dark:bg-gray-950">
      <div className="max-w-5xl mx-auto px-3 sm:px-5 py-4 space-y-4 pb-24">
        <div className="flex items-start gap-3">
          <div className="w-10 h-10 rounded-xl bg-violet-500/15 text-violet-600 flex items-center justify-center"><GraduationCap className="w-5 h-5" /></div>
          <div className="min-w-0 flex-1">
            <div className="text-lg font-bold text-slate-900 dark:text-white">NI Learning</div>
            <div className="text-[13px] text-slate-500">Lessons NIYTRI Intelligence proposed from 👍 / 👎 feedback. Nothing is used until you approve it; approved rules and verified queries guide every answer.</div>
          </div>
          <button onClick={() => setRev(r => r + 1)} className="p-2 rounded-lg text-slate-500 hover:bg-slate-100 dark:hover:bg-gray-800" aria-label="Refresh"><RefreshCw className="w-4 h-4" /></button>
        </div>
        <div className="rounded-2xl bg-white dark:bg-gray-900 border border-slate-200 dark:border-gray-800 p-3 flex flex-col sm:flex-row sm:items-center gap-3">
          <div className="min-w-0 flex-1">
            <div className="text-[13px] font-semibold text-slate-900 dark:text-white">Take NI's Learning to Another Deployment</div>
            <div className="text-[12px] text-slate-500">Export approved lessons and import them elsewhere — or ship the file with the app so every new deployment starts trained.</div>
          </div>
          <div className="flex gap-2 flex-shrink-0">
            <button onClick={exportPack} className="h-9 px-3 rounded-xl text-[13px] font-medium border border-slate-200 dark:border-gray-700 text-slate-700 dark:text-gray-200 flex items-center gap-1.5"><Download className="w-4 h-4" /> Export</button>
            <label className="h-9 px-3 rounded-xl text-[13px] font-medium bg-violet-600 text-white flex items-center gap-1.5 cursor-pointer"><Upload className="w-4 h-4" /> Import
              <input type="file" accept="application/json,.json" className="hidden" onChange={e => { importPack(e.target.files?.[0]); e.target.value = ""; }} /></label>
          </div>
        </div>
        {d?.feedback_30d && <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
          {[["Good Answers (30 d)", d.feedback_30d.up, "text-emerald-600"], ["Wrong Answers (30 d)", d.feedback_30d.down, "text-red-600"], ["To Review", d.counts?.pending || 0, "text-amber-600"], ["Approved Lessons", d.counts?.approved || 0, "text-violet-600"]].map(([l, v, c]) => (
            <div key={l as string} className="rounded-2xl bg-white dark:bg-gray-900 border border-slate-200 dark:border-gray-800 px-3 py-2.5"><div className="text-[11px] text-slate-500">{l}</div><div className={`text-xl font-bold ${c}`}>{v as any}</div></div>))}
        </div>}
        <div className="flex gap-2 overflow-x-auto no-scrollbar">
          {STATUSES.map(([k, l]) => <button key={k} onClick={() => setStatus(k)} className={`flex-shrink-0 h-9 px-3.5 rounded-full text-[13px] font-medium border ${status === k ? "bg-slate-900 border-slate-900 text-white dark:bg-white dark:text-slate-900" : "bg-white dark:bg-gray-900 border-slate-200 dark:border-gray-700 text-slate-600 dark:text-gray-300"}`}>{l} <span className="opacity-60">{d?.counts?.[k] || 0}</span></button>)}
        </div>
        {!d ? <div className="py-12 text-center text-sm text-slate-400">Loading…</div>
          : !d.rows?.length ? <div className="py-12 text-center text-sm text-slate-500 flex flex-col items-center gap-2"><Database className="w-6 h-6 text-slate-300" />{status === "pending" ? "Nothing to review. Lessons appear here when users mark answers 👍 or 👎." : "None."}</div>
          : d.rows.map((l: any) => <LessonCard key={l.id + l.updated_at} l={l} onChanged={() => setRev(r => r + 1)} />)}
      </div>
    </div>
  );
}
