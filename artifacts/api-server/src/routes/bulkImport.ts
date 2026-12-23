// Bulk upload for data migration — admins and vertical admins.
//   GET  /api/import/types               what this user may import
//   GET  /api/import/template/:type      CSV template (header + one example row)
//   POST /api/import/:type { csv, dry_run }  check every row (dry_run) or import the valid ones; per-row result
// Rows are created through the app's own APIs (same user, same rules, duplicate checks, audit, history),
// so an import behaves exactly like typing the records in. CSV from Excel ("Save As → CSV UTF-8").
import { Router } from "express";
import { query } from "../lib/db";
import { isAdmin } from "../lib/session";
import { pageAllowed } from "../lib/rolePages";
import { investorMatches, nameSimilarity } from "../lib/nameMatch";

export const bulkImportRouter = Router();
const MAX_ROWS = 2000;
const FWD = ["authorization", "cookie"];

type Col = { k: string; label: string; required?: boolean; example?: string; help?: string };
const COMPANY: Col[] = [
  { k: "name", label: "Company Name", required: true, example: "Zenith Agro Foods Ltd" }, { k: "cin", label: "CIN", example: "U15400MH2015PTC123456" },
  { k: "sector", label: "Sector", example: "Consumer Products" }, { k: "industry", label: "Industry" }, { k: "group_name", label: "Group" },
  { k: "listed_status", label: "Listing Status", example: "Unlisted", help: "Listed / Unlisted / SME Listed" }, { k: "exchange_symbol", label: "NSE BSE Symbol" },
  { k: "hq_city", label: "City", example: "Pune" }, { k: "website", label: "Website" }, { k: "date_of_incorporation", label: "Date of Incorporation", help: "YYYY-MM-DD or DD-MM-YYYY" },
  { k: "relationship_owner", label: "Relationship Owner", help: "user name or e-mail" }, { k: "relationship_strength", label: "Relationship Strength", example: "Warm", help: "Cold / Warm / Strong" },
  { k: "revenue_cr", label: "Revenue Cr" }, { k: "valuation_cr", label: "Valuation Cr" }, { k: "fin_year", label: "Financial Year", example: "FY26" },
  { k: "promoter_name", label: "Promoter Name", example: "Rahul Shetty" }, { k: "promoter_designation", label: "Promoter Designation", example: "Managing Director" },
  { k: "promoter_role", label: "Promoter Role", example: "Promoter", help: "Promoter / Management / CFO / CS / Board / Other" },
  { k: "promoter_email", label: "Promoter Email" }, { k: "promoter_mobile", label: "Promoter Mobile" }, { k: "notes", label: "Notes" },
];
const PEOPLE: Col[] = [
  { k: "company", label: "Company", required: true, example: "Zenith Agro Foods Ltd", help: "company name, CIN or NIYT code" }, { k: "name", label: "Name", required: true, example: "Anita Rao" },
  { k: "designation", label: "Designation", example: "CFO" }, { k: "role_type", label: "Role", example: "CFO", help: "Promoter / Management / CFO / CS / Board / Other" },
  { k: "email", label: "Email" }, { k: "mobile", label: "Mobile" }, { k: "linkedin", label: "LinkedIn" }, { k: "notes", label: "Notes" },
];
const INVESTOR: Col[] = [
  { k: "name", label: "Investor Name", required: true, example: "Blue Ridge Capital" }, { k: "investor_type", label: "Type", example: "Private Equity" },
  { k: "city", label: "City", example: "Mumbai" }, { k: "country", label: "Country", example: "India" }, { k: "aum_cr", label: "AUM Cr" },
  { k: "ticket_min_cr", label: "Ticket Min Cr" }, { k: "ticket_max_cr", label: "Ticket Max Cr" }, { k: "sectors", label: "Sectors", help: "separate with ;" },
  { k: "deal_types", label: "Deal Types", help: "separate with ;" }, { k: "contact_name", label: "Contact Name" }, { k: "contact_designation", label: "Contact Designation" },
  { k: "contact_email", label: "Contact Email" }, { k: "contact_phone", label: "Contact Phone" }, { k: "website", label: "Website" },
  { k: "relationship", label: "Relationship", example: "Warm", help: "Cold / Warm / Strong / New" }, { k: "notes", label: "Notes" },
  { k: "allow_similar", label: "Allow Similar", help: "Yes = a different firm with a name close to one already in the list" },
];
const CLIENT: Col[] = [
  { k: "name", label: "Client Name", required: true, example: "Meera Iyer" }, { k: "type", label: "Type", example: "Individual", help: "Individual / Non-Individual" },
  { k: "category", label: "Category", example: "HNI" }, { k: "mobile", label: "Mobile" }, { k: "email", label: "Email" }, { k: "pan", label: "PAN" },
  { k: "address", label: "Address" }, { k: "date_of_birth", label: "Date of Birth" }, { k: "status", label: "Status", example: "Active" }, { k: "kyc_status", label: "KYC Status", example: "Pending" },
  { k: "verticals", label: "Verticals", example: "retail", help: "retail; corporate; ib; aif; ie; amc — separate with ;" }, { k: "rm", label: "RM", help: "user name or e-mail" }, { k: "notes", label: "Notes" },
];

