// Page rights of the signed-in user's role (from /api/auth/me). null = the role has no page limits (today's behaviour).
// A page-limited role (e.g. IB User) sees only the pages switched on for it: no Overall Dashboard → Home is its vertical's dashboard.
let pages: Record<string, boolean> | null = null;
export const setRolePages = (p: Record<string, boolean> | null) => { pages = p && typeof p === "object" ? p : null; };
export const rolePages = () => pages;
/** true when this page is switched off for the user's role */
export const pageOff = (key: "OverallDashboard" | "ClientRegistry" | "ServiceRequests" | "AIAssistant") => !!pages && pages[key] === false;

// CSV download: admins only (Super Admin and vertical admins); the server enforces it and masks PII.
let myRole = "";
export const setMyRole = (r?: string | null) => { myRole = String(r || ""); };
export const canExportCsv = () => /admin/i.test(myRole);
