import { exportRouter } from "./export";
import { notesRouter } from "./notes";
import { bulkImportRouter } from "./bulkImport";
import { emailComposeRouter } from "./emailCompose";
import { partiesRouter } from "./parties";
import linesRouter from "./lines";
import guideRouter from "./guide";
import voiceRouter from "./voice";
import { Router, type IRouter, type Request, type Response, type NextFunction } from "express";
import { requireAdmin, requireSuperAdmin } from "../lib/session";
import { isReadOnlyRole, visibleNames } from "../lib/visibility";
import { auditMount } from "../lib/auditMount";
import { query } from "../lib/db";
import { pageAllowed } from "../lib/rolePages";
import healthRouter from "./health";
import authRouter from "./auth";
import clientsRouter from "./clients";
import serviceRequestsRouter from "./service-requests";
import slaConfigRouter from "./sla-config";
import documentsRouter from "./documents";
import usersRouter from "./users";
import aiRouter from "./ai";
import adminRouter from "./admin";
import leadsRouter from "./leads";
import dealsRouter from "./deals";
import dashboardRouter from "./dashboard";
import teamsRouter from "./teams";
import notificationsRouter from "./notifications";
import workflowsRouter from "./workflows";
import configRouter from "./config";
import piiMaskingRouter from "./pii-masking";
import auditRouter from "./audit";
import systemStatusRouter from "./system-status";
import activityRouter from "./activity";
import ibRouter from "./ib";
import { interactionsRouter, tasksRouter } from "./interactions";
import { firefliesAdminRouter, firefliesWebhookRouter } from "./fireflies";
import { meetingsRouter, speechAdminRouter } from "./meetings";
import { cardsRouter } from "./cards";
import { searchRouter } from "./search";
import { ibMandatesRouter } from "./ibMandates";
import { investorLinksRouter } from "./investorLinks";
import { clientMergeRouter } from "./clientMerge";
import { callAuditsRouter } from "./callAudits";
import { workspaceRouter } from "./workspace";

const router: IRouter = Router();

// ── Role guards (every route already requires a signed-in session — see app.ts) ──
// Reads are open to signed-in users unless sensitive; changes to configuration need an admin.
const adminForWrites = (req: Request, res: Response, next: NextFunction) =>
  req.method === "GET" ? next() : requireAdmin(req, res, next);
const adminArea = (req: Request, res: Response, next: NextFunction) => {
  if (/^\/m365-config|^\/test-|^\/send-test/.test(req.path)) return requireSuperAdmin(req, res, next);
  if (req.method === "GET" && /^\/(verticals-config|user-roles|users)\b/.test(req.path)) return next();
  return requireAdmin(req, res, next);
};

// Per-user data: callers can only act as themselves (the browser used to pass any email / userId)
const setQuery = (req: Request, patch: Record<string, string>) =>
  Object.defineProperty(req, "query", { value: { ...req.query, ...patch }, writable: true, configurable: true });
const ownCalendarOnly = (req: Request, _res: Response, next: NextFunction) => {
  if ((req.user?.role || "").toLowerCase() !== "super admin") {
    setQuery(req, { email: req.user!.email });
    if (req.body && typeof req.body === "object" && "organizerEmail" in req.body) req.body.organizerEmail = req.user!.email;
  }
  next();
};
const ownNotificationsOnly = (req: Request, _res: Response, next: NextFunction) => {
  setQuery(req, { userId: req.user!.id });
  if (req.body && typeof req.body === "object" && "userId" in req.body) req.body.userId = req.user!.id;
  next();
};

const aiArea = (req: Request, res: Response, next: NextFunction) => {
  if (req.path.startsWith("/config/reveal")) return requireSuperAdmin(req, res, next);
  if (req.path === "/config" && req.method !== "GET") return requireAdmin(req, res, next);
  if (req.path.startsWith("/logs")) return requireAdmin(req, res, next);
  return next();
};


