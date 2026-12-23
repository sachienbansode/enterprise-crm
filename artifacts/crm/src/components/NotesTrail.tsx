import { useEffect, useState } from "react";
import { StickyNote, Send, Loader2 } from "lucide-react";
import { appToast } from "../lib/dialog";
import DictateButton from "./DictateButton";

// Notes / remarks are append-only: every note stays with who wrote it and when; new ones are added on top. Nothing is edited.
//   <NotesTrail type="lead" id={…} />            read-only trail (inside a form, next to its "Add a note" box)
//   <NotesTrail type="lead" id={…} canAdd />      trail + its own "Add a note" box (record pages)
export default function NotesTrail({ type, id, canAdd, compact, refreshKey }: { type: "lead" | "deal" | "client" | "investor"; id?: string | null; canAdd?: boolean; compact?: boolean; refreshKey?: any }) {
  const [rows, setRows] = useState<any[] | null>(null); const [text, setText] = useState(""); const [busy, setBusy] = useState(false); const [all, setAll] = useState(false);
  const load = () => { if (id) fetch(`/api/notes/${type}/${id}`).then(r => r.ok ? r.json() : { data: [] }).then(d => setRows(d.data || [])).catch(() => setRows([])); };
  useEffect(load, [type, id, refreshKey]); // eslint-disable-line react-hooks/exhaustive-deps
  if (!id) return null;
  const add = async () => {
    if (!text.trim()) return; setBusy(true);
    try { const r = await fetch(`/api/notes/${type}/${id}`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ body: text }) });
      const j = await r.json().catch(() => ({})); if (!r.ok) throw new Error(j.error || "Could not add the note"); setText(""); load(); }
    catch (e: any) { appToast(e.message, "error"); } finally { setBusy(false); }
  };
  const shown = all ? rows || [] : (rows || []).slice(0, compact ? 3 : 6);
  const when = (d: string) => new Date(d).toLocaleString("en-IN", { day: "2-digit", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" });
  return (
    <div className="space-y-2">
      {canAdd && (
        <div className="rounded-xl border border-slate-200 dark:border-gray-700 bg-white dark:bg-gray-900 p-2">
          <textarea value={text} onChange={e => setText(e.target.value)} rows={2} placeholder="Add a note… (earlier notes stay as they are)" aria-label="Add a note"
            onKeyDown={e => { if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) add(); }}
            className="w-full bg-transparent text-sm text-slate-900 dark:text-gray-100 placeholder:text-slate-400 dark:placeholder:text-gray-500 outline-none resize-none" />
          <div className="flex items-center justify-end gap-1.5">
            <DictateButton title="Speak your note" onText={x => setText(o => (o.trim() ? o.trim() + " " : "") + x)} />
            <button onClick={add} disabled={busy || !text.trim()} className="h-8 px-3 rounded-lg bg-blue-600 text-white text-xs font-medium disabled:opacity-40 flex items-center gap-1">{busy ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Send className="w-3.5 h-3.5" />}Add note</button>
          </div>
        </div>)}
      {rows === null ? <div className="text-xs text-slate-400">Loading notes…</div> : !rows.length ? (!canAdd && <div className="text-xs text-slate-400">No earlier notes.</div>) : (
        <ol className="relative border-l-2 border-slate-200 dark:border-gray-700 ml-1.5 space-y-2.5">
          {shown.map((n, i) => (
            <li key={n.id} className="pl-4 relative">
              <span className={`absolute -left-[7px] top-1 w-3 h-3 rounded-full border-2 border-white dark:border-gray-900 ${i === 0 ? "bg-blue-500" : "bg-slate-300 dark:bg-gray-600"}`} />
              <div className="text-[11px] text-slate-500 dark:text-gray-400 flex items-center gap-1 flex-wrap"><StickyNote className="w-3 h-3" /><b className="font-medium text-slate-700 dark:text-gray-200">{n.created_by_name || "—"}</b>· {when(n.created_at)}{i === 0 && <span className="ml-1 px-1.5 rounded bg-blue-50 text-blue-700 dark:bg-blue-900/40 dark:text-blue-300">latest</span>}</div>
              <div className="text-[13px] text-slate-800 dark:text-gray-100 whitespace-pre-wrap break-words mt-0.5">{n.body}</div>
            </li>))}
        </ol>)}
      {rows && rows.length > shown.length && <button onClick={() => setAll(true)} className="text-xs text-blue-600 dark:text-blue-400">Show all {rows.length} notes</button>}
    </div>
  );
}
