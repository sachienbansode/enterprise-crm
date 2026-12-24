import { pageAllowed } from "../lib/rolePages";
import { Router } from "express";
import { query } from "../lib/db";
import { visibleNames, visibleIds, deskSql } from "../lib/visibility";

// ─── GET /api/search?q= — global search (top bar) ─────────────────────────────
// Clients / companies, opportunities, deals and service requests the user can see (vertical access applies).
export const searchRouter = Router();

searchRouter.get("/", async (req, res) => {
  try {
    const q = String(req.query.q || "").trim();
    if (q.length < 2) return res.json({ q, clients: [], people: [], investors: [], tasks: [], leads: [], deals: [], srs: [] });
    const like = `%${q}%`;
    const digits = q.replace(/\D/g, ""), phone = digits.length >= 6 ? `%${digits.slice(-10)}%` : "~no-phone~";
    const names = await visibleNames(), ids = await visibleIds();
    const ibOn = ids.includes("ib");
    const [clients, leads, deals, srs, people, investors, tasks] = await Promise.all([
      query(`SELECT c.id, c.name, c.client_code, c.type, c.category, c.cin,
                    (SELECT array_agg(cv.vertical) FROM client_verticals cv WHERE cv.client_id = c.id) AS verticals
               FROM clients c
              WHERE (c.name ILIKE $1 OR c.client_code ILIKE $1 OR c.cin ILIKE $1 OR c.group_name ILIKE $1 OR c.email ILIKE $1 OR upper(c.pan) = upper($4)
                     OR regexp_replace(COALESCE(c.mobile,''),'\\D','','g') LIKE $5) AND COALESCE(c.status,'') <> 'Merged'
                AND (NOT EXISTS (SELECT 1 FROM client_verticals cv WHERE cv.client_id = c.id)
                     OR EXISTS (SELECT 1 FROM client_verticals cv WHERE cv.client_id = c.id AND cv.vertical = ANY($2)))
              ORDER BY (c.name ILIKE $3) DESC, c.name LIMIT 6`, [like, ids, `${q}%`, q, phone]),
      query(`SELECT l.id, l.name, l.lead_code, l.vertical, l.stage, l.value_estimate, c.name AS client_name
               FROM leads l LEFT JOIN clients c ON c.id = l.client_id
              WHERE l.stage <> 'deleted' AND l.vertical = ANY($2) AND ${deskSql("l")} AND (l.name ILIKE $1 OR l.lead_code ILIKE $1 OR c.name ILIKE $1)
              ORDER BY l.updated_at DESC NULLS LAST LIMIT 6`, [like, names]),
      query(`SELECT d.id, d.name, d.deal_code, d.vertical, d.stage, d.value, c.name AS client_name
               FROM deals d LEFT JOIN clients c ON c.id = d.client_id
              WHERE d.stage <> 'deleted' AND d.vertical = ANY($2) AND (d.name ILIKE $1 OR d.deal_code ILIKE $1 OR c.name ILIKE $1)
              ORDER BY d.updated_at DESC NULLS LAST LIMIT 6`, [like, names]),
      query(`SELECT s.id, s.sr_code, s.subject, s.status, s.vertical, c.name AS client_name
               FROM service_requests s LEFT JOIN clients c ON c.id = s.client_id
              WHERE (s.vertical IS NULL OR s.vertical = ANY($2)) AND (s.sr_code ILIKE $1 OR s.subject ILIKE $1 OR c.name ILIKE $1)
              ORDER BY s.created_at DESC LIMIT 6`, [like, names]),
      // People at companies (promoters, directors, contacts) — by name, e-mail or mobile; their company and other roles in the group
      query(`SELECT p.id, p.name, p.designation, p.role_type, p.email, c.id AS company_id, c.name AS company_name, p.person_id,
                    (SELECT ic.name FROM people pe JOIN clients ic ON ic.id = pe.client_id WHERE pe.id = p.person_id) AS also_client,
                    (SELECT count(*)::int FROM company_people o WHERE o.person_id = p.person_id AND o.id <> p.id) AS other_companies
               FROM company_people p JOIN clients c ON c.id = p.client_id
              WHERE (p.name ILIKE $1 OR p.email ILIKE $1 OR regexp_replace(COALESCE(p.mobile,''),'\\D','','g') LIKE $3)
                AND COALESCE(c.status,'') <> 'Merged'
                AND (NOT EXISTS (SELECT 1 FROM client_verticals cv WHERE cv.client_id = c.id)
                     OR EXISTS (SELECT 1 FROM client_verticals cv WHERE cv.client_id = c.id AND cv.vertical = ANY($2)))
              ORDER BY (p.name ILIKE $4) DESC, p.is_key DESC NULLS LAST, p.name LIMIT 6`, [like, ids, phone, `${q}%`]),
      ibOn ? query(`SELECT i.id, i.name, i.investor_type, i.city, i.contact_name, i.client_id FROM investors i
              WHERE COALESCE(i.is_active, true) AND (i.name ILIKE $1 OR i.contact_name ILIKE $1 OR i.contact_email ILIKE $1)
              ORDER BY (i.name ILIKE $2) DESC, i.name LIMIT 5`, [like, `${q}%`]) : Promise.resolve({ rows: [] as any[] }),
      // Tasks: the user's own (owner or creator); managers see their verticals'
      query(`SELECT t.id, t.title, t.due_date, t.status, t.owner_name, t.client_id, t.lead_id, t.deal_id, c.name AS client_name,
                    l.vertical AS lead_vertical, d.vertical AS deal_vertical, d.deal_code
               FROM tasks t LEFT JOIN clients c ON c.id = t.client_id LEFT JOIN leads l ON l.id = t.lead_id LEFT JOIN deals d ON d.id = t.deal_id
              WHERE (t.title ILIKE $1 OR c.name ILIKE $1) AND (t.owner_id = $2 OR t.created_by = $2 OR ($3 AND (t.vertical IS NULL OR t.vertical = ANY($4))))
              ORDER BY (t.status = 'Done'), t.due_date NULLS LAST LIMIT 5`, [like, req.user?.id || null, /admin|head|manager|director|ceo/i.test(req.user?.role || ""), names]),
    ]);
    res.json({ q, clients: clients.rows, people: people.rows, investors: investors.rows, tasks: tasks.rows, leads: leads.rows, deals: deals.rows, srs: (await pageAllowed(req.user?.role, "ServiceRequests")) ? srs.rows : [] });
  } catch (e: any) { res.status(500).json({ error: e.message }); }
});

