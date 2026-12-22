import { query } from "./db";
import { BUSINESS_LINES, LENDER_STATUSES, lineById, type BusinessLine, type LineField } from "./businessLines";

// Proper tables for business-line desks. The common opportunity (code, company, stage, owner, priority, next action, value text)
// stays in `leads`; every desk-specific BRD field gets a typed column in that desk's own table (1 row per opportunity),
// and lenders / disbursement tranches are child tables. Columns are created from the desk definition at startup, so a field
// added to the definition becomes a column automatically.
//
//   ib_equity_opportunities  — Equity Fundraising       ib_debt_mandates   — Debt Syndication (non-real estate)
//   ib_re_deals              — Real Estate Debt         ib_ecm_opportunities — ECM & Merchant Banking
//   ib_deal_lenders          — lenders approached per opportunity (status, note)
//   ib_disbursements         — disbursement tranches (date, amount ₹ Cr, lender, reference)

export const DESK_TABLE: Record<string, string> = {
  ib_eq: "ib_equity_opportunities", ib_debt: "ib_debt_mandates", ib_re: "ib_re_deals", ib_ecm: "ib_ecm_opportunities",
};
/** Values worked out by the server and stored as columns too (for reports / SQL). */
const DERIVED: Record<string, [string, string][]> = {
  ib_debt: [["disbursed_cr", "numeric(18,4)"], ["first_disbursement", "date"], ["success_fee_cr", "numeric(18,4)"]],
  ib_re: [["disbursed_cr", "numeric(18,4)"], ["first_disbursement", "date"], ["success_fee_cr", "numeric(18,4)"]],
};
const IDENT = /^[a-z][a-z0-9_]{0,62}$/;

/** Amount text → ₹ crore: "₹51 Cr deal" → 51, "75 L" → 0.75, "500000000" (rupees) → 50, "₹2.5 crore" → 2.5. */
export function toCrore(v: any): number | null {
  if (v == null || v === "") return null;
  if (typeof v === "number") return isFinite(v) ? (v >= 100000 ? v / 1e7 : v) : null;
  const t = String(v).replace(/,/g, "");
  const m = t.match(/([0-9]+(?:\.[0-9]+)?)\s*(crores?|cr\b|lakhs?|lacs?|l\b|mn|million|k\b)?/i);
  if (!m) return null;
  const n = parseFloat(m[1]); const u = (m[2] || "").toLowerCase();
  if (u.startsWith("cr")) return n;
  if (u.startsWith("l")) return n / 100;
  if (u === "mn" || u === "million") return n / 10;
  if (u === "k") return n / 10000;
  return n >= 100000 ? n / 1e7 : n;          // a bare large number is rupees; a small one is already crore
}

/** Desk fields that live in the desk table (not in leads, not child tables). The value field is kept here as a number too. */
export const tableFields = (line: BusinessLine): LineField[] =>
  line.fields.filter(f => !["company", "user", "lenders", "tranches"].includes(f.kind) && (!f.core || f.core === "value"));
export const derivedCols = (line: BusinessLine) => (DERIVED[line.id] || []).map(([c]) => c);
export const hasLenders = (line: BusinessLine) => line.fields.some(f => f.kind === "lenders");
export const hasTranches = (line: BusinessLine) => line.fields.some(f => f.kind === "tranches");

function colType(f: LineField) {
  switch (f.kind) {
    case "money": case "pct": case "number": return "numeric(18,4)";
    case "date": return "date";
    case "yesno": return "boolean";
    case "multi": return "text[]";
    default: return "text";
  }
}

