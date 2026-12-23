// Investors ↔ companies (and the opportunity / transaction), with a "Final investor" tag, plus the investor's activity (Quick Log).
//   GET  /api/ib/investors/:iid/links      companies / transactions this investor is linked to
//   GET  /api/ib/companies/:cid/investors  investors linked to a company (each with its transaction and Final tag)
//   GET  /api/ib/leads/:lid/investors      investors on one opportunity
//   POST /api/ib/investor-links  · PATCH /api/ib/investor-links/:id  · DELETE /api/ib/investor-links/:id
//   GET  /api/ib/investors/:iid/activity   Quick Log calls / meetings / notes logged against the investor
import { Router } from "express";
import { query } from "../lib/db";
import { logAudit } from "../lib/audit";
import { linkInvestor } from "../lib/parties";
import { visibleIds, deskSql, isReadOnlyRole } from "../lib/visibility";

export const investorLinksRouter = Router();
const UUID = /^[0-9a-f-]{36}$/i;
export const LINK_STATUSES = ["Approached", "Interested", "In discussion", "Due diligence", "Term sheet", "Committed", "Invested", "Existing investor", "Declined"];
const clean = (v: any) => { const s = v == null ? "" : String(v).trim(); return s || null; };
const num = (v: any) => { if (v === "" || v == null) return null; const n = Number(String(v).replace(/[,₹\s]/g, "")); return Number.isFinite(n) ? n : null; };

export async function ensureInvestorLinks() {
  await query(`CREATE TABLE IF NOT EXISTS investor_links (
      id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
      investor_id uuid NOT NULL REFERENCES investors(id) ON DELETE CASCADE,
      client_id uuid NOT NULL REFERENCES clients(id) ON DELETE CASCADE,
      lead_id uuid REFERENCES leads(id) ON DELETE SET NULL,
      status varchar(30) DEFAULT 'Approached', is_final boolean DEFAULT false, amount_cr numeric, note text,
      final_by varchar(255), final_at timestamptz,
      created_by uuid, created_by_name varchar(255), created_at timestamptz DEFAULT now(), updated_at timestamptz DEFAULT now())`);
  await query("CREATE UNIQUE INDEX IF NOT EXISTS uq_investor_links ON investor_links (investor_id, client_id, COALESCE(lead_id, '00000000-0000-0000-0000-000000000000'::uuid))");
  await query("CREATE INDEX IF NOT EXISTS ix_investor_links_client ON investor_links (client_id)");
  await query("CREATE INDEX IF NOT EXISTS ix_investor_links_lead ON investor_links (lead_id)");
}

const SELECT = `SELECT x.*, i.name AS investor_name, i.investor_type, i.city AS investor_city, i.client_id AS investor_client_id,
                       c.name AS company_name, c.client_code, l.lead_code, l.name AS opportunity_name, l.business_line, l.vertical AS lead_vertical
                  FROM investor_links x JOIN investors i ON i.id = x.investor_id JOIN clients c ON c.id = x.client_id LEFT JOIN leads l ON l.id = x.lead_id`;
// company visible to the user (IB company) and, when an opportunity is set, on one of the user's desks
const visible = async (alias = "x") => `EXISTS (SELECT 1 FROM client_verticals cv WHERE cv.client_id = ${alias}.client_id AND cv.vertical = ANY('{${(await visibleIds()).join(",")}}'))
  AND (${alias}.lead_id IS NULL OR EXISTS (SELECT 1 FROM leads l2 WHERE l2.id = ${alias}.lead_id AND ${deskSql("l2")}))`;

investorLinksRouter.get("/investor-link-options", (_req, res) => res.json({ statuses: LINK_STATUSES }));

