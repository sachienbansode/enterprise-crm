import { Router } from "express";
import { query } from "../lib/db";
import { nameKey, nameSimilarity } from "../lib/nameMatch";
import { aiComplete } from "./ai";
import { transcribeClip } from "./meetings";
import { LENDER_STATUSES } from "../lib/businessLines";

// 🎤 Speak to fill — one button anywhere in the app.
//  1. The phone / browser shows live text while the user speaks (free); the recorded clip is transcribed on the server
//     (Groq Whisper → Azure Speech → LLM key, same set-up as meetings) for better Indian names and Hinglish.
//  2. The LLM maps what was said onto the fields of the form that is open (the form sends its own field list), or — with no form open —
//     picks what the user wants to create (target), so the app can open that form and fill it.
//  3. Values are checked here (drop-down values, dates, amounts, people, existing companies) and returned with the words they came from.
//  Nothing is saved: the form shows what was filled and the user saves it. Audio is not stored.

type Opt = { value: string; label: string };
type VField = { k: string; label: string; kind: string; options?: (string | Opt)[]; required?: boolean; help?: string };
type Target = { id: string; label: string; fields: VField[]; values?: Record<string, any> };

const router = Router();
const clean = (v: any) => (v == null ? "" : String(v).trim());
const opts = (f: VField): Opt[] => (f.options || []).map(o => (typeof o === "string" ? { value: o, label: o } : { value: String(o.value), label: String(o.label) }));

function istToday() {
  const d = new Date(Date.now() + 5.5 * 3600e3);
  return { iso: d.toISOString().slice(0, 10), day: d.toLocaleDateString("en-IN", { weekday: "long", timeZone: "UTC" }) };
}
function matchOpt(f: VField, v: any): Opt | null {
  const list = opts(f); const s = clean(v).toLowerCase(); if (!s) return null;
  return list.find(o => o.value.toLowerCase() === s || o.label.toLowerCase() === s)
    || list.find(o => o.label.toLowerCase().startsWith(s) || s.startsWith(o.label.toLowerCase()))
    || list.find(o => o.label.toLowerCase().includes(s) || s.includes(o.label.toLowerCase()))
    || list.find(o => { const a = new Set(o.label.toLowerCase().split(/\W+/).filter(w => w.length > 2)); return s.split(/\W+/).filter(w => w.length > 2).some(w => a.has(w)); })
    || null;
}
function toNumber(v: any): number | null {
  if (typeof v === "number" && isFinite(v)) return v;
  const s = clean(v).toLowerCase().replace(/[₹,\s]/g, "");
  const m = s.match(/^(-?\d+(?:\.\d+)?)(cr|crore|crores|l|lac|lakh|lakhs|m|mn|million|k|%)?$/);
  if (!m) return null;
  const n = Number(m[1]);
  return m[2]?.startsWith("cr") ? n : /^(l|lac|lakh)/.test(m[2] || "") ? n / 100 : /^(m|mn|million)$/.test(m[2] || "") ? n / 10 : m[2] === "k" ? n / 10000 : n;
}
/** Existing clients / companies that look like the spoken name. exact = same name ignoring Pvt / Ltd / punctuation; similar = shares the
 *  distinctive words or a near spelling ("Prithviraj Services Pvt Ltd" ~ "Prithviraj Pvt Ltd"). The user decides: use one of them or create a new one. */