/** Create / extend the desk tables (idempotent; runs at startup). */
export async function ensureDeskTables() {
  for (const line of BUSINESS_LINES) {
    const t = DESK_TABLE[line.id]; if (!t) continue;
    await query(`CREATE TABLE IF NOT EXISTS ${t} (
      lead_id uuid PRIMARY KEY REFERENCES leads(id) ON DELETE CASCADE,
      created_at timestamptz DEFAULT now(), updated_at timestamptz DEFAULT now())`);
    for (const f of tableFields(line)) if (IDENT.test(f.k)) await query(`ALTER TABLE ${t} ADD COLUMN IF NOT EXISTS ${f.k} ${colType(f)}`);
    for (const [c, ty] of DERIVED[line.id] || []) await query(`ALTER TABLE ${t} ADD COLUMN IF NOT EXISTS ${c} ${ty}`);
    if (tableFields(line).some(f => f.k === "mandate_ref"))
      await query(`CREATE UNIQUE INDEX IF NOT EXISTS uq_${t}_mandate_ref ON ${t} (lower(mandate_ref)) WHERE mandate_ref IS NOT NULL AND mandate_ref <> ''`);
    for (const k of ["sector", "transaction_type", "mandate_status", "pipeline_category", "work_status", "type_of_deal"])
      if (tableFields(line).some(f => f.k === k)) await query(`CREATE INDEX IF NOT EXISTS ix_${t}_${k} ON ${t} (${k})`);
  }
  await query(`CREATE TABLE IF NOT EXISTS ib_deal_lenders (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(), lead_id uuid NOT NULL REFERENCES leads(id) ON DELETE CASCADE,
    lender_name varchar(200) NOT NULL, lender_client_id uuid, status varchar(40) NOT NULL DEFAULT 'To Approach', note text,
    sort integer DEFAULT 0, created_at timestamptz DEFAULT now(), updated_at timestamptz DEFAULT now())`);
  await query("CREATE INDEX IF NOT EXISTS ix_ib_deal_lenders_lead ON ib_deal_lenders (lead_id, sort)");
  await query("CREATE INDEX IF NOT EXISTS ix_ib_deal_lenders_name ON ib_deal_lenders (lower(lender_name))");
  await query(`CREATE TABLE IF NOT EXISTS ib_disbursements (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(), lead_id uuid NOT NULL REFERENCES leads(id) ON DELETE CASCADE,
    disbursed_on date, amount_cr numeric(18,4), lender varchar(200), reference varchar(120),
    sort integer DEFAULT 0, created_at timestamptz DEFAULT now())`);
  await query("CREATE INDEX IF NOT EXISTS ix_ib_disbursements_lead ON ib_disbursements (lead_id, disbursed_on)");
  await migrateFromDetails();
  await titleCaseStoredValues();
  await backfillAmounts();
  await ecmPendingItems();
}
/** ECM "Pending item" became a drop-down: free text that isn't one of the values moves to "Pending item details" and the item becomes "Other". */
async function ecmPendingItems() {
  const opts = (lineById("ib_ecm")?.fields.find(f => f.k === "pending_item")?.options || []).map(o => o.toLowerCase());
  if (!opts.length) return;
  await query(`UPDATE ib_ecm_opportunities SET pending_note = COALESCE(NULLIF(pending_note, ''), pending_item), pending_item = 'Other', updated_at = now()
                WHERE COALESCE(pending_item, '') <> '' AND lower(pending_item) <> ALL($1::text[])`, [opts]).catch(e => console.error("[desks] pending items:", e.message));
}

/** Records from before the desks kept size / fee only in leads (value_estimate text, expected_fee ₹): fill the desk's own columns once. */
async function backfillAmounts() {
  for (const line of BUSINESS_LINES) {
    const t = DESK_TABLE[line.id]; const vf = line.fields.find(f => f.core === "value");
    if (!t || !vf || !IDENT.test(vf.k)) continue;
    const rows = (await query(`SELECT l.id, l.value_estimate, l.expected_fee, x.* FROM leads l JOIN ${t} x ON x.lead_id = l.id
                               WHERE l.business_line = $1 AND (x.${vf.k} IS NULL AND l.value_estimate IS NOT NULL)`, [line.id])).rows;
    for (const r of rows) {
      const size = toCrore(r.value_estimate);
      if (size == null) continue;
      const sets = [`${vf.k} = $2`]; const p: any[] = [r.id, Math.round(size * 10000) / 10000];
      const fee = r.expected_fee != null ? Number(r.expected_fee) / 1e7 : null;     // expected_fee is in rupees
      if (line.id === "ib_ecm" && fee != null && r.est_fee_cr == null) {
        p.push(Math.round(fee * 10000) / 10000); sets.push(`est_fee_cr = $${p.length}`);
        if (r.retained_fee_cr == null) sets.push(`retained_fee_cr = $${p.length}`);
        if (r.fee_pct == null && size > 0) { p.push(Math.round(fee / size * 10000) / 100); sets.push(`fee_pct = $${p.length}`); }
      } else if (fee != null && size > 0 && line.fields.some(f => f.k === "fee_pct") && r.fee_pct == null && line.id !== "ib_debt") {
        p.push(Math.round(fee / size * 10000) / 100); sets.push(`fee_pct = $${p.length}`);
      }
      await query(`UPDATE ${t} SET ${sets.join(", ")}, updated_at = now() WHERE lead_id = $1`, p);
    }
  }
}

