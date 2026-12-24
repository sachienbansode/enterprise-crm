import { lastEditorSql } from "../lib/updatedBy";
import { checkValues, todayIST } from "../lib/fieldRules";
import { recordNoteChange } from "./notes";
import { Router } from "express";
import { query } from "../lib/db";
import { taskTrail, taskListWithTrail, TASK_VERB } from "../lib/taskEvents";
import { titleCase, NAME_FIELD } from "../lib/titleCase";
import { logAudit } from "../lib/audit";
import { userDesks, visibleNames, ownRecordsUserId } from "../lib/visibility";
import { BUSINESS_LINES, LENDER_STATUSES, lineById, type BusinessLine, type LineField } from "../lib/businessLines";
import { insertCompany, insertPerson } from "./ib";
import { nextDealCode } from "./deals";
import { DESK_TABLE, deskSelect, deskValues, writeDesk, toCrore } from "../lib/deskStore";
import { requireExport, sendCsv, piiKind } from "../lib/csvExport";

// Business-line desks (IB first): one pipeline per desk. Common fields in leads; desk fields in the desk's own table
// (ib_equity_opportunities, ib_debt_mandates, ib_re_deals, ib_ecm_opportunities) + ib_deal_lenders / ib_disbursements; every change in lead_events.
const router = Router();
const UUID = /^[0-9a-f-]{36}$/i;
const MANAGER = /(super admin|admin|head|manager|director|ceo)/i;
const ADMIN = /(super admin|^admin|it admin|system admin)/i;
const clean = (v: any) => { const s = typeof v === "string" ? v.trim() : v; return s === "" || s === undefined ? null : s; };
const num = (v: any) => { const n = typeof v === "number" ? v : parseFloat(String(v ?? "").replace(/,/g, "")); return isFinite(n) ? n : null; };
const crText = (n: number | null) => (n == null ? null : `₹${Number.isInteger(n) ? n : Math.round(n * 100) / 100} Cr`);
const fail = (res: any, e: any) => res.status(e.status || 500).json({ error: e.message });

/** Desks this user can use: the desk's vertical must be visible to them, and if they are tied to desks, only those. */
async function myLines(user: any): Promise<BusinessLine[]> {
  const names = await visibleNames("leads");
  let mine: string[] | null = null;
  if (user?.id) {
    const u = (await query("SELECT business_lines FROM users WHERE id=$1", [user.id]).catch(() => ({ rows: [] as any[] }))).rows[0];
    mine = Array.isArray(u?.business_lines) && u.business_lines.length ? u.business_lines : null;
  }
  const roleDesks = userDesks();   // desk role (e.g. IB ECM User) — always applies
  return BUSINESS_LINES.filter(l => names.includes(l.verticalName) && (!roleDesks || roleDesks.includes(l.id)) && (roleDesks || !mine || MANAGER.test(String(user?.role || "")) || mine.includes(l.id)));
}
async function lineFor(req: any, id: string) {
  const line = (await myLines(req.user)).find(l => l.id === id);
  if (!line) throw Object.assign(new Error("Desk not found or not available to you"), { status: 404 });
  return line;
}
/** Config with admin-edited dropdown options applied. */
async function withOptions(line: BusinessLine): Promise<BusinessLine> {
  const o = (await query("SELECT field_k, options FROM business_line_options WHERE line_id=$1", [line.id])).rows;
  if (!o.length) return line;
  const map = new Map(o.map((r: any) => [r.field_k, r.options]));
  return { ...line, fields: line.fields.map(f => (map.has(f.k) ? { ...f, options: map.get(f.k) as string[] } : f)) };
}
const stageOf = (line: BusinessLine, id: string) => line.stages.find(s => s.id === id);
const flowStages = (line: BusinessLine) => line.stages.filter(s => !s.hold && !s.lost);
const stageIdx = (line: BusinessLine, id: string) => flowStages(line).findIndex(s => s.id === id);
const statusFor = (line: BusinessLine, stage: string) => { const s = stageOf(line, stage); return s?.won ? "Won" : s?.lost ? "Lost" : s?.hold ? "On Hold" : "Active"; };

/** Derived values kept with the record: fees, disbursed totals, first disbursement. */
function compute(line: BusinessLine, d: Record<string, any>) {
  const out = { ...d };
  if (line.id === "ib_ecm") {
    const size = num(d.deal_size_cr), pct = num(d.fee_pct), share = num(d.advisor_share_pct);
    out.est_fee_cr = size != null && pct != null ? Math.round(size * pct) / 100 : null;
    out.retained_fee_cr = out.est_fee_cr != null ? Math.round(out.est_fee_cr * (100 - (share || 0))) / 100 : null;
  }
  if (Array.isArray(d.tranches)) {
    const tr = d.tranches.filter((t: any) => num(t?.amount_cr) != null || t?.date);
    out.tranches = tr.map((t: any) => ({ date: clean(t.date), amount_cr: num(t.amount_cr), lender: clean(t.lender), ref: clean(t.ref) }));
    out.disbursed_cr = tr.reduce((a: number, t: any) => a + (num(t.amount_cr) || 0), 0) || null;
    out.first_disbursement = tr.map((t: any) => t.date).filter(Boolean).sort()[0] || null;
    const pct = num(d.fee_pct ?? d.expected_fee_pct);
    out.success_fee_cr = out.disbursed_cr && pct != null ? Math.round(out.disbursed_cr * pct) / 100 : null;
  }
  if (Array.isArray(d.lenders)) out.lenders = d.lenders.filter((x: any) => String(x?.name || "").trim()).map((x: any) => ({ name: String(x.name).trim().slice(0, 160), status: LENDER_STATUSES.find(st => st.toLowerCase() === String(x.status || "").toLowerCase()) || "To Approach", note: clean(x.note) }));
  return out;
}
/** Expected fee in rupees for the shared expected_fee column (dashboards, AI). */
function feeRupees(line: BusinessLine, d: any): number | null {
  if (line.id === "ib_ecm") return d.retained_fee_cr != null ? Math.round(d.retained_fee_cr * 1e7) : null;
  if (d.success_fee_cr != null) return Math.round(d.success_fee_cr * 1e7);
  const size = num(d.potential_raise_cr ?? d.mandate_amount_cr ?? d.deal_size_cr), pct = num(d.fee_pct ?? d.expected_fee_pct);
  return size != null && pct != null ? Math.round(size * pct * 1e5) : null;
}
const show = (f: LineField | undefined, v: any): string | null => {
  if (v == null || v === "") return null;
  if (f?.kind === "yesno") return v === true || v === "Yes" ? "Yes" : "No";
  if (f?.kind === "money") return crText(num(v));
  if (f?.kind === "pct") return `${v}%`;
  if (f?.kind === "date" && /^\d{4}-\d{2}-\d{2}/.test(String(v))) return new Date(`${String(v).slice(0, 10)}T00:00:00Z`).toLocaleDateString("en-IN", { day: "2-digit", month: "short", year: "numeric", timeZone: "UTC" });
  // lists: spell out each entry so History shows exactly what changed (e.g. "Lender B: Approached → Interested")
  if (f?.kind === "lenders") return (v || []).length ? (v as any[]).map(x => `${x.name} (${x.status || "To Approach"})`).join("; ") : "none";
  if (f?.kind === "tranches") return (v || []).length ? (v as any[]).map(x => `${x.date ? new Date(`${String(x.date).slice(0, 10)}T00:00:00Z`).toLocaleDateString("en-IN", { day: "2-digit", month: "short", year: "numeric", timeZone: "UTC" }) : "no date"} ₹${x.amount_cr ?? "?"} Cr${x.lender ? ` ${x.lender}` : ""}`).join("; ") : "none";
  if (Array.isArray(v)) return v.join(", ");
  return String(v).slice(0, 400);
};