investorLinksRouter.get("/investors/:iid/links", async (req, res) => {
  if (!UUID.test(req.params.iid)) return res.status(400).json({ error: "Invalid investor" });
  const r = await query(`${SELECT} WHERE x.investor_id = $1 AND ${await visible()} ORDER BY x.is_final DESC, x.updated_at DESC`, [req.params.iid]);
  res.json({ data: r.rows, statuses: LINK_STATUSES });
});
investorLinksRouter.get("/companies/:cid/investors", async (req, res) => {
  if (!UUID.test(req.params.cid)) return res.status(400).json({ error: "Invalid company" });
  const r = await query(`${SELECT} WHERE x.client_id = $1 AND ${await visible()} ORDER BY x.is_final DESC, l.lead_code NULLS LAST, i.name`, [req.params.cid]);
  res.json({ data: r.rows, statuses: LINK_STATUSES });
});
investorLinksRouter.get("/leads/:lid/investors", async (req, res) => {
  if (!UUID.test(req.params.lid)) return res.status(400).json({ error: "Invalid opportunity" });
  const r = await query(`${SELECT} WHERE x.lead_id = $1 AND ${await visible()} ORDER BY x.is_final DESC, i.name`, [req.params.lid]);
  res.json({ data: r.rows, statuses: LINK_STATUSES });
});

async function checkTargets(b: any, res: any): Promise<boolean> {
  if (!UUID.test(b.investor_id || "") || !UUID.test(b.client_id || "")) { res.status(400).json({ error: "Pick the investor and the company" }); return false; }
  if (b.lead_id && !UUID.test(b.lead_id)) { res.status(400).json({ error: "Invalid opportunity" }); return false; }
  const ok = (await query(`SELECT 1 FROM clients c WHERE c.id = $1 AND EXISTS (SELECT 1 FROM client_verticals cv WHERE cv.client_id = c.id AND cv.vertical = ANY($2))`, [b.client_id, await visibleIds()])).rowCount;
  if (!ok) { res.status(404).json({ error: "Company not found" }); return false; }
  if (b.lead_id) {
    const l = (await query(`SELECT 1 FROM leads l WHERE l.id = $1 AND l.client_id = $2 AND l.stage <> 'deleted' AND ${deskSql("l")}`, [b.lead_id, b.client_id])).rowCount;
    if (!l) { res.status(400).json({ error: "That opportunity isn't this company's (or not on your desks)" }); return false; }
  }
  return true;
}

investorLinksRouter.post("/investor-links", async (req, res) => {
  try {
    if (isReadOnlyRole(req.user?.role)) return res.status(403).json({ error: "Your role is view-only" });
    const b = req.body || {};
    if (!(await checkTargets(b, res))) return;
    const status = LINK_STATUSES.includes(b.status) ? b.status : "Approached";
    const r = await query(`INSERT INTO investor_links (investor_id, client_id, lead_id, status, is_final, amount_cr, note, final_by, final_at, created_by, created_by_name)
        VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)
        ON CONFLICT (investor_id, client_id, COALESCE(lead_id, '00000000-0000-0000-0000-000000000000'::uuid)) DO UPDATE SET status=EXCLUDED.status, is_final=EXCLUDED.is_final,
          amount_cr=COALESCE(EXCLUDED.amount_cr, investor_links.amount_cr), note=COALESCE(EXCLUDED.note, investor_links.note), updated_at=now()
        RETURNING *`,
      [b.investor_id, b.client_id, b.lead_id || null, status, !!b.is_final, num(b.amount_cr), clean(b.note), b.is_final ? req.user?.name : null, b.is_final ? new Date() : null, req.user?.id || null, req.user?.name || null]);
    await logAudit({ entityType: "investor_link", entityId: r.rows[0].id, action: "CREATE", userId: req.user?.id, userName: req.user?.name, userRole: req.user?.role, after: r.rows[0], recordDisplay: "Investor linked to company" } as any);
    if (b.lead_id && b.is_final) await finalNote(b.lead_id, r.rows[0].id, req.user?.name);
    res.status(201).json((await query(`${SELECT} WHERE x.id=$1`, [r.rows[0].id])).rows[0]);
  } catch (e: any) { res.status(500).json({ error: e.message }); }
});

