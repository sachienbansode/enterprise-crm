import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { Search, X, User, TrendingUp, Briefcase, MessageSquare, Loader2, UserCircle2, Landmark, CheckSquare } from "lucide-react";
import { pageOff } from "../lib/rolePages";
import { openRecord, type RecordKind } from "../lib/openRecord";
import { fmtINRStr } from "../lib/money";

// Top-bar search: clients / companies, people at companies, investors, tasks, opportunities, deals and service requests (only what the user may see).
// Clients and people are also found by e-mail, mobile or PAN.
// Type 2+ letters; ↑ ↓ to move, Enter to open, Esc to close. Ctrl+K / ⌘K focuses it.
type Kind = RecordKind | "person" | "investor" | "task";
type Hit = { kind: Kind; id: string; title: string; sub: string; rec: any };

export default function GlobalSearch({ isDark, className = "", wide = false }: { isDark: boolean; className?: string; wide?: boolean }) {
  const [q, setQ] = useState("");
  const [hits, setHits] = useState<Hit[] | null>(null);
  const [loading, setLoading] = useState(false);
  const [open, setOpen] = useState(false);
  const [act, setAct] = useState(0);
  const box = useRef<HTMLDivElement>(null), inp = useRef<HTMLInputElement>(null);
  // Results panel is placed on screen (fixed): never runs off the left edge or under the sidebar on narrow windows
  const [pos, setPos] = useState<{ left: number; top: number; width: number } | null>(null);
  const place = () => {
    const r = box.current?.getBoundingClientRect(); if (!r) return;
    const vw = window.innerWidth, width = wide ? r.width : Math.min(420, vw - 16);
    const left = wide ? r.left : Math.max(8, Math.min(r.left, vw - width - 8));
    setPos({ left, top: r.bottom + 6, width });
  };
  useLayoutEffect(() => {
    if (!open) return; place();
    window.addEventListener("resize", place); window.addEventListener("scroll", place, true);
    return () => { window.removeEventListener("resize", place); window.removeEventListener("scroll", place, true); };
  }, [open, hits]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    const k = (e: KeyboardEvent) => { if ((e.ctrlKey || e.metaKey) && !e.shiftKey && e.key.toLowerCase() === "k") { e.preventDefault(); inp.current?.focus(); setOpen(true); } };
    const out = (e: MouseEvent) => { if (!box.current?.contains(e.target as Node)) setOpen(false); };
    window.addEventListener("keydown", k); document.addEventListener("mousedown", out);
    return () => { window.removeEventListener("keydown", k); document.removeEventListener("mousedown", out); };
  }, []);

  useEffect(() => {
    const term = q.trim();
    if (term.length < 2) { setHits(null); return; }
    setLoading(true);
    const ctl = new AbortController();
    const tm = setTimeout(() => {
      fetch(`/api/search?q=${encodeURIComponent(term)}`, { signal: ctl.signal }).then(r => r.json()).then(d => {
        const h: Hit[] = [
          ...(d.clients || []).map((c: any) => ({ kind: "client" as const, id: c.id, title: c.name, sub: [c.client_code, c.category].filter(Boolean).join(" · "), rec: c })),
          ...(d.people || []).map((p: any) => ({ kind: "person" as const, id: p.id, title: p.name, rec: p,
            sub: [[p.designation || p.role_type, p.company_name].filter(Boolean).join(" · "), p.also_client ? "also a client" : "", p.other_companies ? `+${p.other_companies} other compan${p.other_companies > 1 ? "ies" : "y"}` : ""].filter(Boolean).join(" · ") })),
          ...(d.investors || []).map((x: any) => ({ kind: "investor" as const, id: x.id, title: x.name, sub: [x.investor_type, x.city, x.contact_name].filter(Boolean).join(" · "), rec: x })),
          ...(d.tasks || []).map((x: any) => ({ kind: "task" as const, id: x.id, title: x.title, sub: [x.status, x.due_date ? `due ${String(x.due_date).slice(0, 10)}` : "", x.client_name, x.owner_name].filter(Boolean).join(" · "), rec: x })),
          ...(d.leads || []).map((l: any) => ({ kind: "lead" as const, id: l.id, title: l.name, sub: [l.lead_code, l.vertical, l.value_estimate ? fmtINRStr(l.value_estimate) : ""].filter(Boolean).join(" · "), rec: l })),
          ...(d.deals || []).map((x: any) => ({ kind: "deal" as const, id: x.id, title: x.name, sub: [x.deal_code, x.vertical, x.stage].filter(Boolean).join(" · "), rec: x })),
          ...(d.srs || []).map((s: any) => ({ kind: "sr" as const, id: s.id, title: s.subject, sub: [s.sr_code, s.client_name, s.status].filter(Boolean).join(" · "), rec: s })),
        ];
        setHits(h); setAct(0); setOpen(true);
      }).catch(() => {}).finally(() => setLoading(false));
    }, 250);
    return () => { clearTimeout(tm); ctl.abort(); };
  }, [q]);

  const go = (h: Hit) => {
    const r = h.rec, ev = (n: string, detail: any) => window.dispatchEvent(new CustomEvent(n, { detail }));
    if (h.kind === "person") ev("person:open", { id: r.id });                                   // Person view: company, roles elsewhere, history, tasks
    else if (h.kind === "investor") { if (r.client_id) ev("company:open", { id: r.client_id }); else window.location.hash = "#/ib/investors"; } // group master shows the investor role
    else if (h.kind === "task") {                                                                // a task opens the record it belongs to (its 360 lists the task)
      if (r.lead_id) openRecord("lead", { id: r.lead_id, vertical: r.lead_vertical });
      else if (r.deal_id) openRecord("deal", { id: r.deal_id, vertical: r.deal_vertical, deal_code: r.deal_code });
      else if (r.client_id) openRecord("client", { id: r.client_id, verticals: [] });
      else window.location.hash = "#/main/workspace";
    } else openRecord(h.kind, r);
    setOpen(false); setQ(""); setHits(null); inp.current?.blur();
  };
  const label: Record<Kind, [string, any]> = { person: ["People (promoters, directors, contacts)", UserCircle2], investor: ["Investors", Landmark], task: ["Tasks", CheckSquare], client: ["Clients & Companies", User], lead: ["Opportunities / Leads", TrendingUp], deal: ["Deals & Mandates", Briefcase], sr: ["Service Requests", MessageSquare] };
  const groups = (["client", "person", "investor", "lead", "deal", "task", "sr"] as Kind[]).map(k => ({ k, items: (hits || []).filter(h => h.kind === k) })).filter(g => g.items.length);
  const flat = groups.flatMap(g => g.items);
  const panel = isDark ? "bg-gray-900 border-gray-700" : "bg-white border-slate-200";

  return (
    <div ref={box} className={`relative ${className}`}>
      <div className={`flex items-center gap-2 ${isDark ? "bg-gray-800" : "bg-slate-100"} rounded-lg px-3 py-1.5`}>
        {loading ? <Loader2 className="w-3.5 h-3.5 animate-spin opacity-60" /> : <Search className="w-3.5 h-3.5 opacity-60" />}
        <input ref={inp} value={q} onChange={e => { setQ(e.target.value); setOpen(true); }} onFocus={() => setOpen(true)} aria-label="Search the CRM"
          onKeyDown={e => {
            if (e.key === "Escape") { setOpen(false); inp.current?.blur(); }
            if (e.key === "ArrowDown") { e.preventDefault(); setAct(a => Math.min(a + 1, flat.length - 1)); }
            if (e.key === "ArrowUp") { e.preventDefault(); setAct(a => Math.max(a - 1, 0)); }
            if (e.key === "Enter" && flat[act]) go(flat[act]);
          }}
          className={`bg-transparent text-xs outline-none ${wide ? "flex-1 min-w-0" : "w-28 lg:w-44"}`} placeholder={wide ? (pageOff("ServiceRequests") ? "Search companies, people, opportunities, tasks…" : "Search clients, people, opportunities, tasks…") : "Search…  (Ctrl+K)"} />
        {q && <button onClick={() => { setQ(""); setHits(null); }} aria-label="Clear search" className="opacity-60 hover:opacity-100"><X className="w-3 h-3" /></button>}
      </div>
      {open && hits && (
        <div style={pos ? { position: "fixed", left: pos.left, top: pos.top, width: pos.width } : undefined}
          className={`${pos ? "" : "absolute left-0 top-full mt-1.5 w-[380px]"} max-w-[calc(100vw-16px)] max-h-[70vh] overflow-y-auto rounded-xl border shadow-2xl z-[80] ${panel} animate-in fade-in zoom-in-95 duration-150`}>
          {!flat.length && <div className="px-4 py-6 text-center text-xs opacity-60">No matches for "{q.trim()}"</div>}
          {groups.map(g => { const [title, Icon] = label[g.k]; return (
            <div key={g.k} className="py-1">
              <div className="px-3 pt-2 pb-1 text-[10px] font-semibold uppercase tracking-wider opacity-50">{title}</div>
              {g.items.map(h => { const i = flat.indexOf(h); return (
                <button key={h.kind + h.id} onMouseEnter={() => setAct(i)} onClick={() => go(h)}
                  className={`w-full text-left px-3 py-2 flex items-start gap-2.5 ${i === act ? (isDark ? "bg-blue-600/20" : "bg-blue-50") : ""}`}>
                  <Icon className="w-3.5 h-3.5 mt-0.5 flex-shrink-0 opacity-60" />
                  <span className="min-w-0"><span className="block text-xs font-medium truncate">{h.title}</span><span className="block text-[11px] opacity-60 truncate">{h.sub}</span></span>
                </button>); })}
            </div>); })}
        </div>
      )}
    </div>
  );
}