/** Read one record the user may see. */
async function loadRecord(req: any, id: string) {
  if (!UUID.test(id)) throw Object.assign(new Error("Invalid id"), { status: 400 });
  const bl = (await query("SELECT business_line FROM leads WHERE id=$1 AND stage <> 'deleted'", [id])).rows[0]?.business_line;
  if (!bl) throw Object.assign(new Error("Not found"), { status: 404 });
  const line = await withOptions(await lineFor(req, bl));
  const r = (await query(
    `SELECT l.*, ${deskSelect(line)}, c.name AS company_name, c.client_code, c.sector AS company_sector, c.hq_city AS company_city, c.website AS company_website,
            u.name AS owner_name, ${lastEditorSql("l", { leadEvents: true, createdBy: "l.created_by_name" })} AS updated_by_name,
            (SELECT row_to_json(x) FROM (SELECT d.id, d.deal_code, d.stage FROM deals d WHERE d.lead_id=l.id AND d.stage <> 'deleted' ORDER BY d.created_at LIMIT 1) x) AS mandate
       FROM leads l LEFT JOIN clients c ON c.id=l.client_id LEFT JOIN users u ON u.id=l.assigned_rm_id WHERE l.id=$1 AND l.stage <> 'deleted'`, [id])).rows[0];
  if (!r) throw Object.assign(new Error("Not found"), { status: 404 });
  const own = ownRecordsUserId();
  if (own && r.assigned_rm_id !== own && r.created_by !== own) throw Object.assign(new Error("Not found, or not one of your records"), { status: 404 });
  return { r, line };
}
/** Desk fields as the client sees them: the desk table's columns + the core columns mapped back. */
function toFields(line: BusinessLine, r: any) {
  const d: Record<string, any> = deskValues(line, r);
  for (const f of line.fields) {
    if (f.core === "value") d[f.k] = d[f.k] ?? toCrore(r.value_estimate);
    if (f.core === "priority") d[f.k] = r.priority;
    if (f.core === "next_action") d[f.k] = r.next_action;
    if (f.core === "next_action_date") d[f.k] = r.next_action_date ? String(r.next_action_date instanceof Date ? r.next_action_date.toISOString() : r.next_action_date).slice(0, 10) : null;
    if (f.core === "owner") d[f.k] = r.assigned_rm_id;
    if (f.core === "source") d[f.k] = r.source ?? d[f.k];
    if (f.core === "notes") d[f.k] = r.notes;
    if (f.core === "close_date") d[f.k] = r.expected_close ? String(r.expected_close instanceof Date ? r.expected_close.toISOString() : r.expected_close).slice(0, 10) : d[f.k];
    if (f.core === "probability") d[f.k] = r.probability;
    if (f.core === "name") d[f.k] = r.name;
    if (f.kind === "company") d[f.k] = r.client_id ? { id: r.client_id, name: r.company_name } : d[f.k] || null;
  }
  return d;
}
function row(line: BusinessLine, r: any) {
  const st = stageOf(line, r.stage);
  return {
    id: r.id, code: r.lead_code, name: r.name, stage: r.stage, stage_label: st?.label || r.stage, stage_color: st?.color, status: r.status,
    won: !!st?.won, lost: !!st?.lost, hold: !!st?.hold, hold_reason: r.hold_reason, lost_reason: r.lost_reason,
    company: r.company_name, client_id: r.client_id, owner_id: r.assigned_rm_id, owner_name: r.owner_name, priority: r.priority,
    next_action: r.next_action, next_action_date: r.next_action_date ? String(r.next_action_date instanceof Date ? r.next_action_date.toISOString() : r.next_action_date).slice(0, 10) : null,
    value_cr: (() => { const vf = line.fields.find(f => f.core === "value"); const v = vf ? deskValues(line, r)[vf.k] : null; return v ?? toCrore(r.value_estimate); })(), expected_fee: r.expected_fee != null ? Number(r.expected_fee) : null,
    updated_at: r.updated_at, created_at: r.created_at, created_by_name: r.created_by_name, updated_by_name: r.updated_by_name || null, last_activity: r.last_activity, mandate: r.mandate || null, inv: r.inv && Number(r.inv.total) ? r.inv : null,
    fields: toFields(line, r),
  };
}
async function logEvent(leadId: string, user: any, action: string, o: { field?: string; label?: string; from?: any; to?: any; comment?: string | null } = {}) {
  const v = (x: any) => (x == null || x === "" ? null : String(typeof x === "object" ? JSON.stringify(x) : x).slice(0, 1000));
  await query("INSERT INTO lead_events (lead_id, action, field, field_label, from_value, to_value, comment, by_id, by_name) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)",
    [leadId, action, o.field || null, o.label || null, v(o.from), v(o.to), o.comment ? String(o.comment).slice(0, 2000) : null, user?.id || null, user?.name || null]).catch(() => {});
}

