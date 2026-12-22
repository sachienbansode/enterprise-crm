// GET /api/export/:screen?<the screen's own filters> — CSV of a list screen, admins only, PII masked.
// Rows come from the screen's own list API (called with the same user, filters and View As headers),
// so the file holds exactly what that admin may see on the screen — never more.
import { Router } from "express";
import { requireExport, sendCsv } from "../lib/csvExport";

export const exportRouter = Router();

type Col = [key: string, label: string];
const SCREENS: Record<string, { path: string; pageSize?: number; title: string; cols: Col[] }> = {
  clients: { path: "/clients", pageSize: 50, title: "clients", cols: [
    ["client_code", "Client Code"], ["name", "Name"], ["type", "Type"], ["category", "Category"], ["verticals", "Verticals"],
    ["pan", "PAN"], ["mobile", "Mobile"], ["landline", "Landline"], ["email", "Email"], ["address", "Address"],
    ["date_of_birth", "Date of Birth"], ["date_of_incorporation", "Date of Incorporation"], ["status", "Status"], ["kyc_status", "KYC Status"],
    ["risk_profile", "Risk Profile"], ["fatca_status", "FATCA Status"], ["demat_account", "Demat Account"], ["dp_id", "DP ID"], ["ckyc_id", "CKYC ID"],
    ["cin", "CIN"], ["sector", "Sector"], ["group_name", "Group"], ["hq_city", "City"], ["website", "Website"],
    ["rm_name", "RM"], ["owner_name", "Relationship Owner"], ["created_at", "Created"], ["updated_at", "Updated"]] },
  leads: { path: "/leads", pageSize: 100, title: "opportunities", cols: [
    ["lead_code", "Opportunity Code"], ["name", "Name"], ["client_code", "Client Code"], ["client_name", "Client"], ["vertical", "Vertical"],
    ["stage", "Stage"], ["status", "Status"], ["priority", "Priority"], ["value_estimate", "Value Estimate"], ["expected_fee", "Expected Fee"],
    ["probability", "Probability %"], ["product", "Product"], ["opportunity_type", "Opportunity Type"], ["source", "Source"], ["sub_source", "Sub-source"],
    ["next_action", "Next Action"], ["next_action_date", "Next Action Date"], ["expected_close", "Expected Close"], ["rm_name", "Owner"],
    ["days_open", "Days Open"], ["lost_reason", "Lost Reason"], ["lost_comment", "Lost Comment"], ["hold_reason", "On-hold Reason"], ["notes", "Notes"],
    ["deal_code", "Deal Code"], ["created_by_name", "Created By"], ["created_at", "Created"], ["updated_at", "Updated"]] },
  deals: { path: "/deals", pageSize: 100, title: "deals", cols: [
    ["deal_code", "Deal Code"], ["name", "Name"], ["client_code", "Client Code"], ["client_name", "Client"], ["vertical", "Vertical"], ["type", "Type"],
    ["stage", "Stage"], ["value", "Value"], ["deal_date", "Deal Date"], ["expected_close", "Expected Close"], ["rm_name", "RM"], ["lead_code", "Opportunity Code"],
    ["notes", "Notes"], ["created_by_name", "Created By"], ["created_at", "Created"], ["updated_at", "Updated"]] },
  users: { path: "/admin/users", title: "users", cols: [
    ["name", "Name"], ["email", "Email"], ["mobile", "Mobile"], ["role", "Role"], ["vertical", "Vertical"], ["location", "Location"], ["status", "Status"], ["auth_type", "Sign-in Type"],
    ["mfa_enabled", "MFA"], ["last_login", "Last Login"], ["created_at", "Created"]] },
  "ib-companies": { path: "/ib/companies", title: "ib-companies", cols: [
    ["client_code", "Code"], ["name", "Company"], ["cin", "CIN"], ["sector", "Sector"], ["listed_status", "Listed Status"], ["group_name", "Group"],
    ["hq_city", "City"], ["revenue_cr", "Revenue (₹ Cr)"], ["valuation_cr", "Valuation (₹ Cr)"], ["relationship_strength", "Relationship Strength"],
    ["relationship_owner", "Relationship Owner"], ["open_opps", "Open Opportunities"], ["last_interaction", "Last Interaction"], ["promoters", "Promoters"]] },
  "ib-investors": { path: "/ib/investors", title: "ib-investors", cols: [
    ["name", "Investor"], ["investor_type", "Type"], ["city", "City"], ["country", "Country"], ["aum_cr", "AUM (₹ Cr)"], ["ticket_min_cr", "Ticket Min (₹ Cr)"],
    ["ticket_max_cr", "Ticket Max (₹ Cr)"], ["sectors", "Sectors"], ["deal_types", "Deal Types"], ["contact_name", "Contact"], ["contact_designation", "Designation"],
    ["contact_email", "Contact Email"], ["contact_phone", "Contact Phone"], ["website", "Website"], ["relationship", "Relationship"], ["meetings", "Meetings"],
    ["last_met", "Last Met"], ["notes", "Notes"], ["is_active", "Active"], ["created_by_name", "Created By"], ["created_at", "Created"]] },
};
const MAX_ROWS = 10000;
const FWD = ["authorization", "cookie", "x-view-as-role", "x-view-as-vertical"];

