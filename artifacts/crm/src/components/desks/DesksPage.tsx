import UpdatedCell from "../UpdatedCell";
import { BulkImportButton } from "../BulkImport";
import ExportCsvButton from "../ExportCsvButton";
import { useCallback, useEffect, useMemo, useState } from "react";
import { Plus, SlidersHorizontal, Download, RefreshCw, AlertTriangle, Briefcase, CalendarClock, ChevronLeft, ChevronRight, Settings2, LayoutGrid, ChevronDown, X } from "lucide-react";
import { useOpenRequest } from "../../lib/openRecord";
import { useVoiceFormRequest } from "../../lib/voice";
import { appToast } from "../../lib/dialog";
import { DeskForm } from "./DeskForm";
import { DeskRecord } from "./DeskRecord";
import { Sheet, SearchBox, inputCls, cr, fmtDate, showValue } from "./DeskFields";

// IB opportunities, one desk at a time: Equity Fundraising · Debt Syndication · Real Estate Debt · ECM & Merchant Banking.
// Phone: desk chips → view chips → search + Filters → cards; "+" button bottom-right. Desktop: same, with a table.
// Stage colours come from the server (desk definitions). Listed here so the stylesheet includes them:
// bg-amber-500 bg-blue-500 bg-emerald-500 bg-emerald-600 bg-fuchsia-500 bg-gray-500 bg-green-600 bg-indigo-500 bg-orange-500 bg-purple-500 bg-red-500 bg-sky-500 bg-slate-500 bg-teal-500 bg-violet-500 bg-yellow-500
const LS = "niytri_desk";
const read = (k: string, d: string) => { try { return localStorage.getItem(k) || d; } catch { return d; } };
const write = (k: string, v: string) => { try { localStorage.setItem(k, v); } catch { /* ignore */ } };
const today = () => new Date().toISOString().slice(0, 10);

function Chip({ on, onClick, children, count }: { on: boolean; onClick: () => void; children: any; count?: number }) {
  return (
    <button onClick={onClick} className={`flex-shrink-0 h-9 px-3.5 rounded-full text-[13px] font-medium border flex items-center gap-1.5 transition ${on ? "bg-slate-900 border-slate-900 text-white dark:bg-white dark:border-white dark:text-slate-900" : "bg-white dark:bg-gray-900 border-slate-200 dark:border-gray-700 text-slate-600 dark:text-gray-300"}`}>
      {children}{count != null && <span className={`text-[11px] ${on ? "opacity-70" : "text-slate-400"}`}>{count}</span>}
    </button>
  );
}

function OptionsAdmin({ cfg, onClose, onSaved }: { cfg: any; onClose: () => void; onSaved: () => void }) {
  const editable = cfg.fields.filter((f: any) => ["select", "multi"].includes(f.kind));
  const [k, setK] = useState(editable[0]?.k); const f = editable.find((x: any) => x.k === k);
  const [text, setText] = useState((f?.options || []).join("\n"));
  useEffect(() => { setText((f?.options || []).join("\n")); }, [k]); // eslint-disable-line
  const save = async () => {
    const r = await fetch(`/api/lines/${cfg.id}/options/${k}`, { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ options: text.split("\n") }) });
    const d = await r.json().catch(() => ({})); if (!r.ok) return appToast(d.error || "Could not save", "error");
    appToast("Dropdown updated", "success"); onSaved();
  };
  return (
    <Sheet title="Dropdown Values" sub={cfg.label} onClose={onClose} footer={<button onClick={save} className="w-full h-12 rounded-xl bg-blue-600 text-white font-semibold">Save Values</button>}>
      <div className="p-4 space-y-3">
        <select value={k} onChange={e => setK(e.target.value)} className={inputCls}>{editable.map((x: any) => <option key={x.k} value={x.k}>{x.section} — {x.label}</option>)}</select>
        <textarea value={text} onChange={e => setText(e.target.value)} rows={12} className={inputCls.replace("h-11", "py-2")} />
        <div className="text-xs text-slate-500">One value per line. Records keep the value they already have.</div>
      </div>
    </Sheet>
  );
}