router.use(healthRouter);
// Read-only roles (Compliance, Business Head …): every change is refused, except signing in/out, their own
// notifications, NIYTRI Intelligence chats and data-access (PII) requests / approvals.
const READ_ONLY_ALLOWED = /^\/(auth\b|call-audits\b|ai\/(chat|conversations)\b|notifications\b|clients\/[^/]+\/access-request$|clients\/access-request\/)/;
router.use((req: Request, res: Response, next: NextFunction) => {
  if (["GET", "HEAD", "OPTIONS"].includes(req.method) || !req.user || !isReadOnlyRole(req.user.role) || READ_ONLY_ALLOWED.test(req.path)) return next();
  return res.status(403).json({ error: `Your role (${req.user.role}) has read-only access — you can view records but not change them.`, code: "READ_ONLY" });
});
// Page rights per role (Admin → User Roles): a role with Service Requests / Overall Dashboard / Client Registry switched off can't reach them
// by link or API either. Client lists stay open — IB pages use them for companies (always limited to the user's verticals).
const PAGE_ROUTES: [RegExp, string][] = [[/^\/service-requests\b/, "ServiceRequests"], [/^\/dashboard\/analytics\b/, "OverallDashboard"], [/^\/clients\/(duplicates|merges?)\b/, "ClientRegistry"]];
router.use(async (req: Request, res: Response, next: NextFunction) => {
  if (!req.user) return next();
  const hit = PAGE_ROUTES.find(([re]) => re.test(req.path)); if (!hit) return next();
  if (await pageAllowed(req.user.role, hit[1])) return next();
  return res.status(403).json({ error: `Your role (${req.user.role}) doesn't include this page.`, code: "NO_PAGE_ACCESS" });
});
// Super Admin previewing another role: look only — every change is refused (NI chats and signing out still work)
const VIEW_AS_ALLOWED = /^\/(auth\b|ai\/(chat|conversations)\b|notifications\b)/;
router.use((req: Request, res: Response, next: NextFunction) => {
  if (!req.user?.viewAs || ["GET", "HEAD", "OPTIONS"].includes(req.method) || VIEW_AS_ALLOWED.test(req.path)) return next();
  return res.status(403).json({ error: `You are viewing as ${req.user.viewAs.role} — preview only, nothing can be changed. Switch back to Super Admin to make changes.`, code: "VIEW_AS_READ_ONLY" });
});
// ── Audit trail for changes whose routes don't log their own (settings, roles, call audits, meetings, IB milestones / roadshows …) ──
{
  const U = "[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}";
  const seg = (n: number) => (req: Request) => req.path.split("/")[n] || null;
  const userName = async (id: string) => (await query("SELECT name FROM users WHERE id::text=$1", [id])).rows[0]?.name || null;
  // users, roles and access
  router.use("/admin/user-roles", auditMount({ type: "user_role", table: "user_roles", label: r => r.role_name }));
  router.use("/admin/user-role-mapping", auditMount({ type: "role_mapping", match: /^\/user\//, idFrom: seg(2),
    fetch: async id => ({ user: await userName(id), mappings: (await query("SELECT * FROM user_role_mapping WHERE user_id::text=$1 ORDER BY 1", [id])).rows }), label: r => r.user && `Roles of ${r.user}` }));
  router.use("/admin/user-role-mapping", auditMount({ type: "role_mapping", table: "user_role_mapping", match: new RegExp(`^/(${U})?$`) }));
  router.use("/admin/sessions", auditMount({ type: "user_signout", methods: ["DELETE"], match: /^\/user\//, idFrom: seg(2), bodyAsAfter: true,
    fetch: async id => ({ user: await userName(id), active_sessions: Number((await query("SELECT COUNT(*) FROM user_sessions WHERE user_id::text=$1 AND is_active", [id])).rows[0].count) }),
    label: r => r.user && `Signed out ${r.user} everywhere` }));
  router.use("/admin/sessions", auditMount({ type: "user_signout", methods: ["DELETE"], table: "user_sessions", columns: ["user_id", "auth_method", "created_at", "is_active", "expires_at"], match: new RegExp(`^/${U}$`) }));
  router.use("/admin/users", auditMount({ type: "user_admin", table: "users", methods: ["DELETE"], columns: ["name", "email", "role", "vertical", "status", "auth_type", "mfa_enabled"] }));
  router.use("/users", auditMount({ type: "user_admin", table: "users", methods: ["POST", "PATCH"], columns: ["name", "email", "role", "vertical", "status", "auth_type", "mfa_enabled", "mobile", "location"] }));
  router.use("/admin/verticals-config", auditMount({ type: "vertical_config", table: "verticals_config", key: "vertical_id" }));
  // settings
  router.use("/config/dropdowns", auditMount({ type: "dropdown_value", table: "dropdown_config", label: r => [r.entity_type, r.field_name, r.label || r.value].filter(Boolean).join(" · ") }));
  router.use("/config/pipeline-stages", auditMount({ type: "pipeline_stage", table: "pipeline_stages", label: r => [r.entity, r.vertical, r.label].filter(Boolean).join(" · ") }));
  router.use("/config/app-settings", auditMount({ type: "app_settings", table: "app_settings", single: true, idFrom: () => "app_settings", label: () => "App settings" }));
  router.use("/pii-masking/settings", auditMount({ type: "pii_masking", table: "pii_masking_settings", single: true, idFrom: () => "pii_settings", label: () => "PII masking settings" }));
  router.use("/pii-masking/fields", auditMount({ type: "pii_masking", table: "pii_masking_fields", label: r => `PII field · ${r.field_label || r.field_key}` }));
  router.use("/sla-config", auditMount({ type: "sla_config", table: "sla_config", label: r => ["SLA", r.category, r.priority].filter(Boolean).join(" · ") }));
  router.use("/workflows", auditMount({ type: "workflow_stage", table: "lead_workflows", label: r => [r.vertical, r.entity_type, r.stage_label].filter(Boolean).join(" · ") }));
  router.use("/admin/fireflies", auditMount({ type: "integration", table: "fireflies_config", single: true, match: /^\/(generate-secret)?$/, idFrom: () => "fireflies", label: () => "Fireflies settings" }));
  router.use("/admin/speech", auditMount({ type: "integration", table: "speech_config", single: true, methods: ["PUT"], match: /^\/?$/, idFrom: () => "speech", label: () => "Meeting recording / speech settings" }));
  // meetings and notes
  const MEET = ["title", "client_id", "lead_id", "vertical", "speakers", "outcome", "outcome_note", "start_at", "end_at", "status"];
  router.use("/meetings", auditMount({ type: "meeting", table: "meetings", columns: MEET, methods: ["PATCH"], match: new RegExp(`^/${U}(/speakers)?$`) }));
  router.use("/workspace/meetings", auditMount({ type: "meeting", table: "meetings", columns: MEET, methods: ["PATCH"] }));
  router.use("/interactions", auditMount({ type: "interaction", table: "interactions", methods: ["PATCH"], columns: ["type", "title", "summary", "key_points", "opportunity_update", "next_follow_up", "occurred_at", "lead_id", "client_id", "deal_id"] }));
  router.use("/teams/calendar", auditMount({ type: "calendar_event", methods: ["PATCH", "DELETE"], bodyAsAfter: true, label: r => r.subject || r.title || "Calendar event" }));
  // IB: companies, investors, mandates
  router.use("/ib/companies", auditMount({ type: "client", table: "clients", methods: ["POST"], match: /^\/?$/, label: r => r.name, columns: ["client_code", "name", "type", "sector", "hq_city", "website", "cin", "listed_status", "group_name", "industry"] }));
  router.use("/ib/investors", auditMount({ type: "investor", table: "investors", methods: ["DELETE"] }));
  router.use("/ib/investors/quick", auditMount({ type: "investor", table: "investors", methods: ["POST"], idFrom: () => null }));
  router.use("/ib/investor-links/bulk", auditMount({ type: "investor_link", methods: ["POST"], idFrom: () => null, bodyAsAfter: true, label: () => "Pitched to investors (bulk)" }));
  router.use("/ib/deals", auditMount({ type: "milestone", table: "deal_milestones", methods: ["POST"], match: /\/milestones/, idFrom: () => null, bodyAsAfter: true, label: r => r.title || r.name || "Mandate milestones" }));
  router.use("/ib/milestones", auditMount({ type: "milestone", table: "deal_milestones" }));
  router.use("/ib/deals", auditMount({ type: "roadshow_meeting", table: "roadshow_meetings", methods: ["POST"], match: /\/roadshow$/, idFrom: () => null, label: r => r.investor_name || "Roadshow meeting" }));
  router.use("/ib/roadshow", auditMount({ type: "roadshow_meeting", table: "roadshow_meetings", label: r => r.investor_name || "Roadshow meeting" }));
  router.use("/cards/save", auditMount({ type: "client", methods: ["POST"], idFrom: () => null, idFromBody: b => b?.company_id, bodyAsAfter: true, label: r => r.company_name || r.name || "Company from business card" }));
  // compliance: call audits
  const CA = ["audit_code", "vertical", "call_id", "employee_name", "caller_name", "call_date", "in_sample", "sample_batch", "result", "score", "outcome", "severity", "issue_category", "observations", "recommendation", "action_required", "action_owner_name", "action_due", "transcript_source", "audio_name", "closed_at", "closure_remarks"];
  router.use("/call-audits", auditMount({ type: "call_audit", table: "call_audits", columns: CA, methods: ["PUT", "POST"], match: new RegExp(`^/${U}(/audio|/transcribe)?$`), label: r => r.audit_code }));
  router.use("/call-audits/sample", auditMount({ type: "call_audit", methods: ["POST"], idFrom: () => null, bodyAsAfter: true, label: () => "Call audit sample picked" }));
}
router.use("/auth", authRouter);
router.use("/clients", clientMergeRouter); // duplicates + merge (admins)
router.use("/clients", clientsRouter);
router.use("/service-requests", serviceRequestsRouter);
router.use("/sla-config", adminForWrites, slaConfigRouter);
router.use("/documents", documentsRouter);
router.use("/users", adminForWrites, usersRouter);
router.use("/ai", aiArea, aiRouter);
router.use("/admin/fireflies", firefliesAdminRouter);
router.use("/admin/speech", speechAdminRouter);
router.use("/admin", adminArea, adminRouter);
router.use("/leads", leadsRouter);
router.use("/deals", dealsRouter);
router.use("/dashboard", dashboardRouter);
router.use("/teams", ownCalendarOnly, teamsRouter);
router.use("/notifications", ownNotificationsOnly, notificationsRouter);
router.use("/workflows", workflowsRouter);
router.use("/config", adminForWrites, configRouter);
router.use("/pii-masking", adminForWrites, piiMaskingRouter);
router.use("/audit-logs", requireAdmin, auditRouter);
router.use("/system-status", requireAdmin, systemStatusRouter);
router.use("/activity", activityRouter);
// IB-only areas (investors, mappings, IB deals / milestones / roadshows, IB dashboard): users without Investment Banking get 403.
// Companies / people stay shared — other businesses create and open client companies through them.
router.use("/ib", async (req: Request, res: Response, next: NextFunction) => {
  if (!/^\/(investors|investor-|deals|leads|milestone|roadshow|dashboard)/.test(req.path)) return next();
  try { if ((await visibleNames()).includes("Investment Banking")) return next(); } catch { /* fall through */ }
  return res.status(403).json({ error: "Investment Banking isn't part of your access", code: "NO_IB_ACCESS" });
});
router.use("/ib", investorLinksRouter); // investors ↔ companies / opportunities, Final investor tag, investor activity
router.use("/ib", ibMandatesRouter); // IB Phase 2: milestones, investors, matching, roadshows
router.use("/ib", ibRouter);
router.use("/interactions", interactionsRouter);
router.use("/tasks", tasksRouter);
router.use("/voice", voiceRouter); // 🎤 Speak to fill: transcribe + map speech onto the open form (nothing saved)
router.use("/guide", guideRouter);
router.use("/email", emailComposeRouter); // e-mail a contact from the CRM, logged in history
router.use("/notes", notesRouter);   // append-only notes / remarks trail
router.use("/export", exportRouter);
router.use("/import", bulkImportRouter);  // bulk upload (data migration) — admins only, through the app's own APIs  // CSV downloads — admins only, PII masked
router.use("/parties", partiesRouter); // group client master: one identity, a relationship per business // in-app User Guide, scoped to the user
router.use("/lines", linesRouter); // business-line desks (IB: Equity Fundraising, Debt Syndication, Real Estate Debt, ECM)
router.use("/workspace", workspaceRouter); // My Workspace: to-do, follow-ups, reminders, opportunity updates
router.use("/meetings", meetingsRouter);
router.use("/call-audits", callAuditsRouter); // AMC CRO call recording audits
router.use("/cards", cardsRouter);
router.use("/search", searchRouter);
router.use("/integrations/fireflies", firefliesWebhookRouter);

export default router;