// ── Desks available to me, with counts ──
router.get("/", async (req, res) => {
  try {
    const lines = (await myLines(req.user)).filter(l => !req.query.vertical || l.vertical === req.query.vertical);
    const own = ownRecordsUserId();
    const p: any[] = [lines.map(l => l.id)]; let w = "business_line = ANY($1) AND stage <> 'deleted'";
    if (own) { p.push(own); w += ` AND (assigned_rm_id=$2 OR created_by=$2)`; }
    const c = (await query(`SELECT business_line, status, COUNT(*)::int AS n FROM leads WHERE ${w} GROUP BY 1,2`, p)).rows;
    res.json(lines.map(l => ({
      id: l.id, vertical: l.vertical, label: l.label, short: l.short, sub: l.sub,
      open: c.filter((x: any) => x.business_line === l.id && (x.status === "Active")).reduce((a: number, x: any) => a + x.n, 0),
      hold: c.filter((x: any) => x.business_line === l.id && x.status === "On Hold").reduce((a: number, x: any) => a + x.n, 0),
      total: c.filter((x: any) => x.business_line === l.id).reduce((a: number, x: any) => a + x.n, 0),
    })));
  } catch (e) { fail(res, e); }
});

// ── Desk configuration: stages, fields (with current dropdown options), views, team ──
router.get("/:line/config", async (req, res) => {
  try {
    const line = await withOptions(await lineFor(req, req.params.line));
    const team = (await query(`SELECT id, name, role FROM users WHERE COALESCE(status,'Active')='Active' AND (vertical ILIKE $1 OR vertical='All' OR vertical IS NULL) ORDER BY name`, [`%${line.verticalName}%`])).rows;
    res.json({ ...line, team, can_admin: ADMIN.test(String(req.user?.role || "")) });
  } catch (e) { fail(res, e); }
});

// ── Admin: edit a dropdown's options for a desk ──
router.put("/:line/options/:field", async (req, res) => {
  try {
    if (!ADMIN.test(String(req.user?.role || ""))) return res.status(403).json({ error: "Only administrators can change dropdown values" });
    const line = lineById(req.params.line); const f = line?.fields.find(x => x.k === req.params.field);
    if (!line || !f || !["select", "multi"].includes(f.kind)) return res.status(404).json({ error: "Field not found" });
    const opts = [...new Set((Array.isArray(req.body?.options) ? req.body.options : []).map((x: any) => String(x).trim()).filter(Boolean))].slice(0, 80);
    if (!opts.length) return res.status(400).json({ error: "Give at least one value" });
    await query(`INSERT INTO business_line_options (line_id, field_k, options, updated_by) VALUES ($1,$2,$3::jsonb,$4)
                 ON CONFLICT (line_id, field_k) DO UPDATE SET options=EXCLUDED.options, updated_by=EXCLUDED.updated_by, updated_at=NOW()`,
      [line.id, f.k, JSON.stringify(opts), req.user?.name || null]);
    await logAudit({ entityType: "config", entityId: line.id, entityCode: `${line.id}.${f.k}`, action: "UPDATE", userId: req.user?.id, userName: req.user?.name, userRole: req.user?.role,
      recordDisplay: `${line.label} — ${f.label} options`, before: f.options, after: opts });
    res.json({ ok: true, options: opts });
  } catch (e) { fail(res, e); }
});