/** Dropdown values, lender statuses and reasons are shown in Title Case — bring values saved earlier in line (case-insensitive match only). */
async function titleCaseStoredValues() {
  await query("ALTER TABLE ib_deal_lenders ALTER COLUMN status SET DEFAULT 'To Approach'").catch(() => {});
  for (const st of LENDER_STATUSES) await query("UPDATE ib_deal_lenders SET status=$1 WHERE lower(status)=lower($1) AND status<>$1", [st]);
  for (const line of BUSINESS_LINES) {
    const t = DESK_TABLE[line.id]; if (!t) continue;
    for (const f of tableFields(line)) {
      if (f.kind !== "select" || !f.options || !IDENT.test(f.k)) continue;
      for (const o of f.options) await query(`UPDATE ${t} SET ${f.k}=$1 WHERE lower(${f.k})=lower($1) AND ${f.k}<>$1`, [o]);
    }
    const src = line.fields.find(f => f.core === "source");
    for (const o of src?.options || []) await query("UPDATE leads SET source=$1 WHERE business_line=$2 AND lower(source)=lower($1) AND source<>$1", [o, line.id]);
    for (const st of line.stages) {
      await query("UPDATE pipeline_stages SET label=$1 WHERE entity='lead' AND vertical=$2 AND stage_id=$3 AND label<>$1", [st.label, line.id, st.id]);
      for (const r of st.reasons || []) {
        await query("UPDATE leads SET hold_reason=$1 WHERE business_line=$2 AND lower(hold_reason)=lower($1) AND hold_reason<>$1", [r, line.id]);
        await query("UPDATE leads SET lost_reason=$1 WHERE business_line=$2 AND lower(lost_reason)=lower($1) AND lost_reason<>$1", [r, line.id]);
      }
    }
  }
}

/** Records saved before the desk tables existed kept their fields in leads.details — move them once, then clear details. */
async function migrateFromDetails() {
  for (const line of BUSINESS_LINES) {
    const t = DESK_TABLE[line.id]; if (!t) continue;
    const rows = (await query(`SELECT l.id, l.details FROM leads l WHERE l.business_line=$1 AND NOT EXISTS (SELECT 1 FROM ${t} x WHERE x.lead_id=l.id)`, [line.id])).rows;
    for (const r of rows) {
      const d = r.details || {};
      await writeDesk(line, r.id, d, Array.isArray(d.lenders) ? d.lenders : undefined, Array.isArray(d.tranches) ? d.tranches : undefined);
      await query("UPDATE leads SET details='{}'::jsonb WHERE id=$1", [r.id]);
    }
  }
}

const toCol = (f: LineField, v: any) => {
  if (v === undefined || v === null || v === "") return null;
  if (["money", "pct", "number"].includes(f.kind)) { const n = typeof v === "number" ? v : parseFloat(String(v).replace(/,/g, "")); return isFinite(n) ? n : null; }
  if (f.kind === "yesno") return v === true || v === "Yes";
  if (f.kind === "multi") return Array.isArray(v) ? v.map(String) : [String(v)];
  if (f.kind === "date") return /^\d{4}-\d{2}-\d{2}/.test(String(v)) ? String(v).slice(0, 10) : null;
  return String(v);
};

