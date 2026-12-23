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
// One row per investor / lender pitched for a transaction: pitch → evaluation → decision (rejected / approved part / approved full) → commitment → money in.
export const LINK_STATUSES = ["Identified", "Pitched", "Meeting held", "Under evaluation", "Due diligence", "Term sheet", "Approved – partial", "Approved – full",
  "Rejected", "Committed", "Invested / Disbursed", "Withdrawn", "Existing investor"];
export const REJECT_REASONS = ["Valuation mismatch", "Ticket size", "Sector / mandate fit", "Business stage", "Financials / credit", "Promoter / governance", "Security / collateral",
  "Pricing / terms", "Timing", "Already exposed", "No response", "Other"];
export const INSTRUMENTS = ["Equity", "CCPS", "CCD", "NCD", "Term loan", "Working capital", "Structured / mezzanine", "Construction finance", "LRD", "Bonds", "IPO anchor / QIB", "Other"];
const APPROVED = ["Approved – partial", "Approved – full", "Committed", "Invested / Disbursed"];
const OLD: Record<string, string> = { Approached: "Pitched", Interested: "Under evaluation", "In discussion": "Meeting held", Invested: "Invested / Disbursed", Declined: "Rejected" };
const LENDER: Record<string, string> = { "To approach": "Identified", Approached: "Pitched", Interested: "Under evaluation", "Meeting held": "Meeting held", "Heads of Terms": "Term sheet",
  "Due diligence": "Due diligence", Sanctioned: "Approved – full", Declined: "Rejected" };
const clean = (v: any) => { const s = v == null ? "" : String(v).trim(); return s || null; };
const dt = (v: any) => { const t = v == null ? "" : String(v).slice(0, 10); return /^\d{4}-\d{2}-\d{2}$/.test(t) ? t : null; };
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
  for (const c of ["pitched_on date", "requested_cr numeric", "approved_cr numeric", "decision_on date", "reject_reason varchar(60)", "instrument varchar(40)",
    "valuation_cr numeric", "terms text", "next_step text", "next_step_date date", "contact_person varchar(160)"]) await query(`ALTER TABLE investor_links ADD COLUMN IF NOT EXISTS ${c}`);
  for (const [a, b] of Object.entries(OLD)) await query("UPDATE investor_links SET status=$2 WHERE status=$1", [a, b]);
  await query("UPDATE investor_links SET approved_cr = amount_cr WHERE approved_cr IS NULL AND amount_cr IS NOT NULL AND status = ANY($1)", [APPROVED]);
}

/** Amount the company is raising on this opportunity (the desk's value field, ₹ crore). */
async function requestedFor(leadId?: string | null): Promise<number | null> {
  if (!leadId) return null;
  const r = (await query(`SELECT l.business_line,
      (SELECT potential_raise_cr FROM ib_equity_opportunities WHERE lead_id=l.id) AS eq, (SELECT mandate_amount_cr FROM ib_debt_mandates WHERE lead_id=l.id) AS debt,
      (SELECT deal_size_cr FROM ib_re_deals WHERE lead_id=l.id) AS re, (SELECT deal_size_cr FROM ib_ecm_opportunities WHERE lead_id=l.id) AS ecm FROM leads l WHERE l.id=$1`, [leadId]).catch(() => ({ rows: [] as any[] }))).rows[0];
  if (!r) return null;
  const v = ({ ib_eq: r.eq, ib_debt: r.debt, ib_re: r.re, ib_ecm: r.ecm } as any)[r.business_line];
  return v == null ? null : Number(v);
}
/** Check the decision fields and work out partial / full approval from the amounts. Returns an error or null. */
function decide(b: any, requested: number | null): string | null {
  b.status = OLD[b.status] || b.status;
  if (!LINK_STATUSES.includes(b.status)) b.status = "Pitched";
  b.approved_cr = num(b.approved_cr); b.requested_cr = num(b.requested_cr) ?? requested;
  if (b.status === "Rejected" && !clean(b.reject_reason)) return "Pick why the investor rejected";
  if (b.status !== "Rejected") b.reject_reason = null;
  if (["Approved – partial", "Approved – full"].includes(b.status) || (b.approved_cr != null && b.approved_cr > 0 && !APPROVED.includes(b.status) && b.status !== "Withdrawn")) {
    if (b.approved_cr == null || b.approved_cr <= 0) return "Enter the approved amount (₹ Cr)";
    const req = b.requested_cr;
    b.status = req != null && b.approved_cr >= req ? "Approved – full" : "Approved – partial";
  }
  if (APPROVED.includes(b.status) && !b.decision_on) b.decision_on = new Date().toISOString().slice(0, 10);
  if (b.status === "Rejected" && !b.decision_on) b.decision_on = new Date().toISOString().slice(0, 10);
  if (b.status === "Pitched" && !b.pitched_on) b.pitched_on = new Date().toISOString().slice(0, 10);
  return null;
}
/** Totals for one opportunity: requested, approved, committed, shortfall, counts. */
function summarize(rows: any[], requested: number | null) {
  const sum = (f: (r: any) => boolean, k = "approved_cr") => rows.filter(f).reduce((a, r) => a + (Number(r[k]) || 0), 0);
  const approved = sum(r => APPROVED.includes(r.status));
  const committed = sum(r => ["Committed", "Invested / Disbursed"].includes(r.status));
  const count = (st: string[]) => rows.filter(r => st.includes(r.status)).length;
  return { requested, approved, committed, final: sum(r => r.is_final), coverage_pct: requested ? Math.round((approved / requested) * 100) : null,
    shortfall: requested != null ? Math.max(0, requested - approved) : null, pitched: rows.filter(r => r.status !== "Identified").length,
    in_play: count(["Pitched", "Meeting held", "Under evaluation", "Due diligence", "Term sheet"]), rejected: count(["Rejected"]),
    approved_partial: count(["Approved – partial"]), approved_full: count(["Approved – full"]), committed_n: count(["Committed", "Invested / Disbursed"]), withdrawn: count(["Withdrawn"]) };
}

