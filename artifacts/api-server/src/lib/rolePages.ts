import { query } from "./db";

// Page rights per role (Admin → User Roles). Only a role marked "PageLimits": true in its permissions is limited to the pages
// switched on for it (OverallDashboard, ClientRegistry, ServiceRequests, AIAssistant); every other role keeps today's behaviour (null).
export const PAGE_KEYS = ["OverallDashboard", "ClientRegistry", "ServiceRequests", "AIAssistant"] as const;
export type RolePages = Record<string, boolean>;

let cache: { at: number; map: Map<string, RolePages | null> } | null = null;
export function invalidateRolePages() { cache = null; }

export async function rolePages(role?: string | null): Promise<RolePages | null> {
  if (!role) return null;
  if (!cache || Date.now() - cache.at > 30_000) {
    const rows = (await query("SELECT role_name, permissions FROM user_roles").catch(() => ({ rows: [] as any[] }))).rows;
    cache = { at: Date.now(), map: new Map(rows.map(r => {
      const p = r.permissions || {};
      return [String(r.role_name).toLowerCase(), p.PageLimits === true ? Object.fromEntries(Object.entries(p).map(([k, v]) => [k, v === true])) : null] as [string, RolePages | null];
    })) };
  }
  return cache.map.get(String(role).toLowerCase()) ?? null;
}

/** false only when the role has page rights saved and this page is switched off. */
export async function pageAllowed(role: string | undefined, key: string): Promise<boolean> {
  const p = await rolePages(role);
  return !p || p[key] !== false;
}
