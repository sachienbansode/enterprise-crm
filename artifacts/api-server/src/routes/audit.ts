import { Router } from "express";
import { query } from "../lib/db";
import { requireExport, sendCsv } from "../lib/csvExport";

const router = Router();

function buildWhereClause(q: Record<string, string>) {
  const { entity_type, entity_id, entity_code, user_id, action, search, from_date, to_date } = q;
  const params: any[] = [];
  const conditions: string[] = [];

  if (entity_type) {
    params.push(entity_type);
    conditions.push(`entity_type = $${params.length}`);
  }
  if (entity_id) {
    params.push(entity_id);
    conditions.push(`entity_id::text = $${params.length}`);
  }
  if (entity_code) {
    params.push(`%${entity_code}%`);
    conditions.push(`entity_code ILIKE $${params.length}`);
  }
  if (user_id) {
    params.push(user_id);
    conditions.push(`user_id = $${params.length}`);
  }
  if (action) {
    params.push(action);
    conditions.push(`action = $${params.length}`);
  }
  if (search) {
    params.push(`%${search}%`);
    conditions.push(
      `(user_name ILIKE $${params.length} OR record_display ILIKE $${params.length} OR action ILIKE $${params.length} OR entity_code ILIKE $${params.length} OR details ILIKE $${params.length})`,
    );
  }
  if (from_date) {
    params.push(from_date);
    conditions.push(`created_at >= $${params.length}::date`);
  }
  if (to_date) {
    params.push(to_date);
    conditions.push(`created_at < ($${params.length}::date + interval '1 day')`);
  }

  return { where: conditions.length ? `WHERE ${conditions.join(" AND ")}` : "", params };
}

const SELECT_COLS = `
  id, entity_type, entity_id, entity_code, user_id, user_name, user_role,
  action, details, old_value, new_value, changed_fields, record_display,
  ip_address, created_at
`;

// GET /api/audit-logs — paginated
router.get("/", async (req, res) => {
  try {
    const qs = req.query as Record<string, string>;
    const page = Math.max(1, parseInt(qs.page || "1", 10));
    const pageSize = Math.min(parseInt(qs.limit || "50", 10), 200);
    const offset = (page - 1) * pageSize;

    const { where, params } = buildWhereClause(qs);

    const countResult = await query(`SELECT COUNT(*) FROM audit_logs ${where}`, params);
    const total = parseInt(countResult.rows[0].count, 10);

    const dataParams = [...params, pageSize, offset];
    const result = await query(
      `SELECT ${SELECT_COLS} FROM audit_logs ${where}
       ORDER BY created_at DESC
       LIMIT $${dataParams.length - 1} OFFSET $${dataParams.length}`,
      dataParams,
    );

    res.json({
      data: result.rows,
      total,
      page,
      pageSize,
      totalPages: Math.ceil(total / pageSize),
    });
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

// GET /api/audit-logs/export — full CSV (no pagination, max 10000 rows)
router.get("/export", requireExport, async (req, res) => {
  try {
    const qs = req.query as Record<string, string>;
    const { where, params } = buildWhereClause(qs);

    const dataParams = [...params, 10000];
    const result = await query(
      `SELECT ${SELECT_COLS} FROM audit_logs ${where}
       ORDER BY created_at DESC
       LIMIT $${dataParams.length}`,
      dataParams,
    );

    const rows = result.rows;

    const headers = [
      "Timestamp", "Entity Type", "Entity Code", "Record", "Action", "Details",
      "User", "Role", "User ID", "Entity ID",
      "Changed Fields", "Before (JSON)", "After (JSON)", "IP Address",
    ];

    const data = rows.map((r) => [
      r.created_at, r.entity_type, r.entity_code, r.record_display, r.action, r.details, r.user_name, r.user_role, r.user_id, r.entity_id,
      r.changed_fields ? (Array.isArray(r.changed_fields) ? r.changed_fields : JSON.parse(r.changed_fields)).join("; ") : "",
      r.old_value ?? "", r.new_value ?? "", r.ip_address,
    ]);
    const timestamp = new Date().toISOString().replace(/[:.]/g, "-").slice(0, 19);
    await sendCsv(req, res, { screen: "audit-log", filename: `audit-log-${timestamp}.csv`, head: headers, rows: data });
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

export default router;