export default function DesksPage({ t, vertical = "ib" }: { t: any; vertical?: string; loggedUser?: any }) {
  const [desks, setDesks] = useState<any[] | null>(null);
  const [desk, setDeskState] = useState(read(LS, "ib_ecm"));
  const [cfg, setCfg] = useState<any>(null);
  const [view, setView] = useState(""); const [stage, setStage] = useState(""); const [q, setQ] = useState("");
  const [owner, setOwner] = useState(""); const [priority, setPriority] = useState(""); const [due, setDue] = useState(""); const [sort, setSort] = useState("updated");
  const [page, setPage] = useState(1); const [data, setData] = useState<any>(null); const [loading, setLoading] = useState(false);
  const [showFilters, setShowFilters] = useState(false); const [creating, setCreating] = useState(false); const [openId, setOpenId] = useState<string | null>(null);
  const [admin, setAdmin] = useState(false); const [rev, setRev] = useState(0);
  // desk dashboard tiles: tap one to list its records
  const [tile, setTile] = useState(""); const [dash, setDash] = useState<any>(null);
  const [dashOpen, setDashOpenRaw] = useState(read(`${LS}_dash`, typeof window !== "undefined" && window.innerWidth < 640 ? "0" : "1") === "1");   // phones: tiles folded until opened (remembered)
  const setDashOpen = (v: boolean) => { setDashOpenRaw(v); write(`${LS}_dash`, v ? "1" : "0"); };
  const setDesk = (id: string) => { setDeskState(id); write(LS, id); setView(""); setStage(""); setTile(""); setPage(1); };

  const loadDesks = useCallback(() => fetch(`/api/lines?vertical=${vertical}`).then(r => r.json()).then(d => {
    const list = Array.isArray(d) ? d : []; setDesks(list);
    if (list.length && !list.some((x: any) => x.id === desk)) setDesk(list[0].id);
  }).catch(() => setDesks([])), [vertical]); // eslint-disable-line
  useEffect(() => { loadDesks(); }, [loadDesks, rev]);
  useEffect(() => { setCfg(null); fetch(`/api/lines/${desk}/config`).then(r => r.ok ? r.json() : null).then(setCfg).catch(() => {}); }, [desk, rev]);
  useEffect(() => { setPage(1); }, [view, stage, q, owner, priority, due, sort, tile]);
  useEffect(() => { setDash(null); fetch(`/api/lines/${desk}/dashboard`).then(r => r.ok ? r.json() : null).then(setDash).catch(() => {}); }, [desk, rev]);
  useEffect(() => {
    if (!desk) return;
    const p = new URLSearchParams({ page: String(page), sort });
    if (tile) p.set("tile", tile); else if (view) p.set("view", view); if (stage) p.set("stage", stage); if (q.trim()) p.set("q", q.trim());
    if (owner) p.set("owner", owner); if (priority) p.set("priority", priority); if (due) p.set("due", due);
    setLoading(true);
    const h = setTimeout(() => fetch(`/api/lines/${desk}/records?${p}`).then(r => r.json()).then(d => { setData(d); if (!view && !tile && d.view) setView(d.view); }).catch(() => {}).finally(() => setLoading(false)), 200);
    return () => clearTimeout(h);
  }, [desk, view, stage, q, owner, priority, due, sort, page, rev, tile]);
  // opened from search / My Workspace / NIYTRI Intelligence: switch to its desk and open it
  useOpenRequest("lead", id => fetch(`/api/lines/records/${id}`).then(r => r.ok ? r.json() : null).then(d => { if (d?.line) { if (d.line !== desk) setDesk(d.line); setOpenId(id); } }));

  // 🎤 "new ECM lead …" spoken anywhere → this desk's New form opens and is filled
  useVoiceFormRequest(t => t.startsWith("desk:"), t => { const id = t.slice(5); setOpenId(null); if (id !== desk) setDesk(id); setCreating(true); });
  const refresh = () => setRev(r => r + 1);
  const filterCount = [stage, owner, priority, due].filter(Boolean).length + (sort !== "updated" ? 1 : 0);
  const hasName = !!cfg?.fields?.some((f: any) => f.core === "name");
  const listCols = useMemo(() => (cfg?.fields || []).filter((f: any) => f.list && !["company", "user"].includes(f.kind) && f.core !== "next_action_date" && f.core !== "value").slice(0, 4), [cfg]);

  if (desks && !desks.length) return <div className="p-8 text-center text-sm text-slate-500">No desks are available to you.</div>;
  const d = desks?.find(x => x.id === desk);
  return (
    <div className="h-full overflow-y-auto bg-slate-50 dark:bg-gray-950">
      <div className="max-w-7xl mx-auto px-3 sm:px-5 pt-3 pb-28 space-y-3">
        {/* desk switcher */}
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
          {(desks || []).map(x => (
            <button key={x.id} onClick={() => setDesk(x.id)} className={`min-w-0 text-left rounded-2xl border p-3 transition ${x.id === desk ? "bg-blue-600 border-blue-600 text-white shadow-lg shadow-blue-600/20" : "bg-white dark:bg-gray-900 border-slate-200 dark:border-gray-800"}`}>
              <div className={`text-[14px] font-semibold leading-tight ${x.id === desk ? "" : "text-slate-900 dark:text-white"}`}>{x.label}</div>
              <div className={`text-[12px] mt-1 ${x.id === desk ? "text-blue-100" : "text-slate-500"}`}>{x.open} Open{x.hold ? ` · ${x.hold} On Hold` : ""}</div>
            </button>
          ))}
        </div>
        {d && <div className="flex items-center gap-2">
          <div className="min-w-0 flex-1"><div className="text-[13px] text-slate-500 truncate">{d.sub}</div></div>
          {cfg?.can_admin && <button onClick={() => setAdmin(true)} title="Dropdown values" className="hidden sm:flex h-9 px-3 rounded-xl border border-slate-200 dark:border-gray-700 text-xs text-slate-600 dark:text-gray-300 items-center gap-1.5"><Settings2 className="w-4 h-4" />Dropdowns</button>}
          <ExportCsvButton url={`/api/lines/${desk}/export.csv?${tile ? `tile=${tile}` : `view=${view}`}`} iconOnly className="h-9 w-9 rounded-xl border border-slate-200 dark:border-gray-700 text-slate-600 dark:text-gray-300 flex items-center justify-center flex-shrink-0" />
          <BulkImportButton type={`desk:${desk}`} label="" className="h-9 w-9 rounded-xl border border-slate-200 dark:border-gray-700 text-slate-600 dark:text-gray-300 flex items-center justify-center flex-shrink-0" />
          <button onClick={() => setCreating(true)} disabled={!cfg} className="flex flex-shrink-0 h-9 px-3 sm:px-4 rounded-xl bg-blue-600 text-white text-sm font-semibold items-center gap-1.5 disabled:opacity-50"><Plus className="w-4 h-4" />New</button>
        </div>}
        {/* desk dashboard */}
        {dash?.tiles?.length > 0 && <div className="rounded-2xl bg-white dark:bg-gray-900 border border-slate-200 dark:border-gray-800">
          <button onClick={() => setDashOpen(!dashOpen)} className="w-full flex items-center gap-2 px-3.5 py-2.5 text-left">
            <LayoutGrid className="w-4 h-4 text-blue-600" /><span className="flex-1 text-[13px] font-semibold text-slate-900 dark:text-white">{d?.label} Dashboard</span>
            <ChevronDown className={`w-4 h-4 text-slate-400 transition-transform ${dashOpen ? "rotate-180" : ""}`} /></button>
          {dashOpen && <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-2 px-3 pb-3">
            {dash.tiles.map((x: any) => (
              <button key={x.id} onClick={() => { setTile(tile === x.id ? "" : x.id); setStage(""); }} title={x.hint || `Show these ${x.records} records`}
                className={`min-w-0 text-left rounded-xl px-3 py-2 border transition ${tile === x.id ? "border-blue-600 bg-blue-50 dark:bg-blue-950/40" : "border-slate-200 dark:border-gray-800 bg-slate-50 dark:bg-gray-950 hover:border-blue-400"}`}>
                <div className="text-[11px] leading-tight text-slate-500 dark:text-gray-400 line-clamp-2 min-h-[2.2em]">{String(x.label).replace(/\s*\(₹ Cr\)/, "")}</div>
                <div className={`text-[16px] sm:text-[18px] font-bold mt-0.5 whitespace-nowrap ${x.id === "overdue" && x.value ? "text-red-600" : "text-slate-900 dark:text-white"}`}>{x.kind === "cr" ? cr(x.value) : x.value}</div>
              </button>))}
          </div>}
        </div>}
        {/* views */}
        <div className="flex flex-wrap gap-2">
          {tile && <button onClick={() => setTile("")} className="flex-shrink-0 h-9 pl-3.5 pr-2.5 rounded-full text-[13px] font-medium bg-blue-600 text-white flex items-center gap-1.5">
            {dash?.tiles?.find((x: any) => x.id === tile)?.label || "Dashboard"}<X className="w-3.5 h-3.5" /></button>}
          {(data?.views || []).map((v: any) => <Chip key={v.id} on={!tile && view === v.id} onClick={() => { setTile(""); setView(v.id); setStage(""); }} count={v.count}>{v.label}</Chip>)}
        </div>
        {/* search + filters */}
        <div className="flex gap-2">
          <SearchBox value={q} onChange={setQ} placeholder="Company, Contact, Lender, Code…" />
          <button onClick={() => setShowFilters(true)} className={`relative h-11 px-3 rounded-xl border flex items-center gap-1.5 text-sm ${filterCount ? "border-blue-600 text-blue-600 bg-blue-50 dark:bg-blue-950/40" : "border-slate-300 dark:border-gray-700 text-slate-600 dark:text-gray-300 bg-white dark:bg-gray-900"}`}>
            <SlidersHorizontal className="w-4 h-4" /><span className="hidden sm:inline">Filters</span>{filterCount > 0 && <span className="text-[11px] font-bold">{filterCount}</span>}
          </button>
        </div>
        {data?.searching && <div className="text-[12.5px] text-slate-500" data-search-note>
          Searching all {cfg?.label || ""} records — open, on hold, closed and lost{data.total ? ` · ${data.total} found` : " · none found here"}.
          {(data.elsewhere || []).length > 0 && <div className="mt-1.5 flex flex-wrap items-center gap-1.5"><span>Also on other desks:</span>
            {data.elsewhere.map((e: any) => <button key={e.id} onClick={() => { setDesk(e.desk); setOpenId(e.id); }} className="h-7 px-2.5 rounded-full border border-blue-300 dark:border-blue-800 text-blue-700 dark:text-blue-300 text-[12px] hover:bg-blue-50 dark:hover:bg-blue-950/40">
              <span className="font-mono">{e.code}</span> {e.name} · {e.desk_label} →</button>)}</div>}
        </div>}
        {/* stage chips + totals */}
        {data?.stages?.length > 1 && <div className="flex flex-wrap gap-1.5">
          {data.stages.map((s: any) => (
            <button key={s.id} onClick={() => setStage(stage === s.id ? "" : s.id)} className={`flex-shrink-0 h-8 px-3 rounded-full text-[12px] flex items-center gap-1.5 border ${stage === s.id ? "border-blue-600 bg-blue-600 text-white" : "border-slate-200 dark:border-gray-700 bg-white dark:bg-gray-900 text-slate-600 dark:text-gray-300"}`}>
              <span className={`w-2 h-2 rounded-full ${s.color}`} />{s.label}<span className="opacity-60">{s.count}</span></button>
          ))}
        </div>}
        {data && <div className="grid grid-cols-3 gap-2">
          {[["Records", String(data.totals.count)], [cfg?.valueLabel || "Value", cr(data.totals.value_cr)], cfg?.countsOn ? ["Disbursed", cr(data.totals.disbursed_cr)] : ["Expected Fee", cr(data.totals.fee_cr)]].map(([l, v]) => (
            <div key={l} className="rounded-2xl bg-white dark:bg-gray-900 border border-slate-200 dark:border-gray-800 px-3 py-2.5"><div className="text-[11px] text-slate-500 truncate">{l}</div><div className="text-[15px] sm:text-lg font-bold text-slate-900 dark:text-white truncate">{v}</div></div>))}
        </div>}
        {/* list */}
        {!data || !cfg ? <div className="py-16 text-center text-sm text-slate-400 flex items-center justify-center gap-2"><RefreshCw className="w-4 h-4 animate-spin" />Loading…</div>
          : !data.rows.length ? (
            <div className="py-14 text-center space-y-3">
              <div className="text-sm text-slate-500">{q ? `Nothing matches “${q}”.` : "Nothing in this view yet."}</div>
              <button onClick={() => setCreating(true)} className="h-11 px-5 rounded-xl bg-blue-600 text-white text-sm font-semibold inline-flex items-center gap-1.5"><Plus className="w-4 h-4" />New {cfg.short} Record</button>
            </div>
          ) : (<>
            <div className={`md:hidden space-y-2.5 ${loading ? "opacity-60" : ""}`}>
              {data.rows.map((r: any) => {
                const late = r.next_action_date && r.next_action_date < today() && !r.won && !r.lost;
                const extra = listCols.slice(0, 2).map((f: any) => showValue(f, r.fields[f.k], cfg.team)).filter((x: string) => x !== "—");
                return (
                  <button key={r.id} onClick={() => setOpenId(r.id)} className="w-full text-left rounded-2xl bg-white dark:bg-gray-900 border border-slate-200 dark:border-gray-800 p-3.5 active:scale-[0.99] transition relative overflow-hidden">
                    <span className={`absolute left-0 top-3 bottom-3 w-1 rounded-r-full ${r.stage_color || "bg-slate-300"}`} />
                    <div className="flex items-start gap-2">
                      <div className="min-w-0 flex-1">
                        <div className="text-[15px] font-semibold text-slate-900 dark:text-white leading-snug line-clamp-2">{hasName ? r.name : r.company || r.name}</div>
                        {hasName && r.company && <div className="text-[12.5px] text-slate-600 dark:text-gray-300 truncate">{r.company}</div>}
                        <div className="text-[12.5px] text-slate-500 truncate">{[r.code, ...extra].join(" · ")}</div>
                      </div>
                      <div className="text-right flex-shrink-0"><div className="text-[15px] font-bold text-slate-900 dark:text-white">{r.value_cr != null ? cr(r.value_cr) : ""}</div>
                        {r.priority === "High" && <div className="text-[11px] font-semibold text-red-600">High</div>}</div>
                    </div>
                    <div className="mt-2 flex items-center gap-1.5 flex-wrap">
                      <span className={`text-[11.5px] px-2 py-0.5 rounded-full text-white ${r.stage_color || "bg-slate-400"}`}>{r.stage_label}</span>
                      {r.mandate && <span className="text-[11.5px] px-2 py-0.5 rounded-full bg-emerald-100 text-emerald-700 dark:bg-emerald-950/50 dark:text-emerald-300 flex items-center gap-1"><Briefcase className="w-3 h-3" />{r.mandate.deal_code}</span>}
                      {(r.fields.lenders || []).length > 0 && <span className="text-[11.5px] text-slate-500">{r.fields.lenders.length} Lenders</span>}
                    </div>
                    {(r.next_action || r.next_action_date || (!r.won && !r.lost)) && (
                      <div className={`mt-2 text-[12.5px] flex items-center gap-1.5 ${late ? "text-red-600 font-medium" : r.next_action ? "text-slate-600 dark:text-gray-300" : "text-amber-600"}`}>
                        {late ? <AlertTriangle className="w-3.5 h-3.5 flex-shrink-0" /> : <CalendarClock className="w-3.5 h-3.5 flex-shrink-0" />}
                        <span className="truncate">{r.next_action || (r.won || r.lost ? "" : "No Next Action")}{r.next_action_date ? ` · ${fmtDate(r.next_action_date)}` : ""}</span>
                      </div>
                    )}
                    {(r.hold_reason || r.lost_reason) && <div className="mt-1 text-[12px] text-amber-700 dark:text-amber-300 truncate">{r.hold_reason || r.lost_reason}</div>}
                    <div className="mt-1"><UpdatedCell inline at={r.updated_at} by={r.updated_by_name} /></div>
                  </button>
                );
              })}
            </div>
            <div className={`hidden md:block rounded-2xl bg-white dark:bg-gray-900 border border-slate-200 dark:border-gray-800 overflow-hidden ${loading ? "opacity-60" : ""}`}>
              <table className="w-full text-sm">
                <thead><tr className="text-left text-[11px] uppercase tracking-wide text-slate-500 border-b border-slate-200 dark:border-gray-800">
                  {[hasName ? "Project / Company" : "Company", cfg.stageLabel || "Stage", cfg.valueLabel, "Investors", "Owner · Next Action", "Last Updated"].map(h => <th key={h} className="px-3 py-2.5 font-medium">{h}</th>)}</tr></thead>
                <tbody>{data.rows.map((r: any) => {
                  const late = r.next_action_date && r.next_action_date < today() && !r.won && !r.lost;
                  const extra = listCols.map((f: any) => showValue(f, r.fields[f.k], cfg.team)).filter((x: string) => x && x !== "—").slice(0, 3);
                  const inv = r.inv; const base = Number(r.value_cr) || Number(inv?.requested_cr) || 0; const pct = inv && base ? Math.round((Number(inv.approved_cr) / base) * 100) : null;
                  return (
                    <tr key={r.id} onClick={() => setOpenId(r.id)} className="border-b border-slate-100 dark:border-gray-800 hover:bg-slate-50 dark:hover:bg-gray-800/50 cursor-pointer align-top">
                      <td className="px-3 py-2.5 min-w-[150px]"><div className="font-medium text-slate-900 dark:text-white break-words">{hasName ? r.name : r.company || r.name}</div>{hasName && r.company && <div className="text-[12px] text-slate-600 dark:text-gray-300">{r.company}</div>}
                        <div className="text-[11px] text-slate-500"><span className="font-mono">{r.code}{r.mandate ? ` · ${r.mandate.deal_code}` : ""}</span>{extra.length ? ` · ${extra.join(" · ")}` : ""}</div></td>
                      <td className="px-3 py-2.5"><span className={`text-[11px] px-2 py-0.5 rounded-full text-white whitespace-nowrap ${r.stage_color || "bg-slate-400"}`}>{r.stage_label}</span>
                        {(r.hold_reason || r.lost_reason) && <div className="text-[11px] text-amber-600 mt-0.5 max-w-[160px] truncate">{r.hold_reason || r.lost_reason}</div>}</td>
                      <td className="px-3 py-2.5 whitespace-nowrap"><div className="font-semibold text-slate-900 dark:text-white">{r.value_cr != null ? cr(r.value_cr) : "—"}</div>
                        {r.expected_fee != null && Number(r.expected_fee) > 0 && <div className="text-[11px] text-slate-500">Fee {cr(Math.round(Number(r.expected_fee) / 1e5) / 100)}</div>}</td>
                      <td className="px-3 py-2.5 text-[12px]" data-inv-cell>{!inv ? <span className="text-slate-400">Not pitched</span> : <>
                        {Number(inv.approved) > 0 ? <div className="font-semibold text-emerald-700 dark:text-emerald-400">✓ {inv.approved} approved · {cr(inv.approved_cr)}{pct != null ? ` · ${pct}%` : ""}</div>
                          : <div className="text-slate-500 whitespace-nowrap">None approved yet</div>}
                        <div className="text-slate-500">{Number(inv.rejected) > 0 && <span className="text-red-600 dark:text-red-400">✗ {inv.rejected} rejected · </span>}{inv.total} pitched</div></>}</td>
                      <td className={`px-3 py-2.5 max-w-[220px] ${late ? "text-red-600" : "text-slate-600 dark:text-gray-300"}`}><div className="text-slate-800 dark:text-gray-200 truncate">{r.owner_name || "—"}</div>
                        <div className="truncate text-[12px]">{r.next_action || (r.next_action_date ? "Follow-up" : r.won || r.lost ? "—" : <span className="text-amber-600">No next action</span>)}{r.next_action_date ? ` · ${fmtDate(r.next_action_date)}` : ""}</div></td>
                      <td className="px-3 py-2.5"><UpdatedCell at={r.updated_at} by={r.updated_by_name} /></td>
                    </tr>);
                })}</tbody>
              </table>
            </div>
            {data.total > 50 && <div className="flex items-center justify-center gap-3 text-sm">
              <button disabled={page <= 1} onClick={() => setPage(p => p - 1)} className="h-10 w-10 rounded-xl border border-slate-200 dark:border-gray-700 flex items-center justify-center disabled:opacity-40"><ChevronLeft className="w-4 h-4" /></button>
              <span className="text-slate-500">{page} / {Math.ceil(data.total / 50)}</span>
              <button disabled={page * 50 >= data.total} onClick={() => setPage(p => p + 1)} className="h-10 w-10 rounded-xl border border-slate-200 dark:border-gray-700 flex items-center justify-center disabled:opacity-40"><ChevronRight className="w-4 h-4" /></button></div>}
          </>)}
      </div>
      {/* phone: floating New */}
      {/* New record: the header "New" button (one + on phones — the app's own + stays for quick actions) */}
      {showFilters && cfg && (
        <Sheet title="Filters" sub={cfg.label} onClose={() => setShowFilters(false)}
          footer={<div className="flex gap-2"><button onClick={() => { setStage(""); setOwner(""); setPriority(""); setDue(""); setSort("next"); }} className="h-12 px-5 rounded-xl text-slate-600 dark:text-gray-300">Clear</button>
            <button onClick={() => setShowFilters(false)} className="flex-1 h-12 rounded-xl bg-blue-600 text-white font-semibold">Show {data?.total ?? ""} Records</button></div>}>
          <div className="p-4 space-y-4">
            {([["Owner", owner, setOwner, [["", "Everyone"], ["me", "Mine"], ...(cfg.team || []).map((u: any) => [u.id, u.name])]],
              ["Priority", priority, setPriority, [["", "Any"], ["High", "High"], ["Medium", "Medium"], ["Low", "Low"]]],
              ["Follow-up", due, setDue, [["", "Any"], ["overdue", "Overdue"], ["next7", "Due in 7 Days"], ["none", "No Next Action"]]],
              ["Sort", sort, setSort, [["updated", "Recently Updated"], ["next", "Next Follow-Up"], ["value", "Largest First"], ["stage", "Furthest Stage"], ["priority", "Priority"], ["company", "Company A–Z"]]],
            ] as [string, string, (s: string) => void, string[][]][]).map(([label, val, setter, opts]) => (
              <div key={label}><div className="text-[13px] font-medium text-slate-600 dark:text-gray-300 mb-1.5">{label}</div>
                {opts.length > 6 ? <select value={val} onChange={e => setter(e.target.value)} className={inputCls}>{opts.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select>
                  : <div className="flex flex-wrap gap-1.5">{opts.map(([v, l]) => <button key={v} onClick={() => setter(v)} className={`min-h-[40px] px-3.5 rounded-xl text-sm border ${val === v ? "bg-blue-600 border-blue-600 text-white" : "border-slate-300 dark:border-gray-700 text-slate-700 dark:text-gray-200"}`}>{l}</button>)}</div>}
              </div>
            ))}
            <div><div className="text-[13px] font-medium text-slate-600 dark:text-gray-300 mb-1.5">{cfg.stageLabel || "Stage"}</div>
              <select value={stage} onChange={e => setStage(e.target.value)} className={inputCls}><option value="">All Stages</option>{cfg.stages.map((s: any) => <option key={s.id} value={s.id}>{s.label}</option>)}</select></div>
          </div>
        </Sheet>
      )}
      {creating && cfg && cfg.id === desk && <DeskForm key={desk} cfg={cfg} onClose={() => setCreating(false)} onSaved={id => { setCreating(false); refresh(); setOpenId(id); }} />}
      {openId && cfg && cfg.id === desk && <DeskRecord key={openId} id={openId} cfg={cfg} t={t} onClose={() => setOpenId(null)} onChanged={refresh} />}
      {admin && cfg && <OptionsAdmin cfg={cfg} onClose={() => setAdmin(false)} onSaved={() => { setAdmin(false); refresh(); }} />}
    </div>
  );
}