// ── Records of a desk: views, stage chips, filters, search, sort ──
async function deskRows(req: any, line: BusinessLine): Promise<any[]> {
  const p: any[] = [line.id]; let w = "l.business_line=$1 AND l.stage <> 'deleted'";
  const own = ownRecordsUserId();
  if (own) { p.push(own); w += ` AND (l.assigned_rm_id=$${p.length} OR l.created_by=$${p.length})`; }
  return (await query(
    `SELECT l.*, ${deskSelect(line)}, c.name AS company_name, u.name AS owner_name, ${lastEditorSql("l", { leadEvents: true, createdBy: "l.created_by_name" })} AS updated_by_name,
            (SELECT MAX(i.occurred_at) FROM interactions i WHERE i.lead_id=l.id) AS last_activity,
            (SELECT json_build_object('total', COUNT(*), 'approved', COUNT(*) FILTER (WHERE il.status LIKE 'Approved%' OR il.status IN ('Committed','Invested / Disbursed')),
                    'rejected', COUNT(*) FILTER (WHERE il.status = 'Rejected'), 'requested_cr', MAX(il.requested_cr),
                    'approved_cr', COALESCE(SUM(il.approved_cr) FILTER (WHERE il.status LIKE 'Approved%' OR il.status IN ('Committed','Invested / Disbursed')), 0))
               FROM investor_links il WHERE il.lead_id = l.id) AS inv,
            (SELECT row_to_json(x) FROM (SELECT d.id, d.deal_code FROM deals d WHERE d.lead_id=l.id AND d.stage <> 'deleted' ORDER BY d.created_at LIMIT 1) x) AS mandate
       FROM leads l LEFT JOIN clients c ON c.id=l.client_id LEFT JOIN users u ON u.id=l.assigned_rm_id WHERE ${w}`, p)).rows.map((r: any) => row(line, r));
}
/** Search words: the text itself, plus a short code expanded to the desk series ("ECM-77" / "ecm 77" → "ecm-1077"). */
function searchTerms(raw: string): string[] {
  const s = raw.trim().toLowerCase(); const out = [s];
  const m = s.match(/^([a-z]{2,4})[\s-]?(\d{1,4})$/);
  if (m) { const n = Number(m[2]); out.push(`${m[1]}-${m[2]}`); if (n < 1000) out.push(`${m[1]}-${1000 + n}`); }
  return [...new Set(out)];
}
function inView(line: BusinessLine, r: any, f: Record<string, any>) {
  const st = stageOf(line, r.stage);
  const open = !st?.won && !st?.lost && !st?.hold;
  if (f.open && !open) return false;
  if (f.notClosed && (st?.won || st?.lost)) return false;
  if (f.won && !st?.won) return false;
  if (f.due) { const t = new Date().toISOString().slice(0, 10), w = new Date(Date.now() + 7 * 864e5).toISOString().slice(0, 10);
    if (!r.next_action_date || (f.due === "overdue" ? !(r.next_action_date < t) : !(r.next_action_date >= t && r.next_action_date <= w))) return false; }
  if (f.hold && !st?.hold) return false;
  if (f.closed && !(st?.won || st?.lost)) return false;
  if (f.lostOnly && !st?.lost) return false;
  if (f.stageFrom && stageIdx(line, r.stage) < stageIdx(line, f.stageFrom)) return false;
  if (f.stageBefore && stageIdx(line, r.stage) >= stageIdx(line, f.stageBefore)) return false;
  if (f.stageIn && !f.stageIn.includes(r.stage)) return false;
  if (f.field === "has_disbursement") return !!(r.fields.tranches || []).length;
  if (f.field && f.in && !f.in.includes(r.fields[f.field])) return false;
  return true;
}
router.get("/:line/records", async (req, res) => {
  try {
    const line = await withOptions(await lineFor(req, req.params.line));
    const q = req.query as Record<string, string>;
    const all = await deskRows(req, line);
    const views = line.views.map(v => ({ id: v.id, label: v.label, count: all.filter(r => inView(line, r, v.filter)).length }));
    const view = line.views.find(v => v.id === q.view) || line.views[0];
    const tile = q.tile ? (line.tiles || []).find(x => x.id === q.tile) : undefined;   // tapped on the desk dashboard
    // a search looks through every record of the desk (open, on hold, closed, lost), not just the current tab
    const searching = !!q.q?.trim();
    let rows = searching ? all.slice() : all.filter(r => inView(line, r, tile ? tile.filter : view.filter));
    const stages = line.stages.map(s => ({ id: s.id, label: s.label, color: s.color, count: rows.filter(r => r.stage === s.id).length })).filter(s => s.count);
    if (q.stage) rows = rows.filter(r => r.stage === q.stage);
    if (q.owner) rows = rows.filter(r => (q.owner === "me" ? r.owner_id === req.user?.id : r.owner_id === q.owner));
    if (q.priority) rows = rows.filter(r => r.priority === q.priority);
    for (const [k, v] of Object.entries(q)) if (k.startsWith("f_") && v) rows = rows.filter(r => String(r.fields[k.slice(2)] ?? "") === v);
    if (q.due === "overdue") rows = rows.filter(r => r.next_action_date && r.next_action_date < new Date().toISOString().slice(0, 10));
    if (q.due === "week") rows = rows.filter(r => r.next_action_date && r.next_action_date <= new Date(Date.now() + 7 * 864e5).toISOString().slice(0, 10));
    if (q.due === "next7") rows = rows.filter(r => r.next_action_date && r.next_action_date >= new Date().toISOString().slice(0, 10) && r.next_action_date <= new Date(Date.now() + 7 * 864e5).toISOString().slice(0, 10));
    if (q.due === "none") rows = rows.filter(r => !r.next_action_date && !r.won && !r.lost);
    let elsewhere: any[] = [];
    if (searching) {
      const terms = searchTerms(q.q);
      const hit = (r: any) => terms.some(s => [r.code, r.name, r.company, r.owner_name, r.next_action, ...Object.values(r.fields).map(v => (typeof v === "object" ? JSON.stringify(v) : v))]
        .some(x => x != null && String(x).toLowerCase().includes(s)));
      rows = rows.filter(hit);
      // the same search on the user's other desks: "ECM-1003 is on the ECM desk"
      for (const other of (await myLines(req.user)).filter(l => l.id !== line.id && l.vertical === line.vertical)) {
        const found = (await deskRows(req, other)).filter(r => terms.some(s => [r.code, r.name, r.company].some(x => x != null && String(x).toLowerCase().includes(s))));
        elsewhere.push(...found.slice(0, 5).map(r => ({ id: r.id, code: r.code, name: r.name || r.company, stage: r.stage_label, desk: other.id, desk_label: other.label })));
      }
      elsewhere = elsewhere.slice(0, 8);
    }
    const sort = q.sort || "updated";   // latest updated first
    const by: Record<string, (a: any, b: any) => number> = {
      next: (a, b) => (a.next_action_date || "9999").localeCompare(b.next_action_date || "9999"),
      value: (a, b) => (b.value_cr || 0) - (a.value_cr || 0),
      updated: (a, b) => String(b.updated_at).localeCompare(String(a.updated_at)),
      stage: (a, b) => stageIdx(line, b.stage) - stageIdx(line, a.stage),
      company: (a, b) => String(a.company || a.name).localeCompare(String(b.company || b.name)),
      priority: (a, b) => ["Critical", "High", "Medium", "Low"].indexOf(a.priority) - ["Critical", "High", "Medium", "Low"].indexOf(b.priority),
    };
    rows.sort(by[sort] || by.next);
    const totals = { count: rows.length, value_cr: Math.round(rows.reduce((a, r) => a + (r.value_cr || 0), 0) * 100) / 100,
      fee_cr: Math.round(rows.reduce((a, r) => a + (r.expected_fee || 0), 0) / 1e5) / 100,
      disbursed_cr: Math.round(rows.reduce((a, r) => a + (num(r.fields.disbursed_cr) || 0), 0) * 100) / 100 };
    const page = Math.max(1, parseInt(q.page || "1", 10) || 1);
    res.json({ view: tile ? "" : view.id, tile: tile?.id || null, views, stages, totals, total: rows.length, page, rows: rows.slice((page - 1) * 50, page * 50),
      searching, elsewhere });
  } catch (e) { fail(res, e); }
});

// ── Desk dashboard: the desk's tiles (counts, ₹ Cr totals); each tile opens its records (records?tile=…) ──
export function tileValues(line: BusinessLine, all: any[]) {
  return (line.tiles || []).map(tl => {
    const rows = all.filter(r => inView(line, r, tl.filter));
    const sum = (fn: (r: any) => number) => Math.round(rows.reduce((a, r) => a + (fn(r) || 0), 0) * 100) / 100;
    const value = tl.agg === "count" ? rows.length : tl.agg === "value" ? sum(r => r.value_cr) : tl.agg === "fee" ? sum(r => (r.expected_fee || 0) / 1e7)
      : sum(r => num(r.fields[tl.agg]) || 0);
    return { id: tl.id, label: tl.label, hint: tl.hint || null, value, kind: tl.agg === "count" ? "count" : "cr", records: rows.length };
  });
}
router.get("/:line/dashboard", async (req, res) => {
  try {
    const line = await withOptions(await lineFor(req, req.params.line));
    const all = await deskRows(req, line);
    res.json({ line: line.id, label: line.label, as_of: new Date().toISOString(), tiles: tileValues(line, all) });
  } catch (e) { fail(res, e); }
});

