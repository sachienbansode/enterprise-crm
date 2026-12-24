import DictateButton from "./DictateButton";
import { openDocument } from "../lib/openDoc";
import { useEffect, useRef, useState } from "react";
import { MessageSquare, Pencil, PlusCircle, Trash2, FileText, Upload, Download, Send, RefreshCw, Phone, CheckSquare, ExternalLink } from "lucide-react";

// Activity (edits + comments + uploads, with who/when) and Documents for a lead or deal.
// Used by the Lead and Deal detail panels in every vertical.

type Item =
  | { kind: "created" | "deleted"; at: string; by: string }
  | { kind: "edited"; at: string; by: string; changes: { field: string; from: string; to: string }[] }
  | { kind: "comment"; at: string; by: string; body: string; id: string }
  | { kind: "document"; at: string; by: string; name: string; id: string }
  | { kind: "interaction"; at: string; by: string; type: string; title?: string; body?: string; source?: string; id: string; meeting_id?: string }
  | { kind: "task"; at: string; by: string; title: string; status: string; due?: string; owner?: string; id: string }
  | { kind: "task_event"; at: string; by: string; action: string; verb: string; title: string; comment?: string; from?: string; to?: string; task_id: string };

const ago = (iso: string) => {
  const s = (Date.now() - new Date(iso).getTime()) / 1000;
  if (s < 60) return "just now";
  if (s < 3600) return `${Math.floor(s / 60)}m ago`;
  if (s < 86400) return `${Math.floor(s / 3600)}h ago`;
  if (s < 7 * 86400) return `${Math.floor(s / 86400)}d ago`;
  return new Date(iso).toLocaleDateString("en-IN", { day: "2-digit", month: "short", year: "numeric" });
};
const full = (iso: string) => new Date(iso).toLocaleString("en-IN", { dateStyle: "medium", timeStyle: "short" });

export function RecordActivity({ type, id, t, refreshKey = 0 }: { type: "lead" | "deal"; id: string; t: any; refreshKey?: number }) {
  const [items, setItems] = useState<Item[]>([]);
  const [loading, setLoading] = useState(true);
  const [text, setText] = useState("");
  const [posting, setPosting] = useState(false);
  const [error, setError] = useState("");

  const load = () => {
    setLoading(true);
    fetch(`/api/activity/${type}/${id}`).then(r => r.json()).then(d => setItems(d.items || [])).catch(() => {}).finally(() => setLoading(false));
  };
  useEffect(load, [type, id, refreshKey]);

  const post = async () => {
    if (!text.trim()) return;
    setPosting(true); setError("");
    const r = await fetch(`/api/activity/${type}/${id}/comments`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ body: text }) });
    if (r.ok) { setText(""); load(); } else setError((await r.json().catch(() => ({}))).error || "Could not add comment");
    setPosting(false);
  };

  const icon = (k: Item["kind"]) => k === "comment" ? <MessageSquare className="w-3 h-3" /> : k === "edited" ? <Pencil className="w-3 h-3" />
    : k === "created" ? <PlusCircle className="w-3 h-3" /> : k === "deleted" ? <Trash2 className="w-3 h-3" />
    : k === "interaction" ? <Phone className="w-3 h-3" /> : k === "task" || k === "task_event" ? <CheckSquare className="w-3 h-3" /> : <FileText className="w-3 h-3" />;

  return (
    <div className="space-y-3">
      <div className={`rounded-xl border ${t.border} ${t.bgCard2} p-2`}>
        <textarea value={text} onChange={e => setText(e.target.value)} rows={2} placeholder="Add a comment…"
          onKeyDown={e => { if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) post(); }}
          className={`w-full bg-transparent text-xs outline-none resize-none ${t.text}`} />
        <div className="flex items-center justify-between">
          <span className={`text-[10px] ${error ? "text-red-500" : t.textMuted}`}>{error || "🎤 speak or type · Ctrl+Enter to post"}</span>
          <span className="flex items-center gap-1.5">
            <DictateButton title="Speak your comment" onText={x => setText(o => (o.trim() ? o.trim() + " " : "") + x)}