// ─── GET /api/search/code?c=SR-1011 — open a record from its code (links in NI answers, notes) ───
// Same access rules as the lists: a code the user may not see answers 404.
// GET /api/search/record?type=lead|deal|client|service_request|interaction&id=… — the same, from a record id (notifications)
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
searchRouter.get("/record", async (req, res) => {
  try {
    const type = String(req.query.type || ""), id = String(req.query.id || "");
    if (!UUID_RE.test(id)) return res.status(400).json({ error: "Invalid id" });
    let code: string | null = null;
    if (type === "lead") code = (await query("SELECT lead_code FROM leads WHERE id=$1", [id])).rows[0]?.lead_code;
    else if (type === "deal") code = (await query("SELECT deal_code FROM deals WHERE id=$1", [id])).rows[0]?.deal_code;
    else if (type === "client") code = (await query("SELECT client_code FROM clients WHERE id=$1", [id])).rows[0]?.client_code;
    else if (type === "service_request") code = (await query("SELECT sr_code FROM service_requests WHERE id=$1", [id])).rows[0]?.sr_code;
    else if (type === "interaction") code = (await query(`SELECT COALESCE(l.lead_code, d.deal_code, c.client_code) AS code FROM interactions i LEFT JOIN leads l ON l.id=i.lead_id
                                                            LEFT JOIN deals d ON d.id=i.deal_id LEFT JOIN clients c ON c.id=i.client_id WHERE i.id=$1`, [id])).rows[0]?.code;
    if (!code) return res.status(404).json({ error: "Not found" });
    return resolveCode(req, res, code);
  } catch (e: any) { res.status(500).json({ error: e.message }); }
});
searchRouter.get("/code", (req, res) => resolveCode(req, res));
async function resolveCode(req: any, res: any, code?: string) {
  try {
    const c = String(code ?? req.query.c ?? "").trim().toUpperCase();
    if (!/^[A-Z]{2,5}(-[A-Z])?-?[A-Z]?\d{2,}$/.test(c)) return res.status(400).json({ error: "Not a record code" });
    const names = await visibleNames(), ids = await visibleIds();
    if (/^SR-/.test(c)) {
      if (!(await pageAllowed(req.user?.role, "ServiceRequests"))) return res.status(404).json({ error: "Not found" });
      const r = (await query(`SELECT id, vertical FROM service_requests WHERE upper(sr_code)=$1 AND (vertical IS NULL OR vertical = ANY($2))`, [c, names])).rows[0];
      return r ? res.json({ kind: "sr", ...r }) : res.status(404).json({ error: "Not found" });
    }
    if (/^NIYT-/.test(c)) {
      const r = (await query(`SELECT c.id, c.cin, (SELECT array_agg(cv.vertical) FROM client_verticals cv WHERE cv.client_id=c.id) AS verticals FROM clients c
                                WHERE upper(c.client_code)=$1 AND (NOT EXISTS (SELECT 1 FROM client_verticals cv WHERE cv.client_id=c.id)
                                   OR EXISTS (SELECT 1 FROM client_verticals cv WHERE cv.client_id=c.id AND cv.vertical = ANY($2)))`, [c, ids])).rows[0];
      return r ? res.json({ kind: "client", ...r }) : res.status(404).json({ error: "Not found" });
    }
    if (/^CA-/.test(c)) {
      const r = (await query(`SELECT id, vertical FROM call_audits WHERE upper(audit_code)=$1 AND vertical = ANY($2)`, [c, names]).catch(() => ({ rows: [] as any[] }))).rows[0];
      return r ? res.json({ kind: "callaudit", ...r }) : res.status(404).json({ error: "Not found" });
    }
    if (/-D\d+$/.test(c)) {
      const r = (await query(`SELECT id, vertical, deal_code FROM deals WHERE upper(deal_code)=$1 AND stage <> 'deleted' AND vertical = ANY($2)`, [c, names])).rows[0];
      return r ? res.json({ kind: "deal", ...r }) : res.status(404).json({ error: "Not found" });
    }
    const r = (await query(`SELECT l.id, l.vertical FROM leads l WHERE upper(l.lead_code)=$1 AND l.stage <> 'deleted' AND l.vertical = ANY($2) AND ${deskSql("l")}`, [c, names])).rows[0];
    return r ? res.json({ kind: "lead", ...r }) : res.status(404).json({ error: "Not found" });
  } catch (e: any) { res.status(500).json({ error: e.message }); }
}
