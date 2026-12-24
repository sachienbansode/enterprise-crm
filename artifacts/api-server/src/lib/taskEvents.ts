import { query } from "./db";

// Task trail: every change to a task (created, edited, rescheduled, completed with a comment, reopened, comment) is kept,
// so a task's full history can be shown and audited.
export type TaskEvent = "created" | "edited" | "rescheduled" | "completed" | "reopened" | "comment" | "reassigned";
export async function logTaskEvent(taskId: string, action: TaskEvent, by: { id?: string | null; name?: string | null }, o: { from?: any; to?: any; comment?: string | null } = {}) {
  const v = (x: any) => (x === undefined || x === null || x === "" ? null : String(x instanceof Date ? x.toISOString() : x).slice(0, 500));
  await query("INSERT INTO task_events (task_id, action, from_value, to_value, comment, by_id, by_name) VALUES ($1,$2,$3,$4,$5,$6,$7)",
    [taskId, action, v(o.from), v(o.to), o.comment ? String(o.comment).slice(0, 2000) : null, by.id || null, by.name || null]).catch(() => {});
}

/** Every task's trail for one opportunity / deal (newest first) — shown in its History and Tasks panel. */
export async function taskTrail(col: "lead_id" | "deal_id", id: string) {
  return (await query(`SELECT te.task_id, te.action, te.from_value, te.to_value, te.comment, te.by_name, te.at, t.title
                         FROM task_events te JOIN tasks t ON t.id = te.task_id WHERE t.${col} = $1 ORDER BY te.at DESC LIMIT 300`, [id]).catch(() => ({ rows: [] as any[] }))).rows;
}
export const TASK_VERB: Record<string, string> = { created: "added", edited: "edited", rescheduled: "rescheduled", completed: "completed", reopened: "reopened", comment: "commented on", reassigned: "reassigned" };

/** Tasks of one opportunity / deal with their trail (Tasks panel / task history in the edit window). */
export async function taskListWithTrail(col: "lead_id" | "deal_id", id: string) {
  const trail = await taskTrail(col, id);
  const rows = (await query(`SELECT id, title, status, priority, due_date, remind_at, owner_name, created_by_name, created_at, completed_at, completed_by_name, completion_note
                               FROM tasks WHERE ${col}=$1 ORDER BY (status='Open') DESC, COALESCE(due_date, created_at::date) DESC LIMIT 100`, [id])).rows;
  return rows.map((t: any) => ({ ...t, trail: trail.filter((e: any) => e.task_id === t.id) }));
}