exportRouter.get("/screens", (req, res) => res.json({ screens: Object.keys(SCREENS) }));

exportRouter.get("/:screen", requireExport, async (req, res) => {
  const scr = String(req.params.screen), sc = SCREENS[scr];
  if (!sc) return res.status(404).json({ error: "Unknown screen" });
  try {
    const headers: Record<string, string> = {};
    for (const h of FWD) if (req.headers[h]) headers[h] = String(req.headers[h]);
    const base = `http://127.0.0.1:${process.env.PORT}/api${sc.path}`;
    const qs = new URLSearchParams();
    for (const [k, v] of Object.entries(req.query)) if (!["page", "limit"].includes(k) && typeof v === "string" && v) qs.set(k, v);
    const rows: any[] = [];
    for (let page = 1; rows.length < MAX_ROWS; page++) {
      if (sc.pageSize) { qs.set("page", String(page)); qs.set("limit", String(sc.pageSize)); }
      const r = await fetch(`${base}?${qs}`, { headers });
      if (!r.ok) return res.status(r.status).json({ error: `Could not read the list (${r.status})` });
      const d: any = await r.json();
      const data: any[] = Array.isArray(d) ? d : d.data || [];
      rows.push(...data);
      if (!sc.pageSize || data.length < sc.pageSize || (d.total != null && rows.length >= Number(d.total))) break;
    }
    const today = new Date().toISOString().slice(0, 10);
    const tag = String(req.query.vertical || "").toLowerCase().replace(/[^a-z0-9]+/g, "-");
    await sendCsv(req, res, {
      screen: scr, filename: `${sc.title}${tag ? "-" + tag : ""}-${today}.csv`,
      head: sc.cols.map(c => c[1]), rows: rows.slice(0, MAX_ROWS).map(r => sc.cols.map(c => r[c[0]])),
    });
  } catch (e: any) { res.status(500).json({ error: e.message }); }
});

// POST /api/export/rows — lists built in the browser (My Workspace to-dos, task history): { screen, filename, head[], rows[][] }.
exportRouter.post("/rows", requireExport, async (req, res) => {
  const { screen, filename, head, rows } = req.body || {};
  if (!Array.isArray(head) || !Array.isArray(rows) || rows.length > MAX_ROWS) return res.status(400).json({ error: "head[] and rows[][] needed (max 10,000 rows)" });
  await sendCsv(req, res, { screen: String(screen || "list").slice(0, 60), filename: String(filename || "export.csv"), head: head.map(String), rows });
});
