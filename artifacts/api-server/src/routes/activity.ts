import { Router } from "express";
import { query } from "../lib/db";
import { taskTrail, taskListWithTrail, TASK_VERB } from "../lib/taskEvents";
import { logAudit } from "../lib/audit";

// Activity timeline for a record: field edits (from the audit log), comments and document uploads,
// each with who did it and when.   GET  /api/activity/:type/:id
//                                   POST /api/activity/:type/:id/comments  { body }
const router = Router();
const TYPES = new Set(["lead", "deal"]);
const UUID = /^[0-9a-f-]{36}$/i;

// Field names worth showing, with friendly labels (everything else in the row is noise)
const LABELS: Record<string, string> = {
  name: "Name", stage: "Stage", priority: "Priority", status: "Status", value_estimate: "Estimated value", value: "Value",
  source: "Source", sub_source: "Sub-source", product: "Product", deal_type: "Deal type", type: "Type",
  assigned_rm_id: "Assigned RM", rm_id: "RM", client_id: "Linked client", expected_close: "Expected close", notes: "Notes",
  opportunity_type: "Opportunity type", next_action: "Next action", next_action_date: "Next action date", lost_reason: "Lost reason", lost_comment: "Lost comment",
  expected_fee: "Expected fee (₹)", probability: "Probability %",
};

router.get("/:type/:id", async (req, res) => {
  const { type, id } = req.params;
  if (!TYPES.has(type) || !UUID.test(id)) return res.status(400).json({ error: "Invalid record" });
  try {
    const [audit, comments, docs, users, clients] = await Promise.all([
      query(`SELECT id, user_name, user_role, details, old_value, new_value, changed_fields, created_at
               FROM audit_logs WHERE entity_type=$1 AND entity_id=$2 ORDER BY created_at DESC LIMIT 200`, [type, id]),
      query(`SELECT id, user_name, body, created_at FROM entity_comments WHERE entity_type=$1 AND entity_id=$2 ORDER BY created_at DESC`, [type, id]),
      query(`SELECT d.id, d.name, d.created_at, u.name AS user_name FROM documents d LEFT JOIN users u ON u.id = d.created_by
              WHERE ${type === "lead" ? "d.lead_id" : "d.deal_id"} = $1 ORDER BY d.created_at DESC`, [id]),
      query("SELECT id, name FROM users"),
      query("SELECT id, name FROM clients"),
    ]);
    const stages = await query("SELECT stage_id, label FROM pipeline_stages WHERE entity=$1", [type]);
    const col = type === "lead" ? "lead_id" : "deal_id";
    const [inter, tasks] = await Promise.all([
      query(`SELECT id, type, title, summary, source, occurred_at, created_by_name, meeting_id FROM interactions WHERE ${col}=$1 ORDER BY occurred_at DESC`, [id]),
      query(`SELECT id, title, due_date, status, owner_name, created_at, completed_at, created_by_name FROM tasks WHERE ${col}=$1`, [id]),
    ]);
    const stageLabel = Object.fromEntries(stages.rows.map(r => [r.stage_id, r.label]));
    const uName = Object.fromEntries(users.rows.map(u => [u.id, u.name]));
    const cName = Object.fromEntries(clients.rows.map(c => [c.id, c.name]));
    const show = (field: string, v: any) => {
      if (v === null || v === undefined || v === "") return "—";
      if (field === "assigned_rm_id" || field === "rm_id") return uName[v] || "—";
      if (field === "client_id") return cName[v] || "—";
      if (field === "stage") return stageLabel[v] || String(v);
      if (field === "next_action_date") return new Date(v).toLocaleDateString("en-IN", { day: "2-digit", month: "short", year: "numeric" });
      if (field === "expected_fee") return "₹" + Number(v).toLocaleString("en-IN");
      if (field === "expected_close") return new Date(v).toLocaleDateString("en-IN", { day: "2-digit", month: "short", year: "numeric" });
      return String(v);
    };

    const items: any[] = [];
    for (const a of audit.rows) {
      const action = String(a.details || "").toUpperCase();
      if (action === "CREATE") { items.push({ kind: "created", at: a.created_at, by: a.user_name }); continue; }
      if (action === "DELETE") { items.push({ kind: "deleted", at: a.created_at, by: a.user_name }); continue; }
      const before = a.old_value || {}, after = a.new_value || {};
      const changes = Object.keys(LABELS)
        .filter(f => f in after && JSON.stringify(before[f] ?? null) !== JSON.stringify(after[f] ?? null))
        .map(f => ({ field: LABELS[f], from: show(f, before[f]), to: show(f, after[f]) }));
      if (changes.length) items.push({ kind: "edited", at: a.created_at, by: a.user_name, changes });
    }
    comments.rows.forEach(c => items.push({ kind: "comment", at: c.created_at, by: c.user_name, body: c.body, id: c.id }));
    docs.rows.forEach(d => items.push({ kind: "document", at: d.created_at, by: d.user_name || "—", name: d.name, id: d.id }));
    inter.rows.forEach(i => items.push({ kind: "interaction", at: i.occurred_at, by: i.created_by_name || "—", type: i.type, title: i.title, body: i.summary, source: i.source, id: i.id, meeting_id: i.meeting_id }));
    tasks.rows.forEach(t => items.push({ kind: "task", at: t.completed_at || t.created_at, by: t.status === "Done" ? (t.owner_name || "—") : (t.created_by_name || "—"), title: t.title, status: t.status, due: t.due_date, owner: t.owner_name, id: t.id }));
    // task trail: completed with a comment, rescheduled, reassigned, reopened, comments (added = the task item above)
    for (const e of await taskTrail(col as any, id)) if (e.action !== "created")
      items.push({ kind: "task_event", at: e.at, by: e.by_name || "—", action: e.action, verb: TASK_VERB[e.action] || e.action, title: e.title, comment: e.comment, from: e.from_value, to: e.to_value, task_id: e.task_id });
    items.sort((x, y) => new Date(y.at).getTime() - new Date(x.at).getTime());
    return res.json({ items });
  } catch (err: any) { return res.status(500).json({ error: err.message }); }
});

// Tasks of the record with each task's history (created, rescheduled, reassigned, completed with comment, reopened, comments)
router.get("/:type/:id/tasks", async (req, res) => {
  const { type, id } = req.params;
  if (!TYPES.has(type) || !UUID.test(id)) return res.status(400).json({ error: "Invalid record" });
  try { res.json({ data: await taskListWithTrail(type === "lead" ? "lead_id" : "deal_id", id) }); } catch (e: any) { res.status(500).json({ error: e.message }); }
});

router.post("/:type/:id/comments", async (req, res) => {
  const { type, id } = req.params;
  const body = String(req.body?.body || "").trim();
  if (!TYPES.has(type) || !UUID.test(id)) return res.status(400).json({ error: "Invalid record" });
  if (!body) return res.status(400).json({ error: "Comment is empty" });
  if (body.length > 5000) return res.status(400).json({ error: "Comment is too long (max 5000 characters)" });
  try {
    const r = await query(
      "INSERT INTO entity_comments (entity_type, entity_id, user_id, user_name, body) VALUES ($1,$2,$3,$4,$5) RETURNING id, user_name, body, created_at",
      [type, id, req.user!.id, req.user!.name, body],
    );
    await logAudit({ entityType: `${type}_comment`, entityId: id, action: "CREATE", userId: req.user!.id, userName: req.user!.name, userRole: req.user!.role, recordDisplay: body.slice(0, 120) });
    return res.status(201).json(r.rows[0]);
  } catch (err: any) { return res.status(500).json({ error: err.message }); }
});

export default router;