// ── CSV ──
export function parseCsv(text: string): string[][] {
  const s = text.replace(/^\uFEFF/, ""); const rows: string[][] = []; let row: string[] = [], cell = "", q = false;
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (q) { if (c === '"') { if (s[i + 1] === '"') { cell += '"'; i++; } else q = false; } else cell += c; continue; }
    if (c === '"') q = true; else if (c === ",") { row.push(cell); cell = ""; }
    else if (c === "\n" || c === "\r") { if (c === "\r" && s[i + 1] === "\n") i++; row.push(cell); rows.push(row); row = []; cell = ""; }
    else cell += c;
  }
  if (cell || row.length) { row.push(cell); rows.push(row); }
  return rows.filter(r => r.some(x => x.trim()));
}
const esc = (v: string) => /[",\n]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v;
const norm = (x: string) => x.toLowerCase().replace(/[^a-z0-9]+/g, "");
const date = (v: string) => { const t = v.trim(); let m = t.match(/^(\d{4})-(\d{1,2})-(\d{1,2})/); if (m) return `${m[1]}-${m[2].padStart(2, "0")}-${m[3].padStart(2, "0")}`;
  m = t.match(/^(\d{1,2})[-/.](\d{1,2})[-/.](\d{4})$/); return m ? `${m[3]}-${m[2].padStart(2, "0")}-${m[1].padStart(2, "0")}` : null; };
const numv = (v: string) => { const n = Number(String(v).replace(/[,₹\s]|cr(ore)?s?$/gi, "")); return Number.isFinite(n) ? n : null; };

async function deskTypes(req: any) {
  const r = await self(req, "GET", "/lines?vertical=ib"); return r.ok && Array.isArray(r.body) ? r.body.map((l: any) => ({ id: `desk:${l.id}`, label: `IB opportunities — ${l.label}`, desk: l.id })) : [];
}
async function self(req: any, method: string, path: string, body?: any): Promise<{ ok: boolean; status: number; body: any }> {
  const headers: Record<string, string> = { "Content-Type": "application/json" };
  for (const h of FWD) if (req.headers[h]) headers[h] = String(req.headers[h]);
  const r = await fetch(`http://127.0.0.1:${process.env.PORT}/api${path}`, { method, headers, body: body ? JSON.stringify(body) : undefined });
  return { ok: r.ok, status: r.status, body: await r.json().catch(() => ({})) };
}
async function deskCols(req: any, desk: string): Promise<{ cols: Col[]; cfg: any }> {
  const r = await self(req, "GET", `/lines/${desk}/config`); if (!r.ok) throw Object.assign(new Error("Desk not available"), { status: 404 });
  const cfg = r.body;
  const cols: Col[] = [{ k: "__stage", label: "Stage", example: cfg.stages[0]?.label, help: cfg.stages.filter((s: any) => !s.hold && !s.lost).map((s: any) => s.label).join(" / ") },
    ...cfg.fields.filter((f: any) => !f.computed && !["lenders", "tranches"].includes(f.kind)).map((f: any) => ({
      k: f.k, label: f.label.replace(/[(),%₹/]/g, " ").replace(/\s+/g, " ").trim(), required: f.kind === "company",
      example: f.kind === "company" ? "Zenith Agro Foods Ltd" : f.options?.[0] || "", help: f.kind === "select" && f.options?.length ? f.options.slice(0, 12).join(" / ") : f.kind === "date" ? "YYYY-MM-DD" : f.kind === "user" ? "user name or e-mail" : f.kind === "multi" ? "separate with ;" : undefined }))];
  return { cols, cfg };
}

bulkImportRouter.use((req, res, next) => isAdmin(req.user) ? next() : res.status(403).json({ error: "Bulk upload is available to admins and vertical admins." }));

bulkImportRouter.get("/types", async (req, res) => {
  const t: any[] = [{ id: "companies", label: "IB companies (with first promoter)" }, { id: "people", label: "Company promoters / management" }, { id: "investors", label: "Investors" }];
  if (await pageAllowed(req.user?.role, "ClientRegistry")) t.push({ id: "clients", label: "Clients (Client Registry)" });
  res.json({ types: [...t, ...(await deskTypes(req))] });
});

async function colsFor(req: any, type: string) {
  if (type === "companies") return { cols: COMPANY }; if (type === "people") return { cols: PEOPLE }; if (type === "investors") return { cols: INVESTOR };
  if (type === "clients") { if (!(await pageAllowed(req.user?.role, "ClientRegistry"))) throw Object.assign(new Error("Client Registry isn't part of your access"), { status: 403 }); return { cols: CLIENT }; }
  if (type.startsWith("desk:")) return deskCols(req, type.slice(5));
  throw Object.assign(new Error("Unknown type"), { status: 404 });
}

bulkImportRouter.get("/template/:type", async (req, res) => {
  try {
    const { cols } = await colsFor(req, req.params.type);
    const csv = "\uFEFF" + [cols.map(c => esc(c.label + (c.required ? " *" : ""))).join(","), cols.map(c => esc(c.example || "")).join(","),
      cols.map(c => esc(c.help ? `(${c.help})` : "")).join(",")].join("\r\n");
    res.setHeader("Content-Type", "text/csv; charset=utf-8");
    res.setHeader("Content-Disposition", `attachment; filename="import-${req.params.type.replace(":", "-")}-template.csv"`);
    res.send(csv);
  } catch (e: any) { res.status(e.status || 500).json({ error: e.message }); }
});

bulkImportRouter.post("/:type", async (req, res) => {
  try {
    const type = req.params.type, dry = req.body?.dry_run !== false;
    const { cols, cfg } = await colsFor(req, type) as any;
    const rows = parseCsv(String(req.body?.csv || ""));
    if (rows.length < 2) return res.status(400).json({ error: "The file has no data rows (row 1 = column names)." });
    const head = rows[0].map(h => norm(h.replace(/\*/g, "")));
    const idx: Record<string, number> = {};
    for (const c of cols) { const i = head.findIndex(h => h === norm(c.label) || h === norm(c.k)); if (i >= 0) idx[c.k] = i; }
    const missing = cols.filter((c: Col) => c.required && idx[c.k] === undefined).map((c: Col) => c.label);
    if (missing.length) return res.status(400).json({ error: `Missing column(s): ${missing.join(", ")}. Download the template for the column names.` });
    const unknown = rows[0].filter((h, i) => h.trim() && !Object.values(idx).includes(i)).map(h => h.trim());
    const data = rows.slice(1).filter(r => !(r.every(x => !x.trim() || /^\(.*\)$/.test(x.trim()))));   // skip the template's help row
    if (data.length > MAX_ROWS) return res.status(400).json({ error: `At most ${MAX_ROWS} rows per file — split it.` });

    const users = (await query("SELECT id, name, lower(email) AS email FROM users WHERE status='Active'")).rows;
    const userOf = (v: string) => { const t = v.trim().toLowerCase(); return users.find(u => u.email === t || u.name.toLowerCase() === t)?.id || null; };
    const companyOf = async (v: string) => {
      const t = v.trim(); if (!t) return null;
      const r = (await query(`SELECT id FROM clients WHERE COALESCE(status,'') <> 'Merged' AND (upper(cin)=upper($1) OR upper(client_code)=upper($1) OR lower(name)=lower($1)) ORDER BY (upper(cin)=upper($1)) DESC LIMIT 1`, [t])).rows[0];
      return r?.id || null;
    };
    const results: any[] = [];
    const seen = new Set<string>(); const fileNames: string[] = [];
    for (const [n, r] of data.entries()) {
      const rowNo = n + 2;
      const get = (k: string) => (idx[k] !== undefined ? String(r[idx[k]] ?? "").trim() : "");
      const errs: string[] = [];
      for (const c of cols as Col[]) if (c.required && !get(c.k)) errs.push(`${c.label} is empty`);
      let path = "", body: any = null, key = "";
      try {
        if (type === "companies") {
          body = Object.fromEntries(COMPANY.filter(c => !c.k.startsWith("promoter_") && c.k !== "relationship_owner").map(c => [c.k, get(c.k) || undefined]));
          for (const k of ["revenue_cr", "valuation_cr"]) if (body[k]) { body[k] = numv(body[k]); if (body[k] == null) errs.push(`${k} is not a number`); }
          if (body.date_of_incorporation) { body.date_of_incorporation = date(body.date_of_incorporation); if (!body.date_of_incorporation) errs.push("Date of Incorporation: use YYYY-MM-DD"); }
          if (body.cin) body.cin = body.cin.toUpperCase();
          const pick = (k: string, list: string[]) => { if (!body[k]) return; const o = list.find(x => norm(x) === norm(body[k])); if (o) body[k] = o; else errs.push(`${k === "listed_status" ? "Listing Status" : "Relationship Strength"}: use ${list.join(" / ")}`); };
          pick("listed_status", ["Listed", "Unlisted", "SME Listed"]); pick("relationship_strength", ["Cold", "Warm", "Strong"]);
          if (get("relationship_owner")) { body.relationship_owner_id = userOf(get("relationship_owner")); if (!body.relationship_owner_id) errs.push(`No active user "${get("relationship_owner")}"`); }
          if (get("promoter_name")) body.people = [{ name: get("promoter_name"), designation: get("promoter_designation"), role_type: get("promoter_role") || "Promoter", email: get("promoter_email"), mobile: get("promoter_mobile") }];
          key = body.cin || norm(body.name || "");
          if (body.cin && (await query("SELECT 1 FROM clients WHERE upper(cin)=$1", [body.cin])).rowCount) errs.push("A company with this CIN is already in the CRM");
          else if (body.name) {
            const ex = (await query("SELECT name FROM clients WHERE COALESCE(status,'') <> 'Merged' AND lower(left(name,3)) = lower(left($1,3))", [body.name])).rows.find((x: any) => nameSimilarity(x.name, body.name) >= 0.97);
            if (ex) errs.push(`A company with this name is already in the CRM ("${ex.name}")`);
          }
          path = "/ib/companies";
        } else if (type === "people") {
          const cid = await companyOf(get("company")); if (!cid) errs.push(`Company "${get("company")}" not found`);
          body = Object.fromEntries(PEOPLE.filter(c => c.k !== "company").map(c => [c.k, get(c.k) || undefined]));
          key = `${cid}|${norm(body.name || "")}`;
          if (cid && (await query("SELECT 1 FROM company_people WHERE client_id=$1 AND lower(name)=lower($2)", [cid, body.name || ""])).rowCount) errs.push("This person is already listed at the company");
          path = `/ib/companies/${cid}/people`;
        } else if (type === "investors") {
          body = Object.fromEntries(INVESTOR.map(c => [c.k, get(c.k) || undefined]));
          for (const k of ["aum_cr", "ticket_min_cr", "ticket_max_cr"]) if (body[k]) { body[k] = numv(body[k]); if (body[k] == null) errs.push(`${k} is not a number`); }
          for (const k of ["sectors", "deal_types"]) body[k] = body[k] ? String(body[k]).split(/[;|]/).map((x: string) => x.trim()).filter(Boolean) : [];
          key = "";   // in-file repeats are matched fuzzily below
          const allow = /^(y|yes|true|1)$/i.test(get("allow_similar"));
          delete body.allow_similar;
          if (body.name) {
            const m = await investorMatches(body.name);
            if (m.exact) errs.push(`Already in the investor list as "${m.exact.name}"`);
            else if (m.similar.length && !allow) errs.push(`Looks like "${m.similar[0].name}" (${m.similar[0].score}% match) — use that exact name, or put Yes in "Allow Similar" if it is a different firm`);
            const twin = fileNames.find(n => nameSimilarity(n, body.name) >= 0.97);
            if (twin) errs.push(`Repeated in this file ("${twin}")`); else fileNames.push(body.name);
            if (!m.exact && !(m.similar.length && !allow)) body.force = true;
          }
          path = "/ib/investors";
        } else if (type === "clients") {
          body = Object.fromEntries(CLIENT.filter(c => !["verticals", "rm"].includes(c.k)).map(c => [c.k, get(c.k) || undefined]));
          if (body.date_of_birth) { body.date_of_birth = date(body.date_of_birth); if (!body.date_of_birth) errs.push("Date of Birth: use YYYY-MM-DD"); }
          if (body.pan) body.pan = body.pan.toUpperCase().replace(/\s/g, "");
          const V: Record<string, string> = { retail: "retail", retailbroking: "retail", corporate: "corporate", corporatebroking: "corporate", ib: "ib", investmentbanking: "ib", aif: "aif", ie: "ie", institutionalequities: "ie", amc: "amc" };
          body.verticals = get("verticals") ? get("verticals").split(/[;|,]/).map(x => V[norm(x)]).filter(Boolean) : [];
          if (get("rm")) { body.rm_id = userOf(get("rm")); if (!body.rm_id) errs.push(`No active user "${get("rm")}"`); }
          key = body.pan || norm(body.name || "");
          path = "/clients";
        } else if (type.startsWith("desk:")) {
          const fields: Record<string, any> = {};
          for (const f of cfg.fields) {
            const v = get(f.k); if (!v || f.computed) continue;
            if (f.kind === "company") fields[f.k] = { name: v };
            else if (f.kind === "select") { const o = (f.options || []).find((x: string) => norm(x) === norm(v)); if (o) fields[f.k] = o; else if (f.options?.length) errs.push(`${f.label}: "${v}" is not in the list`); else fields[f.k] = v; }
            else if (f.kind === "multi") fields[f.k] = v.split(/[;|]/).map(x => x.trim()).filter(Boolean);
            else if (f.kind === "user") { const u = userOf(v); if (u) fields[f.k] = u; else errs.push(`${f.label}: no active user "${v}"`); }
            else if (f.kind === "date") { const d = date(v); if (d) fields[f.k] = d; else errs.push(`${f.label}: use YYYY-MM-DD`); }
            else if (["money", "pct", "number"].includes(f.kind)) { const x = numv(v); if (x == null) errs.push(`${f.label} is not a number`); else fields[f.k] = x; }
            else if (f.kind === "yesno") fields[f.k] = /^(y|yes|true|1)$/i.test(v);
            else fields[f.k] = v;
          }
          let stage: string | undefined;
          if (get("__stage")) { const s = cfg.stages.find((x: any) => norm(x.label) === norm(get("__stage")) || x.id === get("__stage")); if (!s) errs.push(`Stage "${get("__stage")}" is not a stage of this desk`); else if (s.hold || s.lost) errs.push("Import open records only (not On Hold / Lost)"); else stage = s.id; }
          body = { fields, stage }; key = "";
          path = `/lines/${cfg.id}/records`;
        }
        if (key) { if (seen.has(key)) errs.push("Repeated in this file"); seen.add(key); }
      } catch (e: any) { errs.push(e.message); }
      if (errs.length) { results.push({ row: rowNo, ok: false, errors: errs }); continue; }
      if (dry) { results.push({ row: rowNo, ok: true, ready: true }); continue; }
      const r2 = await self(req, "POST", path, body);
      const created = r2.body?.client_code || r2.body?.lead_code || r2.body?.code || r2.body?.record?.code || r2.body?.name || r2.body?.id;
      results.push(r2.ok ? { row: rowNo, ok: true, created } : { row: rowNo, ok: false, errors: [r2.body?.error || `Error ${r2.status}`] });
    }
    const ok = results.filter(r => r.ok).length;
    if (!dry) await query(`INSERT INTO audit_logs (entity_type, entity_id, entity_code, user_id, user_name, user_role, action, details, record_display)
        VALUES ('Import', gen_random_uuid(), $1, $2, $3, $4, 'IMPORT', $5, $6)`,
      [type, req.user?.id || null, req.user?.name || null, req.user?.role || null, `Bulk upload · ${type} · ${ok} imported, ${results.length - ok} skipped`, String(req.body?.filename || "upload.csv").slice(0, 200)]).catch(() => {});
    res.json({ dry_run: dry, total: results.length, ok, failed: results.length - ok, unknown_columns: unknown, results });
  } catch (e: any) { res.status(e.status || 500).json({ error: e.message }); }
});