// ── CSV export of a view ──
router.get("/:line/export.csv", requireExport, async (req, res) => {
  try {
    const line = await withOptions(await lineFor(req, req.params.line));
    const view = line.views.find(v => v.id === req.query.view) || line.views[0];
    const tile = req.query.tile ? (line.tiles || []).find(x => x.id === req.query.tile) : undefined;
    const rows = (await deskRows(req, line)).filter(r => inView(line, r, tile ? tile.filter : view.filter));
    const cols = line.fields.filter(f => !["lenders", "tranches"].includes(f.kind));
    const head = ["Code", "Stage", ...cols.map(f => f.label), "Lenders", "Disbursed (₹ Cr)", "First disbursement", "On hold / lost reason", "Created by", "Last updated"];
    const data = rows.map(r => [r.code, r.stage_label, ...cols.map(f => f.kind === "company" ? r.company : f.kind === "user" ? r.owner_name : show(f, r.fields[f.k])),
      (r.fields.lenders || []).map((x: any) => `${x.name} (${x.status})`).join("; "), r.fields.disbursed_cr ?? "", r.fields.first_disbursement ?? "",
      r.hold_reason || r.lost_reason || "", r.created_by_name || "", String(r.updated_at || "").slice(0, 10)]);
    const kinds = ["Code", "Stage", ...cols.map(f => f.k), "", "", "", "", "", ""].map(k => piiKind(k));
    await sendCsv(req, res, { screen: `desk:${line.id}`, filename: `${line.id}-${tile ? tile.id : view.id}-${new Date().toISOString().slice(0, 10)}.csv`, head, rows: data, kinds });
  } catch (e) { fail(res, e); }
});

// ── Pick or create the company for a record ──
async function resolveCompany(line: BusinessLine, input: any, d: any, user: any): Promise<{ id: string; created: boolean } | null> {
  if (input?.id && UUID.test(input.id)) return { id: input.id, created: false };
  const name = String(input?.name || input || "").trim();
  if (!name) return null;
  const ex = (await query(`SELECT id FROM clients WHERE lower(regexp_replace(name,'\\s+',' ','g')) = lower(regexp_replace($1,'\\s+',' ','g')) AND COALESCE(status,'') <> 'Merged' LIMIT 1`, [name])).rows[0];
  if (ex) {
    await query("INSERT INTO client_verticals (client_id, vertical) VALUES ($1,$2) ON CONFLICT DO NOTHING", [ex.id, line.vertical]).catch(() => {});
    return { id: ex.id, created: false };
  }
  try {
    const c = await insertCompany({ name, sector: d.sector, hq_city: d.city, website: d.website, info_source: `CRM — ${line.label}` }, user, line.vertical);
    return { id: c.id, created: true };
  } catch (e: any) {
    const code = String(e.message || "").match(/\((NIYT-C-\d+)\)/)?.[1];   // same company under a slightly different name (Pvt / Ltd …)
    if (e.status === 409 && code) { const c = (await query("SELECT id FROM clients WHERE client_code=$1", [code])).rows[0]; if (c) return { id: c.id, created: false }; }
    const again = (await query("SELECT id FROM clients WHERE lower(name)=lower($1) LIMIT 1", [name])).rows[0];
    if (again) return { id: again.id, created: false };
    throw e;
  }
}
/** Split posted desk fields into leads columns + details, validating kinds. */
/** Dates / amounts / percentages / order / caps, plus disbursement tranches (no future dates, total ≤ the deal). null = fine. */
function titleFields(line: BusinessLine, input: Record<string, any>) {
  for (const f of line.fields) if (f.kind === "text" && NAME_FIELD.test(f.k) && typeof input[f.k] === "string") input[f.k] = titleCase(input[f.k]);
  const cf = line.fields.find(f => f.kind === "company");
  if (cf && input[cf.k] && typeof input[cf.k] === "object" && !input[cf.k].id && input[cf.k].name) input[cf.k] = { ...input[cf.k], name: titleCase(input[cf.k].name) };
}
function deskErrors(line: BusinessLine, input: Record<string, any>, before: Record<string, any> = {}) {
  const defs = line.fields.map(f => ({ k: f.k, label: f.label, kind: f.kind }));
  const vals: Record<string, any> = {};
  for (const f of line.fields) if (f.k in input && !f.computed && !["company", "lenders", "tranches", "user", "select", "multi"].includes(f.kind)) vals[f.k] = input[f.k];
  const errs = checkValues(vals, defs, before);
  // a field that appears for a choice (e.g. Pending item = Other → please specify) must then be filled
  const merged = { ...before, ...input }; const blank = (x: any) => x == null || String(x).trim() === "";
  for (const f of line.fields) if (f.showIf && f.requiredIf && f.showIf.in.includes(String(merged[f.showIf.k] ?? "")) && blank(merged[f.k]) && (f.k in input || f.showIf.k in input))
    errs.push({ k: f.k, message: `${f.label.replace(/ — please specify$/i, "")}: please specify` });
  const tr = line.fields.find(f => f.kind === "tranches");
  if (tr && Array.isArray(input[tr.k])) {
    const t = todayIST(); let total = 0;
    for (const [i, x] of (input[tr.k] as any[]).entries()) {
      const amt = Number(x?.amount_cr); const d = String(x?.date || "").slice(0, 10);
      if (!(amt > 0)) errs.push({ k: tr.k, message: `Disbursement ${i + 1}: enter an amount above 0` }); else total += amt;
      if (!/^\d{4}-\d{2}-\d{2}$/.test(d)) errs.push({ k: tr.k, message: `Disbursement ${i + 1}: enter the date` });
      else if (d > t) errs.push({ k: tr.k, message: `Disbursement ${i + 1}: date can't be in the future` });
    }
    const cap = line.fields.find(f => f.core === "value"); const capV = cap ? Number(cap.k in input ? input[cap.k] : before[cap.k]) : NaN;
    if (Number.isFinite(capV) && capV > 0 && total > capV + 1e-9) errs.push({ k: tr.k, message: `Total disbursed (₹${total} Cr) can't be more than the ${cap!.label.replace(/\s*\(.*\)/, "")} (₹${capV} Cr)` });
  }
  return errs.length ? errs : null;
}

