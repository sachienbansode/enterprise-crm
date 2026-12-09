import { createHash } from "crypto";
import { query } from "./db";
import BUNDLED from "../data/ni-lessons.json";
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
  // Portable learning: a fingerprint per lesson, so lessons can be exported from one deployment and loaded into another without duplicates
  //   (computed by the database, so new, edited and imported lessons always carry it; same formula as lessonFingerprint below)
  await query(`ALTER TABLE ai_lessons ADD COLUMN IF NOT EXISTS fingerprint text GENERATED ALWAYS AS (md5(
      lower(btrim(regexp_replace(COALESCE(rule, ''), '\\s+', ' ', 'g'))) || '|' || lower(btrim(regexp_replace(COALESCE(question, ''), '\\s+', ' ', 'g'))))) STORED`);
  await query("CREATE INDEX IF NOT EXISTS ix_ai_lessons_fp ON ai_lessons (fingerprint)");
  // Auto-approval (admin setting, on by default) with a full learning log and rollback
  await query("ALTER TABLE ai_lessons ADD COLUMN IF NOT EXISTS auto_approved boolean DEFAULT false");
  await query(`CREATE TABLE IF NOT EXISTS ai_lesson_events (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(), lesson_id uuid NOT NULL, action varchar(30) NOT NULL, by_name varchar(160), note text, at timestamptz DEFAULT now())`);
  await query("CREATE INDEX IF NOT EXISTS ix_ai_lesson_events_at ON ai_lesson_events (at DESC)");
  await query(`INSERT INTO app_settings (key, value) VALUES ('ni_auto_approve', 'true') ON CONFLICT DO NOTHING`);
  // Lessons shipped with the app (src/data/ni-lessons.json) — every new deployment starts trained
  const pack: any = BUNDLED;
  if (Array.isArray(pack?.lessons) && pack.lessons.length) {
    const r = await importLessons(pack.lessons, "bundled", "NIYTRI Intelligence pack");
    if (r.added) console.log(`[ni] loaded ${r.added} bundled lesson(s)`);
  }
}

// ── Auto-approval and the learning log ──
export async function autoApproveOn(): Promise<boolean> {
  const r = (await query("SELECT value FROM app_settings WHERE key='ni_auto_approve'").catch(() => ({ rows: [] as any[] }))).rows[0];
  return r ? r.value !== false && r.value !== "false" : true;
}
export async function lessonEvent(lessonId: string, action: string, by: string | null, note?: string | null) {
  await query("INSERT INTO ai_lesson_events (lesson_id, action, by_name, note) VALUES ($1,$2,$3,$4)", [lessonId, action, by, note ? String(note).slice(0, 2000) : null]).catch(() => {});
}

// ── Portable lessons: export from one deployment, import (or ship in src/data/ni-lessons.json) to another ──
const norm = (v: any) => String(v || "").replace(/[ \t\n\r\f\v]+/g, " ").trim().toLowerCase();
export function lessonFingerprint(l: { rule?: string | null; question?: string | null }) {
  return createHash("md5").update(`${norm(l.rule)}|${norm(l.question)}`).digest("hex");
}
export async function exportLessons() {
  const rows = (await query(`SELECT title, rule, question, sql, source, reviewed_by_name, reviewed_at, created_at FROM ai_lessons
                              WHERE status='approved' AND (COALESCE(rule,'') <> '' OR (COALESCE(question,'') <> '' AND COALESCE(sql,'') <> '')) ORDER BY created_at`)).rows;
  return {
    format: "niytri-ni-lessons", version: 1, exported_at: new Date().toISOString(),
    note: "NIYTRI Intelligence lessons. Import in Admin → NI Settings → NI Learning, or ship as artifacts/api-server/src/data/ni-lessons.json.",
    lessons: rows.map((r: any) => ({ title: r.title || null, rule: r.rule || null, question: r.question || null, sql: r.sql || null,
      approved_by: r.reviewed_by_name || null, approved_at: r.reviewed_at || null })),
  };
}
/** Add lessons as approved. A lesson this deployment already has (same rule + question, in any status — even rejected) is skipped. */
export async function importLessons(list: any[], source: string, by: string) {
  let added = 0, skipped = 0; const errors: string[] = [];
  for (const l of (list || []).slice(0, 2000)) {
    const rule = String(l?.rule || "").trim().slice(0, 4000) || null, question = String(l?.question || "").trim().slice(0, 2000) || null;
    const sql = String(l?.sql || "").trim().slice(0, 20000) || null;
    if (!rule && !(question && sql)) { skipped++; continue; }
    if (sql) { const g = guardSql(sql); if (g) { errors.push(`${question || rule}: ${g.slice(0, 160)}`); skipped++; continue; } }
    const fp = lessonFingerprint({ rule, question });
    if ((await query("SELECT 1 FROM ai_lessons WHERE fingerprint=$1 LIMIT 1", [fp])).rows[0]) { skipped++; continue; }
    await query(`INSERT INTO ai_lessons (title, rule, question, sql, source, status, proposed_by_name, reviewed_by_name, reviewed_at, review_note)
                 VALUES ($1,$2,$3,$4,$5,'approved',$6,$6,NOW(),$7)`,
      [String(l?.title || rule || question).slice(0, 200), rule, question, sql, source.slice(0, 20), by.slice(0, 160),
       `Imported${l?.approved_by ? ` — approved by ${String(l.approved_by).slice(0, 80)} on the source deployment` : ""}`]);
    const nid = (await query("SELECT id FROM ai_lessons WHERE fingerprint=$1 ORDER BY created_at DESC LIMIT 1", [fp])).rows[0]?.id;
    if (nid) await lessonEvent(nid, source === "bundled" ? "loaded_from_pack" : "imported", by, null);
    added++;
  }
  return { added, skipped, errors: errors.slice(0, 20) };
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
