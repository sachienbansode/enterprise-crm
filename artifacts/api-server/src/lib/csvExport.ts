// CSV downloads — admins only (Super Admin and vertical admins such as "IB Admin", "Retail Admin"), PII always masked.
// Every export on every screen goes through sendCsv(): role check, masking, formula-safe cells, audit entry.
import type { Request, Response, NextFunction } from "express";
import { isAdmin } from "./session";
import { query } from "./db";
import { randomUUID } from "crypto";

export const canExport = (u?: { role?: string } | null) => isAdmin(u as any);

export function requireExport(req: Request, res: Response, next: NextFunction) {
  if (canExport((req as any).user)) return next();
  res.status(403).json({ error: "CSV download is available to admins only.", code: "EXPORT_NOT_ALLOWED" });
}

export type PiiKind = "email" | "phone" | "pan" | "aadhaar" | "dob" | "address" | "account" | "ip" | null;

/** What kind of personal data a column holds, from its key or label. */
export function piiKind(col: string): PiiKind {
  const c = String(col || "").toLowerCase().replace(/[^a-z0-9]+/g, "_");
  if (/(^|_)ip(_address)?($|_)/.test(c)) return "ip";
  if (/e_?mail/.test(c)) return "email";
  if (/(phone|mobile|whatsapp|landline|contact_no|contact_number|^tel)/.test(c)) return "phone";
  if (/(^|_)pan($|_|_no|_number)/.test(c)) return "pan";
  if (/(aadhaar|aadhar|uidai)/.test(c)) return "aadhaar";
  if (/(dob|date_of_birth|birth_date|birthday)/.test(c)) return "dob";
  if (/(address|street|pincode|pin_code|postal|zip)/.test(c)) return "address";
  if (/(account_no|account_number|acct|bank_account|demat|dp_id|bo_id|ckyc|folio)/.test(c)) return "account";
  return null;
}

const keepLast = (s: string, n: number, ch = "X") => s.length <= n ? ch.repeat(s.length) : ch.repeat(s.length - n) + s.slice(-n);

export function maskEmail(s: string) {
  const [u, d] = s.split("@");
  if (!d) return keepLast(s, 2, "*");
  return (u.length <= 2 ? u[0] || "" : u.slice(0, 2)) + "***@" + d;
}
export function maskPhone(s: string) {
  const digits = s.replace(/\D/g, "");
  return digits.length < 4 ? "XXXX" : "XXXXXX" + digits.slice(-4);
}

/** Mask one value of a known kind. */
export function maskValue(kind: PiiKind, v: any): string {
  if (v == null || v === "") return "";
  const s = v instanceof Date ? v.toISOString().slice(0, 10) : String(v).trim();
  switch (kind) {
    case "email": return s.split(/[,;\s]+/).filter(Boolean).map(maskEmail).join("; ");
    case "phone": return s.split(/[,;/]+/).map(x => x.trim()).filter(Boolean).map(maskPhone).join("; ");
    case "pan": return keepLast(s.toUpperCase().replace(/\s/g, ""), 4);
    case "aadhaar": { const d = s.replace(/\D/g, ""); return "XXXX XXXX " + d.slice(-4); }
    case "dob": { const y = s.match(/(19|20)\d{2}/); return y ? `XX-XX-${y[0]}` : "XX-XX-XXXX"; }
    case "address": return "[masked]";
    case "account": return keepLast(s.replace(/\s/g, ""), 4);
    case "ip": { const p = s.split("."); return p.length === 4 ? `${p[0]}.${p[1]}.x.x` : "[masked]"; }
    default: return maskText(s);
  }
}

/** Free text (notes, JSON, names of files…): mask e-mails, Indian mobiles, PAN and Aadhaar numbers found anywhere. */
export function maskText(s: string): string {
  return s
    .replace(/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g, m => maskEmail(m))
    .replace(/\b[A-Z]{5}[0-9]{4}[A-Z]\b/g, m => keepLast(m, 4))
    .replace(/\b\d{4}[ -]?\d{4}[ -]?\d{4}\b/g, m => "XXXX XXXX " + m.replace(/\D/g, "").slice(-4))
    .replace(/(?<![\d.])(?:\+?91[\s-]?|0)?[6-9]\d{4}[\s-]?\d{5}(?![\d.])/g, m => maskPhone(m));
}

function cellText(v: any): string {
  if (v == null) return "";
  if (v instanceof Date) return v.toISOString();
  if (Array.isArray(v)) return v.map(x => (x && typeof x === "object" ? JSON.stringify(x) : String(x))).join("; ");
  if (typeof v === "object") return JSON.stringify(v);
  return String(v);
}

/** Quote for CSV and stop spreadsheet formulas (=, +, -, @ at the start). */
function esc(s: string): string {
  if (/^[=+\-@\t\r]/.test(s) && !/^-?\d+(\.\d+)?$/.test(s)) s = "'" + s;
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

export function buildCsv(head: string[], rows: any[][], kinds?: PiiKind[]): string {
  const k = kinds || head.map(piiKind);
  const lines = rows.map(r => head.map((_, i) => {
    const raw = cellText(r[i]);
    return esc(k[i] ? maskValue(k[i], raw) : maskText(raw));
  }).join(","));
  return "\uFEFF" + [head.map(esc).join(","), ...lines].join("\r\n");
}

/** Mask, write the CSV and record the download in the audit log. */
export async function sendCsv(req: Request, res: Response, o: { screen: string; filename: string; head: string[]; rows: any[][]; kinds?: PiiKind[] }) {
  const u = (req as any).user || {};
  if (!canExport(u)) return res.status(403).json({ error: "CSV download is available to admins only.", code: "EXPORT_NOT_ALLOWED" });
  const csv = buildCsv(o.head, o.rows, o.kinds);
  const fname = o.filename.replace(/[^\w.\-]+/g, "_");
  const ip = String((req.headers["x-forwarded-for"] as string)?.split(",")[0] || req.socket?.remoteAddress || "").replace(/^::ffff:/, "").trim();
  await query(
    `INSERT INTO audit_logs (entity_type, entity_id, entity_code, user_id, user_name, user_role, action, details, record_display, ip_address)
     VALUES ('Export', $1, $2, $3, $4, $5, 'EXPORT', $6, $7, $8)`,
    [randomUUID(), o.screen, u.id || null, u.name || null, u.viewAs?.realRole || u.role || null,
     `CSV download · ${o.screen} · ${o.rows.length} rows · PII masked`, fname, /^[\d.:a-f]+$/i.test(ip) ? ip : null],
  ).catch(() => {});
  res.setHeader("Content-Type", "text/csv; charset=utf-8");
  res.setHeader("Content-Disposition", `attachment; filename="${fname}"`);
  res.setHeader("X-PII-Masked", "true");
  res.send(csv);
}
