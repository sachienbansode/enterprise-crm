// Field rules shared by the server and the app (same file in artifacts/crm/src/lib/fieldRules.ts — keep them identical).
// Dates: what can't be in the future, what can't be in the past, which date must come after which.
// Numbers: no negatives, percentages 0–100, fees within sense, received / retained / disbursed never above the deal.
export const PAST_ONLY = new Set(["lead_received", "first_contacted", "first_interaction", "last_interaction", "last_meeting", "mandate_signed_date", "date_of_incorporation",
  "date_of_birth", "fin_as_of", "info_as_of", "pitched_on", "decision_on", "opened_at", "closed_at", "disbursed_on", "first_disbursement", "meeting_date_done", "completed_at"]);
export const FUTURE_ONLY = new Set(["next_action_date", "expected_mandate_date", "expected_close", "next_step_date", "next_follow_up", "due_date"]);
/** [later, earlier, message] — the later date may not be before the earlier one */
export const ORDER: [string, string, string][] = [
  ["first_interaction", "lead_received", "First interaction can't be before the lead was received"],
  ["last_meeting", "first_interaction", "Last meeting can't be before the first interaction"],
  ["last_interaction", "first_contacted", "Last interaction can't be before the first contact"],
  ["exclusivity_until", "mandate_signed_date", "Exclusivity can't end before the mandate was signed"],
  ["decision_on", "pitched_on", "Decision date can't be before the pitch date"],
  ["next_step_date", "pitched_on", "Next step can't be before the pitch date"],
];
const PCT_MAX: Record<string, number> = { fee_pct: 25, expected_fee_pct: 25, success_fee_pct: 25 };
const MONEY_MAX = 1_000_000;   // ₹ crore — anything above is a typo
/** amount fields that may not exceed another amount on the same record: [field, cap field, message] */
export const CAPS: [string, string, string][] = [
  ["funds_received_cr", "potential_raise_cr", "Funds received can't be more than the raise"],
  ["retained_fee_cr", "est_fee_cr", "Fee retained can't be more than the estimated fee"],
  ["approved_cr", "requested_cr", "Amount approved can't be more than the amount pitched"],
];

export const todayIST = () => new Date(Date.now() + 5.5 * 3600e3).toISOString().slice(0, 10);
const addYears = (d: string, y: number) => `${Number(d.slice(0, 4)) + y}${d.slice(4)}`;
const iso = (v: any) => { const s = v == null ? "" : String(v).slice(0, 10); return /^\d{4}-\d{2}-\d{2}$/.test(s) ? s : null; };
const fmt = (d: string) => { const [y, m, dd] = d.split("-"); return `${dd}-${m}-${y}`; };

export type FieldDef = { k: string; label?: string; kind?: string };
export type RuleError = { k: string; message: string };

/** Min / max for a date input (the app sets them on the picker). */
export function dateBounds(k: string): { min?: string; max?: string } {
  const t = todayIST();
  if (PAST_ONLY.has(k)) return { min: k === "date_of_birth" || k === "date_of_incorporation" ? "1900-01-01" : "2000-01-01", max: t };
  if (FUTURE_ONLY.has(k)) return { min: t, max: addYears(t, 10) };
  return { min: "2000-01-01", max: addYears(t, 15) };
}

/**
 * Check values. `before` = the saved values (a future-only date that didn't change may stay in the past — e.g. an old follow-up).
 * fields: definitions with kind (date / money / pct / number); labels used in messages.
 */
