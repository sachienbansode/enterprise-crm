import { lastEditorSql } from "../lib/updatedBy";
import { rejectInvalid } from "../lib/fieldRules";
import { recordNoteChange } from "./notes";
import { Router } from "express";
import { query } from "../lib/db";
import { logAudit } from "../lib/audit";
import { checkStageMove, noteStageChange, stageLabelOf } from "../lib/stageFlow";
import { visibleNames, visibleIds, ownRecordsUserId, deskSql, userDesks } from "../lib/visibility";


// "₹4,800 Cr" / "₹85 L" / "12 M" / "50000000" → rupees, so value sorts numerically (text sort put ₹500 Cr above ₹1,200 Cr)
const VALUE_RUPEES = `(SELECT CASE WHEN m IS NULL THEN NULL ELSE m[1]::numeric * CASE
    WHEN lower(coalesce(m[2],'')) LIKE 'cr%' THEN 10000000 WHEN lower(coalesce(m[2],'')) LIKE 'l%' THEN 100000
    WHEN lower(coalesce(m[2],'')) LIKE 'm%' THEN 1000000 WHEN lower(coalesce(m[2],'')) = 'k' THEN 1000 ELSE 1 END END
  FROM (SELECT regexp_match(replace(d.value, ',', ''), '([0-9]+(?:\\.[0-9]+)?)\\s*(crores?|cr|lakhs?|lacs?|l|mn|million|m|k)?', 'i') AS m) x)`;

// Next deal code after the highest existing one for the vertical (a count-based number could repeat a code)
export async function nextDealCode(vertical: string): Promise<string> {
  const prefix = vertical === "Retail Broking" ? "RB-D" : vertical === "Corporate Broking" ? "CB-D" : vertical === "Investment Banking" ? "IB-D" : vertical === "AIF" ? "AIF-D" : vertical === "AMC" ? "AMC-D" : "IE-D";
  const r = await query(`SELECT COALESCE(MAX(substring(deal_code FROM '^' || $1 || '([0-9]+)$')::int), 0) AS n FROM deals`, [prefix]);
  return `${prefix}${String(Number(r.rows[0].n) + 1).padStart(3, "0")}`;
}

const router = Router();

// Junior RM: only their own records — any /:id route on someone else's record answers "not found"
router.param("id", async (req, res, next, id) => {
  const own = ownRecordsUserId();
  if (!own || !/^[0-9a-f-]{36}$/i.test(String(id))) return next();
  try {
    const r = await query("SELECT 1 FROM deals WHERE id=$1 AND (rm_id=$2 OR created_by=$2)", [id, own]);
    if (!r.rows.length) return res.status(404).json({ error: "Not found, or not one of your records" });
    next();
  } catch (e: any) { res.status(500).json({ error: e.message }); }
});