function splitFields(line: BusinessLine, input: Record<string, any>, prev: Record<string, any> = {}) {
  const cols: Record<string, any> = {}; const details: Record<string, any> = { ...prev };
  for (const f of line.fields) {
    if (!(f.k in input) || f.computed || f.kind === "company") continue;
    let v = input[f.k];
    if (f.kind === "money" || f.kind === "pct" || f.kind === "number") { v = v === "" || v == null ? null : num(v); if (v != null && (v < 0 || (f.kind === "pct" && v > 100))) throw Object.assign(new Error(`${f.label}: enter a valid number`), { status: 400 }); }
    else if (f.kind === "date") v = /^\d{4}-\d{2}-\d{2}$/.test(String(v || "")) ? v : null;
    else if (f.kind === "yesno") v = v === true || v === "Yes" ? "Yes" : v === false || v === "No" ? "No" : null;
    else if (f.kind === "multi") v = Array.isArray(v) ? v.map(String) : [];
    else if (f.kind === "lenders" || f.kind === "tranches") v = Array.isArray(v) ? v : [];
    else if (f.kind === "user") v = UUID.test(String(v || "")) ? v : null;
    else v = clean(v);
    if (f.kind === "select" && v != null && f.options) v = f.options.find(o => o.toLowerCase() === String(v).toLowerCase()) ?? v;   // "working capital" → "Working Capital"
    if (f.kind === "multi" && f.options) v = (v as string[]).map(x => f.options!.find(o => o.toLowerCase() === x.toLowerCase()) ?? x);
    // a value the record already has stays allowed even if an admin later removed it from the list ("records keep the value they already have")
    if (f.kind === "select" && v != null && f.options && !f.options.includes(v) && v !== prev[f.k]) throw Object.assign(new Error(`${f.label}: "${v}" is not one of the options`), { status: 400 });
    switch (f.core) {
      case "value": cols.value_estimate = crText(v); details[f.k] = v; break;
      case "priority": cols.priority = v || "Medium"; break;
      case "next_action": cols.next_action = v; break;
      case "next_action_date": cols.next_action_date = v; break;
      case "owner": cols.assigned_rm_id = v; break;
      case "source": cols.source = v; details[f.k] = v; break;
      case "notes": cols.notes = v; break;
      case "close_date": cols.expected_close = v; details[f.k] = v; break;
      case "probability": cols.probability = v == null ? null : Math.round(v); break;
      case "name": if (v) cols.name = String(v).slice(0, 250); break;   // empty keeps the current / default name
      default: details[f.k] = v;
    }
  }
  return { cols, details: compute(line, details) };
}

// ── Create a record on a desk ──
router.post("/:line/records", async (req, res) => {
  try {
    const line = await withOptions(await lineFor(req, req.params.line));
    const input = req.body?.fields || {};
    const companyField = line.fields.find(f => f.kind === "company")!;
    if (!input[companyField.k] || !(input[companyField.k].id || String(input[companyField.k].name || input[companyField.k]).trim()))
      return res.status(400).json({ error: `${companyField.label} is required` });
    const stage = String(req.body?.stage || flowStages(line)[0].id);
    const st = stageOf(line, stage);
    if (!st) return res.status(400).json({ error: "Unknown stage" });
    if ((st.hold || st.lost) && !clean(req.body?.reason)) return res.status(400).json({ error: `Pick a reason for "${st.label}"` });
    titleFields(line, input);
    const bad = deskErrors(line, input); if (bad) return res.status(400).json({ error: bad[0].message, errors: bad });
    const { cols, details } = splitFields(line, input);
    if (details.mandate_ref) {
      const dup = (await query(`SELECT l.lead_code FROM ${DESK_TABLE[line.id]} x JOIN leads l ON l.id=x.lead_id WHERE lower(x.mandate_ref)=lower($1) AND l.stage <> 'deleted' LIMIT 1`, [details.mandate_ref])).rows[0];
      if (dup) return res.status(409).json({ error: `Mandate reference ${details.mandate_ref} is already used on ${dup.lead_code}` });
    }
    const comp = await resolveCompany(line, input[companyField.k], details, req.user);
    const compName = (await query("SELECT name FROM clients WHERE id=$1", [comp!.id])).rows[0]?.name || "";
    if (comp?.created && details.contact_name) {
      await insertPerson(comp.id, { name: details.contact_name, designation: details.contact_designation, mobile: details.contact_mobile, email: details.contact_email, role_type: "Key contact" }, req.user, "crm").catch(() => {});
    }
    const kind = details.transaction_type || details.facility_type || details.type_of_deal || line.short;
    const name = String(cols.name || req.body?.name || `${compName} — ${kind}`).slice(0, 250);
    const n = (await query(`SELECT COALESCE(MAX(NULLIF(regexp_replace(lead_code, '^${line.prefix}-', ''), lead_code)::int), 1000) AS m FROM leads WHERE lead_code ~ '^${line.prefix}-[0-9]+$'`)).rows[0].m;
    const code = `${line.prefix}-${Number(n) + 1}`;
    const r = (await query(
      `INSERT INTO leads (lead_code, name, vertical, business_line, stage, status, priority, value_estimate, source, assigned_rm_id, client_id, notes, next_action, next_action_date,
                          expected_close, probability, expected_fee, opportunity_type, details, hold_reason, lost_reason, lost_comment, opened_at, created_by, created_by_name, stage_path)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19::jsonb,$20,$21,$22,NOW(),$23,$24,'{}'::jsonb) RETURNING *`,
      [code, name, line.verticalName, line.id, stage, statusFor(line, stage), cols.priority || "Medium", cols.value_estimate ?? null, cols.source ?? null,
       cols.assigned_rm_id || req.user?.id || null, comp!.id, cols.notes ?? null, cols.next_action ?? null, cols.next_action_date ?? null, cols.expected_close ?? null,
       cols.probability ?? null, feeRupees(line, details), details.transaction_type || details.facility_type || details.type_of_deal || null, "{}",
       st.hold ? clean(req.body?.reason) : null, st.lost ? clean(req.body?.reason) : null, st.lost ? clean(req.body?.comment) : null, req.user?.id || null, req.user?.name || null])).rows[0];
    await writeDesk(line, r.id, details, details.lenders, details.tranches);
    await logEvent(r.id, req.user, "created", { to: st.label, comment: [clean(req.body?.comment), req.body?.via === "voice" ? "Filled by voice (🎤 Speak to fill)" : null].filter(Boolean).join(" — ") || null });
    await logAudit({ entityType: "lead", entityId: r.id, entityCode: code, action: "CREATE", userId: req.user?.id, userName: req.user?.name, userRole: req.user?.role,
      recordDisplay: `${name} (${code}) — ${line.label}`, after: r });
    res.status(201).json({ id: r.id, code });
  } catch (e) { fail(res, e); }
});