export function checkValues(values: Record<string, any>, fields: FieldDef[], before: Record<string, any> = {}): RuleError[] {
  const errs: RuleError[] = []; const t = todayIST();
  const label = (k: string) => fields.find(f => f.k === k)?.label || (k.replace(/^p_/, "promoter ").replace(/_/g, " ").replace(/\bemail\b/i, "e-mail").replace(/^./, c => c.toUpperCase()));
  const kindOf = (k: string) => fields.find(f => f.k === k)?.kind || (/_on$|_date$|^date_|_at$|_until$|^(lead_received|first_interaction|last_meeting|first_contacted|last_interaction)$/.test(k) ? "date" : /_cr$/.test(k) ? "money" : /_pct$|^probability$/.test(k) ? "pct" : "");
  for (const [k, raw] of Object.entries(values)) {
    if (raw == null || raw === "") continue;
    const kind = kindOf(k);
    if (kind === "date") {
      const d = iso(raw);
      if (!d) { errs.push({ k, message: `${label(k)}: enter a valid date` }); continue; }
      if (d < "1900-01-01") { errs.push({ k, message: `${label(k)}: date looks wrong` }); continue; }
      if (PAST_ONLY.has(k) && d > t) errs.push({ k, message: `${label(k)} can't be in the future` });
      const changed = iso(before[k]) !== d;
      if (FUTURE_ONLY.has(k) && changed && d < t) errs.push({ k, message: `${label(k)} can't be in the past (today is ${fmt(t)})` });
      if (!PAST_ONLY.has(k) && d > addYears(t, 15)) errs.push({ k, message: `${label(k)} is too far ahead` });
      if (k === "date_of_birth" && d > addYears(t, -18) && d <= t) errs.push({ k, message: "Date of birth: the client must be at least 18" });
    } else if (kind === "money" || kind === "number") {
      const n = Number(String(raw).replace(/[,₹\s]/g, ""));
      if (!Number.isFinite(n)) errs.push({ k, message: `${label(k)} must be a number` });
      else if (n < 0) errs.push({ k, message: `${label(k)} can't be negative` });
      else if (kind === "money" && n > MONEY_MAX) errs.push({ k, message: `${label(k)} looks too large — amounts are in ₹ crore` });
    } else if (kind === "pct") {
      const n = Number(raw);
      if (!Number.isFinite(n)) errs.push({ k, message: `${label(k)} must be a number` });
      else if (n < 0 || n > 100) errs.push({ k, message: `${label(k)} must be between 0 and 100` });
      else if (PCT_MAX[k] && n > PCT_MAX[k]) errs.push({ k, message: `${label(k)} above ${PCT_MAX[k]}% looks wrong` });
    }
  }
  // contact details: e-mail, Indian mobile (10 digits from 6–9, +91 / 0 allowed) or an international +number, PAN, CIN, website
  for (const [k, raw] of Object.entries(values)) {
    if (raw == null || raw === "" || typeof raw === "object") continue;
    const v = String(raw).trim(); if (!v) continue;
    if (/(^|_)e?mail$/.test(k) && !/^[^@\s]+@[^@\s]+\.[A-Za-z]{2,}$/.test(v)) errs.push({ k, message: `${label(k)}: enter a valid e-mail, e.g. name@company.com` });
    else if (/(^|_)(mobile|phone)$/.test(k)) {
      const d = v.replace(/[\s()-]/g, "");
      const ok = /^(\+91|0091|91|0)?[6-9]\d{9}$/.test(d) || (/^\+\d{8,15}$/.test(d) && !d.startsWith("+91"));
      if (!ok) errs.push({ k, message: `${label(k)}: enter a 10-digit mobile number (or +country code for abroad)` });
    } else if (/(^|_)pan$/.test(k) && !/^[A-Z]{5}[0-9]{4}[A-Z]$/.test(v.toUpperCase())) errs.push({ k, message: `${label(k)}: PAN must be 10 characters, e.g. ABCDE1234F` });
    else if (/(^|_)cin$/.test(k) && !/^[LU]\d{5}[A-Z]{2}\d{4}[A-Z]{3}\d{6}$/.test(v.toUpperCase().replace(/\s+/g, ""))) errs.push({ k, message: `${label(k)}: CIN must be 21 characters, e.g. L17110MH1973PLC019786` });
    else if (/(^|_)website$/.test(k) && !/^(https?:\/\/)?[\w-]+(\.[\w-]+)+([\/?#].*)?$/i.test(v)) errs.push({ k, message: `${label(k)}: enter a web address, e.g. www.company.com` });
  }
  const val = (k: string) => (k in values ? values[k] : before[k]);
  for (const [a, b, msg] of ORDER) { const x = iso(val(a)), y = iso(val(b)); if (x && y && x < y && (a in values || b in values)) errs.push({ k: a, message: msg }); }
  for (const [a, cap, msg] of CAPS) { const x = Number(val(a)), c = Number(val(cap)); if (val(a) != null && val(a) !== "" && val(cap) != null && val(cap) !== "" && x > c && (a in values || cap in values)) errs.push({ k: a, message: `${msg} (${c})` }); }
  return errs;
}

/** Server helper: run the rules; on a problem send 400 { error, errors } and return true. */
export function rejectInvalid(res: any, values: Record<string, any>, fields: FieldDef[], before: Record<string, any> = {}): boolean {
  const vals: Record<string, any> = {}; for (const f of fields) if (values[f.k] !== undefined) vals[f.k] = values[f.k];
  const e = checkValues(vals, fields, before);
  if (e.length) { res.status(400).json({ error: e[0].message, errors: e }); return true; }
  return false;
}

/** E-mail / mobile / PAN / CIN / website checks on whatever contact keys the payload has (also each person in a people[] list). */
export const CONTACT_KEY = /(^|_)(e?mail|mobile|phone|pan|cin|website)$/;
export function rejectContact(res: any, values: Record<string, any>): boolean {
  const pick = (o: any) => Object.fromEntries(Object.entries(o || {}).filter(([k]) => CONTACT_KEY.test(k)));
  let e = checkValues(pick(values), []);
  if (!e.length && Array.isArray(values?.people)) for (const [i, p] of values.people.entries()) { e = checkValues(pick(p), []).map(x => ({ ...x, message: `Person ${i + 1}: ${x.message}` })); if (e.length) break; }
  if (e.length) { res.status(400).json({ error: e[0].message, errors: e }); return true; }
  return false;
}