/>
            <button onClick={post} disabled={posting || !text.trim()} className="text-[11px] px-2.5 py-1 rounded-lg bg-blue-600 text-white disabled:opacity-40 flex items-center gap-1">
              <Send className="w-3 h-3" /> Post
            </button>
          </span>
        </div>
      </div>
      {loading && !items.length ? <div className={`text-xs ${t.textMuted}`}>Loading history…</div> : (
        <ol className="space-y-3">
          {items.map((it, i) => (
            <li key={i} className="flex gap-2.5">
              <div className={`mt-0.5 w-5 h-5 rounded-full flex items-center justify-center flex-shrink-0 ${it.kind === "comment" ? "bg-blue-500/15 text-blue-500" : it.kind === "document" ? "bg-emerald-500/15 text-emerald-500" : it.kind === "interaction" ? "bg-violet-500/15 text-violet-500" : it.kind === "task" || it.kind === "task_event" ? "bg-amber-500/15 text-amber-500" : `${t.bgCard2} ${t.textMuted}`}`}>{icon(it.kind)}</div>
              <div className="min-w-0 flex-1">
                <div className="text-[11px]">
                  <span className={`font-semibold ${t.text}`}>{it.by || "System"}</span>{" "}
                  <span className={t.textMuted}>{it.kind === "comment" ? "commented" : it.kind === "edited" ? "made changes" : it.kind === "created" ? "created this record" : it.kind === "deleted" ? "deleted this record"
                    : it.kind === "interaction" ? `logged a ${String(it.type || "note").toLowerCase()}${it.source === "fireflies" ? " (Fireflies)" : it.source === "voice" ? " (voice)" : it.source === "recording" ? " (recorded)" : it.source === "teams" ? " (Teams)" : ""}`
                    : it.kind === "task" ? (it.status === "Done" ? "completed a task" : "added a task") : it.kind === "task_event" ? `${it.verb} a task` : "uploaded a document"}</span>
                  <span className={`${t.textMuted} ml-1`} title={full(it.at)}>· {ago(it.at)}</span>
                </div>
                {it.kind === "comment" && <div className={`mt-1 text-xs whitespace-pre-wrap break-words rounded-lg px-2.5 py-1.5 ${t.bgCard2} ${t.text}`}>{it.body}</div>}
                {it.kind === "document" && <div className={`mt-0.5 text-xs ${t.text} truncate`}>{it.name}</div>}
                {it.kind === "interaction" && (
                  <div className={`mt-1 text-xs rounded-lg px-2.5 py-1.5 ${t.bgCard2} ${t.text}`}>
                    {it.title && <div className="font-semibold">{it.title}</div>}
                    {it.body && <div className={`whitespace-pre-wrap break-words ${t.textSub}`}>{it.body}</div>}
                    {it.meeting_id && <button onClick={() => window.dispatchEvent(new CustomEvent("meeting:open", { detail: { id: it.meeting_id } }))} className="mt-1 text-[11px] text-violet-500 hover:underline">Open transcript →</button>}
                  </div>
                )}
                {it.kind === "task_event" && (
                  <div className={`mt-0.5 text-xs ${t.text}`}>
                    <button type="button" onClick={() => window.dispatchEvent(new CustomEvent("task:open", { detail: { id: it.task_id } }))} className="text-left hover:text-blue-500">{it.title}</button>
                    {(it.action === "rescheduled" || it.action === "reassigned") && (it.from || it.to) && <span className={t.textMuted}> · {it.from ? `${String(it.from).slice(0, 10)} → ` : ""}{String(it.to || "—").slice(0, 10)}</span>}
                    {it.comment && <div className={`mt-1 whitespace-pre-wrap break-words rounded-lg px-2.5 py-1.5 ${t.bgCard2}`}>“{it.comment}”</div>}
                  </div>
                )}
                {it.kind === "task" && (
                  <div className={`mt-0.5 text-xs ${t.text} ${it.status === "Done" ? "line-through opacity-70" : ""}`}>
                    {it.title}{it.owner ? <span className={t.textMuted}> · {it.owner}</span> : null}{it.due ? <span className={t.textMuted}> · due {new Date(it.due).toLocaleDateString("en-IN", { day: "2-digit", month: "short" })}</span> : null}
                  </div>
                )}
                {it.kind === "edited" && (
                  <ul className="mt-1 space-y-0.5">
                    {it.changes.map((c, j) => (
                      <li key={j} className={`text-[11px] ${t.textSub} break-words`}>
                        <span className={t.textMuted}>{c.field}:</span> <span className="line-through opacity-60">{c.from}</span> → <span className={`font-medium ${t.text}`}>{c.to}</span>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            </li>
          ))}
          {!items.length && <li className={`text-xs ${t.textMuted}`}>No activity yet.</li>}
        </ol>
      )}
    </div>
  );
}

export function RecordDocuments({ type, id, vertical, clientId, t, onChange }: {
  type: "lead" | "deal" | "client"; id: string; vertical?: string; clientId?: string | null; t: any; onChange?: () => void;
}) {
  const [docs, setDocs] = useState<any[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const input = useRef<HTMLInputElement>(null);

  const load = () => {
    fetch(`/api/documents?${type}_id=${id}&limit=50`).then(r => r.json()).then(d => setDocs(d.data || [])).catch(() => {});
  };
  useEffect(load, [type, id]);

  const upload = async (files: FileList | null) => {
    if (!files?.length) return;
    setBusy(true); setError("");
    for (const f of Array.from(files)) {
      if (f.size > 50 * 1024 * 1024) { setError(`${f.name} is larger than 50 MB`); continue; }
      const fileData = await new Promise<string>((res, rej) => { const r = new FileReader(); r.onload = () => res(String(r.result)); r.onerror = rej; r.readAsDataURL(f); });
      const r = await fetch("/api/documents/upload", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ fileData, fileName: f.name, name: f.name, type: "Other", vertical, client_id: clientId || null, [`${type}_id`]: id }),
      });
      if (!r.ok) setError((await r.json().catch(() => ({}))).error || `Upload failed: ${f.name}`);
    }
    if (input.current) input.current.value = "";
    setBusy(false); load(); onChange?.();
  };


  return (
    <div className="space-y-2">
      <input ref={input} type="file" multiple className="hidden" onChange={e => upload(e.target.files)} />
      <button onClick={() => input.current?.click()} disabled={busy}
        className={`w-full py-2.5 rounded-xl border border-dashed ${t.border} ${t.textSub} text-xs flex items-center justify-center gap-1.5 hover:border-blue-500/60 disabled:opacity-50`}>
        {busy ? <><RefreshCw className="w-3.5 h-3.5 animate-spin" /> Uploading…</> : <><Upload className="w-3.5 h-3.5" /> Upload documents (max 50 MB each)</>}
      </button>
      {error && <div className="text-[11px] text-red-500">{error}</div>}
      {docs.map(d => (
        <div key={d.id} className={`flex items-center gap-2 rounded-lg border ${t.border} px-2.5 py-2`}>
          <FileText className={`w-4 h-4 flex-shrink-0 ${t.textMuted}`} />
          <button onClick={() => openDocument(d)} title="Open in a new tab" className="min-w-0 flex-1 text-left">
            <div className={`text-xs font-medium ${t.text} truncate hover:text-blue-500 hover:underline`}>{d.name}</div>
            <div className={`text-[10px] ${t.textMuted}`}>{d.created_by_name || "—"} · {ago(d.created_at)}</div>
          </button>
          <button onClick={() => openDocument(d)} title="Open in a new tab" className={`p-1.5 rounded-lg ${t.textMuted} hover:text-blue-500`}><ExternalLink className="w-3.5 h-3.5" /></button>
          <button onClick={() => openDocument(d, { download: true })} title="Download" className={`p-1.5 rounded-lg ${t.textMuted} hover:text-blue-500`}><Download className="w-3.5 h-3.5" /></button>
        </div>
      ))}
      {!docs.length && !busy && <div className={`text-[11px] ${t.textMuted} text-center py-2`}>No documents yet.</div>}
    </div>
  );
}
