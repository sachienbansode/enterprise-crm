import { useEffect, useMemo, useState } from "react";
import { BookOpen, Search, Sparkles, ChevronDown, Printer, ShieldCheck } from "lucide-react";

// In-app User Guide — only the topics this user can use (from /api/guide). "Ask NI" opens NIYTRI Intelligence with the question;
// "Save as PDF" prints this user's guide. The Administration module is not part of the guide.

type Topic = { id: string; section: string; title: string; text: string; keywords?: string };
type Guide = { scope: { verticals: string[]; desks: { id: string; label: string }[]; readOnly: boolean; ownOnly: boolean; audit: boolean; role: string; name: string }; topics: Topic[] };

const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
const inline = (s: string) => esc(s).replace(/\*\*(.+?)\*\*/g, "<b>$1</b>");
/** Tiny renderer for the guide's text: "- " bullets, "1. " steps, **bold**. */
export function guideHtml(text: string): string {
  const out: string[] = []; let list: "ul" | "ol" | null = null;
  for (const raw of text.split("\n")) {
    const line = raw.trim(); if (!line) continue;
    const ol = line.match(/^\d+\.\s+(.*)$/), ul = line.match(/^-\s+(.*)$/);
    const want = ol ? "ol" : ul ? "ul" : null;
    if (list && want !== list) { out.push(`</${list}>`); list = null; }
    if (want && !list) { out.push(`<${want}>`); list = want; }
    out.push(want ? `<li>${inline((ol || ul)![1])}</li>` : `<p>${inline(line)}</p>`);
  }
  if (list) out.push(`</${list}>`);
  return out.join("");
}

