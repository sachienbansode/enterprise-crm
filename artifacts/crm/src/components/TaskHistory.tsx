import { useEffect, useState } from "react";
import { CheckCircle2, Circle, ChevronDown, ChevronRight, ClipboardList } from "lucide-react";

// Tasks of an opportunity / deal with each task's history: added, rescheduled, reassigned, completed (with the comment), reopened, comments.
// Comments typed in My Workspace land here too, so the opportunity keeps the full trail. Click a task to open it.

const VERB: Record<string, string> = { created: "Added", edited: "Edited", rescheduled: "Rescheduled", completed: "Completed", reopened: "Reopened", comment: "Comment", reassigned: "Reassigned" };
const day = (d: any) => (d ? new Date(d).toLocaleDateString("en-IN", { day: "2-digit", month: "short", year: "numeric" }) : "");
const stamp = (d: any) => (d ? new Date(d).toLocaleString("en-IN", { day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit" }) : "");
const val = (x: any) => (x && /^\d{4}-\d{2}-\d{2}/.test(String(x)) ? day(x) : x);

export function TaskHistory({ tasks: given, type, id, refreshKey = 0, empty = "No tasks on this record yet." }: { tasks?: any[]; type?: "lead" | "deal"; id?: string; refreshKey?: number; empty?: string }) {
  const [tasks, setTasks] = useState<any[] | null>(given || null);
  const [open, setOpen] = useState<Record<string, boolean>>({});
  useEffect(() => {
    if (given) { setTasks(given); return; }
    if (!type || !id) return;
    fetch(`/api/activity/${type}/${id}/tasks`).then(r => r.json()).then(d => setTasks(d.data || [])).catch(() => setTasks([]));
  }, [given, type, id, refreshKey]);
  useEffect(() => {   // a task changed elsewhere (completed in the dialog, My Workspace…) → reload
    if (given || !type || !id) return;
    const h = () => fetch(`/api/activity/${type}/${id}/tasks`).then(r => r.json()).then(d => setTasks(d.data || [])).catch(() => {});
    window.addEventListener("quicklog:saved", h); return () => window.removeEventListener("quicklog:saved", h);
  }, [given, type, id]);
  if (!tasks) return <div className="text-xs text-slate-400 py-2">Loading tasks…</div>;
  if (!tasks.length) return <div className="text-xs text-slate-400 py-2">{empty}</div>;
  const today = new Date().toISOString().slice(0, 10);
  return (
    <div className="space-y-2" data-task-history>
      {tasks.map(t => {
        const late = t.status === "Open" && t.due_date && String(t.due_date).slice(0, 10) < today;
        const shown = open[t.id] ?? t.status === "Open";
        const trail = (t.trail || []).filter((e: any) => e.action !== "created");
        return (
          <div key={t.id} className="rounded-xl border border-slate-200 dark:border-gray-800 bg-white dark:bg-gray-900">
            <div className="flex items-start gap-2 px-3 py-2">
              {t.status === "Done" ? <CheckCircle2 className="w-4 h-4 text-emerald-500 mt-0.5 flex-shrink-0" /> : <Circle className={`w-4 h-4 mt-0.5 flex-shrink-0 ${late ? "text-red-500" : "text-slate-400"}`} />}
              <div className="min-w-0 flex-1">
                <button type="button" onClick={() => window.dispatchEvent(new CustomEvent("task:open", { detail: { id: t.id } }))} className={`text-left text-[13.5px] font-medium text-slate-900 dark:text-gray-100 hover:text-blue-600 ${t.status === "Done" ? "line-through decoration-slate-400" : ""}`}>{t.title}</button>
                <div className="text-[11.5px] text-slate-500 flex flex-wrap gap-x-2">
                  <span className={t.status === "Done" ? "text-emerald-600" : late ? "text-red-600 font-semibold" : ""}>{t.status === "Done" ? `Done ${day(t.completed_at)}${t.completed_by_name ? ` by ${t.completed_by_name}` : ""}` : late ? `Overdue · due ${day(t.due_date)}` : t.due_date ? `Due ${day(t.due_date)}` : t.remind_at ? `Reminder ${stamp(t.remind_at)}` : "Open"}</span>
                  {t.owner_name && <span>· {t.owner_name}</span>}
                  <span>· added {day(t.created_at)}{t.created_by_name ? ` by ${t.created_by_name}` : ""}</span>
                </div>
                {t.completion_note && <div className="text-[12.5px] text-slate-700 dark:text-gray-300 mt-0.5">“{t.completion_note}”</div>}
              </div>
              {trail.length > 0 && <button type="button" onClick={() => setOpen(o => ({ ...o, [t.id]: !shown }))} className="text-[11.5px] text-slate-500 flex items-center gap-0.5 flex-shrink-0">
                {shown ? <ChevronDown className="w-3.5 h-3.5" /> : <ChevronRight className="w-3.5 h-3.5" />}{trail.length}</button>}
            </div>
            {shown && trail.length > 0 && (
              <ol className="border-t border-slate-100 dark:border-gray-800 px-3 py-2 space-y-1.5">
                {trail.map((e: any, i: number) => (
                  <li key={i} className="text-[12px] text-slate-600 dark:text-gray-300">
                    <span className="text-slate-400">{stamp(e.at)}{e.by_name ? ` · ${e.by_name}` : ""} — </span>
                    <b className="font-semibold">{VERB[e.action] || e.action}</b>
                    {(e.from_value || e.to_value) && (e.action === "rescheduled" || e.action === "reassigned") && <span> {e.from_value ? `${val(e.from_value)} → ` : ""}{val(e.to_value) || "—"}</span>}
                    {e.comment && <span className="text-slate-800 dark:text-gray-200"> “{e.comment}”</span>}
                  </li>))}
              </ol>)}
          </div>);
      })}
    </div>
  );
}

export const TaskHistoryTitle = ({ n }: { n?: number }) => <span className="flex items-center gap-1.5"><ClipboardList className="w-4 h-4" /> Task History{n ? ` (${n})` : ""}</span>;
