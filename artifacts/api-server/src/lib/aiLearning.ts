import { query } from "./db";
import { VERTICALS } from "./aiAgent";
import { BUSINESS_LINES } from "./businessLines";

// NIYTRI Intelligence learning loop
//  • Guard: model-written SQL is checked BEFORE it runs — values that don't exist and row-multiplying joins are refused with a precise
//    message, so the model corrects itself in the same answer (code, not prompt).
//  • Feedback: 👍 / 👎 on every answer (ai_feedback). 👎 + comment re-runs the question with the user's correction.
//  • Lessons: every correction (and every 👍 answer with data) proposes a lesson — a rule and / or a verified question → SQL example
//    (ai_lessons, status 'pending'). Only lessons an administrator approved go into the prompt; admins can edit, test, reject or disable them.

export async function ensureAiLearning() {
  await query(`CREATE TABLE IF NOT EXISTS ai_feedback (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(), message_id uuid, conversation_id uuid, user_id uuid, user_name varchar(160),
    question text, answer text, queries jsonb DEFAULT '[]', rating smallint NOT NULL, comment text,
    corrected_answer text, corrected_queries jsonb DEFAULT '[]', lesson_id uuid, created_at timestamptz DEFAULT now())`);
  await query("CREATE INDEX IF NOT EXISTS ix_ai_feedback_msg ON ai_feedback (message_id)");
  await query(`CREATE TABLE IF NOT EXISTS ai_lessons (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(), title varchar(200), rule text, question text, sql text,
    source varchar(20) NOT NULL DEFAULT 'correction', feedback_id uuid, status varchar(20) NOT NULL DEFAULT 'pending',
    proposed_by_name varchar(160), wrong_answer text, user_comment text, corrected_answer text,
    reviewed_by_name varchar(160), reviewed_at timestamptz, review_note text, uses integer DEFAULT 0, last_used_at timestamptz,
    created_at timestamptz DEFAULT now(), updated_at timestamptz DEFAULT now())`);
  await query("CREATE INDEX IF NOT EXISTS ix_ai_lessons_status ON ai_lessons (status, created_at DESC)");
}

const DESK_IDS = BUSINESS_LINES.map(l => l.id);
const strip = (sql: string) => sql.replace(/--[^\n]*/g, " ");

/** Check a model-written query before running it. Returns an error the model can act on, or null. */
export function guardSql(sql: string): string | null {
  const s = strip(sql);
  // business_line: only the desk ids exist
  for (const m of s.matchAll(/business_line\s*(?:=|ilike|like)\s*'([^']*)'/gi)) {
    const v = m[1];
    if (!DESK_IDS.some(id => id.toLowerCase() === v.toLowerCase().replace(/%/g, "")) && !/^ib_?%$/i.test(v))
      return `business_line has no value '${v}'. It is one of ${DESK_IDS.map(x => `'${x}'`).join(", ")}. For all Investment Banking use vertical = 'Investment Banking' instead. Fix the query and run it again.`;
  }
  for (const m of s.matchAll(/business_line\s+in\s*\(([^)]*)\)/gi)) {
    const bad = [...m[1].matchAll(/'([^']*)'/g)].map(x => x[1]).filter(v => !DESK_IDS.includes(v.toLowerCase()));
    if (bad.length) return `business_line has no value ${bad.map(b => `'${b}'`).join(", ")}. Valid: ${DESK_IDS.join(", ")}. Fix the query and run it again.`;
  }
  // vertical: full names, not codes
  const names = VERTICALS.map(v => v.name); const codes = VERTICALS.map(v => v.code);
  for (const m of s.matchAll(/\b(?:\w+\.)?vertical\s*=\s*'([^']*)'/gi)) {
    const v = m[1];
    if (!names.some(n => n.toLowerCase() === v.toLowerCase())) {
      const hit = VERTICALS.find(x => x.code.toLowerCase() === v.toLowerCase() || x.name.toLowerCase().startsWith(v.toLowerCase()));
      // client_verticals.vertical holds codes — allow codes there
      if (/client_verticals/i.test(s) && codes.includes(v.toLowerCase())) continue;
      // pipeline_stages.vertical holds vertical codes and desk ids
      if (/pipeline_stages/i.test(s) && (codes.includes(v.toLowerCase()) || DESK_IDS.includes(v.toLowerCase()))) continue;
      return `vertical has no value '${v}'. Use the full name${hit ? ` '${hit.name}'` : ""} (${names.map(n => `'${n}'`).join(", ")}). Fix the query and run it again.`;
    }
  }
  // row-multiplying join: lenders × disbursements (both many per opportunity)
  if (/\bib_deal_lenders\b/i.test(s) && /\bib_disbursements\b/i.test(s) && /\bjoin\b/i.test(s))
    return "Joining ib_deal_lenders with ib_disbursements repeats every disbursement on every lender row, so totals come out wrong. Use ib_deal_lenders.disbursed_cr_from_lender for what each lender disbursed, and the desk table's disbursed_cr for the opportunity total. Rewrite the query.";
  return null;
}

/** Extra text for the last tool result when every query in a round found nothing — verify filters before answering "none". */
export const ZERO_ROWS_HINT = "\n\nSYSTEM CHECK: every query in this step returned 0 rows. Before you tell the user there is nothing, check the filter values exist — run SELECT DISTINCT on each column you filtered (status, stage, business_line, vertical, type, sector …), loosen name matches (ILIKE '%word%'), widen date ranges — then query again with values that exist. Only say 'none' if that also finds nothing, and say what you checked.";

/** Approved lessons for the prompt: all rules, and the few verified examples that match this question best. */
export async function lessonsFor(question: string): Promise<string> {
  const rows = (await query("SELECT id, title, rule, question, sql FROM ai_lessons WHERE status='approved' ORDER BY updated_at DESC LIMIT 300").catch(() => ({ rows: [] as any[] }))).rows;
  if (!rows.length) return "";
  const words = (t: string) => new Set(String(t || "").toLowerCase().match(/[a-z0-9]{3,}/g) || []);
  const q = words(question);
  const scored = rows.filter((r: any) => r.question && r.sql).map((r: any) => {
    const w = words(r.question); let hit = 0; w.forEach(x => { if (q.has(x)) hit++; });
    return { r, score: hit / Math.max(3, w.size) };
  }).filter(x => x.score >= 0.25).sort((a, b) => b.score - a.score).slice(0, 4).map(x => x.r);
  const rules = rows.filter((r: any) => r.rule).slice(0, 40);
  const used = [...new Set([...rules, ...scored].map((r: any) => r.id))];
  if (used.length) query("UPDATE ai_lessons SET uses = uses + 1, last_used_at = NOW() WHERE id = ANY($1)", [used]).catch(() => {});
  let out = "";
  if (rules.length) out += `\n\nLEARNED RULES (from user feedback, approved by an administrator — always follow these):\n${rules.map((r: any) => `- ${String(r.rule).trim()}`).join("\n")}`;
  if (scored.length) out += `\n\nVERIFIED EXAMPLES (approved queries for similar questions — reuse their approach):\n${scored.map((r: any) => `Q: ${r.question}\nSQL: ${String(r.sql).replace(/\s+/g, " ").slice(0, 1200)}`).join("\n\n")}`;
  return out;
}
