import { Router } from "express";
import { query, pool } from "../lib/db";
import { encrypt, decrypt } from "../lib/crypto";
import { visibleNames, visibleIds, deskSql } from "../lib/visibility";
import { VERTICALS, runScoped, schemaText, renderResults, makeMasker, type Scope } from "../lib/aiAgent";
import { guardSql, ZERO_ROWS_HINT, lessonsFor, exportLessons, importLessons, autoApproveOn, lessonEvent } from "../lib/aiLearning";
import { guideForNI } from "../lib/userGuide";
import { pageAllowed } from "../lib/rolePages";
import { agentTurn, isNarration, type AgentMsg } from "../lib/aiTools";

const router = Router();

// ─── PII masking helper — DB-driven field configs ─────────────────────────────
interface PiiField { regex_pattern: string; mask_display: string; field_key: string; }

function maskPiiInText(text: string, fields?: PiiField[]): string {
  if (fields && fields.length > 0) {
    let result = text;
    for (const f of fields) {
      try {
        // Skip patterns that are too short / catch-all (e.g. "." alone would replace every character)
        if (!f.regex_pattern || f.regex_pattern.trim().length < 4) continue;
        result = result.replace(new RegExp(f.regex_pattern, "g"), f.mask_display);
      } catch { /* skip bad regex */ }
    }
    return result;
  }
  // Fallback hardcoded patterns when DB not available
  return text
    .replace(/\b([A-Z]{5}[0-9]{4}[A-Z])\b/g, "XXXXX####X")
    .replace(/(\+91[-\s]?|0)?[6-9]\d{9}\b/g, "XXXXXXXXXX")
    .replace(/[a-zA-Z0-9._%+\-]+@[a-zA-Z0-9.\-]+\.[a-zA-Z]{2,}/g, "xxx@xxx.com")
    .replace(/\b\d{12,16}\b/g, "XXXX-XXXX-XXXX")
    .replace(/\b(0?[1-9]|[12]\d|3[01])[\/\-](0?[1-9]|1[0-2])[\/\-](19|20)\d{2}\b/g, "XX/XX/XXXX")
    .replace(/\b(19|20)\d{2}[\/\-](0?[1-9]|1[0-2])[\/\-](0?[1-9]|[12]\d|3[01])\b/g, "XXXX-XX-XX");
}

