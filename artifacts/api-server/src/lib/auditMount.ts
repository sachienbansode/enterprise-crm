import type { Request, Response, NextFunction } from "express";
import { createHash } from "crypto";
import { query } from "./db";
import { logAudit } from "./audit";

// Audit trail for routes that don't write their own: read the row before the change, let the route run, read it again after a successful
// response, and log who / when / before → after. Settings that hold keys are fingerprinted ("set · #a1b2c3"), never stored.
// Mounted in routes/index.ts in front of the routers (router.use(path, auditMount({...}))).

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const SECRET = /(api_?key|secret|password|passwd|token|client_secret|private_key|webhook_key|hash)$/i;
const BULKY = new Set(["segments", "chunks", "transcript", "raw_text", "audio_path", "audio_mime", "checklist_raw", "embedding", "card_image", "image", "images"]);

/** Integer / text keys (settings tables) → a stable uuid so they fit audit_logs.entity_id. */
export function asUuid(v: any): string {
  const s = String(v ?? "");
  if (UUID.test(s)) return s;
  const h = createHash("md5").update(s).digest("hex");
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20, 32)}`;
}
/** Values safe to keep: secrets fingerprinted, bulky columns dropped, timestamps of the write itself dropped. */
export function auditSafe(row: any, columns?: string[]): any {
  if (row == null || typeof row !== "object") return row ?? null;
  if (Array.isArray(row)) return row.map(r => auditSafe(r, columns));
  const out: Record<string, any> = {};
  for (const [k, v] of Object.entries(row)) {
    if (columns && !columns.includes(k)) continue;
    if (BULKY.has(k) || k === "updated_at" || k === "last_seen_at") continue;
    if (SECRET.test(k)) { out[k] = v == null || v === "" ? null : `set · #${createHash("sha256").update(String(v)).digest("hex").slice(0, 6)}`; continue; }
    out[k] = v;
  }
  return out;
}

export type AuditSpec = {
  type: string;                                   // entity_type shown in the Audit Log
  table?: string; key?: string;                   // row to read before / after (key column, default id)
  single?: boolean;                               // settings table with one row (or a few): read them all
  columns?: string[];                             // keep only these columns
  methods?: string[];                             // default: POST, PUT, PATCH, DELETE
  match?: RegExp;                                 // only these sub-paths (req.path inside the mount)
  idFrom?: (req: Request) => string | null;       // record id from the path (default: first segment)
  idFromBody?: (body: any) => string | null;      // record id from the response (creates)
  fetch?: (id: string) => Promise<any>;           // custom read
  label?: (row: any, req: Request) => string | null | undefined;
  bodyAsAfter?: boolean;                          // nothing to read back: log what was sent
};

export function auditMount(spec: AuditSpec) {
  const methods = spec.methods || ["POST", "PUT", "PATCH", "DELETE"];
  const read = async (id: string | null): Promise<any> => {
    if (spec.fetch) return id ? spec.fetch(id) : null;
    if (!spec.table) return null;
    if (spec.single) { const r = (await query(`SELECT * FROM ${spec.table} ORDER BY 1 LIMIT 50`)).rows; return r.length === 1 ? r[0] : r.length ? { rows: r } : null; }
    if (!id) return null;
    const key = spec.key || "id";
    if (key === "id" && !UUID.test(id) && !/^\d+$/.test(id)) return null;
    return (await query(`SELECT * FROM ${spec.table} WHERE ${key}::text = $1 LIMIT 1`, [id])).rows[0] || null;
  };
  return async (req: Request, res: Response, next: NextFunction) => {
    if (!methods.includes(req.method) || (spec.match && !spec.match.test(req.path))) return next();
    const id0 = spec.idFrom ? spec.idFrom(req) : (req.path.split("/")[1] || null);
    let before: any = null;
    try { before = await read(id0); } catch { /* audit never blocks the change */ }
    let body: any; const json = res.json.bind(res);
    (res as any).json = (b: any) => { body = b; return json(b); };
    res.on("finish", async () => {
      if (res.statusCode >= 400) return;
      try {
        const id = (before && id0) || spec.idFromBody?.(body) || body?.id || body?.data?.id || id0 || null;
        let after: any = req.method === "DELETE" ? null : await read(id).catch(() => null);
        if (!after && spec.bodyAsAfter && req.method !== "DELETE") after = { ...(req.body || {}), ...(body && typeof body === "object" && !Array.isArray(body) ? { result: body } : {}) };
        const action = req.method === "DELETE" ? "DELETE" : before ? "UPDATE" : "CREATE";
        const b = auditSafe(before, spec.columns), a = auditSafe(after, spec.columns);
        if (action === "UPDATE" && JSON.stringify(b) === JSON.stringify(a)) return;     // saved without changes
        const u: any = (req as any).user || {};
        const row = after || before || req.body || {};
        const label = spec.label?.(row, req) ?? row.name ?? row.title ?? row.role_name ?? row.label ?? row.stage_label ?? row.field_label ?? row.audit_code ?? null;
        await logAudit({
          entityType: spec.type, entityId: asUuid(id ?? `${spec.type}:${req.path}`), entityCode: id != null && !UUID.test(String(id)) ? `#${id}` : null,
          action: action as any, userId: u.id || null, userName: u.name || null, userRole: u.role || null,
          before: b, after: a, recordDisplay: label ? String(label).slice(0, 200) : null, ipAddress: null,
        });
      } catch { /* ignore */ }
    });
    next();
  };
}