/** Upsert the desk row and (when given) replace its lenders / tranches. `d` holds desk values by field key, incl. derived ones. */
export async function writeDesk(line: BusinessLine, leadId: string, d: Record<string, any>, lenders?: any[], tranches?: any[]) {
  const t = DESK_TABLE[line.id]; if (!t) return;
  const cols: string[] = []; const vals: any[] = [leadId];
  for (const f of tableFields(line)) { if (!IDENT.test(f.k)) continue; cols.push(f.k); vals.push(toCol(f, d[f.k])); }
  for (const [c, ty] of DERIVED[line.id] || []) { cols.push(c); vals.push(d[c] == null || d[c] === "" ? null : ty === "date" ? String(d[c]).slice(0, 10) : d[c]); }
  const ph = cols.map((_, i) => `$${i + 2}`);
  await query(`INSERT INTO ${t} (lead_id, ${cols.join(", ")}) VALUES ($1, ${ph.join(", ")})
               ON CONFLICT (lead_id) DO UPDATE SET ${cols.map(c => `${c}=EXCLUDED.${c}`).join(", ")}, updated_at=now()`, vals);
  if (lenders && hasLenders(line)) {
    await query("DELETE FROM ib_deal_lenders WHERE lead_id=$1", [leadId]);
    for (const [i, l] of lenders.entries()) {
      if (!String(l?.name || "").trim()) continue;
      await query("INSERT INTO ib_deal_lenders (lead_id, lender_name, status, note, sort) VALUES ($1,$2,$3,$4,$5)",
        [leadId, String(l.name).trim().slice(0, 200), String(l.status || "To Approach").slice(0, 40), l.note ? String(l.note) : null, i]);
    }
    // the lender's organisation in the group client master (same name, Pvt / Ltd ignored) — one identity, lender role on this deal
    await query(`UPDATE ib_deal_lenders l SET lender_client_id = c.id FROM clients c WHERE l.lead_id=$1 AND l.lender_client_id IS NULL AND COALESCE(c.status,'') <> 'Merged'
                   AND regexp_replace(regexp_replace(lower(c.name), '\\m(private|pvt|limited|ltd|llp|the|india|co|company|inc|corp|corporation)\\M', '', 'g'), '[^a-z0-9]', '', 'g')
                     = regexp_replace(regexp_replace(lower(l.lender_name), '\\m(private|pvt|limited|ltd|llp|the|india|co|company|inc|corp|corporation)\\M', '', 'g'), '[^a-z0-9]', '', 'g')`, [leadId]).catch(() => {});
  }
  if (tranches && hasTranches(line)) {
    await query("DELETE FROM ib_disbursements WHERE lead_id=$1", [leadId]);
    for (const [i, tr] of tranches.entries()) {
      const amt = tr?.amount_cr == null || tr.amount_cr === "" ? null : parseFloat(String(tr.amount_cr));
      if (amt == null && !tr?.date) continue;
      await query("INSERT INTO ib_disbursements (lead_id, disbursed_on, amount_cr, lender, reference, sort) VALUES ($1,$2,$3,$4,$5,$6)",
        [leadId, /^\d{4}-\d{2}-\d{2}/.test(String(tr.date || "")) ? String(tr.date).slice(0, 10) : null, isFinite(amt as number) ? amt : null,
         tr.lender ? String(tr.lender).slice(0, 200) : null, tr.ref ? String(tr.ref).slice(0, 120) : null, i]);
    }
  }
}

/** SQL pieces to read a desk with its child lists: select list + join. row_to_json keeps dates as YYYY-MM-DD and numerics as numbers. */
export function deskSelect(line: BusinessLine) {
  const t = DESK_TABLE[line.id];
  const sel = [`(SELECT row_to_json(x) FROM ${t} x WHERE x.lead_id=l.id) AS ext`];
  if (hasLenders(line)) sel.push(`(SELECT COALESCE(json_agg(json_build_object('name', dl.lender_name, 'status', dl.status, 'note', dl.note) ORDER BY dl.sort, dl.created_at), '[]'::json)
                                    FROM ib_deal_lenders dl WHERE dl.lead_id=l.id) AS lenders_j`);
  if (hasTranches(line)) sel.push(`(SELECT COALESCE(json_agg(json_build_object('date', di.disbursed_on, 'amount_cr', di.amount_cr, 'lender', di.lender, 'ref', di.reference) ORDER BY di.sort, di.disbursed_on), '[]'::json)
                                     FROM ib_disbursements di WHERE di.lead_id=l.id) AS tranches_j`);
  return sel.join(",\n            ");
}

/** Desk values (by field key) from a row read with deskSelect. */
export function deskValues(line: BusinessLine, r: any): Record<string, any> {
  const x = r.ext || {}; const out: Record<string, any> = {};
  for (const f of tableFields(line)) {
    const v = x[f.k];
    out[f.k] = v == null ? null : f.kind === "yesno" ? (v ? "Yes" : "No") : ["money", "pct", "number"].includes(f.kind) ? Number(v) : f.kind === "date" ? String(v).slice(0, 10) : v;
  }
  for (const c of derivedCols(line)) out[c] = x[c] == null ? null : c === "first_disbursement" ? String(x[c]).slice(0, 10) : Number(x[c]);
  if (hasLenders(line)) out.lenders = r.lenders_j || [];
  if (hasTranches(line)) out.tranches = (r.tranches_j || []).map((t: any) => ({ ...t, date: t.date ? String(t.date).slice(0, 10) : null, amount_cr: t.amount_cr == null ? null : Number(t.amount_cr) }));
  return out;
}