// ─── GET /api/ai/config ───────────────────────────────────────────────────────
// Returns all fields except the raw api_key. Adds `has_api_key` boolean.
router.get("/config", async (req, res) => {
  try {
    const result = await query(
      `SELECT id, provider, model, endpoint_url, temperature, max_tokens,
              system_prompt, enabled, updated_at, updated_by,
              table_access, bot_prompts, vertical_access_strict, pii_masking_enabled,
              fallback_enabled, fallback_provider, fallback_model, fallback_endpoint_url,
              (api_key IS NOT NULL AND api_key <> '') AS has_api_key,
              (fallback_api_key IS NOT NULL AND fallback_api_key <> '') AS has_fallback_api_key
       FROM ai_config LIMIT 1`,
    );
    if (!result.rows.length) return res.status(404).json({ error: "No AI config found" });
    // only admins see the set-up (model, endpoints, table access, prompts); everyone else just whether NI is on
    if (!/admin/i.test((req as any).user?.role || "")) { const c = result.rows[0]; return res.json({ enabled: c.enabled, has_api_key: c.has_api_key, pii_masking_enabled: c.pii_masking_enabled }); }
    res.json(result.rows[0]);
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

// ─── GET /api/ai/config/reveal — admin: decrypt and return the api_key ────────
router.get("/config/reveal", async (_req, res) => {
  try {
    const result = await query("SELECT api_key FROM ai_config LIMIT 1");
    if (!result.rows.length || !result.rows[0].api_key) {
      return res.status(404).json({ error: "No API key stored" });
    }
    const plain = decrypt(result.rows[0].api_key);
    res.json({ api_key: plain });
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

// ─── PUT /api/ai/config ───────────────────────────────────────────────────────
router.put("/config", async (req, res) => {
  try {
    const {
      provider, model, api_key, endpoint_url, temperature, max_tokens,
      system_prompt, enabled, updated_by,
      table_access, bot_prompts, vertical_access_strict, pii_masking_enabled,
      fallback_enabled, fallback_provider, fallback_model, fallback_api_key, fallback_endpoint_url,
    } = req.body;
    const existing = await query("SELECT id FROM ai_config LIMIT 1");
    const encryptedKey = api_key && api_key.trim() !== "" ? encrypt(api_key.trim()) : null;

    const tableAccessJson = table_access !== undefined ? JSON.stringify(table_access) : null;
    const botPromptsJson  = bot_prompts  !== undefined ? JSON.stringify(bot_prompts)  : null;
    const piiMasking = typeof pii_masking_enabled === "boolean" ? pii_masking_enabled : null;

    let result;
    if (existing.rows.length) {
      const id = existing.rows[0].id;
      result = await query(
        `UPDATE ai_config
         SET provider=COALESCE($1,provider), model=COALESCE($2,model),
             api_key=COALESCE($3,api_key), endpoint_url=COALESCE($4,endpoint_url),
             temperature=COALESCE($5,temperature), max_tokens=COALESCE($6,max_tokens),
             system_prompt=COALESCE($7,system_prompt), enabled=COALESCE($8,enabled),
             table_access=COALESCE($10::jsonb,table_access),
             bot_prompts=COALESCE($11::jsonb,bot_prompts),
             vertical_access_strict=COALESCE($12,vertical_access_strict),
             pii_masking_enabled=COALESCE($13,pii_masking_enabled),
             updated_by=$9, updated_at=NOW()
         WHERE id=$14
         RETURNING id, provider, model, endpoint_url, temperature, max_tokens,
                   system_prompt, enabled, table_access, bot_prompts, vertical_access_strict,
                   pii_masking_enabled, (api_key IS NOT NULL AND api_key <> '') AS has_api_key`,
        [provider, model, encryptedKey, endpoint_url, temperature, max_tokens,
         system_prompt, enabled, updated_by, tableAccessJson, botPromptsJson,
         vertical_access_strict ?? null, piiMasking, id],
      );
    } else {
      result = await query(
        `INSERT INTO ai_config (provider, model, api_key, endpoint_url, temperature, max_tokens,
                                system_prompt, enabled, updated_by, table_access, bot_prompts,
                                vertical_access_strict, pii_masking_enabled)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10::jsonb,$11::jsonb,$12,$13)
         RETURNING id, provider, model, endpoint_url, temperature, max_tokens,
                   system_prompt, enabled, table_access, bot_prompts, vertical_access_strict,
                   pii_masking_enabled, (api_key IS NOT NULL AND api_key <> '') AS has_api_key`,
        [provider, model, encryptedKey, endpoint_url, temperature, max_tokens,
         system_prompt, enabled, updated_by,
         tableAccessJson || '["clients","service_requests","leads","deals"]',
         botPromptsJson  || '{}', vertical_access_strict ?? true, piiMasking ?? true],
      );
    }
    // Fallback LLM settings (key stored encrypted; empty key = keep existing)
    const encFallbackKey = fallback_api_key && String(fallback_api_key).trim() !== "" ? encrypt(String(fallback_api_key).trim()) : null;
    const fb = await query(
      `UPDATE ai_config SET
         fallback_enabled=COALESCE($1,fallback_enabled), fallback_provider=COALESCE($2,fallback_provider),
         fallback_model=COALESCE($3,fallback_model), fallback_api_key=COALESCE($4,fallback_api_key),
         fallback_endpoint_url=COALESCE($5,fallback_endpoint_url)
       WHERE id=$6
       RETURNING fallback_enabled, fallback_provider, fallback_model, fallback_endpoint_url,
                 (fallback_api_key IS NOT NULL AND fallback_api_key <> '') AS has_fallback_api_key`,
      [typeof fallback_enabled === "boolean" ? fallback_enabled : null, fallback_provider || null,
       fallback_model || null, encFallbackKey, fallback_endpoint_url ?? null, result.rows[0].id],
    );
    Object.assign(result.rows[0], fb.rows[0] || {});

    await query(
      "INSERT INTO audit_logs (entity_type, entity_id, user_name, action, details) VALUES ('ai_config',$1,$2,'AI Config Updated',$3)",
      [result.rows[0].id, updated_by || "Admin",
       `Provider: ${provider}, Model: ${model}, Enabled: ${enabled}, PiiMasking: ${pii_masking_enabled}, Fallback: ${fallback_enabled ? `${fallback_provider}/${fallback_model}` : "off"}`],
    );
    res.json(result.rows[0]);
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

// ─── GET /api/ai/logs — paginated AI chat log for admin panel ─────────────────
router.get("/logs", async (req, res) => {
  try {
    const limit = Math.min(parseInt(String(req.query.limit || "50")), 200);
    const offset = parseInt(String(req.query.offset || "0"));
    const search = req.query.search as string || "";
    const rows = await query(
      `SELECT id, user_name, user_role, user_verticals, query, response, sql_query,
              provider, model, latency_ms, created_at
       FROM ai_chat_logs
       WHERE ($1 = '' OR user_name ILIKE $1 OR query ILIKE $1)
       ORDER BY created_at DESC LIMIT $2 OFFSET $3`,
      [search ? `%${search}%` : "", limit, offset],
    );
    const count = await query(
      "SELECT COUNT(*) as total FROM ai_chat_logs WHERE ($1='' OR user_name ILIKE $1 OR query ILIKE $1)",
      [search ? `%${search}%` : ""],
    );
    res.json({ rows: rows.rows, total: parseInt(count.rows[0].total) });
  } catch (err: any) { res.status(500).json({ error: err.message }); }
});

// Providers want strictly alternating user/assistant turns that start with the user.
function normalizeTurns(messages: any[]): { role: "user" | "assistant"; content: string }[] {
  const out: { role: "user" | "assistant"; content: string }[] = [];
  for (const m of messages) {
    const role = m.role === "assistant" ? "assistant" : "user";
    const content = String(m.content ?? "").trim();
    if (!content) continue;
    if (out.length && out[out.length - 1].role === role) out[out.length - 1].content += "\n\n" + content;
    else out.push({ role, content });
  }
  while (out.length && out[0].role !== "user") out.shift();
  return out;
}

// Helper: call one LLM provider. Throws on HTTP/API errors so the caller can fail over.
async function callProvider(config: any, apiKey: string, system: string, rawMessages: any[]): Promise<string> {
  const messages = normalizeTurns(rawMessages);
  const maxTokens = Math.max(Number(config.max_tokens) || 0, 2048);
  const temperature = Number.isFinite(parseFloat(String(config.temperature))) ? parseFloat(String(config.temperature)) : 0.2;
  if (config.provider === "anthropic") {
    const r = await fetch("https://api.anthropic.com/v1/messages", {
      method: "POST",
      headers: { "x-api-key": apiKey, "anthropic-version": "2023-06-01", "content-type": "application/json" },
      body: JSON.stringify({ model: config.model || "claude-sonnet-5-5", max_tokens: maxTokens, temperature, system, messages }),
    });
    const d: any = await r.json().catch(() => ({}));
    const text = (d.content || []).filter((b: any) => b.type === "text").map((b: any) => b.text).join("");
    if (!r.ok || !text) throw new Error(`anthropic ${r.status}: ${d.error?.message || "no content"}`);
    return text;
  }
  if (config.provider === "gemini") {
    const contents = messages.map(m => ({ role: m.role === "assistant" ? "model" : "user", parts: [{ text: m.content }] }));
    const r = await fetch(
      `https://generativelanguage.googleapis.com/v1beta/models/${config.model || "gemini-2.0-flash"}:generateContent?key=${apiKey}`,
      { method: "POST", headers: { "content-type": "application/json" },
        body: JSON.stringify({ systemInstruction: { parts: [{ text: system }] }, contents, generationConfig: { temperature, maxOutputTokens: maxTokens } }) },
    );
    const d: any = await r.json().catch(() => ({}));
    const text = (d.candidates?.[0]?.content?.parts || []).map((p: any) => p.text || "").join("");
    if (!r.ok || !text) throw new Error(`gemini ${r.status}: ${d.error?.message || "no content"}`);
    return text;
  }
  // OpenAI / Azure / custom endpoint (OpenAI-compatible)
  const endpoint = config.endpoint_url || "https://api.openai.com/v1/chat/completions";
  const model = config.model || "gpt-4o";
  const reasoning = /^(o\d|gpt-5)/i.test(model); // reasoning models: no temperature, max_completion_tokens
  const headers: Record<string, string> = { "Content-Type": "application/json" };
  if (config.provider === "azure") headers["api-key"] = apiKey; else headers["Authorization"] = `Bearer ${apiKey}`;
  const r = await fetch(endpoint, {
    method: "POST", headers,
    body: JSON.stringify({
      model,
      ...(reasoning ? { max_completion_tokens: Math.max(maxTokens, 8000) } : { temperature, max_tokens: maxTokens }),
      messages: [{ role: "system", content: system }, ...messages],
    }),
  });
  const d: any = await r.json().catch(() => ({}));
  const text = d.choices?.[0]?.message?.content;
  if (!r.ok || !text) throw new Error(`${config.provider || "openai"} ${r.status}: ${d.error?.message || "no content"}`);
  return text;
}

// Helper: call the primary LLM; on failure, retry once on the fallback LLM (if enabled).
// Records the provider/model actually used on config.__used for logging.
async function callLLM(config: any, apiKey: string, system: string, messages: any[]): Promise<string> {
  try {
    const out = await callProvider(config, apiKey, system, messages);
    config.__used = { provider: config.provider, model: config.model, fallback: false };
    return out;
  } catch (primaryErr: any) {
    if (!config.fallback_enabled || !config.fallback_provider || !config.fallback_api_key) throw primaryErr;
    console.warn("[AI] Primary LLM failed, switching to fallback:", primaryErr.message);
    const fbKey = decrypt(config.fallback_api_key);
    const fbConfig = {
      ...config,
      provider: config.fallback_provider,
      model: config.fallback_model,
      endpoint_url: config.fallback_endpoint_url || null,
    };
    const out = await callProvider(fbConfig, fbKey, system, messages);
    config.__used = { provider: fbConfig.provider, model: fbConfig.model, fallback: true };
    return out;
  }
}

// ─── POST /api/ai/chat — agent: look up data (several queries if needed), then answer ───
const MAX_ROUNDS = 5;

/** "OPTIONS: a | b | c" (own line) — choices the user taps instead of typing (which vertical, which desk, which topic…). */
function splitOptions(text: string): { body: string; options: string[] } {
  const all = [...text.matchAll(/(?:^|\n)[ \t]*[*_]*[ \t]*OPTIONS[ \t]*[*_]*[ \t]*:[ \t]*[*_]*[ \t]*([^\n]+)/gi)];
  const m = all[all.length - 1];
  if (!m || m.index === undefined) return { body: text, options: [] };
  const options = m[1].split("|").map(x => x.replace(/^[\s\-*•\d.)]+|[\s*]+$/g, "").trim()).filter(x => x.length > 1).slice(0, 8);
  return { body: (text.slice(0, m.index) + text.slice(m.index + m[0].length)).trim(), options };
}
/** CRM records (clients / companies, opportunities, deals) whose names appear in the question, limited to what the user may see. */
async function crmNamesIn(q: string): Promise<string> {
  const words = [...new Set((q.toLowerCase().match(/[a-z][a-z0-9&.-]{3,}/g) || []).filter(w => !STOP.has(w)))].slice(0, 12);
  if (!words.length) return "";
  try {
    const ids = await visibleIds(), names = await visibleNames();
    const pats = words.map(w => `%${w}%`);
    const cl = (await query(`SELECT c.client_code AS code, c.name FROM clients c
        WHERE COALESCE(c.status,'') <> 'Merged' AND lower(split_part(regexp_replace(c.name, '^(the|m/s\\.?)\\s+', '', 'i'), ' ', 1)) = ANY($1)
          AND (NOT EXISTS (SELECT 1 FROM client_verticals cv WHERE cv.client_id=c.id) OR EXISTS (SELECT 1 FROM client_verticals cv WHERE cv.client_id=c.id AND cv.vertical = ANY($2)))
        ORDER BY c.name LIMIT 5`, [words, ids])).rows;
    const ld = (await query(`SELECT l.lead_code AS code, l.name FROM leads l WHERE l.stage <> 'deleted' AND l.vertical = ANY($2) AND ${deskSql("l")} AND lower(l.name) LIKE ANY($1) ORDER BY l.updated_at DESC LIMIT 4`, [pats, names])).rows;
    const dl = (await query(`SELECT d.deal_code AS code, d.name FROM deals d WHERE d.stage <> 'deleted' AND d.vertical = ANY($2) AND lower(d.name) LIKE ANY($1) ORDER BY d.updated_at DESC LIMIT 4`, [pats, names])).rows;
    const all = [...cl, ...ld, ...dl];
    if (!all.length) return "";
    return `\n\nCRM RECORDS NAMED IN THIS QUESTION (it is about CRM data — look them up and answer; do not decline): ${all.map(r => `${r.name} (${r.code})`).join("; ")}`;
  } catch { return ""; }
}
const STOP = new Set(["what","whats","how","about","tell","more","with","from","this","that","there","their","them","they","have","does","show","give","list","many","much","which","when","where","doing","going","status","update","latest","info","details","please","company","client","software","limited","private","india","group","the","and","any","open","today","week","month","year","deal","deals","lead","leads","opportunity","opportunities","meeting","meetings","task","tasks","service","request","requests","our","your","mine","name","know","happening"]);
/** Next questions when the model gave none: about the record the answer is on, else general ones. */
function defaultFollowUps(question: string, answer: string): string[] {
  const name = (answer.match(/\*\*([A-Z][^*\n]{2,60}?(?:Ltd|Limited|LLP|Pvt|Fund|Capital|Partners|Industries|Group|Office|Corp|Inc)\.?)\*\*/) || answer.match(/\b([A-Z][A-Za-z&.]+(?: [A-Z][A-Za-z&.]+){0,5} (?:Ltd|Limited|LLP|Fund|Capital|Partners|Industries|Group|Office))\b/) || [])[1];
  if (name) return [`Open opportunities and deals with ${name}`, `Recent meetings and calls with ${name}`, `Open service requests and tasks for ${name}`];
  if (/\b(sr|service request)/i.test(question)) return ["Which service requests have breached SLA?", "Open service requests by priority", "Service requests resolved this week"];
  if (/\b(meeting|calendar|actionable|today|plate)/i.test(question)) return ["My overdue tasks", "Opportunities with next action due this week", "My meetings tomorrow"];
  return ["My actionables for today", "Biggest open opportunities", "Overdue tasks across the team"];
}
function splitFollowUps(text: string): { body: string; followUps: string[] } {
  // "FOLLOW-UPS: a | b | c" on one line, or "FOLLOW-UPS:" followed by bullet / numbered lines
  // Only a heading at the START of a line, with a colon — "There are 5 overdue follow-ups for…" in the answer is not the marker.
  const all = [...text.matchAll(/(?:^|\n)[ \t]*[#*_]*[ \t]*(?:suggested[ \t]+)?FOLLOW[- ]?UPS?(?:[ \t]+QUESTIONS?)?[ \t]*[*_]*[ \t]*:[ \t]*[*_]*[ \t]*([\s\S]+)$/gi)];
  const m = all[all.length - 1];
  if (!m || m.index === undefined) return { body: text.trim(), followUps: [] };
  const followUps = m[1].split(/\||\n/).map(x => x.replace(/^[\s\-*•\d.)]+|[\s*]+$/g, "").trim()).filter(x => x.length > 1).slice(0, 3);
  return { body: text.slice(0, m.index).trim(), followUps };
}

// ─── Learning loop: feedback, lesson proposals, admin review (lib/aiLearning.ts) ───────────────────────────
const AI_ADMIN = /(super admin|^admin|it admin|system admin)/i;
async function proposeLesson(o: { correction: { messageId: string; question: string; answer: string; queries: string[]; comment: string }; response: string; queries: string[];
  user: any; convId: string | null; aiMessageId: string | null; config: any; apiKey: string }) {
  const fb = (await query(`INSERT INTO ai_feedback (message_id, conversation_id, user_id, user_name, question, answer, queries, rating, comment, corrected_answer, corrected_queries)
      VALUES ($1,$2,$3,$4,$5,$6,$7::jsonb,-1,$8,$9,$10::jsonb) RETURNING id`,
    [o.correction.messageId, o.convId, o.user?.id || null, o.user?.name || null, o.correction.question, o.correction.answer, JSON.stringify(o.correction.queries),
     o.correction.comment, o.response, JSON.stringify(o.queries)])).rows[0];
  // Ask the model to state the general lesson in one or two sentences (the admin edits / approves it)
  let title = "", rule = "";
  try {
    const out = await callLLM({ ...o.config, temperature: 0.1 }, o.apiKey,
      "You maintain the rule book of a CRM analytics assistant that answers by writing PostgreSQL. From a wrong answer, the user's correction and the corrected answer, state the GENERAL lesson so the mistake never happens again for any similar question. Reply with JSON only: {\"title\": \"<max 8 words>\", \"rule\": \"<1-2 sentences, concrete: name tables, columns and values>\"}.",
      [{ role: "user", content: `Question: ${o.correction.question}\nWrong answer: ${o.correction.answer.slice(0, 1500)}\nQueries used: ${o.correction.queries.join(" ; ").slice(0, 2000)}\nUser's correction: ${o.correction.comment}\nCorrected answer: ${o.response.slice(0, 1500)}\nQueries that worked: ${o.queries.join(" ; ").slice(0, 2000)}` }]);
    const j = JSON.parse(String(out).replace(/^[^{]*/, "").replace(/[^}]*$/, ""));
    title = String(j.title || "").slice(0, 200); rule = String(j.rule || "").slice(0, 1000);
  } catch { title = "Correction from user feedback"; rule = `When asked "${o.correction.question.slice(0, 200)}": ${o.correction.comment.slice(0, 400)}`; }
  const l = (await query(`INSERT INTO ai_lessons (title, rule, question, sql, source, feedback_id, status, proposed_by_name, wrong_answer, user_comment, corrected_answer)
      VALUES ($1,$2,$3,$4,'correction',$5,'pending',$6,$7,$8,$9) RETURNING id`,
    [title || "Correction from user feedback", rule || null, o.correction.question, o.queries.length ? o.queries.slice(0, 3).join(";\n") : null, fb.id, o.user?.name || null,
     o.correction.answer.slice(0, 4000), o.correction.comment, o.response.slice(0, 4000)])).rows[0];
  await query("UPDATE ai_feedback SET lesson_id=$1 WHERE id=$2", [l.id, fb.id]);
  await lessonEvent(l.id, "proposed", o.user?.name || null, `Correction: ${o.correction.comment}`.slice(0, 500));
  const auto = await autoSettle(l.id);
  const admins = (await query("SELECT id FROM users WHERE role ILIKE 'super admin%' AND COALESCE(status,'Active')='Active'")).rows;
  for (const a of admins) await query("INSERT INTO notifications (user_id, type, title, body, entity_type, entity_id) VALUES ($1,'ai_lesson',$2,$3,'ai_lesson',$4)",
    [a.id, auto ? "NIYTRI Intelligence learned something (auto-approved)" : "NIYTRI Intelligence lesson to review",
     `${o.user?.name || "A user"} corrected an answer: ${title || o.correction.question.slice(0, 120)}${auto ? " — roll back in NI Learning if it's wrong" : ""}`, l.id]).catch(() => {});
}

// 👍 / 👎 on an answer (👎 with a comment goes through /chat with { correction } so the user gets the corrected answer)
router.post("/feedback", async (req, res) => {
  try {
    const id = String(req.body?.message_id || ""); const rating = Number(req.body?.rating) > 0 ? 1 : -1;
    if (!/^[0-9a-f-]{36}$/i.test(id)) return res.status(400).json({ error: "Invalid message" });
    const m = (await query(`SELECT m.id, m.text, m.meta, m.conversation_id, m.created_at FROM ai_messages m JOIN ai_conversations c ON c.id=m.conversation_id
                             WHERE m.id=$1 AND m.role='ai' AND c.user_id=$2`, [id, req.user!.id])).rows[0];
    if (!m) return res.status(404).json({ error: "Answer not found" });
    const q = (await query("SELECT text FROM ai_messages WHERE conversation_id=$1 AND role='user' AND created_at <= $2 ORDER BY created_at DESC LIMIT 1", [m.conversation_id, m.created_at])).rows[0]?.text || "";
    const queries: string[] = m.meta?.queries || [];
    await query("DELETE FROM ai_feedback WHERE message_id=$1 AND user_id=$2 AND corrected_answer IS NULL", [m.id, req.user!.id]);   // one vote per answer
    const fb = (await query(`INSERT INTO ai_feedback (message_id, conversation_id, user_id, user_name, question, answer, queries, rating, comment)
        VALUES ($1,$2,$3,$4,$5,$6,$7::jsonb,$8,$9) RETURNING id`,
      [m.id, m.conversation_id, req.user!.id, req.user!.name, q, m.text, JSON.stringify(queries), rating, String(req.body?.comment || "").slice(0, 2000) || null])).rows[0];
    // a confirmed-good answer that used data → proposed verified example (admin approves before it is used)
    if (rating > 0 && queries.length && q) {
      const dup = (await query("SELECT 1 FROM ai_lessons WHERE lower(question)=lower($1) AND status IN ('pending','approved') LIMIT 1", [q])).rows[0];
      if (!dup) {
        const nl = (await query(`INSERT INTO ai_lessons (title, question, sql, source, feedback_id, status, proposed_by_name, corrected_answer)
            VALUES ($1,$2,$3,'confirmed',$4,'pending',$5,$6) RETURNING id`, [`Verified: ${q.slice(0, 80)}`, q, queries.slice(0, 3).join(";\n"), fb.id, req.user!.name, m.text.slice(0, 4000)])).rows[0];
        await lessonEvent(nl.id, "proposed", req.user!.name, "Answer marked good (👍)");
        await autoSettle(nl.id);
      }
    }
    res.json({ ok: true });
  } catch (e: any) { res.status(500).json({ error: e.message }); }
});

// Admin: review lessons
router.get("/lessons", async (req, res) => {
  try {
    if (!AI_ADMIN.test(String(req.user?.role || ""))) return res.status(403).json({ error: "Only administrators review AI lessons" });
    const st = ["pending", "approved", "rejected", "disabled", "rolled_back"].includes(String(req.query.status)) ? String(req.query.status) : "pending";
    const rows = (await query("SELECT * FROM ai_lessons WHERE status=$1 ORDER BY created_at DESC LIMIT 200", [st])).rows;
    const counts = Object.fromEntries((await query("SELECT status, COUNT(*)::int n FROM ai_lessons GROUP BY 1")).rows.map((r: any) => [r.status, r.n]));
    const fb = (await query("SELECT COUNT(*) FILTER (WHERE rating>0)::int up, COUNT(*) FILTER (WHERE rating<0)::int down FROM ai_feedback WHERE created_at > NOW() - interval '30 days'")).rows[0];
    res.json({ rows, counts, feedback_30d: fb, auto_approve: await autoApproveOn() });
  } catch (e: any) { res.status(500).json({ error: e.message }); }
});
// Admin: learning log (what was proposed, auto-approved, approved, rolled back…) and the auto-approve switch
router.get("/lessons/log", async (req, res) => {
  try {
    if (!AI_ADMIN.test(String(req.user?.role || ""))) return res.status(403).json({ error: "Only administrators manage NI lessons" });
    const rows = (await query(`SELECT e.*, l.title, l.rule, l.question, l.status AS lesson_status FROM ai_lesson_events e LEFT JOIN ai_lessons l ON l.id=e.lesson_id
                                ORDER BY e.at DESC LIMIT 300`)).rows;
    res.json({ rows });
  } catch (e: any) { res.status(500).json({ error: e.message }); }
});
router.put("/lessons/settings", async (req, res) => {
  try {
    if (!AI_ADMIN.test(String(req.user?.role || ""))) return res.status(403).json({ error: "Only administrators manage NI lessons" });
    const on = req.body?.auto_approve !== false;
    await query(`INSERT INTO app_settings (key, value, updated_by, updated_at) VALUES ('ni_auto_approve', $1::jsonb, $2, NOW())
                 ON CONFLICT (key) DO UPDATE SET value=EXCLUDED.value, updated_by=EXCLUDED.updated_by, updated_at=NOW()`, [JSON.stringify(on), req.user?.name || null]);
    await query("INSERT INTO audit_logs (entity_type, user_name, action, details) VALUES ('ai_lesson',$1,$2,$3)", [req.user?.name || "", on ? "NI auto-approve on" : "NI auto-approve off", ""]).catch(() => {});
    res.json({ auto_approve: on });
  } catch (e: any) { res.status(500).json({ error: e.message }); }
});
// Admin: carry what NI has learned to another deployment — export approved lessons, import a pack
router.get("/lessons/export", async (req, res) => {
  try {
    if (!AI_ADMIN.test(String(req.user?.role || ""))) return res.status(403).json({ error: "Only administrators manage NI lessons" });
    const pack = await exportLessons();
    res.setHeader("Content-Disposition", `attachment; filename="ni-lessons.json"`);
    res.json(pack);
  } catch (e: any) { res.status(500).json({ error: e.message }); }
});
router.post("/lessons/import", async (req, res) => {
  try {
    if (!AI_ADMIN.test(String(req.user?.role || ""))) return res.status(403).json({ error: "Only administrators manage NI lessons" });
    const b = req.body || {};
    const list = Array.isArray(b) ? b : Array.isArray(b.lessons) ? b.lessons : null;
    if (!list) return res.status(400).json({ error: "This is not an NI lessons file (expected a \"lessons\" list)" });
    const r = await importLessons(list, "import", req.user?.name || "Admin");
    res.json(r);
  } catch (e: any) { res.status(500).json({ error: e.message }); }
});
/** Auto-approval: when on, a new lesson is approved straight away if its example query passes the checks and runs; otherwise it waits for review. */
async function autoSettle(id: string): Promise<boolean> {
  if (!(await autoApproveOn())) return false;
  const l = (await query("SELECT * FROM ai_lessons WHERE id=$1", [id])).rows[0];
  if (!l || l.status !== "pending") return false;
  if (!String(l.rule || "").trim() && !String(l.sql || "").trim()) return false;
  if (String(l.sql || "").trim()) {
    const bad = (await testLessonSql(l.sql).catch((e: any) => [{ ok: false, error: e.message }])).find((x: any) => !x.ok);
    if (bad) {
      const seen = (await query("SELECT 1 FROM ai_lesson_events WHERE lesson_id=$1 AND action='kept_for_review' LIMIT 1", [id])).rows[0];
      if (!seen) await lessonEvent(id, "kept_for_review", "NIYTRI Intelligence", `Not auto-approved — example query failed: ${String(bad.error).slice(0, 300)}`);
      return false;
    }
  }
  await query(`UPDATE ai_lessons SET status='approved', auto_approved=true, reviewed_by_name='NIYTRI Intelligence (auto)', reviewed_at=NOW(), review_note='Auto-approved', updated_at=NOW() WHERE id=$1`, [id]);
  await lessonEvent(id, "auto_approved", "NIYTRI Intelligence", "Checks passed — in use for everyone; roll back in NI Learning if wrong");
  return true;
}
// With auto-approval on, lessons still waiting from before are settled shortly after start-up
setTimeout(async () => {
  try {
    if (!(await autoApproveOn())) return;
    const ids = (await query("SELECT id FROM ai_lessons WHERE status='pending' ORDER BY created_at LIMIT 100")).rows.map((r: any) => r.id);
    for (const id of ids) await autoSettle(id);
  } catch { /* tables not ready yet — next start */ }
}, 20000);
async function testLessonSql(sql: string) {
  const parts = String(sql || "").split(/;\s*\n/).map(x => x.trim()).filter(Boolean).slice(0, 3);
  const out: any[] = [];
  for (const p of parts) {
    const g = guardSql(p);
    if (g) { out.push({ sql: p, ok: false, error: g }); continue; }
    const [r] = await runScoped([p], new Set(["clients", "company_people", "leads", "deals", "service_requests", "documents", "interactions", "tasks"]), { names: null, codes: null } as any);
    out.push({ sql: p, ok: r.ok, error: r.error, rowCount: r.rowCount, sample: (r.rows || []).slice(0, 5) });
  }
  return out;
}
router.post("/lessons/test", async (req, res) => {
  try {
    if (!AI_ADMIN.test(String(req.user?.role || ""))) return res.status(403).json({ error: "Only administrators review AI lessons" });
    res.json({ results: await testLessonSql(req.body?.sql) });
  } catch (e: any) { res.status(500).json({ error: e.message }); }
});
router.patch("/lessons/:id", async (req, res) => {
  try {
    if (!AI_ADMIN.test(String(req.user?.role || ""))) return res.status(403).json({ error: "Only administrators review AI lessons" });
    if (!/^[0-9a-f-]{36}$/i.test(req.params.id)) return res.status(400).json({ error: "Invalid id" });
    const b = req.body || {}; const prev = (await query("SELECT * FROM ai_lessons WHERE id=$1", [req.params.id])).rows[0];
    if (!prev) return res.status(404).json({ error: "Not found" });
    const next = { title: b.title ?? prev.title, rule: b.rule ?? prev.rule, question: b.question ?? prev.question, sql: b.sql ?? prev.sql, status: b.status ?? prev.status };
    if (!["pending", "approved", "rejected", "disabled", "rolled_back"].includes(next.status)) return res.status(400).json({ error: "Unknown status" });
    if (next.status === "rolled_back" && prev.status !== "rolled_back" && !String(b.review_note || "").trim()) return res.status(400).json({ error: "Say why this learning is being rolled back" });
    if (next.status === "approved") {
      if (!String(next.rule || "").trim() && !String(next.sql || "").trim()) return res.status(400).json({ error: "Add a rule or an example query before approving" });
      if (String(next.sql || "").trim()) {
        const t = await testLessonSql(next.sql);
        const bad = t.find(x => !x.ok);
        if (bad) return res.status(400).json({ error: `The example query does not run: ${bad.error}`, results: t });
      }
    }
    const r = (await query(`UPDATE ai_lessons SET title=$2::text, rule=$3::text, question=$4::text, sql=$5::text, status=$6::text, review_note=COALESCE($7::text, review_note),
        reviewed_by_name = CASE WHEN $6::text <> status THEN $8::text ELSE reviewed_by_name END, reviewed_at = CASE WHEN $6::text <> status THEN NOW() ELSE reviewed_at END, updated_at=NOW()
        WHERE id=$1 RETURNING *`, [prev.id, next.title, next.rule || null, next.question || null, next.sql || null, next.status, b.review_note || null, req.user?.name || null])).rows[0];
    if (next.status !== prev.status)
      await lessonEvent(prev.id, next.status === "rolled_back" ? "rolled_back" : prev.status === "rolled_back" && next.status === "approved" ? "restored" : next.status, req.user?.name || null, b.review_note || null);
    else await lessonEvent(prev.id, "edited", req.user?.name || null, b.review_note || null);
    await query("INSERT INTO audit_logs (entity_type, entity_id, user_name, action, details) VALUES ('ai_lesson',$1,$2,$3,$4)",
      [prev.id, req.user?.name || "", next.status !== prev.status ? `AI lesson ${next.status}` : "AI lesson edited", String(next.title || "").slice(0, 200)]).catch(() => {});
    res.json(r);
  } catch (e: any) { res.status(500).json({ error: e.message }); }
});

router.post("/chat", async (req, res) => {
  const t0 = Date.now();
  try {
    let message = String(req.body?.message || "").trim().slice(0, 4000);
    let history: any[] = Array.isArray(req.body?.history) ? req.body.history : [];
    // Saved conversation: history comes from the database (only the user's own conversations)
    let convId: string | null = /^[0-9a-f-]{36}$/i.test(String(req.body?.conversation_id || "")) ? String(req.body.conversation_id) : null;
    if (convId) {
      const own = (await query("SELECT id FROM ai_conversations WHERE id=$1 AND user_id=$2", [convId, req.user!.id])).rows[0];
      if (!own) convId = null;
      else history = (await query("SELECT role, text, meta FROM ai_messages WHERE conversation_id=$1 ORDER BY created_at DESC LIMIT 12", [convId])).rows.reverse()
        .map((m: any) => ({ from: m.role, text: m.text, queries: m.meta?.queries || [] }));
    }
    if (!message && !req.body?.correction) return res.status(400).json({ error: "Empty message" });
    // 👎 with a comment: re-answer the original question, showing the model what was wrong (learning loop, lib/aiLearning.ts)
    let correction: { messageId: string; question: string; answer: string; queries: string[]; comment: string } | null = null;
    if (req.body?.correction && /^[0-9a-f-]{36}$/i.test(String(req.body.correction.message_id || ""))) {
      const m = (await query(`SELECT m.id, m.text, m.meta, m.conversation_id, m.created_at FROM ai_messages m JOIN ai_conversations c ON c.id = m.conversation_id
                               WHERE m.id = $1 AND m.role = 'ai' AND c.user_id = $2`, [req.body.correction.message_id, req.user!.id])).rows[0];
      if (!m) return res.status(404).json({ error: "Answer not found" });
      const q = (await query("SELECT text FROM ai_messages WHERE conversation_id=$1 AND role='user' AND created_at <= $2 ORDER BY created_at DESC LIMIT 1", [m.conversation_id, m.created_at])).rows[0];
      const comment = String(req.body.correction.comment || "").trim().slice(0, 2000);
      if (comment.length < 3) return res.status(400).json({ error: "Say what was wrong or what the right answer is" });
      correction = { messageId: m.id, question: q?.text || "", answer: m.text, queries: m.meta?.queries || [], comment };
      convId = m.conversation_id;
      history = [];
    }
    const userQuestion = correction ? correction.question : message;
    // Clearly off-topic (news, politics, sport, films…) with nothing about work in it → answer at once, no model call (the prompt also enforces the work area)
    const OFF = /\b(prime minister|\bpm\b of|president of (india|usa|america)|chief minister|election|who won|cricket|ipl|world cup|football|movie|film|actor|actress|song|lyrics|celebrity|weather|temperature|recipe|joke|horoscope|girlfriend|boyfriend|capital of)\b|\bwho is (the )?(india|indian|us|usa)('?s)? (pm|prime minister|president)\b|\bindia pm\b/i;
    const WORK = /\b(client|lead|deal|mandate|opportunit|crm|ipo|qip|fund|aif|pms|sebi|rbi|nse|bse|stock|share|market|broking|demat|kyc|sr\b|service request|task|meeting|pipeline|desk|investor|lender|loan|debt|company|portfolio|nav|sip)/i;
    if (!correction && OFF.test(userQuestion) && !WORK.test(userQuestion)) {
      return res.json({ response: "I'm NIYTRI Intelligence — I can only help with your CRM work: your clients, pipeline, deals, tasks, service requests and how to use the CRM.",
        options: ["What are my follow-ups due today?", "Show my open opportunities", "How do I use Speak to Fill?"], followUps: [], configured: true, sqlUsed: false, recordCount: null,
        sourceLabel: "Outside NI's work area", queries: [], conversation_id: convId || null });
    }
    // Identity and data scope come from the server-side session, never from the request body
    const userRole = req.user!.role;
    const userName = req.user!.name;
    const userId = req.user!.id;
    const ALL_V = await visibleNames(); // verticals hidden by the admin are out of AI scope too
    const userVerticals: string[] = (!req.user!.vertical || req.user!.vertical === "All" ? ALL_V : [req.user!.vertical]).filter(v => ALL_V.includes(v));

    const config = (await query("SELECT * FROM ai_config LIMIT 1")).rows[0];
    if (!config?.enabled) return res.json({ response: "NIYTRI Intelligence is currently disabled. A Super Admin can enable it under Administration → LLM Settings.", configured: false });
    if (!config?.api_key) return res.json({ response: "NIYTRI Intelligence has no API key configured. Please go to Administration → LLM Settings and enter a valid API key.", configured: false });
    let apiKey: string;
    try { apiKey = decrypt(config.api_key); } catch { return res.status(500).json({ error: "Failed to decrypt AI API key. Contact your administrator." }); }

    // What this user may see — enforced in the database sandbox (lib/aiAgent.ts), not by the prompt
    const ALL_TABLES = ["clients", "company_people", "leads", "deals", "service_requests", "documents", "interactions", "tasks", "audit_logs"];
    const allowed = new Set<string>(Array.isArray(config.table_access) && config.table_access.length
      ? [...config.table_access, ...(config.table_access.includes("clients") ? ["company_people"] : [])] : ALL_TABLES.filter(t => t !== "audit_logs"));
    if (!(await pageAllowed(userRole, "ServiceRequests"))) allowed.delete("service_requests");   // role without the Service Requests page
    const isSuperAdmin = ["Super Admin", "Business Head", "Super Admin (NIYTRI)"].includes(userRole);
    const restricted = !isSuperAdmin || ALL_V.length < VERTICALS.length;
    const scope: Scope = restricted
      ? { names: userVerticals, codes: VERTICALS.filter(v => userVerticals.includes(v.name)).map(v => v.code) }
      : { names: null, codes: null };

    // PII masking — per column for data the model sees, and only number/date-safe rules on the final text
    let piiFields: PiiField[] = []; let piiShouldMask = true;
    try {
      const [st, fl] = await Promise.all([
        query(`SELECT enabled, apply_to_ai FROM pii_masking_settings LIMIT 1`),
        query(`SELECT field_key, regex_pattern, mask_display FROM pii_masking_fields WHERE is_enabled=true ORDER BY sort_order`),
      ]);
      piiShouldMask = st.rows[0] ? (st.rows[0].enabled && st.rows[0].apply_to_ai) : true;
      piiFields = fl.rows as PiiField[];
    } catch { /* defaults */ }
    const masker = makeMasker(piiFields, config.pii_masking_enabled !== false && piiShouldMask);

    const now = new Date();
    const today = now.toLocaleDateString("en-IN", { timeZone: "Asia/Kolkata", weekday: "long", day: "numeric", month: "long", year: "numeric" });
    const time = now.toLocaleTimeString("en-IN", { timeZone: "Asia/Kolkata", hour: "2-digit", minute: "2-digit" });
    const rolePrompt = (config.bot_prompts || {})[userRole] || "";
    const schema = await schemaText(allowed);

    let system = `You are NIYTRI Intelligence, the analyst built into NIYTRI CRM — used by an Indian financial-services firm with Retail Broking, Corporate Broking, Investment Banking (ECM), AIF, Institutional Equities and AMC (mutual fund) businesses.
You are helping ${userName} (${userRole}; user id ${userId}). Today is ${today}, ${time} IST.

HOW YOU WORK
- Anything about CRM data (clients, companies, people, leads/opportunities, deals/mandates, service requests, tasks, meetings, documents, team): look it up — never guess names, numbers or dates.
- "My meetings / schedule / calendar": query my_calendar (the user's own Outlook / Teams calendar + CRM meetings). "My actionables / what's on my plate / immediate and upcoming": combine my_calendar (meetings today and ahead), tasks where owner_id = '${userId}' and status <> 'Done', leads where assigned_rm_id = '${userId}' with next_action_date due, and service requests assigned_to = '${userId}' that are open — list meetings with their IST time first. Never say there are no meetings without checking my_calendar.
- "Tell me about / more about <client, company or person>", "our engagement / relationship with X", "what's happening with X": answer in ONE go with a 360 view — run the lookups together in the same round: profile (type, sector, city, RM / owner), every business with the group the user can see (client_verticals), opportunities (code, stage, value, next action), deals / mandates (code, stage, value), open service requests, last 3 interactions / meetings, open tasks, and key people (company_people). Use short headed sections (Profile, Business with us, Open items, Recent activity, People); skip a section that has nothing rather than listing "none". End with what needs attention (overdue SR, next action due, quiet for 30+ days).
- Always name records by their code (SR-1011, ECM-1002, IB-D001, NIYT-C-900042) — the app turns codes into links that open the record. Give web links as markdown, e.g. [Join Teams meeting](https://…) for a meeting's join_url; never paste a long raw URL.
- To look up data, call the run_sql tool (PostgreSQL SELECT). Call it as often as you need (up to ${MAX_ROUNDS} rounds; several queries in parallel are fine), then answer.
- Never tell the user you are going to fetch or check something — just run the query. Write text only for the final answer.
- Each new question needs fresh data: don't answer data questions from memory of earlier turns without querying.
- Write good SQL: aggregate in SQL (COUNT/SUM/GROUP BY), join users for names (never show ids), use ILIKE '%…%' for names, LIMIT 50 for lists, ORDER BY something meaningful.
- If a query errors, read the error, fix the query and try again. If a search finds nothing, try a looser match before concluding.
- "my / me / mine" = records linked to user id ${userId} (assigned_rm_id, rm_id, owner_id, relationship_owner_id, owner_id on tasks, created_by).
- STAY IN THE WORK AREA. You answer only: (1) this CRM's data; (2) how to use this CRM; (3) work questions for this firm's businesses — broking, investment banking,
  AIF / PMS, institutional equities, mutual funds: products, deal terms, market / finance concepts, SEBI / RBI / exchange rules, KYC, and drafting work messages
  (client e-mails, meeting notes, follow-ups, proposals) — these need no query; say it's general guidance, not CRM data.
  Anything else — news and current affairs, politics and who holds an office, sports, entertainment, weather, travel, health, personal advice, general trivia,
  jokes, coding, homework — is outside your area: do NOT answer it, not even partly or "as of my last update". Reply in one or two sentences:
  "I'm NIYTRI Intelligence — I can only help with your CRM work: your clients, pipeline, deals, tasks, service requests and how to use the CRM." then OPTIONS with
  up to 3 useful CRM questions for this user. A market or company question that matters for their work (e.g. a client's sector, an IPO's terms) is in scope.
  BEFORE declining, look the words up: any name of a company, person, project or fund in the question ("how is Lattice Software", "what about Raghav")
  may be a client, company, opportunity, deal or investor — search clients / leads / deals / company_people by name first (ILIKE '%word%'). If it is in the
  CRM, answer about that record (status, business with us, open items, recent activity). Decline only when nothing matches AND the question is clearly outside work.
- Follow-up questions refer to the conversation; earlier answers list the data they used.
- The data below is ALREADY limited to what this user may see; do not add access filters.

UNDERSTANDING THE QUESTION (do this first — users type fast, in shorthand)
- Work out what the user means in business terms before writing any query. Expand shorthand and typos:
  imp / impt / important / key / top / major / big / critical / hot / priority → important (see below); opp / oppty / opps → opportunities (leads);
  mand → mandates (IB deals); cl / clnt → client; rm → relationship manager; sr → service request; tat → turnaround time; fu / f/u → follow-up;
  yday / yest → yesterday; tmrw / tom → tomorrow; wk → week; mtd / qtd / ytd → month / quarter / year to date; fy → Indian financial year (Apr–Mar);
  cr → crore, l / lac / lakh → lakh; pls / plz → please; hni / uhni, ipo, qip, ofs, ncd, aif, pms, kyc are their usual finance meanings.
- "Important / key / top / priority" records (when the user gives no rule of their own):
  opportunities → priority High or Critical, OR among the largest by value, OR expected to close within 30 days, OR follow-up overdue — open ones only;
  deals / mandates → the largest open deals by value, those expected to close within 30 days, and deals whose linked opportunity (deals.lead_id → leads.priority) is High / Critical;
  service requests → priority Critical / High or SLA breached; tasks → High / Critical priority or overdue.
  Rank the list (priority, then value, then nearest close date) and show WHY each record is in it (e.g. "High priority", "₹2,500 Cr", "closes 28 Nov").
- Never treat an ordinary word or abbreviation as a name filter. Only search names (ILIKE) when the user clearly means a name: they quote it,
  say "named / called / for <name>", or the word is a proper noun / company / person. "show me all imp deals" is NOT a search for deals named "imp".
- When the user names a company, client or record, NEVER match it with "=": use ILIKE '%name%' on BOTH the company (clients.name via leads.client_id / deals.client_id)
  and the record name (leads.name / deals.name), and on lead_code / deal_code for codes like DS-1002. Record names are built as "<Company> — <type>"
  (e.g. "Shree Cement Pvt Ltd — Working capital"), so the user's words are usually only part of the name. Drop words like Pvt / Ltd / Limited / Private when matching.
- "<records> WITH <field>" (e.g. "ECM proposals with estimated fee", "mandates with lenders") means LIST the records and SHOW that field — do NOT
  drop records where the field is empty; show "not recorded" for them. Only filter on a field when the user says so ("only those with…", "that have…").
- In Investment Banking people say "deals" for opportunities on the desks too. For "deals lost / on hold / in the pipeline / won", look at leads
  (status 'Lost' / 'On Hold' / 'Active' / 'Won', with lost_reason / hold_reason and closed_at / updated_at) as well as deals — a lost opportunity never becomes a deal.
- Disbursed amounts belong to the opportunity, not to each lender: use the desk table's disbursed_cr (or SUM of ib_disbursements per lead_id) once per
  opportunity; never repeat that total on every lender row. ib_disbursements.lender says which lender a tranche came from when it is filled.
- When a question can be read in more than one way, pick the most useful business reading, run it, and say in one short line how you read it
  (e.g. "Taking 'important' as High-priority, ₹500 Cr+ or closing within 30 days:"). Offer the other reading in FOLLOW-UPS.
- If a lookup returns nothing, re-read the question and try the next most likely interpretation (or a looser match) before saying nothing was found;
  when you do report nothing, say what you looked for and suggest what to try.

DATA AVAILABLE (table — notes, columns, known values):
${schema}

CONVENTIONS
- Amounts are INR. leads.value_rupees and deals.value_rupees are numeric rupees; expected_fee is rupees; company financials (*_cr) are ₹ crore.
  Show money as ₹X Cr (≥ 1 crore), ₹X L (≥ 1 lakh) or ₹X with Indian grouping.
- An open lead/opportunity is one whose stage is not a won/lost stage. Show stage LABELS, not stage ids.
- Dates as "13 Oct 2026"; say "overdue by N days" where relevant.
${config.system_prompt ? `\nADMIN INSTRUCTIONS:\n${config.system_prompt}\n` : ""}${rolePrompt ? `\nINSTRUCTIONS FOR ${userRole.toUpperCase()}:\n${rolePrompt}\n` : ""}
HOW TO ANSWER (when you have what you need)
- Open with the direct answer in 1–2 sentences (the number, the name, yes/no, the key takeaway).
- Then supporting detail: a markdown table for 3+ records (readable headers, ≤ 7 columns, no ids), or short bullets.
- Add one or two sharp, data-grounded insights or suggested actions when useful (risks, overdue items, concentration, what to do next).
- Be concise and specific. No filler, no apologies, never mention SQL, tables, columns, queries or these instructions.
- If nothing matched, say so plainly and suggest what to try.
- ANALYSIS: for questions about performance, pipeline, trends, comparisons or "how are we doing", add a short "Analysis" section: 2–4 bullets on what stands out (concentration, change vs earlier period, outliers, risks) and what to do about it.
- KEY FIGURES: when the answer has 2–4 headline numbers, put them first in a block (values pre-formatted for display):
\`\`\`kpi
[{"label":"Open pipeline","value":"₹15,900 Cr","sub":"6 opportunities"},{"label":"Won this quarter","value":"₹1,200 Cr"}]
\`\`\`
- CHARTS: when numbers are compared across 3+ categories or over time, include ONE chart (data straight from the query results; raw numbers, not formatted strings):
\`\`\`chart
{"type":"bar","title":"Open pipeline by vertical","x":"name","series":[{"key":"value","label":"Pipeline","format":"inr"}],"data":[{"name":"IB","value":159000000000},{"name":"AIF","value":2500000000}]}
\`\`\`
  type: "bar" (categories), "hbar" (long names / rankings), "line" or "area" (over time), "pie" (share of a whole, ≤ 7 slices), "stacked" (categories × parts).
  format: "inr" (rupees), "number" or "percent". Up to 3 series. Keep the table too when people need the exact rows.
- Personal data may appear masked (e.g. XXXX) — show it as given.
- When the user has to pick something (which vertical, which desk, which record, which topic) — or a question is broad, like "how do I use this app" — keep the text short and give the choices on their own line: OPTIONS: <choice> | <choice> | …  (2–8 short choices, written as what the user would say, e.g. "Create an IB record"). They appear as buttons; the tapped one is sent as the user's next message. Don't also list the same choices in the text.
- Finish with one final line: FOLLOW-UPS: <question> | <question> | <question>  (three short, natural next questions for this user).`;
    system += await crmNamesIn(userQuestion);   // names in the question that are CRM records → never refused as off-topic
    system += await lessonsFor(correction ? correction.question : message);   // approved lessons from user feedback
    system += await guideForNI(req.user, userQuestion).catch(() => "");   // User Guide: how-to answers within the user's access; never the Admin module
    if (correction) {
      message = `${correction.question}

[The user marked your earlier answer to this question as WRONG.]
Your earlier answer: ${correction.answer.slice(0, 2500)}
Queries you used: ${correction.queries.slice(0, 4).map(q => String(q).replace(/\s+/g, " ").slice(0, 700)).join(" ; ") || "(none)"}
What the user says is wrong / the right answer: ${correction.comment}

Find the mistake (wrong table, wrong filter value, a join that multiplies rows, a missed record type …), query again, and give the corrected answer.
Start with one short line saying what was wrong before, then the corrected answer.`;
    }

    // Conversation so far (earlier answers carry the queries they used, so follow-ups stay grounded).
    // Earlier "let me fetch…" replies that never ran anything are dropped so they don't teach the model to stall.
    const msgs: AgentMsg[] = [];
    for (const h of history.slice(-12)) {
      const text = String(h?.text || "").trim();
      if (!text) continue;
      if (h.from === "ai") {
        if (!(Array.isArray(h.queries) && h.queries.length) && isNarration(text)) continue;
        const used = Array.isArray(h.queries) && h.queries.length ? `\n\n(Data used for this answer: ${h.queries.slice(0, 3).map((q: string) => String(q).replace(/\s+/g, " ").slice(0, 600)).join(" ; ")})` : "";
        msgs.push({ role: "assistant", content: text + used });
      } else msgs.push({ role: "user", content: text });
    }
    msgs.push({ role: "user", content: message });

    const ranQueries: string[] = [];
    const trace: any[] = [];
    let records = 0;
    let answer = "";
    let nudges = 0; let zeroChecked = false;
    for (let round = 1; round <= MAX_ROUNDS + 1; round++) {
      const final = round > MAX_ROUNDS;
      const reply = await agentTurn(config, apiKey, system, msgs, { final, require: nudges > 0 && !final }, callProvider);
      const calls = reply.toolCalls.filter(c => c.sql.trim()).slice(0, 4);
      if (!calls.length) {
        // The model announced a lookup instead of doing it → push it to actually run the query
        if (!final && nudges < 2 && isNarration(reply.text)) {
          nudges++;
          trace.push({ round, nudge: reply.text.slice(0, 200) });
          msgs.push({ role: "assistant", content: reply.text });
          msgs.push({ role: "user", content: "Don't describe it — run the lookup now, then give me the answer." });
          continue;
        }
        answer = reply.text;
        break;
      }
      // checked before running: impossible filter values / row-multiplying joins come back as errors the model fixes
      const guards = calls.map(c => guardSql(c.sql));
      const runIdx = calls.map((_, i) => i).filter(i => !guards[i]);
      const ran = runIdx.length ? await runScoped(runIdx.map(i => calls[i].sql), allowed, scope) : [];
      const results = calls.map((c, i) => guards[i] ? ({ sql: c.sql, ok: false, error: guards[i]!, rows: [], rowCount: 0 } as any) : ran[runIdx.indexOf(i)]);
      results.forEach(r => { if (r.ok) { ranQueries.push(r.sql); records += r.rowCount || 0; } });
      trace.push({ round, queries: calls.map(c => c.sql), results: results.map(r => ({ ok: r.ok, rows: r.rowCount, error: r.error })) });
      msgs.push({ role: "assistant", content: reply.text || "", toolCalls: calls });
      const allEmpty = !zeroChecked && results.every((r: any) => r.ok && !r.rowCount);
      if (allEmpty) zeroChecked = true;
      calls.forEach((c, i) => msgs.push({ role: "tool", id: c.id, content: renderResults([results[i]], masker.maskValue).replace(/^\[1\] /, "") + (allEmpty && i === calls.length - 1 ? ZERO_ROWS_HINT : "") }));
    }

    if (!answer) answer = "I couldn't put an answer together for that. Could you rephrase or narrow it down?";
    const split = splitFollowUps(answer);
    const { body, options } = splitOptions(split.body);
    // The model sometimes forgets FOLLOW-UPS — offer sensible next questions so the chat never dead-ends
    const followUps = split.followUps.length || options.length ? split.followUps : defaultFollowUps(userQuestion, body);
    // Mask personal data in the text; in chart / KPI blocks only string values are masked (numbers stay intact for plotting)
    const maskBlock = (json: string) => {
      try {
        const walk = (v: any): any => typeof v === "string" ? masker.maskText(v) : Array.isArray(v) ? v.map(walk) : v && typeof v === "object" ? Object.fromEntries(Object.entries(v).map(([k, x]) => [k, walk(x)])) : v;
        return JSON.stringify(walk(JSON.parse(json)));
      } catch { return ""; }
    };
    const response = body.split(/(```(?:chart|kpi)\s*\n[\s\S]*?```)/).map(part => {
      const m = part.match(/^```(chart|kpi)\s*\n([\s\S]*?)```$/);
      if (!m) return masker.maskText(part);
      const j = maskBlock(m[2].trim());
      return j ? "```" + m[1] + "\n" + j + "\n```" : "";
    }).join("");
    const latencyMs = Date.now() - t0;

    await query(
      `INSERT INTO ai_chat_logs (user_id, user_name, user_role, user_verticals, query, response, sql_query, provider, model, latency_ms, raw_request, raw_response)
       VALUES ($1,$2,$3,$4::text[],$5,$6,$7,$8,$9,$10,$11::jsonb,$12::jsonb)`,
      [userId || null, userName || "Unknown", userRole || null, userVerticals, message, response.slice(0, 10000),
       ranQueries.join(";\n\n").slice(0, 20000) || null, config.__used?.provider || config.provider, config.__used?.model || config.model, latencyMs,
       JSON.stringify({ history: history.length, scope }), JSON.stringify({ trace })],
    ).catch(e => console.error("[AI] log failed:", e.message));
    await query("INSERT INTO audit_logs (entity_type, entity_id, user_name, action, details) VALUES ('ai_chat', gen_random_uuid(), $1, 'AI Chat', $2)",
      [userName || "Unknown", message.slice(0, 100)]).catch(() => {});

    // Save to the user's conversation (new conversation on the first message, titled from the question)
    let aiMessageId: string | null = null;
    try {
      if (!convId) {
        const title = userQuestion.replace(/\s+/g, " ").slice(0, 80) + (userQuestion.length > 80 ? "…" : "");
        convId = (await query("INSERT INTO ai_conversations (user_id, title) VALUES ($1,$2) RETURNING id", [userId, title])).rows[0].id;
      }
      const meta = { queries: ranQueries.slice(0, 6), followUps, options, recordCount: ranQueries.length ? records : null, sourceLabel: ranQueries.length ? "Live CRM data" : (/\b(how|where|steps?|what does|can i|guide|explain)\b/i.test(userQuestion) ? "From the User Guide" : "General answer (no CRM data used)") };
      if (!correction) await query("INSERT INTO ai_messages (conversation_id, role, text) VALUES ($1,'user',$2)", [convId, message]);
      aiMessageId = (await query("INSERT INTO ai_messages (conversation_id, role, text, meta) VALUES ($1,'ai',$2,$3::jsonb) RETURNING id",
        [convId, response, JSON.stringify({ ...meta, corrected_from: correction?.messageId || undefined })])).rows[0].id;
      await query("UPDATE ai_conversations SET updated_at=NOW() WHERE id=$1", [convId]);
    } catch (e: any) { console.error("[AI] save conversation failed:", e.message); }

    // correction: record the feedback and propose a lesson for an administrator (in the background — the user gets the answer now)
    if (correction) proposeLesson({ correction, response, queries: ranQueries, user: req.user, convId, aiMessageId, config, apiKey }).catch(e => console.error("[AI] lesson:", e.message));
    res.json({
      conversation_id: convId, message_id: aiMessageId, corrected: !!correction,
      response, followUps, options, configured: true, sqlUsed: ranQueries.length > 0,
      recordCount: ranQueries.length ? records : null,
      sourceLabel: ranQueries.length ? "Live CRM data" : (/\b(how|where|steps?|what does|can i|guide|explain)\b/i.test(userQuestion) ? "From the User Guide" : "General answer (no CRM data used)"),
      queries: ranQueries, usedFallback: !!config.__used?.fallback, latencyMs,
    });
  } catch (err: any) {
    console.error("[AI chat error]", err.message, err.stack?.slice(0, 500));
    const msg = /401|invalid.*key|authentication/i.test(err.message) ? "The model provider rejected the API key. An admin can check it under Administration → LLM Settings."
      : /429|rate|quota/i.test(err.message) ? "The model provider is rate-limiting right now. Please try again in a minute."
      : "Something went wrong while processing your request. Please try again in a moment.";
    res.json({ response: msg, configured: true, sqlUsed: false });
  }
});

// ─── Saved conversations (own only) ───
router.get("/conversations", async (req, res) => {
  const limit = Math.min(Math.max(Number(req.query.limit) || 5, 1), 100);
  const q = String(req.query.q || "").trim();
  try {
    const r = await query(
      `SELECT c.id, c.title, c.created_at, c.updated_at,
              (SELECT COUNT(*)::int FROM ai_messages m WHERE m.conversation_id=c.id AND m.role='user') AS questions,
              (SELECT left(m.text, 140) FROM ai_messages m WHERE m.conversation_id=c.id AND m.role='ai' ORDER BY m.created_at DESC LIMIT 1) AS preview
         FROM ai_conversations c
        WHERE c.user_id=$1 AND ($2='' OR c.title ILIKE $3 OR EXISTS (SELECT 1 FROM ai_messages m WHERE m.conversation_id=c.id AND m.text ILIKE $3))
        ORDER BY c.updated_at DESC LIMIT ${limit}`, [req.user!.id, q, `%${q}%`]);
    const total = (await query("SELECT COUNT(*)::int AS n FROM ai_conversations WHERE user_id=$1", [req.user!.id])).rows[0].n;
    res.json({ rows: r.rows, total });
  } catch (e: any) { res.status(500).json({ error: e.message }); }
});
router.get("/conversations/:id", async (req, res) => {
  if (!/^[0-9a-f-]{36}$/i.test(req.params.id)) return res.status(400).json({ error: "Bad id" });
  const c = (await query("SELECT id, title, created_at, updated_at FROM ai_conversations WHERE id=$1 AND user_id=$2", [req.params.id, req.user!.id])).rows[0];
  if (!c) return res.status(404).json({ error: "Not found" });
  const m = await query("SELECT id, role, text, meta, created_at FROM ai_messages WHERE conversation_id=$1 ORDER BY created_at", [c.id]);
  res.json({ ...c, messages: m.rows.map((x: any) => ({ id: x.id, from: x.role, text: x.text, at: x.created_at, followUps: x.meta?.followUps, options: x.meta?.options, recordCount: x.meta?.recordCount ?? null, sourceLabel: x.meta?.sourceLabel })) });
});
router.patch("/conversations/:id", async (req, res) => {
  const title = String(req.body?.title || "").trim().slice(0, 200);
  if (!title) return res.status(400).json({ error: "Title required" });
  const r = await query("UPDATE ai_conversations SET title=$1 WHERE id=$2 AND user_id=$3 RETURNING id, title", [title, req.params.id, req.user!.id]);
  if (!r.rows[0]) return res.status(404).json({ error: "Not found" });
  res.json(r.rows[0]);
});
router.delete("/conversations/:id", async (req, res) => {
  const r = await query("DELETE FROM ai_conversations WHERE id=$1 AND user_id=$2 RETURNING id", [req.params.id, req.user!.id]);
  if (!r.rows[0]) { res.status(404).json({ error: "Chat not found" }); return; }
  res.json({ ok: true });
});

export default router;

/** One-shot completion for other modules (meeting notes → structured CRM update, etc.).
 *  Returns null when the NIYTRI Intelligence is disabled or has no key, so callers can fall back. */
export async function aiComplete(system: string, user: string): Promise<string | null> {
  const r = await query("SELECT * FROM ai_config LIMIT 1");
  const config = r.rows[0];
  if (!config?.enabled || !config?.api_key) return null;
  let key: string;
  try { key = decrypt(config.api_key); } catch { return null; }
  return callLLM({ ...config, temperature: 0.1 }, key, system, [{ role: "user", content: user }]);
}

/** Vision call (business-card reading etc.). images = [{ mime, b64 }].
 *  Uses the configured LLM (Anthropic / Gemini / OpenAI / Azure OpenAI — all vision-capable models), with the fallback LLM on failure.
 *  Returns null when the NIYTRI Intelligence is disabled or has no key. */
export async function aiVision(system: string, prompt: string, images: { mime: string; b64: string }[], meta?: { provider?: string; model?: string; fallback?: boolean }): Promise<string | null> {
  const r = await query("SELECT * FROM ai_config LIMIT 1");
  const config = r.rows[0];
  if (!config?.enabled || !config?.api_key) return null;
  const one = async (cfg: any, apiKey: string): Promise<string> => {
    if (cfg.provider === "anthropic") {
      const resp = await fetch("https://api.anthropic.com/v1/messages", {
        method: "POST", headers: { "x-api-key": apiKey, "anthropic-version": "2023-06-01", "content-type": "application/json" },
        body: JSON.stringify({ model: cfg.model || "claude-sonnet-5-5", max_tokens: 2048, temperature: 0, system,
          messages: [{ role: "user", content: [...images.map(i => ({ type: "image", source: { type: "base64", media_type: i.mime, data: i.b64 } })), { type: "text", text: prompt }] }] }),
      });
      const d: any = await resp.json().catch(() => ({}));
      const text = (d.content || []).filter((b: any) => b.type === "text").map((b: any) => b.text).join("");
      if (!resp.ok || !text) throw new Error(`anthropic ${resp.status}: ${d.error?.message || "no content"}`);
      return text;
    }
    if (cfg.provider === "gemini") {
      const resp = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${cfg.model || "gemini-2.0-flash"}:generateContent?key=${apiKey}`, {
        method: "POST", headers: { "content-type": "application/json" },
        body: JSON.stringify({ systemInstruction: { parts: [{ text: system }] }, generationConfig: { temperature: 0, maxOutputTokens: 2048 },
          contents: [{ role: "user", parts: [...images.map(i => ({ inline_data: { mime_type: i.mime, data: i.b64 } })), { text: prompt }] }] }),
      });
      const d: any = await resp.json().catch(() => ({}));
      const text = (d.candidates?.[0]?.content?.parts || []).map((p: any) => p.text || "").join("");
      if (!resp.ok || !text) throw new Error(`gemini ${resp.status}: ${d.error?.message || "no content"}`);
      return text;
    }
    const endpoint = cfg.endpoint_url || "https://api.openai.com/v1/chat/completions";
    const model = cfg.model || "gpt-4o";
    const reasoning = /^(o\d|gpt-5)/i.test(model);
    const headers: Record<string, string> = { "Content-Type": "application/json" };
    if (cfg.provider === "azure") headers["api-key"] = apiKey; else headers["Authorization"] = `Bearer ${apiKey}`;
    const resp = await fetch(endpoint, {
      method: "POST", headers,
      body: JSON.stringify({ model, ...(reasoning ? { max_completion_tokens: 8000 } : { temperature: 0, max_tokens: 2048 }),
        messages: [{ role: "system", content: system },
          { role: "user", content: [...images.map(i => ({ type: "image_url", image_url: { url: `data:${i.mime};base64,${i.b64}`, detail: "high" } })), { type: "text", text: prompt }] }] }),
    });
    const d: any = await resp.json().catch(() => ({}));
    const text = d.choices?.[0]?.message?.content;
    if (!resp.ok || !text) throw new Error(`${cfg.provider || "openai"} ${resp.status}: ${d.error?.message || "no content"}`);
    return text;
  };
  try { const t = await one(config, decrypt(config.api_key)); if (meta) Object.assign(meta, { provider: config.provider, model: config.model, fallback: false }); return t; }
  catch (e: any) {
    if (!config.fallback_enabled || !config.fallback_provider || !config.fallback_api_key) throw e;
    const t = await one({ ...config, provider: config.fallback_provider, model: config.fallback_model, endpoint_url: config.fallback_endpoint_url || null }, decrypt(config.fallback_api_key));
    if (meta) Object.assign(meta, { provider: config.fallback_provider, model: config.fallback_model, fallback: true });
    return t;
  }
}

/** Speech-to-text with the configured LLM provider's key (meeting transcription fallback).
 *  OpenAI / OpenAI-compatible: /audio/transcriptions (Whisper) · Azure OpenAI: a Whisper deployment ·
 *  Gemini: audio understanding (returns timed segments as JSON). Anthropic models can't take audio.
 *  Tries the main LLM, then the fallback LLM. Throws a readable error when neither can transcribe. */
export type LlmSeg = { start: number; end: number; text: string };
export async function aiTranscribe(audio: Buffer, mime: string, filename: string, opts: { model?: string; prompt?: string; language?: string | null } = {}): Promise<{ segments: LlmSeg[]; duration: number; via: string }> {
  const r = await query("SELECT * FROM ai_config LIMIT 1");
  const config = r.rows[0];
  if (!config?.api_key) throw new Error("No LLM API key is set (Admin → NI Settings → LLM Settings)");
  const cands: { cfg: any; key: string }[] = [];
  try { cands.push({ cfg: config, key: decrypt(config.api_key) }); } catch { /* bad key */ }
  if (config.fallback_enabled && config.fallback_api_key) {
    try { cands.push({ cfg: { provider: config.fallback_provider, model: config.fallback_model, endpoint_url: config.fallback_endpoint_url }, key: decrypt(config.fallback_api_key) }); } catch { /* ignore */ }
  }
  const errors: string[] = [];
  for (const { cfg, key } of cands) {
    try {
      if (cfg.provider === "anthropic") throw new Error("Claude models can't transcribe audio — use an OpenAI, Azure OpenAI or Gemini key");
      if (cfg.provider === "gemini") {
        const model = /gemini/i.test(opts.model || "") ? opts.model : (cfg.model || "gemini-2.0-flash");
        const resp = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${key}`, {
          method: "POST", headers: { "content-type": "application/json" },
          body: JSON.stringify({
            generationConfig: { temperature: 0, maxOutputTokens: 8192, responseMimeType: "application/json" },
            contents: [{ role: "user", parts: [
              { inline_data: { mime_type: mime || "audio/webm", data: audio.toString("base64") } },
              { text: `Transcribe this meeting recording word for word (${opts.prompt || "English with some Hindi"}). Split it into segments of one or two sentences, in order, with start and end times in seconds from the beginning. Do not summarise, translate or add anything. Return JSON only: {"duration": <seconds>, "segments": [{"start": 0.0, "end": 4.2, "text": "..."}]}` },
            ] }],
          }),
        });
        const d: any = await resp.json().catch(() => ({}));
        const text = (d.candidates?.[0]?.content?.parts || []).map((p: any) => p.text || "").join("");
        if (!resp.ok || !text) throw new Error(`Gemini ${resp.status}: ${d.error?.message || "no transcript"}`);
        const j = JSON.parse(text.replace(/^```(json)?|```$/g, "").trim());
        const segments: LlmSeg[] = (j.segments || []).map((x: any) => ({ start: Number(x.start) || 0, end: Number(x.end) || Number(x.start) || 0, text: String(x.text || "").trim() })).filter((x: LlmSeg) => x.text);
        return { segments, duration: Number(j.duration) || (segments.length ? segments[segments.length - 1].end : 0), via: `gemini:${model}` };
      }
      // OpenAI, OpenAI-compatible ("custom") and Azure OpenAI
      const model = opts.model || "whisper-1";
      let url: string; const headers: Record<string, string> = {};
      const ep = String(cfg.endpoint_url || "");
      if (cfg.provider === "azure") {
        // https://<res>.openai.azure.com/openai/deployments/<chat-deployment>/chat/completions?api-version=… → the Whisper deployment
        const base = ep.match(/^(https:\/\/[^/]+)/)?.[1];
        if (!base) throw new Error("Azure OpenAI endpoint is not set in LLM Settings");
        url = `${base}/openai/deployments/${encodeURIComponent(model)}/audio/transcriptions?api-version=2024-06-01`;
        headers["api-key"] = key;
      } else {
        const root = ep ? ep.replace(/\/chat\/completions.*$/, "").replace(/\/+$/, "") : "https://api.openai.com/v1";
        url = `${root}/audio/transcriptions`;
        headers["Authorization"] = `Bearer ${key}`;
      }
      const form = new FormData();
      form.append("file", new Blob([audio], { type: mime || "audio/webm" }), filename);
      form.append("model", model);
      form.append("response_format", /gpt-4o/i.test(model) ? "json" : "verbose_json"); // gpt-4o-*-transcribe returns text only (no timings)
      form.append("temperature", "0");
      if (opts.prompt) form.append("prompt", opts.prompt);
      if (opts.language) form.append("language", opts.language);
      const resp = await fetch(url, { method: "POST", headers, body: form });
      const d: any = await resp.json().catch(() => ({}));
      if (!resp.ok) throw new Error(`${cfg.provider === "azure" ? "Azure OpenAI" : "OpenAI"} ${resp.status}: ${d.error?.message || "transcription failed"}${cfg.provider === "azure" && resp.status === 404 ? ` — create a Whisper deployment named "${model}" or set its name in Meeting Recording` : ""}`);
      let segments: LlmSeg[] = (d.segments || []).map((x: any) => ({ start: Number(x.start) || 0, end: Number(x.end) || 0, text: String(x.text || "").trim() })).filter((x: LlmSeg) => x.text);
      if (!segments.length && d.text) { // text-only models: split into sentences without timings
        segments = String(d.text).split(/(?<=[.?!।])\s+/).map(t => t.trim()).filter(Boolean).map(text => ({ start: 0, end: 0, text }));
      }
      return { segments, duration: Number(d.duration) || 0, via: `${cfg.provider}:${model}` };
    } catch (e: any) { errors.push(e.message); }
  }
  throw new Error(errors.join(" · ") || "LLM transcription failed");
}