// ── One record: fields, stage, history, mandate link ──
router.get("/records/:id", async (req, res) => {
  try {
    const { r, line } = await loadRecord(req, req.params.id);
    const events = (await query("SELECT action, field, field_label, from_value, to_value, comment, by_name, at FROM lead_events WHERE lead_id=$1 ORDER BY at DESC LIMIT 300", [r.id])).rows;
    if (!events.some((e: any) => e.action === "created")) events.push({ action: "created", to_value: stageOf(line, r.stage)?.label, by_name: r.created_by_name, at: r.created_at });
    // tasks on this opportunity: the list (Tasks panel) and every change to them in the History
    const trail = await taskTrail("lead_id", r.id);
    const fmtV = (x: any) => (x && /^\d{4}-\d{2}-\d{2}/.test(x) ? String(x).slice(0, 10) : x);
    for (const e of trail) events.push({ action: "task", field_label: `Task “${e.title}” ${TASK_VERB[e.action] || e.action}`, from_value: e.action === "rescheduled" || e.action === "reassigned" ? fmtV(e.from_value) : null,
      to_value: e.action === "rescheduled" || e.action === "reassigned" ? fmtV(e.to_value) : null, comment: e.comment, by_name: e.by_name, at: e.at, task_id: e.task_id });
    events.sort((a: any, b: any) => new Date(b.at).getTime() - new Date(a.at).getTime());
    const taskList = await taskListWithTrail("lead_id", r.id);
    const tasks = (await query("SELECT COUNT(*) FILTER (WHERE status='Open')::int AS open FROM tasks WHERE lead_id=$1", [r.id])).rows[0];
    const editable = !ownRecordsUserId() || r.assigned_rm_id === req.user?.id || r.created_by === req.user?.id;
    res.json({ line: line.id, ...row(line, r), events, tasks: taskList, open_tasks: tasks?.open || 0, can_edit: editable,
      can_convert: line.convertTo === "mandate" && !r.mandate && stageIdx(line, r.stage) >= stageIdx(line, "mandate") });
  } catch (e) { fail(res, e); }
});

// ── Update fields and / or move the stage (reason needed for On hold / Dropped / Lost) ──
router.patch("/records/:id", async (req, res) => {
  try {
    const { r, line } = await loadRecord(req, req.params.id);
    const b = req.body || {}; const user = req.user;
    const before = toFields(line, r);
    const sets: string[] = []; const p: any[] = [r.id];
    const set = (col: string, v: any, cast = "") => { p.push(v); sets.push(`${col}=$${p.length}${cast}`); };
    let changed = 0;
    // fields
    if (b.fields && typeof b.fields === "object") {
      titleFields(line, b.fields);
      const bad = deskErrors(line, b.fields, before); if (bad) return res.status(400).json({ error: bad[0].message, errors: bad });
      const { cols, details } = splitFields(line, b.fields, before);
      if (details.mandate_ref && details.mandate_ref !== before.mandate_ref) {
        const dup = (await query(`SELECT l.lead_code FROM ${DESK_TABLE[line.id]} x JOIN leads l ON l.id=x.lead_id WHERE lower(x.mandate_ref)=lower($1) AND x.lead_id<>$2 AND l.stage <> 'deleted' LIMIT 1`, [details.mandate_ref, r.id])).rows[0];
        if (dup) return res.status(409).json({ error: `Mandate reference ${details.mandate_ref} is already used on ${dup.lead_code}` });
      }
      const companyField = line.fields.find(f => f.kind === "company");
      if (companyField && b.fields[companyField.k]) {
        const comp = await resolveCompany(line, b.fields[companyField.k], details, user);
        if (comp && comp.id !== r.client_id) { set("client_id", comp.id); await logEvent(r.id, user, "edited", { field: companyField.k, label: companyField.label, from: r.company_name, to: b.fields[companyField.k].name || "" }); changed++; }
      }
      for (const [col, v] of Object.entries(cols)) set(col, v);
      if ("notes" in cols) await recordNoteChange("lead", r.id, r.notes, cols.notes, user || {});   // remarks are append-only: the trail keeps every note
      set("expected_fee", feeRupees(line, details));
      await writeDesk(line, r.id, details, "lenders" in b.fields ? details.lenders : undefined, "tranches" in b.fields ? details.tranches : undefined);
      // after = core columns as they will be + desk values as they will be (desk table / lenders / tranches)
      const coreAfter = toFields(line, { ...r, ...cols, next_action_date: "next_action_date" in cols ? cols.next_action_date : r.next_action_date });
      const after: Record<string, any> = { ...before };
      for (const f of line.fields) after[f.k] = f.core && f.core !== "value" || f.kind === "company" ? coreAfter[f.k] : details[f.k];
      for (const f of line.fields) {
        if (!(f.k in b.fields) || f.kind === "company" || f.computed) continue;
        const a = JSON.stringify(before[f.k] ?? null), z = JSON.stringify(after[f.k] ?? null);
        if (a !== z) {
          changed++;
          const label = f.kind === "user" ? null : undefined;
          const nm = async (id: any) => (id ? (await query("SELECT name FROM users WHERE id=$1", [id])).rows[0]?.name : null);
          await logEvent(r.id, user, f.kind === "user" ? "reassigned" : f.core === "next_action_date" ? "rescheduled" : "edited", {
            field: f.k, label: f.label,
            from: f.kind === "user" ? await nm(before[f.k]) : label ?? show(f, before[f.k]), to: f.kind === "user" ? await nm(after[f.k]) : show(f, after[f.k]) });
          if (f.kind === "user" && after[f.k] && after[f.k] !== user?.id)
            await query("INSERT INTO notifications (user_id, type, title, body, entity_type, entity_id) VALUES ($1,'assignment','Opportunity assigned to you',$2,'lead',$3)",
              [after[f.k], `${r.lead_code} ${r.name} (${line.label})`, r.id]).catch(() => {});
        }
      }
    }
    if (b.via === "voice" && changed) await logEvent(r.id, user, "comment", { comment: "Updated by voice (🎤 Speak to fill) — checked and saved by the user" });
    // stage
    if (b.stage && b.stage !== r.stage) {
      const st = stageOf(line, b.stage); const prev = stageOf(line, r.stage);
      if (!st) return res.status(400).json({ error: "Unknown stage" });
      const rawReason = clean(b.reason), comment = clean(b.comment);
      const reason = rawReason ? (st.reasons || []).find(x => x.toLowerCase() === String(rawReason).toLowerCase()) || rawReason : null;
      if ((st.hold || st.lost) && !reason) return res.status(400).json({ error: `Pick a reason for "${st.label}"` });
      if (st.won && line.countsOn === "first_disbursement") {
        const d = { ...before, ...(b.fields || {}) };
        if (!(Array.isArray(d.tranches) && d.tranches.some((t: any) => num(t?.amount_cr)))) return res.status(400).json({ error: "Record the first disbursement (date and amount) before marking it disbursed" });
      }
      set("stage", st.id); set("status", statusFor(line, st.id));
      set("hold_reason", st.hold ? reason : null);
      if (st.lost) { set("lost_reason", reason); set("lost_comment", comment); }
      else if (prev?.lost) { set("lost_reason", null); set("lost_comment", null); }
      sets.push(st.won || st.lost ? "closed_at=COALESCE(closed_at, NOW())" : "closed_at=NULL");
      const path = { ...(r.stage_path || {}), [st.id]: { at: new Date().toISOString(), by: user?.name || null } };
      set("stage_path", JSON.stringify(path), "::jsonb");
      await logEvent(r.id, user, "stage", { field: "stage", label: "Stage", from: prev?.label || r.stage, to: st.label, comment: [reason, comment].filter(Boolean).join(" — ") || null });
      changed++;
    } else if (clean(b.comment) && !b.fields) {
      await logEvent(r.id, user, "comment", { comment: clean(b.comment) }); changed++;
    }
    if (sets.length) {
      sets.push("updated_at=NOW()");
      await query(`UPDATE leads SET ${sets.join(", ")} WHERE id=$1`, p);
      if (changed) await logAudit({ entityType: "lead", entityId: r.id, entityCode: r.lead_code, action: "UPDATE", userId: user?.id, userName: user?.name, userRole: user?.role,
        recordDisplay: `${r.name} (${r.lead_code}) — ${line.label}`, before: r, after: b });
    }
    const fresh = await loadRecord(req, r.id);
    res.json({ ...row(fresh.line, fresh.r), changed });
  } catch (e) { fail(res, e); }
});

