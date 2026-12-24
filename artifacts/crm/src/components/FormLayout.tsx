import { useEffect, useRef, useState, type ReactNode, type RefObject } from "react";
import { Maximize2, Minimize2 } from "lucide-react";

// Shared layout for long forms: wide by default on computers, one click to full screen (remembered),
// a section rail on the left (jump + filled counts + scroll-spy), and sections as cards in a 2–3 column grid.
const KEY = "niytri_form_full";
export function useFullForm(): [boolean, () => void] {
  // remembered choice; first time: full screen on laptop-size screens (≤ 1600 px wide), large window on bigger monitors
  const [full, setFull] = useState(() => { try { const v = localStorage.getItem(KEY); return v ? v === "1" : window.innerWidth <= 1600; } catch { return false; } });
  const toggle = () => setFull(f => { try { localStorage.setItem(KEY, f ? "0" : "1"); } catch { /* */ } return !f; });
  return [full, toggle];
}
export function ExpandToggle({ full, onToggle, className = "" }: { full: boolean; onToggle: () => void; className?: string }) {
  return <button type="button" onClick={onToggle} title={full ? "Exit full screen" : "Full screen"} aria-label={full ? "Exit full screen" : "Full screen"}
    className={`hidden sm:inline-flex w-10 h-10 rounded-xl items-center justify-center text-slate-500 hover:bg-slate-100 dark:hover:bg-gray-800 flex-shrink-0 ${className}`}>{full ? <Minimize2 className="w-4 h-4" /> : <Maximize2 className="w-4 h-4" />}</button>;
}
/** Container classes for a form card: wide on computers, full screen when asked; always full screen on phones. */
export const formBox = (full: boolean) => full ? "w-full h-full sm:rounded-none" : "w-full h-full sm:h-[94vh] sm:max-w-6xl xl:max-w-7xl sm:rounded-2xl";

export type NavItem = { id: string; label: string; filled?: number; total?: number; required?: boolean; error?: boolean };
/** Left rail: section names with "3/7", click to jump, highlights the section in view. Hidden on phones. */
export function SectionNav({ items, scroller }: { items: NavItem[]; scroller: RefObject<HTMLElement | null> }) {
  const [act, setAct] = useState(items[0]?.id);
  useEffect(() => {
    const el = scroller.current; if (!el) return;
    const on = () => {
      const top = el.getBoundingClientRect().top + 80; let cur = items[0]?.id;
      for (const it of items) { const s = document.getElementById(`sec-${it.id}`); if (s && s.getBoundingClientRect().top <= top) cur = it.id; }
      setAct(cur);
    };
    on(); el.addEventListener("scroll", on, { passive: true }); return () => el.removeEventListener("scroll", on);
  }, [items, scroller]);
  const go = (id: string) => { const s = document.getElementById(`sec-${id}`); const el = scroller.current; if (s && el) el.scrollTo({ top: el.scrollTop + s.getBoundingClientRect().top - el.getBoundingClientRect().top - 12, behavior: "smooth" }); };
  return (
    <nav aria-label="Form sections" className="hidden lg:flex flex-col w-56 flex-shrink-0 border-r border-slate-200 dark:border-gray-800 bg-white/60 dark:bg-gray-900/40 p-3 gap-0.5 overflow-y-auto">
      <div className="text-[10.5px] font-semibold uppercase tracking-wider text-slate-400 px-2 pb-1.5">Sections</div>
      {items.map(it => (
        <button key={it.id} type="button" onClick={() => go(it.id)}
          className={`text-left px-2.5 py-2 rounded-lg text-[13px] flex items-center gap-2 ${act === it.id ? "bg-blue-50 text-blue-700 dark:bg-blue-900/30 dark:text-blue-300 font-semibold" : "text-slate-600 dark:text-gray-300 hover:bg-slate-100 dark:hover:bg-gray-800"}`}>
          <span className="flex-1 truncate">{it.label}{it.required && <span className="text-red-500"> *</span>}</span>
          {it.error ? <span className="w-2 h-2 rounded-full bg-red-500" /> : it.total ? <span className={`text-[10.5px] tabular-nums ${it.filled === it.total ? "text-emerald-600" : "text-slate-400"}`}>{it.filled}/{it.total}</span> : null}
        </button>))}
    </nav>
  );
}
/** A titled card for one group of fields; `cols` = columns on wide screens. */
export function FormSection({ id, title, hint, right, children, cols = 3 }: { id: string; title: string; hint?: ReactNode; right?: ReactNode; children: ReactNode; cols?: 1 | 2 | 3 }) {
  const grid = cols === 1 ? "grid-cols-1" : cols === 2 ? "grid-cols-1 md:grid-cols-2" : "grid-cols-1 md:grid-cols-2 xl:grid-cols-3";
  return (
    <section id={`sec-${id}`} className="rounded-2xl bg-white dark:bg-gray-900 border border-slate-200 dark:border-gray-800 p-4 scroll-mt-3">
      <div className="flex items-center gap-2 mb-3"><h3 className="text-[14px] font-semibold text-slate-900 dark:text-white flex-1">{title}</h3>{right}</div>
      {hint && <div className="text-[11.5px] text-slate-400 -mt-2 mb-3">{hint}</div>}
      <div className={`grid ${grid} gap-x-4 gap-y-3.5`}>{children}</div>
    </section>
  );
}
export const useScroller = () => useRef<HTMLDivElement>(null);
