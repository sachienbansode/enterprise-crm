import { roleDesks } from "./rolePages";
import { createHash, randomBytes } from "crypto";
import type { Request, Response, NextFunction } from "express";
import { query } from "./db";
import { requestUser } from "./visibility";

// ─── Server-side sessions ─────────────────────────────────────────────────────
// • Opaque random token (returned to the browser once); only its SHA-256 is stored.
// • Stored in PostgreSQL (user_sessions) → survives app restarts / redeploys.
// • Sign-out only after SESSION_IDLE_MINUTES (default 30) without user activity.
// • An active session keeps sliding forward — no forced sign-out in the middle of work
//   (m365_config.session_hours only sets the initial window).

/** Default sign-out after inactivity; admins change it in Admin → Microsoft 365 / Security (app_settings.session_idle_minutes). */
export const IDLE_DEFAULT = Number(process.env.SESSION_IDLE_MINUTES || 60);
let idleCache: { v: number; at: number } | null = null;
export const clearIdleCache = () => { idleCache = null; };
export async function idleMinutes(): Promise<number> {
  if (idleCache && Date.now() - idleCache.at < 60_000) return idleCache.v;
  const r = await query("SELECT value FROM app_settings WHERE key='session_idle_minutes'").catch(() => ({ rows: [] as any[] }));
  const n = Number(r.rows[0]?.value);
  idleCache = { v: Number.isFinite(n) && n >= 5 ? n : IDLE_DEFAULT, at: Date.now() };
  return idleCache.v;
}
const TOUCH_EVERY_MS = 60_000; // don't write last_seen on every request

export interface SessionUser { id: string; name: string; email: string; role: string; vertical: string; auth_type?: string; sessionId: string; viewAs?: { realRole: string; role: string; vertical: string } }
declare global { namespace Express { interface Request { user?: SessionUser } } }

const hash = (t: string) => createHash("sha256").update(t).digest("hex");

export async function ensureSessionSchema() {
  await query("ALTER TABLE user_sessions ADD COLUMN IF NOT EXISTS last_seen_at timestamptz DEFAULT now()");
  await query("CREATE INDEX IF NOT EXISTS idx_user_sessions_token ON user_sessions (token)");
}

export async function createSession(userId: string, authMethod: "app" | "m365", req: Request): Promise<string> {
  const token = randomBytes(32).toString("base64url");
  const cfg = await query("SELECT session_hours FROM m365_config LIMIT 1").catch(() => ({ rows: [] as any[] }));
  const hours = Number(cfg.rows[0]?.session_hours) || 8;
  await query(
    `INSERT INTO user_sessions (user_id, token, ip_address, user_agent, auth_method, expires_at, last_seen_at)
     VALUES ($1, $2, $3, $4, $5, NOW() + ($6 || ' hours')::interval, NOW())`,
    [userId, hash(token), (req.headers["x-real-ip"] as string) || req.ip || null, String(req.headers["user-agent"] || "").slice(0, 500), authMethod, String(hours)],
  );
  return token;
}

export async function endSession(token: string) {
  await query("UPDATE user_sessions SET is_active=FALSE WHERE token=$1", [hash(token)]);
}

function bearer(req: Request): string {
  const h = req.headers.authorization || "";
  return h.startsWith("Bearer ") ? h.slice(7).trim() : "";
}

// Paths under /api that work without a session (login flow + health checks)
const PUBLIC = [
  /^\/healthz?(\/db)?$/, /^\/auth\/login$/, /^\/auth\/verify-otp$/, /^\/auth\/resend-otp$/, /^\/auth\/dev-otp$/,
  /^\/auth\/m365\//, /^\/auth\/logout$/,
  /^\/integrations\/fireflies\/webhook$/, // signed with the shared secret instead of a session
];

