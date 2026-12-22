// POST /api/email/send — e-mail a contact from the CRM (Person, Investor, desk contact, client).
// Sent from the firm's configured mailbox (Admin → Email: Microsoft 365 Graph or SMTP); replies go to the user, who is copied.
// Logged as an "Email" interaction on the client / opportunity so it shows in history.
import { Router } from "express";
import { sendEmail, emailConfigured } from "../lib/email";
import { query } from "../lib/db";
import { saveInteraction } from "./interactions";
import { isReadOnlyRole, visibleIds } from "../lib/visibility";

export const emailComposeRouter = Router();
const EMAIL = /^[^\s@<>,;"]+@[^\s@<>,;"]+\.[^\s@<>,;"]{2,}$/;
const UUID = /^[0-9a-f-]{36}$/i;
const sentBy = new Map<string, number[]>();   // per-user send times (simple hourly limit)
const list = (v: any) => (Array.isArray(v) ? v : String(v || "").split(/[,;\s]+/)).map((x: any) => String(x).trim()).filter(Boolean);

emailComposeRouter.get("/status", async (_req, res) => res.json(await emailConfigured()));

emailComposeRouter.post("/send", async (req, res) => {
  const u: any = (req as any).user || {};
  if (isReadOnlyRole(u.role)) return res.status(403).json({ error: "Your role is view-only." });
  const b = req.body || {};
  const to = list(b.to), cc = list(b.cc);
  const subject = String(b.subject || "").trim().slice(0, 250), body = String(b.body || "").trim();
  if (!to.length) return res.status(400).json({ error: "Add at least one recipient." });
  const bad = [...to, ...cc].find(e => !EMAIL.test(e));
  if (bad) return res.status(400).json({ error: `Not a valid e-mail address: ${bad}` });
  if (to.length + cc.length > 10) return res.status(400).json({ error: "At most 10 recipients." });
  if (!subject) return res.status(400).json({ error: "Add a subject." });
  if (!body || body.length > 20000) return res.status(400).json({ error: body ? "Message too long." : "Write a message." });
  const now = Date.now(), recent = (sentBy.get(u.id) || []).filter(t => now - t < 3600_000);
  if (recent.length >= 40) return res.status(429).json({ error: "Hourly limit reached (40 e-mails). Try again later." });

  // The record it belongs to must be one the user can see.
  const clientId = UUID.test(b.client_id || "") ? b.client_id : null;
  if (clientId) {
    const vis = await visibleIds();
    const ok = (await query("SELECT 1 FROM client_verticals WHERE client_id=$1 AND vertical = ANY($2) UNION ALL SELECT 1 WHERE NOT EXISTS (SELECT 1 FROM client_verticals WHERE client_id=$1) LIMIT 1", [clientId, vis])).rowCount;
    if (!ok) return res.status(404).json({ error: "Record not found." });
  }
  const me = (await query("SELECT name, email FROM users WHERE id=$1", [u.id]).catch(() => ({ rows: [] as any[] }))).rows[0] || { name: u.name, email: u.email };
  const ccAll = [...new Set([...cc, ...(me.email && EMAIL.test(me.email) && b.copy_me !== false ? [me.email] : [])].map((x: string) => x.toLowerCase()))].filter(x => !to.map(t => t.toLowerCase()).includes(x));
  const r = await sendEmail({ to, cc: ccAll, subject, body: `${body}\n\n--\n${me.name || ""}`.trim(), replyTo: me.email ? { email: me.email, name: me.name } : undefined });
  if (!r.success) return res.status(502).json({ error: r.error === "Email not configured" ? "E-mail sending isn't set up yet (Admin → Integrations → Email). Use Outlook or your mail app instead." : `Could not send: ${r.error}`, code: "SEND_FAILED" });
  recent.push(now); sentBy.set(u.id, recent);
  let logged = false;
  if (clientId || b.lead_id) {
    const it = await saveInteraction({
      type: "Email", client_id: clientId, lead_id: b.lead_id, deal_id: b.deal_id, title: subject,
      summary: `To ${[b.to_name, to.join(", ")].filter(Boolean).join(" · ")}${ccAll.length ? ` · cc ${ccAll.join(", ")}` : ""}\n\n${body.slice(0, 4000)}`,
      attendees: to.map(e => ({ email: e, name: b.to_name || undefined })), source: "crm-email",
    }, { id: u.id || null, name: u.name || "User", role: u.role }).catch(() => null);
    logged = !!it;
  }
  res.json({ ok: true, logged });
});

// POST /api/email/log — e-mail written in Outlook or the mail app: record it in history (nothing is sent).
emailComposeRouter.post("/log", async (req, res) => {
  const u: any = (req as any).user || {};
  if (isReadOnlyRole(u.role)) return res.status(403).json({ error: "Your role is view-only." });
  const b = req.body || {};
  if (!UUID.test(b.client_id || "") && !UUID.test(b.lead_id || "")) return res.status(400).json({ error: "Nothing to log it against." });
  const it = await saveInteraction({ type: "Email", client_id: b.client_id, lead_id: b.lead_id, deal_id: b.deal_id, title: String(b.subject || "E-mail").slice(0, 250),
    summary: `To ${[b.to_name, list(b.to).join(", ")].filter(Boolean).join(" · ")} (sent from ${b.via || "mail app"})\n\n${String(b.body || "").slice(0, 4000)}`,
    attendees: list(b.to).map(e => ({ email: e })), source: "manual" }, { id: u.id || null, name: u.name || "User", role: u.role }).catch(() => null);
  res.json({ ok: !!it });
});