async function clientCandidates(name: string, companyOnly: boolean) {
  const s = clean(name); if (s.length < 2) return { exact: null as any, similar: [] as any[] };
  const k = nameKey(s); const words = k.split(" ").filter(w => w.length > 2);
  if (!words.length) words.push(k.split(" ")[0] || s);
  const rows = (await query(`SELECT id, name, client_code, sector, hq_city AS city, website, type FROM clients WHERE COALESCE(status,'') <> 'Merged'
                              ${companyOnly ? "AND type <> 'Individual'" : ""} AND name ILIKE ANY($1) ORDER BY length(name) LIMIT 60`, [[...new Set(words.slice(0, 4).flatMap(w => [`%${w}%`, ...(w.length > 5 ? [`%${w.slice(0, 5)}%`] : [])]))]])).rows;
  const pick = (r: any) => ({ id: r.id, name: r.name, client_code: r.client_code || undefined, sector: r.sector || undefined, city: r.city || undefined, website: r.website || undefined });
  let exact: any = null; const similar: any[] = [];
  for (const r of rows) {
    const rk = nameKey(r.name);
    if (rk === k) { exact = exact || pick(r); continue; }
    const rw = rk.split(" ");
    const shared = words.filter(w => rw.includes(w)).length;
    const score = Math.max(nameSimilarity(rk, k), shared ? shared / Math.max(words.length, rw.filter(w => w.length > 2).length || 1) : 0);
    if (score >= 0.5 || (shared && rw[0] === k.split(" ")[0])) similar.push({ ...pick(r), score: Math.round(score * 100) });
  }
  similar.sort((a, b) => b.score - a.score);
  return { exact, similar: similar.slice(0, 5) };
}

/** Check one value against its field; returns the value the form should get, or undefined if it can't be used. */
async function coerce(f: VField, v: any): Promise<{ value: any; display: string } | undefined> {
  if (v == null || v === "") return undefined;
  switch (f.kind) {
    case "select": case "pills": case "user": {
      const o = matchOpt(f, typeof v === "object" ? v.label || v.value : v); return o ? { value: o.value, display: o.label } : undefined;
    }
    case "multi": {
      const out = (Array.isArray(v) ? v : String(v).split(/,|;| and /)).map(x => matchOpt(f, x)).filter(Boolean) as Opt[];
      return out.length ? { value: out.map(o => o.value), display: out.map(o => o.label).join(", ") } : undefined;
    }
    case "money": { const n = toNumber(v); return n != null && n >= 0 ? { value: Math.round(n * 10000) / 10000, display: `₹${n} Cr` } : undefined; }
    case "money_rupees": { const n = toNumber(v); return n != null && n >= 0 ? { value: String(Math.round(n * 1e7)), display: n >= 1 ? `₹${n} Cr` : `₹${Math.round(n * 100 * 100) / 100} L` } : undefined; }
    case "pct": case "number": { const n = typeof v === "number" ? v : Number(clean(v).replace(/[%,\s]/g, "")); return isFinite(n) && n >= 0 && (f.kind !== "pct" || n <= 100) ? { value: n, display: f.kind === "pct" ? `${n}%` : String(n) } : undefined; }
    case "date": { const s = clean(v); return /^\d{4}-\d{2}-\d{2}$/.test(s) && !isNaN(Date.parse(s)) ? { value: s, display: s } : undefined; }
    case "yesno": { const s = clean(v).toLowerCase(); const b = v === true || /^(yes|true|y|haan|signed)$/.test(s) ? true : v === false || /^(no|false|n|nahi)$/.test(s) ? false : null; return b == null ? undefined : { value: b, display: b ? "Yes" : "No" }; }
    case "email": { const s = clean(v).toLowerCase().replace(/\s+at\s+/g, "@").replace(/\s+dot\s+/g, ".").replace(/\s+/g, ""); return /^[^@\s]+@[^@\s]+\.[a-z]{2,}$/.test(s) ? { value: s, display: s } : undefined; }
    case "phone": { const d = clean(v).replace(/[^\d+]/g, ""); return d.replace(/\D/g, "").length >= 8 ? { value: d, display: d } : undefined; }
    case "company": case "client": {
      const name = typeof v === "object" ? clean(v.name) : clean(v); if (!name) return undefined;
      const { exact, similar } = await clientCandidates(name, f.kind === "company");
      if (exact) return { value: exact, display: `${exact.name} (existing)`, choices: similar.length ? { spoken: name, options: [exact, ...similar].slice(0, 5), chosen: exact.id } : undefined } as any;
      if (similar.length) return { value: { name }, display: `${name} — new or existing?`, choices: { spoken: name, options: similar, chosen: null, ask: true } } as any;
      return { value: { name }, display: `${name} (new)` };
    }
    case "lenders": {
      const list = (Array.isArray(v) ? v : []).map((x: any) => ({ name: clean(x?.name || x), status: LENDER_STATUSES.find(s => s.toLowerCase() === clean(x?.status).toLowerCase()) || "To Approach", note: null }))
        .filter((x: any) => x.name);
      return list.length ? { value: list, display: list.map((x: any) => `${x.name} (${x.status})`).join(", ") } : undefined;
    }
    default: { const s = clean(v); return s ? { value: s.slice(0, 4000), display: s.slice(0, 200) } : undefined; }
  }
}