investorLinksRouter.patch("/investor-links/:id", async (req, res) => {
  try {
    if (isReadOnlyRole(req.user?.role)) return res.status(403).json({ error: "Your role is view-only" });
    if (!UUID.test(req.params.id)) return res.status(400).json({ error: "Invalid link" });
    const prev = (await query(`SELECT x.* FROM investor_links x WHERE x.id=$1 AND ${await visible()}`, [req.params.id])).rows[0];
    if (!prev) return res.status(404).json({ error: "Not found" });
    const b = { ...prev, ...req.body };
    if (req.body.lead_id !== undefined && !(await checkTargets(b, res))) return;
    const becameFinal = !!b.is_final && !prev.is_final;
    const r = await query(`UPDATE investor_links SET lead_id=$2, status=$3, is_final=$4, amount_cr=$5, note=$6,
        final_by = CASE WHEN $4 AND NOT is_final THEN $7 WHEN NOT $4 THEN NULL ELSE final_by END,
        final_at = CASE WHEN $4 AND NOT is_final THEN now() WHEN NOT $4 THEN NULL ELSE final_at END, updated_at=now() WHERE id=$1 RETURNING *`,
      [prev.id, b.lead_id || null, LINK_STATUSES.includes(b.status) ? b.status : prev.status, !!b.is_final, num(b.amount_cr), clean(b.note), req.user?.name || null]);
    await logAudit({ entityType: "investor_link", entityId: prev.id, action: "UPDATE", userId: req.user?.id, userName: req.user?.name, userRole: req.user?.role, before: prev, after: r.rows[0], recordDisplay: "Investor link" } as any);
    if (becameFinal && b.lead_id) await finalNote(b.lead_id, prev.id, req.user?.name);
    res.json((await query(`${SELECT} WHERE x.id=$1`, [prev.id])).rows[0]);
  } catch (e: any) { res.status(500).json({ error: e.message }); }
});

investorLinksRouter.delete("/investor-links/:id", async (req, res) => {
  if (isReadOnlyRole(req.user?.role)) return res.status(403).json({ error: "Your role is view-only" });
  if (!UUID.test(req.params.id)) return res.status(400).json({ error: "Invalid link" });
  const prev = (await query(`SELECT x.* FROM investor_links x WHERE x.id=$1 AND ${await visible()}`, [req.params.id])).rows[0];
  if (!prev) return res.status(404).json({ error: "Not found" });
  await query("DELETE FROM investor_links WHERE id=$1", [prev.id]);
  await logAudit({ entityType: "investor_link", entityId: prev.id, action: "DELETE", userId: req.user?.id, userName: req.user?.name, userRole: req.user?.role, before: prev, recordDisplay: "Investor unlinked" } as any);
  res.json({ ok: true });
});

/** "Final investor" goes into the opportunity's history. */
async function finalNote(leadId: string, linkId: string, by?: string) {
  await query(`INSERT INTO interactions (type, lead_id, client_id, vertical, title, summary, source, created_by_name)
    SELECT 'Note', l.id, l.client_id, l.vertical, 'Final investor', i.name || ' tagged as a final investor' || COALESCE(' — ₹' || x.amount_cr || ' Cr', ''), 'system', $3
      FROM investor_links x JOIN investors i ON i.id = x.investor_id JOIN leads l ON l.id = $1 WHERE x.id = $2`, [leadId, linkId, by || "System"]).catch(() => {});
}

// Investor activity — Quick Log entries are saved on the investor's party record (clients row, see parties.ts)
investorLinksRouter.get("/investors/:iid/activity", async (req, res) => {
  if (!UUID.test(req.params.iid)) return res.status(400).json({ error: "Invalid investor" });
  let inv = (await query("SELECT id, client_id FROM investors WHERE id=$1", [req.params.iid])).rows[0];
  if (!inv) return res.status(404).json({ error: "Investor not found" });
  if (!inv.client_id) { await linkInvestor(inv.id).catch(() => {}); inv = (await query("SELECT id, client_id FROM investors WHERE id=$1", [inv.id])).rows[0]; }
  const r = inv.client_id ? await query(`SELECT id, type, title, summary, occurred_at, created_by_name, source, next_follow_up FROM interactions WHERE client_id=$1 ORDER BY occurred_at DESC LIMIT 50`, [inv.client_id]) : { rows: [] };
  res.json({ client_id: inv.client_id, data: r.rows });
});
