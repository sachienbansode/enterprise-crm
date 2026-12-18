// Super Admin "View as role": preview the app exactly as a role sees it (menus, pages, data, NI). Kept per browser tab (sessionStorage);
// every /api call carries X-View-As-Role so the server applies that role's rules, and refuses any change while previewing.
export type ViewAs = { role: string; vertical?: string };
const KEY = "niytri_view_as";
export function getViewAs(): ViewAs | null {
  try { const raw = sessionStorage.getItem(KEY); if (!raw) return null; const v = JSON.parse(raw); return v?.role ? v : null; } catch { return null; }
}
/** The real signed-in user (never changed by View as). */
export function realUser(): any { try { return JSON.parse(localStorage.getItem("niytri_user") || "null"); } catch { return null; } }
export const isRealSuperAdmin = () => /^super admin$/i.test(String(realUser()?.role || "").trim());
/** Switch the preview (null = back to yourself) and reload the app so every screen starts fresh as that role. */
export function setViewAs(v: ViewAs | null) {
  try { if (v) sessionStorage.setItem(KEY, JSON.stringify(v)); else sessionStorage.removeItem(KEY); } catch { /* ignore */ }
  const url = new URL(window.location.href); url.hash = ""; window.location.replace(url.toString());
}
export const clearViewAs = () => { try { sessionStorage.removeItem(KEY); } catch { /* ignore */ } };