export async function requireAuth(req: Request, res: Response, next: NextFunction) {
  if (req.method === "OPTIONS" || PUBLIC.some(r => r.test(req.path))) return next();
  const token = bearer(req);
  if (!token) return res.status(401).json({ error: "Not signed in", code: "NO_SESSION" });
  try {
    const r = await query(
      `SELECT s.id AS session_id, s.last_seen_at, s.expires_at,
              u.id, u.name, u.email, u.role, u.vertical, u.auth_type, u.status, u.business_lines
         FROM user_sessions s JOIN users u ON u.id = s.user_id
        WHERE s.token = $1 AND s.is_active`,
      [hash(token)],
    );
    const s = r.rows[0];
    const now = Date.now();
    if (!s || s.status !== "Active") return res.status(401).json({ error: "Session not valid", code: "SESSION_INVALID" });
    // 2-minute grace: "last seen" is only written once a minute
    const IDLE_MINUTES = await idleMinutes();
    if (new Date(s.expires_at).getTime() < now || now - new Date(s.last_seen_at).getTime() > (IDLE_MINUTES + 2) * 60_000) {
      await query("UPDATE user_sessions SET is_active=FALSE WHERE id=$1", [s.session_id]);
      return res.status(401).json({ error: "Session expired — please sign in again", code: "SESSION_EXPIRED" });
    }
    // Only real user activity extends the session — background polls send X-Idle-Ms (ms since last click/keypress)
    const idleMs = Number(req.headers["x-idle-ms"]);
    const userActive = !Number.isFinite(idleMs) || idleMs < 2 * TOUCH_EVERY_MS;
    if (userActive && now - new Date(s.last_seen_at).getTime() > TOUCH_EVERY_MS) {
      query(`UPDATE user_sessions SET last_seen_at=NOW(), expires_at=GREATEST(expires_at, NOW() + ($2 || ' minutes')::interval) WHERE id=$1`,
        [s.session_id, String(IDLE_MINUTES + 5)]).catch(() => {});
    }
    req.user = { id: s.id, name: s.name, email: s.email, role: s.role, vertical: s.vertical, auth_type: s.auth_type, sessionId: s.session_id };
    // Super Admin "View as role": the app sends X-View-As-Role (+ X-View-As-Vertical for roles whose vertical is assigned per user).
    // Every rule then runs as that role — menus, pages, data scope, NI — and nothing can be changed (see routes/index.ts).
    const asRole = String(req.headers["x-view-as-role"] || "").trim();
    if (asRole && /^super admin$/i.test(String(s.role || "").trim())) {
      const ar = (await query("SELECT role_name, vertical FROM user_roles WHERE lower(role_name)=lower($1)", [decodeURIComponent(asRole)]).catch(() => ({ rows: [] as any[] }))).rows[0];
      if (ar && !/^super admin$/i.test(ar.role_name)) {
        const asked = decodeURIComponent(String(req.headers["x-view-as-vertical"] || "")).trim();
        const vertical = !ar.vertical || /^(assigned|all)$/i.test(ar.vertical) ? (asked || "All") : ar.vertical;
        req.user = { ...req.user, role: ar.role_name, vertical, viewAs: { realRole: s.role, role: ar.role_name, vertical } };
      }
    }
    // Audit integrity: "who did it" fields always come from the session, not from the browser
    if (req.body && typeof req.body === "object" && !Array.isArray(req.body)) {
      for (const k of ["updated_by", "created_by", "deleted_by", "uploaded_by", "assigned_by", "reviewed_by_name", "userName", "user_name"]) {
        if (k in req.body) req.body[k] = s.name;
      }
    }
    // IB desk scope: a desk role's "Desks", else the desks the user is tied to (managers / heads / admins always see every desk)
    let desks: string[] | null = await roleDesks(req.user.role);
    if (!desks && !req.user.viewAs && Array.isArray(s.business_lines) && s.business_lines.length && !/(super admin|admin|head|manager|director|ceo)/i.test(String(req.user.role))) desks = s.business_lines;
    return requestUser.run({ id: s.id, role: req.user.role, vertical: req.user.vertical, desks }, () => next());
  } catch (e: any) {
    return res.status(500).json({ error: e.message });
  }
}

export const isSuperAdmin = (u?: SessionUser) => (u?.role || "").toLowerCase() === "super admin";
export const isAdmin = (u?: SessionUser) => /admin/i.test(u?.role || "");

export function requireSuperAdmin(req: Request, res: Response, next: NextFunction) {
  if (isSuperAdmin(req.user)) return next();
  return res.status(403).json({ error: "Super Admin only" });
}
export function requireAdmin(req: Request, res: Response, next: NextFunction) {
  if (isAdmin(req.user)) return next();
  return res.status(403).json({ error: "Administrator access required" });
}
