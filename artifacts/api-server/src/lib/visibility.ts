import { AsyncLocalStorage } from "async_hooks";
import { query } from "./db";

// ─── Per-user vertical access ─────────────────────────────────────────────────
// users.vertical = "All" (everything) or one or more verticals ("Investment Banking" / "ib", comma-separated).
// The signed-in user is kept for the duration of each request, so every list, dashboard, export and AI
// query below is limited to the user's verticals without each route having to pass the user around.
export const requestUser = new AsyncLocalStorage<{ id?: string; role?: string; vertical?: string; desks?: string[] | null } | undefined>();

// ── IB desk scope ──
// A desk role (e.g. "IB ECM User") or a user tied to desks (users.business_lines) sees only those IB desks' opportunities everywhere:
// desk lists, IB dashboard, My Workspace, search, NI. Other verticals' records are unaffected. null = all desks.
export const userDesks = (): string[] | null => requestUser.getStore()?.desks || null;
export function deskSql(alias = "l"): string {
  const d = (userDesks() || []).filter(x => /^ib_[a-z]+$/.test(x));
  if (!userDesks()) return "TRUE";
  return `(${alias}.business_line IS NULL OR ${alias}.business_line NOT LIKE 'ib\\_%' OR ${alias}.business_line IN (${d.length ? d.map(x => `'${x}'`).join(",") : "''"}))`;
}

// ── Role limits ──
/** Roles that can look at everything in their verticals but change nothing (server refuses writes). */
export const READ_ONLY_ROLE = /^((amc )?compliance( officer)?|business head|auditor|read[- ]?only|viewer|(amc )?cro|chief risk officer|(amc )?risk analyst)$/i;
/** Roles that can listen to and audit call recordings (Call Audits). Read-only roles above may still write audits. */
export const CALL_AUDIT_ROLE = /(super admin|amc admin|\bcro\b|chief risk|risk analyst|risk officer|compliance|auditor)/i;
export const isReadOnlyRole = (role?: string) => READ_ONLY_ROLE.test(String(role || "").trim());
/** Roles that see only their own opportunities, deals and service requests (assigned to them or created by them). */
export const OWN_RECORDS_ROLE = /^(junior rm|jr\.? rm|relationship executive|trainee rm)$/i;
/** The signed-in user's id when their role is limited to their own records; otherwise null (no limit). */
export function ownRecordsUserId(): string | null {
  const u = requestUser.getStore();
  return u?.id && OWN_RECORDS_ROLE.test(String(u.role || "").trim()) ? u.id : null;
}
export function userVerticalIds(u?: { role?: string; vertical?: string }): string[] | null {
  if (!u) return null;                                            // background jobs: no limit
  if (/super admin/i.test(u.role || "")) return null;
  const raw = String(u.vertical || "").trim();
  if (!raw || /^(all|assigned)$/i.test(raw)) return VERTICALS.filter(v => !v.restricted).map(v => v.id); // "All" = every vertical except restricted ones (AMC)
  const ids = raw.split(/[,;|]/).map(x => x.trim().toLowerCase()).map(x => VERTICALS.find(v => v.id === x || v.name.toLowerCase() === x)?.id).filter(Boolean) as string[];
  return ids.length ? ids : null;
}

// ─── Vertical / module visibility (Admin → Verticals Config) ──────────────────
// A hidden vertical disappears everywhere: menus, dashboards, analytics, lists, exports and AI.
// A hidden module (e.g. "deals" for Retail Broking) removes just that page and its data.
// Enforced on the server so hidden data can't be reached by URL or API either.

export const VERTICALS = [
  { id: "retail", name: "Retail Broking" },
  { id: "corporate", name: "Corporate Broking" },
  { id: "ib", name: "Investment Banking" },
  { id: "aif", name: "AIF" },
  { id: "ie", name: "Institutional Equities" },
  { id: "amc", name: "AMC", restricted: true },
] as { id: string; name: string; restricted?: boolean }[];
/** Restricted verticals (the AMC is a separate entity) are seen only by users who have them assigned explicitly — never through "All". */
export const RESTRICTED_VERTICALS = () => VERTICALS.filter(v => v.restricted).map(v => v.id);
export const MODULES = ["dashboard", "leads", "deals", "customers", "documents"] as const;
export type Module = typeof MODULES[number];

type Vis = { active: Set<string>; hidden: Record<string, string[]> };
let cache: { at: number; v: Vis } | null = null;

export function invalidateVisibility() { cache = null; }

async function load(): Promise<Vis> {
  if (cache && Date.now() - cache.at < 15_000) return cache.v;
  const r = await query("SELECT vertical_id, is_active, COALESCE(hidden_modules, '{}') AS hidden_modules FROM verticals_config")
    .catch(() => ({ rows: [] as any[] }));
  const active = new Set<string>(VERTICALS.map(v => v.id));
  const hidden: Record<string, string[]> = {};
  for (const row of r.rows) {
    const id = String(row.vertical_id).toLowerCase();
    if (row.is_active === false) active.delete(id);
    hidden[id] = row.hidden_modules || [];
  }
  const v = { active, hidden };
  cache = { at: Date.now(), v };
  return v;
}

/** Vertical ids (retail, ib, …) that are active and — if a module is given — have that module visible. */
export async function visibleIds(module?: Module): Promise<string[]> {
  const v = await load();
  const mine = userVerticalIds(requestUser.getStore());
  return VERTICALS.map(x => x.id).filter(id => v.active.has(id) && (!module || !(v.hidden[id] || []).includes(module)) && (!mine || mine.includes(id)));
}
/** Same, as the full names stored on leads / deals / service requests ("Retail Broking", …). */
export async function visibleNames(module?: Module): Promise<string[]> {
  const ids = await visibleIds(module);
  return VERTICALS.filter(x => ids.includes(x.id)).map(x => x.name);
}

/** Name of the vertical a role belongs to ("AMC", "AIF", …) when the role is tied to one vertical; null for All / Assigned roles. */
export async function roleVertical(role?: string | null): Promise<string | null> {
  if (!role) return null;
  const r = (await query("SELECT vertical FROM user_roles WHERE role_name=$1", [role]).catch(() => ({ rows: [] as any[] }))).rows[0];
  const v = String(r?.vertical || "").trim();
  if (!v || /^(all|assigned)$/i.test(v)) return null;
  return VERTICALS.find(x => x.id === v.toLowerCase() || x.name.toLowerCase() === v.toLowerCase())?.name || v;
}
/** A user's vertical follows their role when the role is tied to one vertical (e.g. AMC CRO → AMC); otherwise what the admin picked. */
export async function alignVertical(role?: string | null, vertical?: string | null): Promise<string> {
  return (await roleVertical(role)) || String(vertical || "").trim() || "All";
}