// GET /api/deals — list with filters and pagination
router.get("/", async (req, res) => {
  try {
    const { vertical, stage, type, search, client_id, sort_by = "updated_at_desc", page = "1", limit = "50" } = req.query as Record<string, string>;
    const pageNum = parseInt(page, 10);
    const pageSize = Math.min(parseInt(limit, 10), 100);
    const offset = (pageNum - 1) * pageSize;

    let where = "WHERE 1=1";
    const params: any[] = [];
    params.push(await visibleNames("deals")); where += ` AND d.vertical = ANY($${params.length})`; // hidden verticals/modules
    if (userDesks()) where += ` AND (d.lead_id IS NULL OR EXISTS (SELECT 1 FROM leads x WHERE x.id = d.lead_id AND ${deskSql("x")}))`;   // IB desk roles: mandates from their desks
    const own = ownRecordsUserId(); // Junior RM: own records only
    if (own) { params.push(own); where += ` AND (d.rm_id = $${params.length} OR d.created_by = $${params.length})`; }

    if (vertical) { params.push(vertical); where += ` AND d.vertical = $${params.length}`; }
    if (stage) { params.push(stage); where += ` AND d.stage = $${params.length}`; }
    if (type) { params.push(type); where += ` AND d.type = $${params.length}`; }
    if (client_id) { params.push(client_id); where += ` AND d.client_id = $${params.length}`; }
    if (search) {
      params.push(`%${search}%`);
      where += ` AND (d.deal_code ILIKE $${params.length} OR d.name ILIKE $${params.length})`;
    }

    const countResult = await query(`SELECT COUNT(*) FROM deals d ${where}`, params);
    const total = parseInt(countResult.rows[0].count, 10);

    params.push(pageSize, offset);
    const result = await query(
      `SELECT d.*, u.name as rm_name, c.name as client_name, c.client_code, ${lastEditorSql("d", { createdBy: "d.created_by_name" })} AS updated_by_name,
              (SELECT l.lead_code FROM leads l WHERE l.id = d.lead_id) AS lead_code,
              (SELECT l.value_estimate FROM leads l WHERE l.id = d.lead_id) AS lead_value, (SELECT l.id FROM leads l WHERE l.id = d.lead_id) AS lead_ref_id
        FROM deals d
        LEFT JOIN users u ON d.rm_id = u.id
        LEFT JOIN clients c ON d.client_id = c.id
        ${where}
        ORDER BY ${
          sort_by === "updated_at_desc" ? "d.updated_at DESC NULLS LAST, d.created_at DESC" :
          sort_by === "name_asc"        ? "d.name ASC" :
          sort_by === "value_desc"      ? `${VALUE_RUPEES} DESC NULLS LAST, d.created_at DESC` :
          sort_by === "stage_asc"       ? "d.stage ASC, d.created_at DESC" :
                                          "d.deal_date DESC NULLS LAST, d.created_at DESC" // Newest First = the deal's date shown in the list
        }
        LIMIT $${params.length - 1} OFFSET $${params.length}`,
      params,
    );

    res.json({ data: result.rows, total, page: pageNum, pageSize });
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

// GET /api/deals/stats — aggregate stats by vertical
router.get("/stats", async (req, res) => {
  try {
    const byVertical = await query(
      `SELECT vertical, COUNT(*) as count, stage FROM deals WHERE vertical = ANY($1) GROUP BY vertical, stage ORDER BY vertical, stage`, [await visibleNames("deals")],
    );
    res.json({ byVertical: byVertical.rows });
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

// GET /api/deals/:id — single deal
router.get("/:id", async (req, res) => {
  try {
    const result = await query(
      `SELECT d.*, u.name as rm_name, c.name as client_name, c.client_code, ${lastEditorSql("d", { createdBy: "d.created_by_name" })} AS updated_by_name,
              (SELECT l.lead_code FROM leads l WHERE l.id = d.lead_id) AS lead_code,
              (SELECT l.value_estimate FROM leads l WHERE l.id = d.lead_id) AS lead_value, (SELECT l.id FROM leads l WHERE l.id = d.lead_id) AS lead_ref_id
        FROM deals d
        LEFT JOIN users u ON d.rm_id = u.id
        LEFT JOIN clients c ON d.client_id = c.id
        WHERE d.id = $1`,
      [req.params.id],
    );
    if (!result.rows.length) return res.status(404).json({ error: "Deal not found" });
    res.json(result.rows[0]);
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

// PATCH /api/deals/:id — full update
// Kind-specific details (issue size, exchange, role, scheme…) as a flat object of short values
function detailsJson(v: any): string | null {
  if (!v || typeof v !== "object" || Array.isArray(v)) return null;
  const out: Record<string, string | number | boolean> = {};
  for (const [k, x] of Object.entries(v).slice(0, 40)) {
    if (!/^[a-z0-9_]{1,40}$/.test(k) || x === "" || x === null || x === undefined) continue;
    if (typeof x === "number" || typeof x === "boolean") out[k] = x; else out[k] = String(x).slice(0, 500);
  }
  return JSON.stringify(out);
}
router.patch("/:id", async (req, res) => {
  try {
    const { name, stage, notes, rm_id, value, type, deal_type, client_id, expected_close, deal_date, updated_by } = req.body;
    const current = await query("SELECT * FROM deals WHERE id=$1", [req.params.id]);
    if (!current.rows.length) return res.status(404).json({ error: "Deal not found" });
    const prev = current.rows[0];
    if (rejectInvalid(res, req.body || {}, [{ k: "expected_close", label: "Expected close", kind: "date" }, { k: "deal_date", label: "Deal date", kind: "date" }, { k: "value", label: "Deal value", kind: "number" }], prev)) return;
    if (notes !== undefined) await recordNoteChange("deal", prev.id, prev.notes, notes, req.user || {});   // notes are append-only (trail)
    const stageChanged = !!stage && stage !== prev.stage;
    let flow: any = { ok: true, path: prev.stage_path || {}, skipped: [] };
    if (stageChanged) {
      flow = await checkStageMove("deal", prev.vertical, prev.stage, stage, prev.stage_path, !!req.body.skip_confirmed, req.user?.name || "System", req.body.stage_comment);
      if (!flow.ok) return res.status(flow.status).json(flow.body);
    }

    const result = await query(
      `UPDATE deals SET
        name = COALESCE($1, name),
        stage = COALESCE($2, stage),
        notes = COALESCE($3, notes),
        rm_id = COALESCE($4, rm_id),
        value = COALESCE($5, value),
        type = COALESCE($6, type),
        deal_type = COALESCE($7, deal_type),
        client_id = COALESCE($8, client_id),
        expected_close = COALESCE($9, expected_close),
        deal_date = COALESCE($10, deal_date),
        details = CASE WHEN $12::jsonb IS NULL THEN details ELSE $12::jsonb END,
        stage_path = $13::jsonb,
        updated_at = NOW()
        WHERE id = $11 RETURNING *`,
      [name, stage, notes, rm_id, value, type, deal_type, client_id, expected_close || null, deal_date || null, req.params.id, detailsJson(req.body.details), JSON.stringify(flow.path || {})],
    );
    if (stageChanged) await noteStageChange("deal", req.params.id, req.user, { from: await stageLabelOf("deal", prev.vertical, prev.stage), to: flow.target || await stageLabelOf("deal", prev.vertical, stage), skipped: flow.skipped, comment: req.body.stage_comment });
    // NC-26: tell the linked opportunity when the deal value changes
    const after = result.rows[0];
    if (prev.lead_id && value != null && String(value).trim() !== String(prev.value ?? "").trim()) {
      await query(`INSERT INTO entity_comments (entity_type, entity_id, user_id, user_name, body) VALUES ('lead', $1, $2, $3, $4)`,
        [prev.lead_id, req.user?.id || null, req.user?.name || "System", `${prev.deal_code} value changed: ${prev.value || "—"} → ${after.value || "—"}`]).catch(() => {});
    }

    await logAudit({
      entityType: "deal",
      entityId: req.params.id,
      entityCode: prev.deal_code,
      action: "UPDATE",
      userName: req.user?.name || updated_by || "System",
      userId: req.user?.id,
      userRole: req.user?.role,
      recordDisplay: `${prev.name} (${prev.deal_code})`,
      before: prev,
      after: result.rows[0],
    });

    res.json(result.rows[0]);
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

// Helper: reject future dates
function isFutureDate(d: string | undefined): boolean {
  if (!d) return false;
  const parsed = new Date(d);
  return !isNaN(parsed.getTime()) && parsed > new Date();
}

// POST /api/deals — create deal
router.post("/", async (req, res) => {
  try {
    // only in a vertical this user works in (e.g. an AMC-only user can't open broking deals)
    if (rejectInvalid(res, req.body || {}, [{ k: "expected_close", label: "Expected close", kind: "date" }, { k: "deal_date", label: "Deal date", kind: "date" }, { k: "value", label: "Deal value", kind: "number" }])) return;
    if (req.body?.vertical && !(await visibleNames("deals")).includes(String(req.body.vertical))) return res.status(403).json({ error: `You don't have access to ${req.body.vertical}` });
    const { name, vertical, type, deal_type, value, stage, client_id, rm_id, notes, deal_date, expected_close } = req.body;
    if (isFutureDate(deal_date)) return res.status(400).json({ error: "Deal date cannot be in the future." });

    const flow = await checkStageMove("deal", vertical, null, stage || "Active", {}, !!req.body.skip_confirmed, req.user?.name || "System", req.body.stage_comment);
    if (!flow.ok) return res.status(flow.status).json(flow.body);
    const deal_code = await nextDealCode(vertical);

    const result = await query(
      `INSERT INTO deals (deal_code, name, vertical, type, deal_type, value, stage, client_id, rm_id, notes, deal_date, expected_close, created_by, created_by_name, details, stage_path)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,CURRENT_DATE,$11,$12,$13,COALESCE($14::jsonb,'{}'::jsonb),$15::jsonb) RETURNING *`,
      [deal_code, name, vertical, type || null, deal_type || null, value || null, stage || "Active", client_id || null, rm_id || null, notes || null, expected_close || null, req.user?.id || null, req.user?.name || null, detailsJson(req.body.details), JSON.stringify(flow.path)],
    );
    await noteStageChange("deal", result.rows[0].id, req.user, { from: "New", to: flow.target || stage || "Active", skipped: flow.skipped, comment: req.body.stage_comment });

    await logAudit({
      entityType: "deal",
      entityId: result.rows[0].id,
      entityCode: deal_code,
      action: "CREATE",
      userId: req.user?.id,
      userName: req.user?.name,
      userRole: req.user?.role,
      recordDisplay: `${name} (${deal_code}) — ${vertical}`,
      after: result.rows[0],
    });

    res.status(201).json(result.rows[0]);
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

// DELETE /api/deals/:id — soft-delete deal
router.delete("/:id", async (req, res) => {
  try {
    const existing = await query("SELECT * FROM deals WHERE id=$1", [req.params.id]);
    if (!existing.rows.length) return res.status(404).json({ error: "Deal not found" });
    const deal = existing.rows[0];
    await query("UPDATE deals SET stage='deleted', updated_at=NOW() WHERE id=$1", [req.params.id]);
    await logAudit({
      entityType: "deal",
      entityId: req.params.id,
      entityCode: deal.deal_code,
      action: "DELETE",
      userName: req.body?.deleted_by || "System",
      recordDisplay: `${deal.deal_code} (${deal.name}) — ${deal.vertical}`,
      before: deal,
    });
    res.json({ ok: true });
  } catch (err: any) { res.status(500).json({ error: err.message }); }
});

export default router;