const SELECT = `SELECT x.*, i.name AS investor_name, i.investor_type, i.city AS investor_city, i.client_id AS investor_client_id,
                       c.name AS company_name, c.client_code, l.lead_code, l.name AS opportunity_name, l.business_line, l.vertical AS lead_vertical
                  FROM investor_links x JOIN investors i ON i.id = x.investor_id JOIN clients c ON c.id = x.client_id LEFT JOIN leads l ON l.id = x.lead_id`;
// company visible to the user (IB company) and, when an opportunity is set, on one of the user's desks
const visible = async (alias = "x") => `EXISTS (SELECT 1 FROM client_verticals cv WHERE cv.client_id = ${alias}.client_id AND cv.vertical = ANY('{${(await visibleIds()).join(",")}}'))
  AND (${alias}.lead_id IS NULL OR EXISTS (SELECT 1 FROM leads l2 WHERE l2.id = ${alias}.lead_id AND ${deskSql("l2")}))`;

investorLinksRouter.get("/investor-link-options", (_req, res) => res.json({ statuses: LINK_STATUSES, reasons: REJECT_REASONS, instruments: INSTRUMENTS }));

investorLinksRouter.get("/investors/:iid/links", async (req, res) => {
  if (!UUID.test(req.params.iid)) return res.status(400).json({ error: "Invalid investor" });
  const r = await query(`${SELECT} WHERE x.investor_id = $1 AND ${await visible()} ORDER BY x.is_final DESC, x.updated_at DESC`, [req.params.iid]);
  res.json({ data: r.rows, statuses: LINK_STATUSES, reasons: REJECT_REASONS, instruments: INSTRUMENTS });
});
investorLinksRouter.get("/companies/:cid/investors", async (req, res) => {
  if (!UUID.test(req.params.cid)) return res.status(400).json({ error: "Invalid company" });
  const r = await query(`${SELECT} WHERE x.client_id = $1 AND ${await visible()} ORDER BY l.lead_code NULLS LAST, x.is_final DESC, i.name`, [req.params.cid]);
  const byLead: Record<string, any> = {};
  for (const lid of [...new Set(r.rows.filter((x: any) => x.lead_id).map((x: any) => x.lead_id as string))]) byLead[lid] = summarize(r.rows.filter((x: any) => x.lead_id === lid), await requestedFor(lid));
  res.json({ data: r.rows, summaries: byLead, statuses: LINK_STATUSES, reasons: REJECT_REASONS, instruments: INSTRUMENTS });
});
investorLinksRouter.get("/leads/:lid/investors", async (req, res) => {
  if (!UUID.test(req.params.lid)) return res.status(400).json({ error: "Invalid opportunity" });
  const r = await query(`${SELECT} WHERE x.lead_id = $1 AND ${await visible()} ORDER BY x.is_final DESC,
      array_position(ARRAY['Invested / Disbursed','Committed','Approved – full','Approved – partial','Term sheet','Due diligence','Under evaluation','Meeting held','Pitched','Identified','Withdrawn','Rejected']::text[], x.status::text), i.name`, [req.params.lid]);
  const requested = await requestedFor(req.params.lid);
  // lenders typed on the desk form (Debt / Real Estate) that are not in this mapping yet
  const mapped = new Set(r.rows.map((x: any) => String(x.investor_name).toLowerCase()));
  const deskLenders = (await query("SELECT lender_name, status, note FROM ib_deal_lenders WHERE lead_id=$1 ORDER BY sort", [req.params.lid]).catch(() => ({ rows: [] as any[] }))).rows
    .filter((d: any) => !mapped.has(String(d.lender_name).toLowerCase())).map((d: any) => ({ ...d, maps_to: Object.entries(LENDER).find(([k]) => k.toLowerCase() === String(d.status || "").toLowerCase())?.[1] || "Pitched" }));
  res.json({ data: r.rows, summary: summarize(r.rows, requested), desk_lenders: deskLenders, statuses: LINK_STATUSES, reasons: REJECT_REASONS, instruments: INSTRUMENTS });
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
    const err = decide(b, await requestedFor(b.lead_id)); if (err) return res.status(400).json({ error: err });
    const r = await query(`INSERT INTO investor_links (investor_id, client_id, lead_id, status, is_final, amount_cr, note, final_by, final_at, created_by, created_by_name,
          pitched_on, requested_cr, approved_cr, decision_on, reject_reason, instrument, valuation_cr, terms, next_step, next_step_date, contact_person)
        VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21,$22)
        ON CONFLICT (investor_id, client_id, COALESCE(lead_id, '00000000-0000-0000-0000-000000000000'::uuid)) DO UPDATE SET status=EXCLUDED.status, is_final=EXCLUDED.is_final,
          approved_cr=COALESCE(EXCLUDED.approved_cr, investor_links.approved_cr), note=COALESCE(EXCLUDED.note, investor_links.note),
          pitched_on=COALESCE(investor_links.pitched_on, EXCLUDED.pitched_on), updated_at=now()
        RETURNING *`,
      [b.investor_id, b.client_id, b.lead_id || null, b.status, !!b.is_final, b.approved_cr, clean(b.note), b.is_final ? req.user?.name : null, b.is_final ? new Date() : null, req.user?.id || null, req.user?.name || null,
       dt(b.pitched_on), b.requested_cr, b.approved_cr, dt(b.decision_on), clean(b.reject_reason), clean(b.instrument), num(b.valuation_cr), clean(b.terms), clean(b.next_step), dt(b.next_step_date), clean(b.contact_person)]);
    await logAudit({ entityType: "investor_link", entityId: r.rows[0].id, action: "CREATE", userId: req.user?.id, userName: req.user?.name, userRole: req.user?.role, after: r.rows[0], recordDisplay: "Investor linked to company" } as any);
    if (b.lead_id) await decisionNote(b.lead_id, r.rows[0].id, null, r.rows[0], req.user?.name);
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
    const err = decide(b, await requestedFor(b.lead_id)); if (err) return res.status(400).json({ error: err });
    const r = await query(`UPDATE investor_links SET lead_id=$2, status=$3, is_final=$4, amount_cr=$5, note=$6,
        final_by = CASE WHEN $4 AND NOT is_final THEN $7 WHEN NOT $4 THEN NULL ELSE final_by END,
        final_at = CASE WHEN $4 AND NOT is_final THEN now() WHEN NOT $4 THEN NULL ELSE final_at END,
        pitched_on=$8, requested_cr=$9, approved_cr=$5, decision_on=$10, reject_reason=$11, instrument=$12, valuation_cr=$13, terms=$14, next_step=$15, next_step_date=$16, contact_person=$17,
        updated_at=now() WHERE id=$1 RETURNING *`,
      [prev.id, b.lead_id || null, b.status, !!b.is_final, b.approved_cr, clean(b.note), req.user?.name || null,
       dt(b.pitched_on), b.requested_cr, dt(b.decision_on), clean(b.reject_reason), clean(b.instrument), num(b.valuation_cr), clean(b.terms), clean(b.next_step), dt(b.next_step_date), clean(b.contact_person)]);
    await logAudit({ entityType: "investor_link", entityId: prev.id, action: "UPDATE", userId: req.user?.id, userName: req.user?.name, userRole: req.user?.role, before: prev, after: r.rows[0], recordDisplay: "Investor link" } as any);
    if (b.lead_id) await decisionNote(b.lead_id, prev.id, prev, r.rows[0], req.user?.name);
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

/** Decisions go into the opportunity's history: pitched, rejected (why), approved (how much of how much), committed, final. */
async function decisionNote(leadId: string, linkId: string, prev: any, now: any, by?: string) {
  const changed = !prev || prev.status !== now.status || Number(prev.approved_cr || 0) !== Number(now.approved_cr || 0) || (!!now.is_final && !prev.is_final);
  if (!changed) return;
  const inv = (await query("SELECT name FROM investors WHERE id=$1", [now.investor_id])).rows[0]?.name || "Investor";
  const amt = (v: any) => (v == null ? "" : `₹${Number(v).toLocaleString("en-IN")} Cr`);
  let text = `${inv}: ${now.status}`;
  if (now.status === "Rejected") text += ` — ${now.reject_reason || "no reason"}`;
  if (APPROVED.includes(now.status) && now.approved_cr != null) text += ` — ${amt(now.approved_cr)}${now.requested_cr ? ` of ${amt(now.requested_cr)} requested` : ""}`;
  if (now.is_final && (!prev || !prev.is_final)) text += " · ★ tagged as Final investor";
  await query(`INSERT INTO interactions (type, lead_id, client_id, vertical, title, summary, source, created_by_name)
    SELECT 'Note', l.id, l.client_id, l.vertical, $2, $3, 'system', $4 FROM leads l WHERE l.id = $1`,
    [leadId, now.is_final && (!prev || !prev.is_final) ? "Final investor" : "Investor update", text, by || "System"]).catch(() => {});
}

// Pitch one opportunity to several investors at once → one "Pitched" row each
investorLinksRouter.post("/investor-links/bulk", async (req, res) => {
  try {
    if (isReadOnlyRole(req.user?.role)) return res.status(403).json({ error: "Your role is view-only" });
    const b = req.body || {}; const ids: string[] = (Array.isArray(b.investor_ids) ? b.investor_ids : []).filter((x: any) => UUID.test(String(x))).slice(0, 200);
    if (!ids.length) return res.status(400).json({ error: "Pick at least one investor" });
    if (!(await checkTargets({ ...b, investor_id: ids[0] }, res))) return;
    const requested = await requestedFor(b.lead_id);
    let added = 0;
    for (const iid of ids) {
      const r = await query(`INSERT INTO investor_links (investor_id, client_id, lead_id, status, pitched_on, requested_cr, instrument, note, next_step, next_step_date, created_by, created_by_name)
          VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12) ON CONFLICT DO NOTHING RETURNING *`,
        [iid, b.client_id, b.lead_id || null, b.status === "Identified" ? "Identified" : "Pitched", dt(b.pitched_on) || new Date().toISOString().slice(0, 10), requested,
         clean(b.instrument), clean(b.note), clean(b.next_step), dt(b.next_step_date), req.user?.id || null, req.user?.name || null]);
      if (r.rows[0]) { added++; if (b.lead_id) await decisionNote(b.lead_id, r.rows[0].id, null, r.rows[0], req.user?.name); }
    }
    res.status(201).json({ added, skipped: ids.length - added });
  } catch (e: any) { res.status(500).json({ error: e.message }); }
});

// Add an investor / lender that isn't in the list yet, straight from the mapping (name + type)
investorLinksRouter.post("/investors/quick", async (req, res) => {
  try {
    if (isReadOnlyRole(req.user?.role)) return res.status(403).json({ error: "Your role is view-only" });
    const name = clean(req.body?.name); if (!name) return res.status(400).json({ error: "Enter the name" });
    const ex = (await query("SELECT * FROM investors WHERE lower(name)=lower($1) AND is_active", [name])).rows[0];
    if (ex) return res.json(ex);
    const r = await query("INSERT INTO investors (name, investor_type, created_by, created_by_name) VALUES ($1,$2,$3,$4) RETURNING *", [name, clean(req.body?.investor_type) || "Other", req.user?.id || null, req.user?.name || null]);
    await linkInvestor(r.rows[0].id, req.user?.name || "system").catch(() => {});
    res.status(201).json(r.rows[0]);
  } catch (e: any) { res.status(500).json({ error: e.message }); }
});

// Investor activity — Quick Log entries are saved on the investor's party record (clients row, see parties.ts)
investorLinksRouter.get("/investors/:iid/activity", async (req, res) => {
  if (!UUID.test(req.params.iid)) return res.status(400).json({ error: "Invalid investor" });
  let inv = (await query("SELECT id, client_id FROM investors WHERE id=$1", [req.params.iid])).rows[0];
  if (!inv) return res.status(404).json({ error: "Investor not found" });
  if (!inv.client_id) { await linkInvestor(inv.id).catch(() => {}); inv = (await query("SELECT id, client_id FROM investors WHERE id=$1", [inv.id])).rows[0]; }
  const r = inv.client_id ? await query(`SELECT id, type, title, summary, occurred_at, created_by_name, source, next_follow_up FROM interactions WHERE client_id=$1 ORDER BY occurred_at DESC LIMIT 50`, [inv.client_id]) : { rows: [] };
  res.json({ client_id: inv.client_id, data: r.rows });
});
