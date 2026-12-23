// Append-only notes / remarks for a record: every note is kept with who wrote it and when; nothing is edited or deleted.
//   GET  /api/notes/:type/:id   → trail, newest first        (type: lead | deal | client | investor)
//   POST /api/notes/:type/:id { body } → adds a note; the record's own "notes" column holds the latest one (lists, cards, NI)
// The first time a record is opened, its existing notes text becomes the first entry ("earlier note").
import { Router } from "express";
import { query } from "../lib/db";
import { visibleIds, visibleNames, deskSql, isReadOnlyRole } from "../lib/visibility";

export const notesRouter = Router();
const UUID = /^[0-9a-f-]{36}$/i;
const TABLE: Record<string, string> = { lead: "leads", deal: "deals", client: "clients", investor: "investors" };

export async function ensureNotes() {
  await query(`CREATE TABLE IF NOT EXISTS record_notes (
      id uuid PRIMARY KEY DEFAULT gen_random_uuid(), entity_type varchar(20) NOT NULL, entity_id uuid NOT NULL, body text NOT NULL,
      created_by uuid, created_by_name varchar(255), created_at timestamptz DEFAULT now(), migrated boolean DEFAULT false)`);
  await query("CREATE INDEX IF NOT EXISTS ix_record_notes ON record_notes (entity_type, entity_id, created_at DESC)");
}

/** Can this user see the record? (same rules as the lists) */
async function canSee(type: string, id: string): Promise<boolean> {
  if (type === "lead") return !!(await query(`SELECT 1 FROM leads l WHERE l.id=$1 AND l.stage <> 'deleted' AND l.vertical = ANY($2) AND ${deskSql("l")}`, [id, await visibleNames()])).rowCount;
  if (type === "deal") return !!(await query("SELECT 1 FROM deals WHERE id=$1 AND vertical = ANY($2)", [id, await visibleNames()])).rowCount;
  if (type === "client") return !!(await query(`SELECT 1 FROM clients c WHERE c.id=$1 AND (NOT EXISTS (SELECT 1 FROM client_verticals cv WHERE cv.client_id=c.id)
      OR EXISTS (SELECT 1 FROM client_verticals cv WHERE cv.client_id=c.id AND cv.vertical = ANY($2)))`, [id, await visibleIds()])).rowCount;
  if (type === "investor") return (await visibleIds()).includes("ib") && !!(await query("SELECT 1 FROM investors WHERE id=$1", [id])).rowCount;
  return false;
}

/** Existing free-text notes become the first entry of the trail (once). */
async function seed(type: string, id: string) {
  const t = TABLE[type];
  await query(`INSERT INTO record_notes (entity_type, entity_id, body, created_by_name, created_at, migrated)
      SELECT $1::varchar, r.id, r.notes, COALESCE(NULLIF(r.created_by_name, ''), 'Earlier note'), COALESCE(r.updated_at, r.created_at, now()), true FROM ${t} r
       WHERE r.id=$2::uuid AND NULLIF(trim(r.notes), '') IS NOT NULL AND NOT EXISTS (SELECT 1 FROM record_notes n WHERE n.entity_type=$1 AND n.entity_id=$2)`, [type, id]).catch(async () => {
    // tables without created_by_name
    await query(`INSERT INTO record_notes (entity_type, entity_id, body, created_by_name, created_at, migrated)
        SELECT $1::varchar, r.id, r.notes, 'Earlier note', COALESCE(r.updated_at, now()), true FROM ${t} r
         WHERE r.id=$2::uuid AND NULLIF(trim(r.notes), '') IS NOT NULL AND NOT EXISTS (SELECT 1 FROM record_notes n WHERE n.entity_type=$1 AND n.entity_id=$2)`, [type, id]).catch(() => {});
  });
}

/** Add a note (also used by the forms on save). Returns the new note. */
export async function addNote(type: string, id: string, body: string, user: { id?: string | null; name?: string | null }) {
  const text = String(body || "").trim().slice(0, 8000); if (!text || !TABLE[type]) return null;
  await seed(type, id);
  const r = await query("INSERT INTO record_notes (entity_type, entity_id, body, created_by, created_by_name) VALUES ($1,$2,$3,$4,$5) RETURNING *", [type, id, text, user.id || null, user.name || null]);
  await query(`UPDATE ${TABLE[type]} SET notes=$2, updated_at=now() WHERE id=$1`, [id, text]).catch(() => query(`UPDATE ${TABLE[type]} SET notes=$2 WHERE id=$1`, [id, text]).catch(() => {}));
  return r.rows[0];
}

notesRouter.get("/:type/:id", async (req, res) => {
  const { type, id } = req.params;
  if (!TABLE[type] || !UUID.test(id)) return res.status(400).json({ error: "Invalid record" });
  if (!(await canSee(type, id))) return res.status(404).json({ error: "Not found" });
  await seed(type, id);
  const r = await query("SELECT id, body, created_by_name, created_at, migrated FROM record_notes WHERE entity_type=$1 AND entity_id=$2 ORDER BY created_at DESC LIMIT 200", [type, id]);
  res.json({ data: r.rows });
});
notesRouter.post("/:type/:id", async (req, res) => {
  const { type, id } = req.params;
  if (!TABLE[type] || !UUID.test(id)) return res.status(400).json({ error: "Invalid record" });
  if (isReadOnlyRole(req.user?.role)) return res.status(403).json({ error: "Your role is view-only" });
  if (!String(req.body?.body || "").trim()) return res.status(400).json({ error: "Write the note first" });
  if (!(await canSee(type, id))) return res.status(404).json({ error: "Not found" });
  res.status(201).json(await addNote(type, id, req.body.body, req.user || {}));
});

/** A form saved a different notes text: keep the earlier text in the trail (once) and add the new text as a note. Never overwrites history. */
export async function recordNoteChange(type: string, id: string, prev: any, next: any, user: { id?: string | null; name?: string | null } = {}) {
  const a = String(prev ?? "").trim(), b = String(next ?? "").trim();
  if (!b || a === b || !TABLE[type]) return;
  const has = (await query("SELECT 1 FROM record_notes WHERE entity_type=$1 AND entity_id=$2 LIMIT 1", [type, id])).rowCount;
  if (!has && a) await query("INSERT INTO record_notes (entity_type, entity_id, body, created_by_name, created_at, migrated) VALUES ($1,$2,$3,'Earlier note', now() - interval '1 second', true)", [type, id, a]);
  const last = (await query("SELECT body FROM record_notes WHERE entity_type=$1 AND entity_id=$2 ORDER BY created_at DESC LIMIT 1", [type, id])).rows[0];
  if (last?.body?.trim() === b) return;
  await query("INSERT INTO record_notes (entity_type, entity_id, body, created_by, created_by_name) VALUES ($1,$2,$3,$4,$5)", [type, id, b.slice(0, 8000), user.id || null, user.name || null]);
}
