import { appToast } from "./dialog";
import { getAppSettings, loadAppSettings } from "./appSettings";
import { getViewAs, isRealSuperAdmin } from "./viewAs";
// Adds the session token to every /api call and handles expired sessions centrally,
// so the hundreds of fetch() calls across the app don't each need to know about auth.
//
// Idle timeout: the server ends a session after N min without *user* activity (Admin setting, default 60).
// Background polling (notifications, reminders) must not keep a session alive, so each
// request tells the server how long the user has been idle (X-Idle-Ms); the server only
// refreshes "last seen" when the user was recently active.

const idleMinutes = () => Number(getAppSettings().session_idle_minutes) || 60;
const idleMsg = () => `Your session expired after ${idleMinutes()} minutes of inactivity — please sign in again.`;
let lastActivity = Date.now();
let redirecting = false;
let lastReadOnlyToast = 0;

function expire(message: string) {
  if (redirecting) return;
  redirecting = true;
  try { localStorage.removeItem("niytri_token"); localStorage.removeItem("niytri_user"); } catch { /* ignore */ }
  const url = new URL(window.location.href);
  url.hash = "";
  url.searchParams.set("m365_error", message); // login screen shows this banner
  window.location.replace(url.toString());
}

export function installAuthFetch() {
  ["mousedown", "keydown", "touchstart", "touchmove", "pointerdown", "scroll", "wheel", "input"].forEach(ev =>
    window.addEventListener(ev, () => { lastActivity = Date.now(); }, { passive: true, capture: true }));

  const orig = window.fetch.bind(window);
  window.fetch = async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
    const isApi = url.startsWith("/api/") || url.startsWith(`${window.location.origin}/api/`);
    const token = (() => { try { return localStorage.getItem("niytri_token"); } catch { return null; } })();
    if (!isApi) return orig(input, init);
    if (!token) {
      // Not signed in yet (login screen): screens that load data in the background would only get 401s from the server — answer them
      // here instead, so the browser console stays clean. Sign-in / OTP / Microsoft 365 / health calls still go to the server.
      const path = url.replace(window.location.origin, "").split("?")[0];
      if (/^\/api\/(healthz?|auth\/(login|verify-otp|resend-otp|dev-otp|logout|m365\/.*))$/.test(path)) return orig(input, init);
      return new Response(JSON.stringify({ error: "Not signed in", code: "NOT_SIGNED_IN" }), { status: 401, headers: { "Content-Type": "application/json" } });
    }

    const headers = new Headers(init?.headers || (input instanceof Request ? input.headers : undefined));
    // Always use the session token — a caller passing "Bearer undefined" / "Bearer null" must not end the session
    const given = headers.get("Authorization") || "";
    if (!given || /^Bearer\s*(undefined|null)?\s*$/i.test(given)) headers.set("Authorization", `Bearer ${token}`);
    headers.set("X-Idle-Ms", String(Date.now() - lastActivity));
    const va = getViewAs();   // Super Admin previewing a role
    if (va && isRealSuperAdmin()) { headers.set("X-View-As-Role", encodeURIComponent(va.role)); if (va.vertical) headers.set("X-View-As-Vertical", encodeURIComponent(va.vertical)); }
    const res = await orig(input, { ...init, headers });
    if (res.status === 401) {
      const body = await res.clone().json().catch(() => ({} as any));
      if (["SESSION_EXPIRED", "SESSION_INVALID", "NO_SESSION"].includes(body.code)) {
        expire(body.code === "SESSION_EXPIRED" ? idleMsg() : "Please sign in again.");
      }
    }
    if (res.status === 403) {
      // Read-only roles: one clear message instead of each screen's own error text
      res.clone().json().then((b: any) => {
        if ((b?.code === "READ_ONLY" || b?.code === "VIEW_AS_READ_ONLY") && Date.now() - lastReadOnlyToast > 4000) {
          lastReadOnlyToast = Date.now();
          appToast(b.code === "VIEW_AS_READ_ONLY" ? "Preview only — switch back to Super Admin to make changes." : "View only — your role can't make changes.", "error");
        }
      }).catch(() => {});
    }
    return res;
  };

  // Every 30 s: sign out after 30 min of no activity; otherwise, if the user did something
  // since the last check, tell the server (a heartbeat) — reading, scrolling or typing a long
  // note without any API call no longer lets the server-side session lapse.
  let lastBeat = Date.now();
  const tick = () => {
    let token: string | null = null;
    try { token = localStorage.getItem("niytri_token"); } catch { /* ignore */ }
    if (!token) return;
    loadAppSettings(); // once per session: the admin's inactivity limit
    const idle = Date.now() - lastActivity;
    if (idle > idleMinutes() * 60_000) {
      orig("/api/auth/logout", { method: "POST", headers: { Authorization: `Bearer ${token}` } }).catch(() => {});
      expire(idleMsg());
      return;
    }
    if (lastActivity > lastBeat && idle < 110_000 && Date.now() - lastBeat > 60_000) {
      lastBeat = Date.now();
      window.fetch("/api/auth/me", { cache: "no-store" }).catch(() => {});
    }
  };
  setInterval(tick, 30_000);
  // Phones pause timers in the background — re-check as soon as the app is visible again
  document.addEventListener("visibilitychange", () => { if (document.visibilityState === "visible") tick(); });
}

export async function serverLogout() {
  let token: string | null = null;
  try { token = localStorage.getItem("niytri_token"); } catch { /* ignore */ }
  if (token) await fetch("/api/auth/logout", { method: "POST" }).catch(() => {});
}
