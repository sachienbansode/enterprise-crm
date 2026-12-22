import { query } from "./db";

// Page rights per role (Admin → User Roles). Only a role marked "PageLimits": true in its permissions is limited to the pages
// switched on for it (OverallDashboard, ClientRegistry, ServiceRequests, AIAssistant); every other role keeps today's behaviour (null).
export const PAGE_KEYS = ["OverallDashboard", "ClientRegistry", "ServiceRequests", "AIAssistant"] as const;
export type RolePages = Record<string, any>;   // booleans per page; "Desks": ["ib_eq", …] limits an IB role to those desks

let cache: { at: number; map: Map<string, RolePages | null>; desks: Map<string, string[] | null> } | null = null;
export function invalidateRolePages() { cache = null; }

export async function rolePages(role?: string | null): Promise<RolePages | null> {
  if (!role) return null;
  if (!cache || Date.now() - cache.at > 30_000) {
    const rows = (await query("SELECT role_name, permissions FROM user_roles").catch(() => ({ rows: [] as any[] }))).rows;
    const desks = new Map<string, string[] | null>(rows.map(r => [String(r.role_name).toLowerCase(), Array.isArray(r.permissions?.Desks) && r.permissions.Desks.length ? r.permissions.Desks.map(String) : null]));
    cache = { at: Date.now(), desks, map: new Map(rows.map(r => {
      const p = r.permissions || {};
      return [String(r.role_name).toLowerCase(), p.PageLimits === true ? Object.fromEntries(Object.entries(p).map(([k, v]) => [k, Array.isArray(v) ? v : v === true])) : null] as [string, RolePages | null];
    })) };
  }
  return cache.map.get(String(role).toLowerCase()) ?? null;
}

/** false only when the role has page rights saved and this page is switched off. */
export async function pageAllowed(role: string | undefined, key: string): Promise<boolean> {
  const p = await rolePages(role);
  return !p || p[key] !== false;
}

/** IB desks a role is limited to ("Desks" in its permissions, set in Admin → User Roles); null = every desk. */
export async function roleDesks(role?: string | null): Promise<string[] | null> {
  if (!role) return null;
  await rolePages(role);   // fills the cache
  return cache?.desks.get(String(role).toLowerCase()) ?? null;
}