// ── Mandate signed → create the mandate (IB deal) with milestones / roadshow workspace ──
const KIND_BY_TYPE: [RegExp, string, string][] = [
  [/\bipo\b|capital markets/i, "ipo", "IPO"], [/qip/i, "qip", "QIP"], [/rights/i, "rights", "Rights issue"], [/m&a|merger|acquisition/i, "ma", "M&A advisory"],
  [/pre-ipo|primary|secondary|equity|private|strategic|roadshow/i, "pe", "Private equity / pre-IPO"], [/debt/i, "debt", "Debt / NCD"],
];
router.post("/records/:id/convert", async (req, res) => {
  try {
    const { r, line } = await loadRecord(req, req.params.id);
    if (line.convertTo !== "mandate") return res.status(400).json({ error: "This desk tracks the mandate on the record itself" });
    if (r.mandate) return res.status(409).json({ error: `Already has mandate ${r.mandate.deal_code}`, deal_id: r.mandate.id });
    if (stageIdx(line, r.stage) < stageIdx(line, "mandate")) return res.status(400).json({ error: "Move it to \"Mandate signed\" first" });
    const d = toFields(line, r);
    const k = KIND_BY_TYPE.find(([re]) => re.test(String(d.transaction_type || r.opportunity_type || "")));
    const code = await nextDealCode(r.vertical);
    const stage = (await query("SELECT label FROM pipeline_stages WHERE entity='deal' AND vertical='ib' AND is_active ORDER BY sort_order LIMIT 1")).rows[0]?.label || "Active";
    const details = { converted_from: r.lead_code, business_line: line.id, kind: k?.[1], fee_pct: num(d.fee_pct), expected_fee: r.expected_fee != null ? Number(r.expected_fee) : undefined };
    const deal = (await query(
      `INSERT INTO deals (deal_code, name, vertical, type, value, stage, client_id, rm_id, notes, deal_date, expected_close, created_by, created_by_name, details, stage_path, lead_id)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,CURRENT_DATE,$10,$11,$12,$13::jsonb,'{}'::jsonb,$14) RETURNING id, deal_code`,
      [code, r.name, r.vertical, k?.[2] || d.transaction_type || line.short, r.value_estimate, stage, r.client_id, r.assigned_rm_id, `Mandate from ${r.lead_code} (${line.label})`,
       r.expected_close, req.user?.id || null, req.user?.name || null, JSON.stringify(details), r.id])).rows[0];
    await logEvent(r.id, req.user, "mandate", { to: deal.deal_code, comment: "Mandate created — milestones, investors and roadshow are on the mandate" });
    await logAudit({ entityType: "deal", entityId: deal.id, entityCode: deal.deal_code, action: "CREATE", userId: req.user?.id, userName: req.user?.name, userRole: req.user?.role,
      recordDisplay: `${r.name} (${deal.deal_code}) — mandate from ${r.lead_code}`, after: deal });
    res.status(201).json(deal);
  } catch (e) { fail(res, e); }
});

// ── Company search for the record form (accounts already in the CRM) ──
router.get("/companies/search", async (req, res) => {
  try {
    const s = String(req.query.q || "").trim();
    if (s.length < 2) return res.json([]);
    const r = await query(`SELECT id, name, client_code, sector, hq_city, website FROM clients WHERE COALESCE(status,'') <> 'Merged' AND (name ILIKE $1 OR client_code ILIKE $1 OR cin ILIKE $1)
                           ORDER BY (name ILIKE $2) DESC, name LIMIT 8`, [`%${s}%`, `${s}%`]);
    res.json(r.rows);
  } catch (e) { fail(res, e); }
});

export default router;