function parseJson(out: string | null): any {
  if (!out) return null;
  const s = out.slice(out.indexOf("{"), out.lastIndexOf("}") + 1);
  try { return JSON.parse(s); } catch { return null; }
}

// POST /api/voice/dictate { audio_b64, mime, transcript? } → { text } — plain dictation (comments, notes): speech → text, nothing else.
router.post("/dictate", async (req, res) => {
  const b = req.body || {};
  let text = clean(b.transcript).slice(0, 8000), source = text ? "device" : "";
  if (b.audio_b64) {
    try {
      const buf = Buffer.from(String(b.audio_b64), "base64");
      if (buf.length > 25 * 1048576) return res.status(413).json({ error: "Clip too long (max ~10 minutes)." });
      const t = await transcribeClip(buf, String(b.mime || "audio/webm"));
      if (t.text.trim()) { text = t.text.trim(); source = t.source; }
    } catch (e: any) { if (!text) return res.status(502).json({ error: `Couldn't transcribe: ${String(e.message).slice(0, 150)}` }); }
  }
  if (!text) return res.status(400).json({ error: "Didn't catch anything — try again a little closer to the microphone." });
  res.json({ text, source });
});

router.post("/fill", async (req, res) => {
  try {
    const b = req.body || {};
    let text = clean(b.transcript).slice(0, 8000), source = text ? "device" : "", warning: string | null = null;
    // 1. the clip → text on the server (better names / Hinglish); falls back to what the device heard
    if (b.audio_b64) {
      try {
        const buf = Buffer.from(String(b.audio_b64), "base64");
        if (buf.length > 25 * 1048576) throw new Error("clip too long");
        const t = await transcribeClip(buf, String(b.mime || "audio/webm"));
        if (t.text.trim()) { text = t.text.trim(); source = t.source; }
      } catch (e: any) { warning = text ? `Used the phone's own transcription (${String(e.message).slice(0, 120)})` : String(e.message); }
    }
    if (!text) return res.status(400).json({ error: warning || "Didn't catch anything — try again a little closer to the microphone." });
    const today = istToday();

    // 2a. no form open → what does the user want to create / update?
    if (!b.target && Array.isArray(b.targets) && b.targets.length) {
      const list = b.targets.slice(0, 40).map((t: any) => `${clean(t.id)} — ${clean(t.label)}${t.hint ? ` (${clean(t.hint)})` : ""}`).join("\n");
      const out = await aiComplete(
        `You route a spoken CRM note (Indian broking / investment banking firm) to the right form, and say why.
Reply with JSON only: {"target": "<one id from the list, or null>", "kind": "lead | deal | ib | client", "vertical": "<business vertical name or null>",
 "reason": "<one short sentence quoting the user's own words that decided it>", "alternatives": ["<other plausible ids from the list, most likely first, max 3>"],
 "question": "<short question if it is really unclear, else null>"}
How to decide:
- LEAD = OPPORTUNITY (same record here): business NOT yet won — a prospect, interest shown, first meeting, pitch, proposal sent, follow-up, "wants to", "interested in", "may invest".
- DEAL: business WON or being executed — order placed / confirmed, money received, account opened and active, application submitted, units allotted, "signed", "closed", "booked", "done".
- Investment Banking work (fundraise, private equity, pre-IPO, IPO, SME IPO, QIP, rights, OFS, merchant banking, debt / loan / NCD / working capital / term loan / syndication,
  real estate / project / construction finance / LRD) → an IB desk form (kind "ib"), whether early stage or mandate signed:
  equity raise / PE / pre-IPO → Equity Fundraising; IPO / SME IPO / QIP / rights / OFS / merchant banking → ECM; corporate debt / loans (not real estate) → Debt Syndication;
  real estate / project / construction / LRD → Real Estate Debt.
- CLIENT: only adding a person or company to the client master, with no business mentioned.
- COMPANY (company:new, kind "client"): adding a company with its promoters / directors / CFO for Investment Banking coverage, with no specific deal yet — prefer it over
  client:new when the user talks about a company's promoters, management, CIN, sector or group, or when client:new is not in the list.
- Vertical clues: demat / trading / equity / F&O / commodity / retail investor → Retail Broking; corporate client broking / treasury dealing → Corporate Broking;
  AIF / PMS / fund commitment / category II-III → AIF; institutional investors / FII / mutual fund houses buying research / block trades → Institutional Equities;
  mutual fund scheme / SIP / NFO / redemption (our own AMC) → AMC. If the vertical is not in the list, the user has no access: pick the nearest allowed form and say so in the reason, or ask.
Forms you may pick (only these):
${list}`, text);
      if (out == null) return res.status(503).json({ error: "NIYTRI Intelligence is not set up (Admin → LLM Settings)", transcript: text, source });
      const j = parseJson(out) || {};
      const byId = (id: any) => b.targets.find((t: any) => t.id === id);
      const target = byId(j.target)?.id || null;
      const alternatives = (Array.isArray(j.alternatives) ? j.alternatives : []).map(byId).filter((t: any) => t && t.id !== target).slice(0, 3).map((t: any) => ({ id: t.id, label: clean(t.label) }));
      const route = target ? { target, label: clean(byId(target).label), kind: clean(j.kind) || null, vertical: clean(j.vertical) || null, reason: clean(j.reason).slice(0, 300) || null, alternatives } : null;
      return res.json({ transcript: text, source, warning, target, route, alternatives, question: target ? null : clean(j.question) || "Which form should I fill?" });
    }

    // 2b. fill the open form
    const t: Target = b.target;
    if (!t || !Array.isArray(t.fields) || !t.fields.length) return res.status(400).json({ error: "No form to fill" });
    const fields = t.fields.filter(f => f && f.k && f.kind !== "tranches").slice(0, 120);
    const lines = fields.map(f => {
      const o = opts(f); const kindNote: Record<string, string> = {
        money: "number in ₹ crore (80 crore → 80, 50 lakh → 0.5)", money_rupees: "amount as said, e.g. \"80 crore\" or \"50 lakh\"", pct: "number (percent)",
        date: "YYYY-MM-DD", yesno: "true/false", company: "company name as said", client: "client name as said", user: "one of the people listed",
        lenders: "list of {\"name\", \"status\"} — status one of " + LENDER_STATUSES.join(" / "), multi: "list of options",
      };
      return `- ${f.k} | ${f.label} | ${kindNote[f.kind] || f.kind}${o.length && o.length <= 60 ? ` | options: ${o.map(x => x.label).join(" / ")}` : ""}${f.help ? ` | ${f.help}` : ""}`;
    }).join("\n");
    const focus = (Array.isArray(b.focus) ? b.focus : []).map((k: any) => fields.find(f => f.k === String(k))).filter(Boolean).slice(0, 12) as typeof fields;
    const current = Object.fromEntries(Object.entries(t.values || {}).filter(([, v]) => v != null && v !== "" && !(Array.isArray(v) && !v.length)).map(([k, v]) => [k, typeof v === "object" && !Array.isArray(v) ? (v as any).name || v : v]));
    const out = await aiComplete(
      `You fill a CRM form from what an Indian banker / relationship manager SAID (English, often mixed with Hindi; speech-to-text may misspell names).
Today is ${today.day}, ${today.iso} (India). Form: ${clean(t.label)}.
Reply with JSON only: {"fields": {"<key>": {"value": <value>, "said": "<the few words it came from>"}}, "unmatched": [{"about": "<what>", "said": "<words>"}]}
Rules:
- Use ONLY the keys listed. Fill a field only when the user actually said it — never guess, never copy examples, never fill from the form label.
- Options: use exactly one of the listed options (closest meaning); if nothing fits, leave the field out and add it to "unmatched".
- Dates: convert "today / tomorrow / Friday / next week / 15th" to YYYY-MM-DD from today (next occurrence). "Next week" = next Monday.
- Amounts: Indian units — crore / cr, lakh / lac / L, million. Never multiply twice.
- People / companies: keep the name as spoken, with sensible capitalisation; drop words like "Pvt Ltd" only if not said.
- The current values are below. If the user corrects something ("make it 90", "change the owner to Riya", "not Friday, Monday"), return the new value for that key.
- Next step / follow-up wording goes to the next-action field; its date to the follow-up date field. Remaining useful details go to the notes / remarks field (short, in the user's words), if there is one.${focus.length ? `
- The user was just asked for: ${focus.map(f => `${f.label} (${f.k})`).join(", ")}. A short answer with only a value ("Mumbai", "Pharma", "25th January") belongs to these fields, in the order asked. Still fill any other field the user clearly names.` : ""}
Fields (key | label | type | options):
${lines}
Current values: ${JSON.stringify(current).slice(0, 3000)}`, `${b.prior ? `Earlier in this session the user said: "${clean(b.prior).slice(0, 2000)}"\nNow the user says: ` : ""}"${text}"`);
    if (out == null) return res.status(503).json({ error: "NIYTRI Intelligence is not set up (Admin → LLM Settings)", transcript: text, source });
    const j = parseJson(out);
    if (!j) return res.status(502).json({ error: "Couldn't read the answer — please try again", transcript: text, source });
    const filled: Record<string, { value: any; display: string; said: string; label: string }> = {};
    const unmatched: { about: string; said: string }[] = Array.isArray(j.unmatched) ? j.unmatched.slice(0, 10).map((u: any) => ({ about: clean(u.about), said: clean(u.said) })) : [];
    for (const [k, raw] of Object.entries(j.fields || {})) {
      const f = fields.find(x => x.k === k); if (!f) continue;
      const val = raw && typeof raw === "object" && "value" in (raw as any) ? (raw as any).value : raw;
      const c = await coerce(f, val);
      if (c) filled[k] = { ...c, said: clean((raw as any)?.said).slice(0, 200), label: f.label };
      else if (val != null && val !== "") unmatched.push({ about: f.label, said: clean((raw as any)?.said) || clean(val) });
    }
    if (/^company:new$/.test(String(t.id || "")) && filled.name) {
      const { exact, similar } = await clientCandidates(String(filled.name.value), true);
      const options = [...(exact ? [exact] : []), ...similar].slice(0, 5);
      if (options.length) (filled.name as any).choices = { spoken: String(filled.name.value), options, chosen: null, ask: true, open: true, exact: !!exact };
    }
    const isEmpty = (v: any) => v == null || v === "" || (Array.isArray(v) && !v.length) || (typeof v === "object" && !Array.isArray(v) && !v.name && !v.id && !Object.keys(v).length);
    const emptyNow = (f: VField) => !filled[f.k] && isEmpty(t.values?.[f.k]);
    const missing = fields.filter(f => f.required && emptyNow(f)).map(f => f.label);
    // every field still empty after this fill (required first) — the sheet offers them to speak next
    const pending = fields.filter(f => emptyNow(f) && !f.k.startsWith("__") && !["tranches", "readonly", "computed"].includes(f.kind))
      .sort((a, b) => Number(!!b.required) - Number(!!a.required)).map(f => ({ k: f.k, label: f.label, required: !!f.required }));
    res.json({ transcript: text, source, warning, target: t.id, fields: filled, unmatched, missing, pending });
  } catch (e: any) { res.status(500).json({ error: e.message }); }
});

export default router;
