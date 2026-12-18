import { useEffect, useState } from "react";
import { Eye, X } from "lucide-react";
import { getViewAs, setViewAs, isRealSuperAdmin } from "../lib/viewAs";

// Super Admin: "View as" a role — the app reloads and runs exactly as that role (menus, pages, dashboards, data, NI), preview only.
const VERTICALS = ["Retail Broking", "Corporate Broking", "Investment Banking", "AIF", "Institutional Equities", "AMC"];
type Role = { role_name: string; vertical: string; is_active?: boolean };
const perUser = (v?: string) => !v || /^(assigned|all)$/i.test(v);

function useRoles() {
  const [roles, setRoles] = useState<Role[]>([]);
  useEffect(() => {
    fetch("/api/admin/user-roles").then(r => (r.ok ? r.json() : [])).then((rows: any) => {
      const list: Role[] = (Array.isArray(rows) ? rows : rows?.roles || []).filter((r: any) => r.is_active !== false && !/^super admin$/i.test(r.role_name));
      list.sort((a, b) => a.role_name.localeCompare(b.role_name));
      setRoles(list);
      try { sessionStorage.setItem("niytri_view_as_roles", JSON.stringify(Object.fromEntries(list.map(r => [r.role_name.toLowerCase(), r.vertical || ""])))); } catch { /* ignore */ }
    }).catch(() => {});
  }, []);
  return roles;
}

function Picker({ compact }: { compact?: boolean }) {
  const roles = useRoles(); const cur = getViewAs();
  const [role, setRole] = useState(cur?.role || ""); const [vert, setVert] = useState(cur?.vertical || "Investment Banking");
  const r = roles.find(x => x.role_name === role);
  const go = (nr: string, nv: string) => {
    if (!nr) { setViewAs(null); return; }
    const rr = roles.find(x => x.role_name === nr);
    setViewAs({ role: nr, vertical: rr && perUser(rr.vertical) ? nv : undefined });
  };
  const cls = "rounded-lg border border-slate-300 dark:border-gray-700 bg-white dark:bg-gray-900 text-slate-900 dark:text-gray-100 text-xs px-2 py-1.5 max-w-[11rem]";
  return (
    <div className="flex items-center gap-1.5">
      {!compact && <Eye className="w-4 h-4 text-amber-500 flex-shrink-0" />}
      <select aria-label="View as role" className={cls} value={role} onChange={e => { setRole(e.target.value); const nr = roles.find(x => x.role_name === e.target.value); if (!nr || !perUser(nr.vertical)) go(e.target.value, vert); }}>
        <option value="">{compact ? "View as…" : "View as: Myself (Super Admin)"}</option>
        {roles.map(x => <option key={x.role_name} value={x.role_name}>{x.role_name}{x.vertical && !perUser(x.vertical) ? ` · ${x.vertical}` : ""}</option>)}
      </select>
      {r && perUser(r.vertical) && (
        <select aria-label="Vertical for the role" className={cls} value={vert} onChange={e => setVert(e.target.value)}>
          <option value="All">All verticals</option>
          {VERTICALS.filter(v => v !== "AMC").map(v => <option key={v}>{v}</option>)}
        </select>)}
      {r && perUser(r.vertical) && (role !== cur?.role || vert !== cur?.vertical) && <button onClick={() => go(role, vert)} className="text-xs px-2.5 py-1.5 rounded-lg bg-amber-500 text-white font-semibold">View</button>}
    </div>
  );
}

/** Header control (computers), only for a real Super Admin who isn't previewing. */
export function ViewAsSelect({ inMenu }: { inMenu?: boolean }) {
  if (!isRealSuperAdmin() || getViewAs()) return null;
  if (inMenu) return <div className="px-3 pb-2"><div className="text-[11px] font-semibold text-amber-600 mb-1">View the app as a role</div><Picker /></div>;
  return <div className="hidden lg:block"><Picker compact /></div>;
}

/** Banner while previewing a role — on every screen, phone and computer; switch role or go back. */
export function ViewAsBanner() {
  const va = getViewAs();
  if (!va || !isRealSuperAdmin()) return null;
  return (
    <div className="print:hidden flex-shrink-0 bg-amber-500 text-white px-3 py-1.5 flex flex-wrap items-center gap-x-3 gap-y-1 text-[12.5px]">
      <Eye className="w-4 h-4 flex-shrink-0" />
      <span className="min-w-0"><b>Viewing as {va.role}{va.vertical ? ` · ${va.vertical}` : ""}</b> — exactly what this role sees. Preview only: nothing can be changed.</span>
      <div className="ml-auto flex items-center gap-2 [&_select]:bg-white/95 [&_select]:text-slate-900 [&_select]:border-white"><Picker compact />
        <button onClick={() => setViewAs(null)} className="flex items-center gap-1 rounded-lg bg-white text-amber-700 font-semibold px-2.5 py-1.5 text-xs whitespace-nowrap"><X className="w-3.5 h-3.5" />Back to Super Admin</button>
      </div>
    </div>
  );
}