export default function UserGuide({ onAskNI }: { onAskNI: (q: string) => void }) {
  const [g, setG] = useState<Guide | null>(null); const [err, setErr] = useState("");
  const [q, setQ] = useState(""); const [sec, setSec] = useState(""); const [open, setOpen] = useState<string | null>(null);
  const [ask, setAsk] = useState("");
  useEffect(() => { fetch("/api/guide").then(r => r.ok ? r.json() : Promise.reject(new Error("Could not load the guide"))).then(setG).catch(e => setErr(e.message)); }, []);
  const sections = useMemo(() => [...new Set((g?.topics || []).map(t => t.section))], [g]);
  const shown = useMemo(() => {
    const words = q.toLowerCase().split(/\s+/).filter(Boolean);
    return (g?.topics || []).filter(t => (!sec || t.section === sec) && words.every(w => `${t.title} ${t.text} ${t.keywords || ""} ${t.section}`.toLowerCase().includes(w)));
  }, [g, q, sec]);
  const askNI = (text: string) => { const s = text.trim(); if (s) onAskNI(s); };

  const printPdf = () => {
    if (!g) return;
    const w = window.open("", "_blank"); if (!w) return;
    const body = sections.map(s => `<h2>${esc(s)}</h2>` + g.topics.filter(t => t.section === s).map(t => `<h3>${esc(t.title)}</h3>${guideHtml(t.text)}`).join("")).join("");
    w.document.write(`<!doctype html><html><head><meta charset="utf-8"><title>NIYTRI CRM — User Guide</title><style>
      body{font-family:Inter,Segoe UI,Arial,sans-serif;color:#111827;max-width:760px;margin:32px auto;padding:0 24px;font-size:12.5px;line-height:1.55}
      h1{font-size:24px;margin:0 0 4px} .sub{color:#6b7280;margin-bottom:18px} h2{font-size:17px;border-bottom:2px solid #7c3aed;padding-bottom:4px;margin:26px 0 8px;break-after:avoid}
      h3{font-size:13.5px;margin:14px 0 4px;break-after:avoid} ul,ol{margin:4px 0 8px 18px;padding:0} li{margin:2px 0} p{margin:4px 0}
      .box{background:#f5f3ff;border:1px solid #ddd6fe;border-radius:8px;padding:8px 12px;margin-bottom:8px}
    </style></head><body><h1>NIYTRI CRM — User Guide</h1><div class="sub">Prepared for ${esc(g.scope.name)} · ${esc(g.scope.role)} · ${new Date().toLocaleDateString("en-IN", { day: "2-digit", month: "short", year: "numeric" })}</div>
    <div class="box"><b>Your access:</b> ${esc(g.scope.verticals.join(", ") || "—")}${g.scope.desks.length ? ` · IB desks: ${esc(g.scope.desks.map(d => d.label).join(", "))}` : ""}${g.scope.readOnly ? " · view-only" : ""}</div>${body}
    <script>setTimeout(()=>window.print(),400)</script></body></html>`);
    w.document.close();
  };

  return (
    <div className="h-full overflow-y-auto bg-slate-50 dark:bg-gray-950">
      <div className="max-w-4xl mx-auto px-3 sm:px-5 py-4 space-y-4 pb-28">
        <div className="flex items-start gap-3">
          <div className="w-10 h-10 rounded-xl bg-blue-500/15 text-blue-600 flex items-center justify-center flex-shrink-0"><BookOpen className="w-5 h-5" /></div>
          <div className="min-w-0 flex-1">
            <div className="text-lg font-bold text-slate-900 dark:text-white">User Guide</div>
            <div className="text-[13px] text-slate-500">How to use the CRM — only what your role and verticals cover.</div>
          </div>
          <button onClick={printPdf} disabled={!g} className="h-9 px-3 rounded-xl text-[13px] font-medium border border-slate-200 dark:border-gray-700 text-slate-700 dark:text-gray-200 flex items-center gap-1.5 flex-shrink-0 disabled:opacity-50"><Printer className="w-4 h-4" /><span className="hidden sm:inline">Save as PDF</span><span className="sm:hidden">PDF</span></button>
        </div>

        {g && <div className="rounded-2xl bg-white dark:bg-gray-900 border border-slate-200 dark:border-gray-800 p-3 text-[13px] text-slate-600 dark:text-gray-300 flex gap-2">
          <ShieldCheck className="w-4 h-4 text-emerald-500 flex-shrink-0 mt-0.5" />
          <div><b className="text-slate-900 dark:text-white">Your access:</b> {g.scope.verticals.join(", ") || "—"}{g.scope.desks.length ? <> · <b className="text-slate-900 dark:text-white">IB desks:</b> {g.scope.desks.map(d => d.label).join(", ")}</> : null}{g.scope.readOnly ? " · view-only role" : ""}{g.scope.ownOnly ? " · your own records" : ""}</div>
        </div>}

        {/* Ask NI */}
        <div className="rounded-2xl bg-gradient-to-br from-violet-600 to-fuchsia-600 p-3 sm:p-4 text-white">
          <div className="flex items-center gap-2 text-[14px] font-semibold"><Sparkles className="w-4 h-4" /> Ask NIYTRI Intelligence How To Do Something</div>
          <form onSubmit={e => { e.preventDefault(); askNI(ask); }} className="mt-2 flex gap-2">
            <input value={ask} onChange={e => setAsk(e.target.value)} placeholder="e.g. How do I create an opportunity?" className="flex-1 min-w-0 h-10 px-3 rounded-xl bg-white/15 placeholder-white/70 text-white text-base sm:text-sm outline-none focus:bg-white/25" />
            <button className="h-10 px-4 rounded-xl bg-white text-violet-700 text-sm font-semibold flex-shrink-0">Ask</button>
          </form>
        </div>

        <div className="relative">
          <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
          <input value={q} onChange={e => setQ(e.target.value)} placeholder="Search the guide" className="w-full h-11 pl-9 pr-3 rounded-xl border border-slate-200 dark:border-gray-700 bg-white dark:bg-gray-900 text-base sm:text-sm text-slate-900 dark:text-gray-100 outline-none focus:ring-2 focus:ring-blue-500" />
        </div>
        <div className="flex gap-2 overflow-x-auto no-scrollbar -mx-3 px-3 sm:mx-0 sm:px-0">
          {["", ...sections].map(s => <button key={s || "all"} onClick={() => setSec(s)} className={`flex-shrink-0 h-9 px-3.5 rounded-full text-[13px] font-medium border ${sec === s ? "bg-slate-900 border-slate-900 text-white dark:bg-white dark:text-slate-900" : "bg-white dark:bg-gray-900 border-slate-200 dark:border-gray-700 text-slate-600 dark:text-gray-300"}`}>{s || "All Topics"}</button>)}
        </div>

        {err ? <div className="text-sm text-red-600">{err}</div> : !g ? <div className="py-12 text-center text-sm text-slate-400">Loading…</div> :
          !shown.length ? <div className="py-10 text-center text-sm text-slate-500">Nothing matches. Try other words, or ask NIYTRI Intelligence above.</div> :
          (sec ? [sec] : sections).filter(s => shown.some(t => t.section === s)).map(s => (
            <div key={s} className="space-y-2">
              <div className="text-[12px] font-bold uppercase tracking-wide text-slate-500 pt-1">{s}</div>
              {shown.filter(t => t.section === s).map(t => {
                const isOpen = open === t.id || !!q;
                return (
                  <div key={t.id} className="rounded-2xl bg-white dark:bg-gray-900 border border-slate-200 dark:border-gray-800 overflow-hidden">
                    <button onClick={() => setOpen(open === t.id ? null : t.id)} className="w-full flex items-center gap-3 px-4 py-3 text-left">
                      <span className="flex-1 text-[14px] font-semibold text-slate-900 dark:text-white">{t.title}</span>
                      <ChevronDown className={`w-4 h-4 text-slate-400 transition-transform ${isOpen ? "rotate-180" : ""}`} />
                    </button>
                    {isOpen && <div className="px-4 pb-4">
                      <div className="guide-body text-[13.5px] leading-relaxed text-slate-700 dark:text-gray-300 [&_ul]:list-disc [&_ol]:list-decimal [&_ul]:pl-5 [&_ol]:pl-5 [&_li]:my-1 [&_p]:my-1 [&_b]:text-slate-900 dark:[&_b]:text-white" dangerouslySetInnerHTML={{ __html: guideHtml(t.text) }} />
                      <button onClick={() => askNI(`Explain: ${t.title}`)} className="mt-3 h-9 px-3 rounded-xl text-[13px] font-medium bg-violet-500/10 text-violet-600 dark:text-violet-300 flex items-center gap-1.5"><Sparkles className="w-4 h-4" /> Ask NI About This</button>
                    </div>}
                  </div>
                );
              })}
            </div>
          ))}
      </div>
    </div>
  );
}
