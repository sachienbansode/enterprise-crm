// Business lines ("desks") inside a vertical — each with its own stages, fields, views and rules (Ashika BRD, Part A M03/M04 and Part E).
// Records are ordinary opportunities (leads table, business_line = desk id, desk fields in leads.details), so My Workspace,
// NIYTRI Intelligence, tasks, documents, search and audit work for them unchanged.
//
// Field kinds: text, textarea, select, multi, money (₹ crore), pct, number, date, yesno, url, phone, email, user (team member),
//              company (account link), lenders (lender list with status), tranches (disbursement tranches).
// "core" maps a field onto a leads column: value (value_estimate, ₹ Cr), priority, next_action, next_action_date, owner (assigned_rm_id),
//              source, notes, close_date (expected_close), probability, fee (expected_fee).

export type LineField = {
  k: string; label: string; kind: string; options?: string[]; section: string; core?: string; required?: boolean;
  help?: string; list?: boolean; card?: boolean; computed?: boolean; placeholder?: string;
  /** shown only when another field has one of these values (or this field already has a value); requiredIf: then it must be filled */
  showIf?: { k: string; in: string[] }; requiredIf?: boolean;
};
export type LineStage = { id: string; label: string; color: string; won?: boolean; lost?: boolean; hold?: boolean; reasons?: string[] };
export type LineView = { id: string; label: string; filter: Record<string, any> };
/** Desk dashboard tile: which records (same filter shape as views, plus due: overdue | next7) and what to show (count, sum of a field, fee). */
export type LineTile = { id: string; label: string; filter: Record<string, any>; agg: "count" | "value" | "fee" | string; hint?: string };
export type BusinessLine = {
  id: string; vertical: string; verticalName: string; label: string; short: string; prefix: string; sub: string;
  stages: LineStage[]; fields: LineField[]; views: LineView[]; sections: string[];
  convertTo?: "mandate"; countsOn?: "first_disbursement"; valueLabel: string; tiles?: LineTile[]; stageLabel?: string;
};

const SECTORS_EQ = ["Consumer Products", "Consumer Services", "Retail", "Manufacturing", "Healthcare", "Technology / AI", "Financial Services",
  "Renewable Energy / BESS", "Defence / Aerospace", "Industrials", "Real Estate", "Infrastructure", "Other", "To Be Classified"];
const HOLD_REASONS = ["Timing not right", "Valuation mismatch", "Waiting for results / financials", "Client decision pending", "Market conditions", "Due diligence issue", "Other"];
const LOST_REASONS = ["No current requirement", "Timing not right", "Valuation mismatch", "No response", "Not a strategic fit", "Internal / promoter decision",
  "Mandate given to another advisor", "Material due diligence issue", "Fees not agreed", "Other"];
const ORIGIN = ["Internal Referral", "Chairman Referral", "External Referral", "Cold Outreach", "Intermediary / Connector", "Event", "Inbound", "Existing Relationship", "Tracxn research", "Other"];

const company = (section = "Company"): LineField[] => [
  { k: "company", label: "Company", kind: "company", section, required: true, list: true, card: true },
  { k: "sector", label: "Sector", kind: "select", options: SECTORS_EQ, section, list: true },
  { k: "sub_sector", label: "Sub-sector", kind: "text", section },
  { k: "city", label: "City (HQ / registered office)", kind: "text", section, list: true },
  { k: "website", label: "Website", kind: "url", section },
];
const contact = (section = "Contact"): LineField[] => [
  { k: "contact_name", label: "Founder / key contact", kind: "text", section },
  { k: "contact_designation", label: "Designation", kind: "text", section, placeholder: "MD, CEO, CFO…" },
  { k: "contact_mobile", label: "Mobile", kind: "phone", section },
  { k: "contact_email", label: "E-mail", kind: "email", section },
];
const followUp = (section = "Next step"): LineField[] => [
  { k: "owner", label: "Responsible person", kind: "user", core: "owner", section, list: true },
  { k: "next_action", label: "Next action", kind: "text", core: "next_action", section, card: true },
  { k: "next_action_date", label: "Next follow-up date", kind: "date", core: "next_action_date", section, list: true, card: true },
  { k: "pending_with", label: "Presently pending with", kind: "select", options: ["Client / company", "Promoter", "Investor / lender", "Internal team", "Legal / advisor", "Management"], section },
  { k: "pending_on", label: "Presently pending on (person)", kind: "text", section, placeholder: "Name of the person the next action is waiting on" },
  { k: "pending_item", label: "Pending item", kind: "text", section, placeholder: "Pitch deck, financials, valuation…" },
];
export const NO_WORK_REASONS = ["No current requirement", "Timing not right", "Valuation mismatch", "No response", "Not a strategic fit", "Internal / promoter decision", "Mandate given to another advisor", "Other", "Not applicable / not assessed"];
export const ECM_PENDING_ITEMS = ["PPT", "Report", "Company valuation", "Investor data", "Financial model", "Meeting", "Other"];
const lenderBlock = (section = "Lenders"): LineField[] => [
  { k: "lenders", label: "Potential lenders", kind: "lenders", section, help: "Each lender approached for this mandate, with where the discussion stands." },
];
const disbursal = (section = "Disbursement & fees"): LineField[] => [
  { k: "tranches", label: "Disbursements", kind: "tranches", section, help: "Full or partial disbursements. The deal counts from the first disbursement." },
  { k: "fee_pct", label: "Success fee (%)", kind: "pct", section },
  { k: "fee_terms", label: "Fee terms", kind: "text", section, placeholder: "e.g. 1.5% of amount disbursed, payable within 15 days" },
  { k: "fee_status", label: "Fee status", kind: "select", options: ["Not due", "Invoiced", "Partly received", "Received"], section },
  { k: "referring_unit", label: "Referred by another Ashika business", kind: "select", options: ["None", "Equity Fundraising", "ECM & Merchant Banking", "Real Estate Debt", "Private Equity", "Private Credit", "DNA Fund", "Global Family Office", "Broking", "Chairman's Office"], section },
];

const RAW_LINES: BusinessLine[] = [
  // ── B01 Equity Fundraising — company coverage → mandate → fundraise (BRD p.8-9, 22, 39-41) ──
  {
    id: "ib_eq", vertical: "ib", verticalName: "Investment Banking", label: "Equity Fundraising", short: "Equity", prefix: "EQ",
    sub: "Company coverage, potential fundraises and active mandates", valueLabel: "Potential raise", convertTo: "mandate",
    sections: ["Company", "Contact", "Coverage", "Transaction", "Next step", "Fees & closure", "Notes"],
    stages: [
      { id: "research", label: "Research / contact", color: "bg-slate-500" },
      { id: "initial_meeting", label: "Initial meeting", color: "bg-blue-500" },
      { id: "advanced", label: "Follow-up / advanced discussion", color: "bg-sky-500" },
      { id: "mandate", label: "Mandate / engagement signed", color: "bg-indigo-500" },
      { id: "materials", label: "Fundraising materials", color: "bg-violet-500" },
      { id: "outreach", label: "Investor outreach", color: "bg-purple-500" },
      { id: "investor_meetings", label: "Investor meetings", color: "bg-fuchsia-500" },
      { id: "term_sheet", label: "Term sheet issued", color: "bg-amber-500" },
      { id: "dd", label: "Investor due diligence", color: "bg-orange-500" },
      { id: "sha", label: "Shareholders' agreement signed", color: "bg-teal-500" },
      { id: "funded", label: "Funds transferred", color: "bg-emerald-500" },
      { id: "fees", label: "Advisory fees received", color: "bg-green-600", won: true },
      { id: "hold", label: "On hold", color: "bg-yellow-500", hold: true, reasons: HOLD_REASONS },
      { id: "lost", label: "Closed / lost", color: "bg-red-500", lost: true, reasons: LOST_REASONS },
    ],
    fields: [
      ...company(),
      { k: "business_description", label: "Business description", kind: "textarea", section: "Company" },
      { k: "est_revenue_cr", label: "Estimated revenue (₹ Cr)", kind: "money", section: "Company" },
      { k: "revenue_fy", label: "Revenue FY", kind: "text", section: "Company", placeholder: "FY26" },
      { k: "business_stage", label: "Business stage", kind: "select", options: ["Early-stage", "Growth", "Pre-IPO", "Listed", "Mature / Established", "Other", "Unknown"], section: "Company" },
      ...contact(),
      { k: "first_contacted", label: "Date first contacted", kind: "date", section: "Coverage" },
      { k: "channel", label: "Call / online meeting / in-person", kind: "select", options: ["Call", "Online meeting", "In-person"], section: "Coverage" },
      { k: "origination", label: "How it originated", kind: "select", options: ORIGIN, core: "source", section: "Coverage" },
      { k: "referred_by", label: "Referred by", kind: "text", section: "Coverage" },
      { k: "transaction_team", label: "Transaction team", kind: "text", section: "Coverage" },
      { k: "coverage_status", label: "Coverage status", kind: "select", options: ["Active Coverage", "Nurture", "Dormant", "Closed"], section: "Coverage", list: true },
      { k: "current_engagement", label: "Current engagement", kind: "select", options: ["Initial Meeting", "Follow-up", "Information Awaited", "Opportunity Identified", "Mandate Discussion", "No Active Discussion"], section: "Coverage", list: true },
      { k: "work_status", label: "Work status", kind: "select", options: ["No Current Work", "Potential Opportunity", "Pitching", "Active Mandate", "Completed", "Lost"], section: "Coverage", list: true, card: true },
      { k: "no_work_reason", label: "Why no current work", kind: "select", options: NO_WORK_REASONS, section: "Coverage" },
      { k: "no_work_comment", label: "Why no current work (comments)", kind: "textarea", section: "Coverage", placeholder: "Context — what the client said, when to revisit" },
      { k: "transaction_type", label: "Transaction type", kind: "select", options: ["Primary Fundraise", "Secondary", "M&A Advisory", "Pre-IPO", "IPO / Capital Markets", "Debt Raise", "Strategic Partnership", "Other", "Not Yet Identified"], section: "Transaction", list: true },
      { k: "potential_raise_cr", label: "Potential raise / deal size (₹ Cr)", kind: "money", core: "value", section: "Transaction", list: true, card: true },
      { k: "priority", label: "Priority", kind: "select", options: ["High", "Medium", "Low"], core: "priority", section: "Transaction", list: true },
      { k: "last_interaction", label: "Last interaction date", kind: "date", section: "Next step" },
      ...followUp(),
      { k: "fee_pct", label: "Advisory fee (%)", kind: "pct", section: "Fees & closure" },
      { k: "agreement_status", label: "Agreement status", kind: "select", options: ["Not started", "Term sheet signed", "SHA / SSA in negotiation", "SHA / SSA signed"], section: "Fees & closure" },
      { k: "funds_received_cr", label: "Funds transferred (₹ Cr, confirmed)", kind: "money", section: "Fees & closure" },
      { k: "fee_status", label: "Advisory fee status", kind: "select", options: ["Not due", "Invoiced", "Partly received", "Received"], section: "Fees & closure" },
      { k: "latest_update", label: "Latest update / notes", kind: "textarea", core: "notes", section: "Notes" },
      { k: "meeting_notes_link", label: "Meeting notes link (OneDrive)", kind: "url", section: "Notes" },
    ],
    tiles: [
      { id: "total", label: "Total opportunities", filter: { notClosed: true }, agg: "count" },
      { id: "potential", label: "Potential fundraises", filter: { open: true, field: "work_status", in: ["Potential Opportunity", "Pitching"] }, agg: "count" },
      { id: "mandates", label: "Active mandates", filter: { open: true, stageFrom: "mandate" }, agg: "count" },
      { id: "pipeline", label: "Potential raise (₹ Cr)", filter: { open: true }, agg: "value" },
      { id: "mandate_value", label: "Active mandate size (₹ Cr)", filter: { open: true, stageFrom: "mandate" }, agg: "value" },
      { id: "fee", label: "Expected advisory fee (₹ Cr)", filter: { open: true }, agg: "fee" },
      { id: "won", label: "Fees received (won)", filter: { won: true }, agg: "count" },
      { id: "hold", label: "On hold", filter: { hold: true }, agg: "count" },
      { id: "overdue", label: "Overdue next actions", filter: { notClosed: true, due: "overdue" }, agg: "count" },
      { id: "next7", label: "Follow-ups due in 7 days", filter: { notClosed: true, due: "next7" }, agg: "count" },
    ],
    views: [
      { id: "coverage", label: "Company coverage", filter: { open: true } },
      { id: "potential", label: "Potential fundraises", filter: { open: true, field: "work_status", in: ["Potential Opportunity", "Pitching"] } },
      { id: "mandates", label: "Active mandates", filter: { open: true, stageFrom: "mandate" } },
      { id: "nurture", label: "No immediate raise", filter: { open: true, field: "coverage_status", in: ["Nurture", "Dormant"] } },
      { id: "hold", label: "On hold", filter: { hold: true } },
      { id: "closed", label: "Closed / lost", filter: { closed: true } },
    ],
  },

  // ── B02 Debt Syndication (Non-Real Estate) — borrower → mandate → lenders → HoT → disbursement (BRD p.9-10, 23, 41) ──
  {
    id: "ib_debt", vertical: "ib", verticalName: "Investment Banking", label: "Debt Syndication", short: "Debt", prefix: "DS",
    sub: "Borrowers, mandates, lenders and disbursements (non-real estate)", valueLabel: "Mandate amount", countsOn: "first_disbursement",
    sections: ["Company", "Contact", "Requirement", "Mandate", "Borrower data", "Lenders", "Next step", "Disbursement & fees", "Notes"],
    stages: [
      { id: "identified", label: "Lead identified", color: "bg-slate-500" },
      { id: "contacted", label: "Cold call / outreach", color: "bg-blue-500" },
      { id: "borrower_meeting", label: "Met the borrower", color: "bg-sky-500" },
      { id: "mandate", label: "Mandate signed", color: "bg-indigo-500" },
      { id: "data", label: "Borrower data collected", color: "bg-violet-500" },
      { id: "outreach", label: "Lender outreach", color: "bg-purple-500" },
      { id: "bl_meeting", label: "Borrower–lender meeting", color: "bg-fuchsia-500" },
      { id: "hot", label: "Heads of Terms", color: "bg-amber-500" },
      { id: "dd", label: "Due diligence", color: "bg-orange-500" },
      { id: "term_sheet", label: "Final term sheet signed", color: "bg-teal-500" },
      { id: "disbursed", label: "Disbursed", color: "bg-emerald-600", won: true },
      { id: "hold", label: "On hold", color: "bg-yellow-500", hold: true, reasons: HOLD_REASONS },
      { id: "lost", label: "Dropped / lost", color: "bg-red-500", lost: true, reasons: [...LOST_REASONS, "Lender appetite not found", "Credit profile not acceptable"] },
    ],
    fields: [
      ...company(),
      { k: "credit_rating", label: "Credit rating", kind: "text", section: "Company", placeholder: "e.g. CARE BBB+ (Stable)" },
      ...contact(),
      { k: "origination", label: "Lead source", kind: "select", options: ["Internal research", "Credit-rating report", "Company disclosure", "Promoter introduction", "Internal referral", "External referral", "Existing relationship", "Other"], core: "source", section: "Requirement" },
      { k: "referred_by", label: "Referred by", kind: "text", section: "Requirement" },
      { k: "facility_type", label: "Facility type", kind: "select", options: ["Term loan", "Working capital", "NCD / bonds", "Structured debt", "Acquisition finance", "Refinance", "Other"], section: "Requirement", list: true },
      { k: "funding_requirement", label: "Funding requirement", kind: "textarea", section: "Requirement", placeholder: "Working-capital gap, capex, refinance…" },
      { k: "transaction_amount_cr", label: "Indicative transaction amount (₹ Cr)", kind: "money", section: "Requirement" },
      { k: "mandate_amount_cr", label: "Mandate amount (₹ Cr)", kind: "money", core: "value", section: "Mandate", list: true, card: true },
      { k: "mandate_status", label: "Mandate status", kind: "select", options: ["Not signed", "Engagement letter sent", "Signed"], section: "Mandate", list: true, card: true },
      { k: "expected_mandate_date", label: "Expected mandate signing date", kind: "date", section: "Mandate" },
      { k: "mandate_signed_date", label: "Mandate signed on", kind: "date", section: "Mandate" },
      { k: "mandate_ref", label: "Mandate reference no.", kind: "text", section: "Mandate", help: "Unique — used for reference and audit." },
      { k: "exclusivity_until", label: "Exclusivity until", kind: "date", section: "Mandate" },
      { k: "priority", label: "Priority", kind: "select", options: ["High", "Medium", "Low"], core: "priority", section: "Mandate", list: true },
      { k: "data_fin3y", label: "3 years' financial statements", kind: "yesno", section: "Borrower data" },
      { k: "data_borrowing", label: "Borrowing sheet", kind: "yesno", section: "Borrower data" },
      { k: "data_profiles", label: "Company & promoter profiles", kind: "yesno", section: "Borrower data" },
      { k: "data_teaser", label: "Teaser prepared (name withheld)", kind: "yesno", section: "Borrower data" },
      { k: "data_more", label: "Additional data requested by lenders", kind: "textarea", section: "Borrower data" },
      ...lenderBlock(),
      { k: "hot_terms", label: "Heads of Terms — pricing / tenure", kind: "text", section: "Lenders", placeholder: "e.g. 11.5% p.a., 36 months" },
      ...followUp(),
      ...disbursal(),
      { k: "latest_update", label: "Latest update / notes", kind: "textarea", core: "notes", section: "Notes" },
    ],
    tiles: [
      { id: "total", label: "Total opportunities", filter: { notClosed: true }, agg: "count" },
      { id: "mandates", label: "Signed mandates", filter: { open: true, stageFrom: "mandate" }, agg: "count" },
      { id: "pipeline", label: "Mandate amount (₹ Cr)", filter: { open: true }, agg: "value" },
      { id: "mandate_value", label: "Signed mandate amount (₹ Cr)", filter: { open: true, stageFrom: "mandate" }, agg: "value" },
      { id: "disbursed", label: "Disbursed deals", filter: { field: "has_disbursement" }, agg: "count" },
      { id: "disbursed_amt", label: "Disbursed amount (₹ Cr)", filter: { field: "has_disbursement" }, agg: "disbursed_cr" },
      { id: "success_fee", label: "Success fee (₹ Cr)", filter: { field: "has_disbursement" }, agg: "success_fee_cr" },
      { id: "hold", label: "On hold", filter: { hold: true }, agg: "count" },
      { id: "overdue", label: "Overdue next actions", filter: { notClosed: true, due: "overdue" }, agg: "count" },
      { id: "next7", label: "Follow-ups due in 7 days", filter: { notClosed: true, due: "next7" }, agg: "count" },
    ],
    views: [
      { id: "early", label: "Early stage", filter: { open: true, stageBefore: "mandate" } },
      { id: "mandates", label: "Signed mandates", filter: { open: true, stageFrom: "mandate" } },
      { id: "all", label: "All open", filter: { open: true } },
      { id: "disbursed", label: "Disbursed", filter: { field: "has_disbursement" } },
      { id: "hold", label: "On hold", filter: { hold: true } },
      { id: "closed", label: "Dropped / lost", filter: { lostOnly: true } },
    ],
  },

  // ── B03 Real Estate Debt (BRD p.10, 23, 41-42) — stages exactly as the business uses them ──
  {
    id: "ib_re", vertical: "ib", verticalName: "Investment Banking", label: "Real Estate Debt", short: "Real estate", prefix: "RE", stageLabel: "Stage of discussion",
    sub: "Real estate funding — land, construction, inventory, LRD, structuring", valueLabel: "Deal size", countsOn: "first_disbursement",
    sections: ["Client", "Contact", "Deal", "Lenders", "Next step", "Disbursement & fees", "Notes"],
    stages: [
      { id: "lead", label: "Lead / meeting", color: "bg-slate-500" },
      { id: "mandate", label: "Mandate signed", color: "bg-indigo-500" },
      { id: "data_received", label: "Data received", color: "bg-blue-500" },
      { id: "teaser", label: "Teaser / one-pager shared with investors", color: "bg-violet-500" },
      { id: "investor_meeting", label: "Investor meeting done", color: "bg-fuchsia-500" },
      { id: "term_sheet", label: "Term sheet issued", color: "bg-amber-500" },
      { id: "dd_done", label: "Due diligence completed", color: "bg-orange-500" },
      { id: "disbursement", label: "Disbursement", color: "bg-emerald-600", won: true },
      { id: "hold", label: "On hold", color: "bg-yellow-500", hold: true, reasons: HOLD_REASONS },
      { id: "lost", label: "Dropped / lost", color: "bg-red-500", lost: true, reasons: [...LOST_REASONS, "Lender appetite not found", "Project / title issue"] },
    ],
    fields: [
      { k: "company", label: "Client / borrower", kind: "company", section: "Client", required: true, list: true, card: true },
      { k: "city", label: "City", kind: "text", section: "Client", list: true },
      { k: "project", label: "Project", kind: "text", section: "Client", placeholder: "Project name and location" },
      ...contact(),
      { k: "deal_size_cr", label: "Deal size (₹ Cr)", kind: "money", core: "value", section: "Deal", list: true, card: true },
      { k: "type_of_deal", label: "Type of deal", kind: "select", options: ["Land Stage", "Construction Finance", "Inventory Funding", "LRD (Lease Rental Discounting)", "Structuring"], section: "Deal", list: true, card: true },
      { k: "expected_fee_pct", label: "Expected fees (%)", kind: "pct", section: "Deal", list: true },
      { k: "mandate_signed", label: "Mandate signed", kind: "yesno", section: "Deal", list: true },
      { k: "mandate_ref", label: "Mandate reference no.", kind: "text", section: "Deal" },
      { k: "origination", label: "Lead source", kind: "select", options: ["Developer outreach", "Internal referral", "External referral", "Existing relationship", "Other"], core: "source", section: "Deal" },
      { k: "priority", label: "Priority", kind: "select", options: ["High", "Medium", "Low"], core: "priority", section: "Deal" },
      ...lenderBlock(),
      ...followUp(),
      ...disbursal(),
      { k: "latest_update", label: "Latest update / notes", kind: "textarea", core: "notes", section: "Notes" },
    ],
    tiles: [
      { id: "total", label: "Total opportunities", filter: { notClosed: true }, agg: "count" },
      { id: "mandates", label: "Mandates signed", filter: { open: true, stageFrom: "mandate" }, agg: "count" },
      { id: "pipeline", label: "Deal size (₹ Cr)", filter: { open: true }, agg: "value" },
      { id: "mandate_value", label: "Signed mandate size (₹ Cr)", filter: { open: true, stageFrom: "mandate" }, agg: "value" },
      { id: "disbursed", label: "Disbursed deals", filter: { field: "has_disbursement" }, agg: "count" },
      { id: "disbursed_amt", label: "Disbursed amount (₹ Cr)", filter: { field: "has_disbursement" }, agg: "disbursed_cr" },
      { id: "success_fee", label: "Success fee (₹ Cr)", filter: { field: "has_disbursement" }, agg: "success_fee_cr" },
      { id: "hold", label: "On hold", filter: { hold: true }, agg: "count" },
      { id: "overdue", label: "Overdue next actions", filter: { notClosed: true, due: "overdue" }, agg: "count" },
      { id: "next7", label: "Follow-ups due in 7 days", filter: { notClosed: true, due: "next7" }, agg: "count" },
    ],
    views: [
      { id: "pipeline", label: "Pipeline", filter: { open: true } },
      { id: "mandates", label: "Mandate signed", filter: { open: true, stageFrom: "mandate" } },
      { id: "disbursed", label: "Disbursed", filter: { field: "has_disbursement" } },
      { id: "hold", label: "On hold", filter: { hold: true } },
      { id: "closed", label: "Dropped / lost", filter: { lostOnly: true } },
    ],
  },

  // ── B04 ECM & Merchant Banking (BRD p.11, 23, 42-43). Stage ids are the existing IB ones, so earlier IB opportunities carry on. ──
  {
    id: "ib_ecm", vertical: "ib", verticalName: "Investment Banking", label: "ECM & Merchant Banking", short: "ECM", prefix: "ECM",
    sub: "IPO, QIP, rights, pre-IPO, roadshows, valuation, M&A", valueLabel: "Proposed deal size", convertTo: "mandate",
    sections: ["Company", "Contact", "Transaction", "Mandate", "Dates", "Next step", "Notes"],
    stages: [
      { id: "identified", label: "Lead received", color: "bg-slate-500" },
      { id: "meeting", label: "Initial discussion", color: "bg-blue-500" },
      { id: "pitch", label: "Proposal submitted", color: "bg-violet-500" },
      { id: "negotiation", label: "Valuation / structuring", color: "bg-amber-500" },
      { id: "mandate", label: "Mandate signed", color: "bg-indigo-500" },
      { id: "execution", label: "Execution", color: "bg-teal-500" },
      { id: "closed", label: "Closed — completed", color: "bg-emerald-600", won: true },
      { id: "hold", label: "On hold", color: "bg-yellow-500", hold: true, reasons: HOLD_REASONS },
      { id: "dropped", label: "Dropped", color: "bg-gray-500", lost: true, reasons: LOST_REASONS },
      { id: "lost", label: "Lost", color: "bg-red-500", lost: true, reasons: LOST_REASONS },
    ],
    fields: [
      ...company().filter(f => f.k !== "sub_sector"),
      ...contact(),
      { k: "project_name", label: "Project name", kind: "text", core: "name", section: "Transaction", placeholder: "Name of the client / opportunity (defaults to Company — Transaction type)" },
      { k: "origination", label: "Origination / reference", kind: "select", options: ["Internal Reference", "External Reference", "Direct Approach", "Chairman Referral", "Inbound enquiry"], core: "source", section: "Transaction" },
      { k: "referred_by", label: "Referred by", kind: "text", section: "Transaction" },
      { k: "transaction_type", label: "Transaction type", kind: "select", options: ["Equity Fundraise", "Debt Fundraise", "Roadshow", "IPO", "QIP", "Rights Issue", "Pre-IPO", "M&A", "Valuation", "Buyback", "Real Estate Fundraise", "Other"], section: "Transaction", list: true, card: true },
      { k: "specific_requirement", label: "Specific transaction requirement", kind: "text", section: "Transaction", placeholder: "Pre-IPO fundraise, investor roadshow, structured debt…" },
      { k: "deal_size_cr", label: "Proposed deal size (₹ Cr)", kind: "money", core: "value", section: "Transaction", list: true, card: true },
      { k: "valuation_cr", label: "Indicative company valuation (₹ Cr)", kind: "money", section: "Transaction" },
      { k: "fee_pct", label: "Expected fee (%)", kind: "pct", section: "Transaction" },
      { k: "est_fee_cr", label: "Estimated fee (₹ Cr)", kind: "money", section: "Transaction", computed: true, help: "Deal size × fee %", list: true },
      { k: "other_advisors", label: "Other advisors / competitors", kind: "text", section: "Transaction" },
      { k: "advisor_share_pct", label: "Advisor / broker share (%)", kind: "pct", section: "Transaction", help: "Reduces the fee Ashika retains." },
      { k: "retained_fee_cr", label: "Fee retained by Ashika (₹ Cr)", kind: "money", section: "Transaction", computed: true },
      { k: "probability", label: "Closure probability (%)", kind: "pct", core: "probability", section: "Transaction" },
      { k: "mandate_status", label: "Mandate status", kind: "select", options: ["Not Initiated", "Proposal Sent", "Under Negotiation", "Signed", "On Hold", "Lost"], section: "Mandate", list: true },
      { k: "expected_mandate_date", label: "Expected mandate closure date", kind: "date", core: "close_date", section: "Mandate" },
      { k: "present_status", label: "Present status", kind: "select", options: ["Under Process", "Under Discussion", "Awaiting Management Decision", "Awaiting Client", "Completed"], section: "Mandate" },
      { k: "pipeline_category", label: "Pipeline category", kind: "select", options: ["Live", "Upcoming", "Other Transaction"], section: "Mandate", list: true, card: true },
      { k: "no_work_reason", label: "Why no current work", kind: "select", options: NO_WORK_REASONS, section: "Mandate" },
      { k: "no_work_comment", label: "Why no current work (comments)", kind: "textarea", section: "Mandate", placeholder: "Context — what the client said, when to revisit" },
      { k: "priority", label: "Priority", kind: "select", options: ["High", "Medium", "Low"], core: "priority", section: "Mandate", list: true, help: "1 = High, 2 = Medium, 3 = Low" },
      { k: "lead_received", label: "Lead received date", kind: "date", section: "Dates" },
      { k: "first_interaction", label: "First interaction date", kind: "date", section: "Dates" },
      { k: "last_meeting", label: "Last meeting date", kind: "date", section: "Dates" },
      ...followUp().flatMap(f => f.k !== "pending_item" ? [f] : [
        { k: "pending_item", label: "Pending item", kind: "select", options: ECM_PENDING_ITEMS, section: f.section },
        { k: "pending_note", label: "Other pending item — please specify", kind: "text", section: f.section, placeholder: "What is pending", showIf: { k: "pending_item", in: ["Other"] }, requiredIf: true },
      ]),
      { k: "latest_update", label: "Remarks", kind: "textarea", core: "notes", section: "Notes" },
    ],
    tiles: [
      { id: "total", label: "Total opportunities", filter: { notClosed: true }, agg: "count", hint: "Not closed, dropped or lost" },
      { id: "live", label: "Live mandates", filter: { open: true, field: "pipeline_category", in: ["Live"], stageFrom: "mandate" }, agg: "count" },
      { id: "upcoming", label: "Upcoming mandates", filter: { open: true, field: "pipeline_category", in: ["Upcoming"] }, agg: "count" },
      { id: "proposals", label: "Proposals submitted", filter: { open: true, stageIn: ["pitch"] }, agg: "count" },
      { id: "pipeline", label: "Pipeline deal size (₹ Cr)", filter: { open: true }, agg: "value" },
      { id: "live_value", label: "Live mandate deal size (₹ Cr)", filter: { open: true, field: "pipeline_category", in: ["Live"], stageFrom: "mandate" }, agg: "value" },
      { id: "won", label: "Mandates won", filter: { stageIn: ["mandate", "execution", "closed"] }, agg: "count" },
      { id: "hold", label: "On-hold opportunities", filter: { hold: true }, agg: "count" },
      { id: "overdue", label: "Overdue next actions", filter: { notClosed: true, due: "overdue" }, agg: "count" },
      { id: "next7", label: "Follow-ups due in 7 days", filter: { notClosed: true, due: "next7" }, agg: "count" },
    ],
    views: [
      { id: "all", label: "All open", filter: { open: true } },
      { id: "live", label: "Live", filter: { open: true, field: "pipeline_category", in: ["Live"] } },
      { id: "upcoming", label: "Upcoming", filter: { open: true, field: "pipeline_category", in: ["Upcoming"] } },
      { id: "proposals", label: "Proposals submitted", filter: { open: true, stageIn: ["pitch", "negotiation"] } },
      { id: "mandates", label: "Mandates", filter: { open: true, stageFrom: "mandate" } },
      { id: "hold", label: "On hold", filter: { hold: true } },
      { id: "closed", label: "Closed / dropped / lost", filter: { closed: true } },
    ],
  },
];

// ── Title Case for everything users see as a name: desks, stages, views, sections, field labels, dropdown values, reasons ──
// (help texts, placeholders and descriptions stay as sentences). Acronyms and words already capitalised inside (ECM, IPO, BESS, M&A, FY) are kept.
const MINOR = new Set(["a", "an", "and", "as", "at", "by", "for", "from", "in", "into", "of", "on", "or", "per", "the", "to", "vs", "via", "with"]);
export function titleCase(s: string): string {
  let first = true;
  return s.split(/(\s+)/).map(tok => {
    if (/^\s+$/.test(tok)) return tok;
    const out = tok.split("-").map((part, i) => {
      const m = part.match(/^([^A-Za-z]*)([A-Za-z].*)?$/); if (!m || !m[2]) return part;
      const [, pre, word] = m;
      if (/[A-Z]/.test(word.slice(1)) || /^[A-Z]{2,}/.test(word)) return part;            // ECM, BESS, FY26, M&A, e-mail stays as typed if mixed
      const lower = word.toLowerCase();
      if (!first && i === 0 && !pre && MINOR.has(lower)) return lower;
      return pre + word.charAt(0).toUpperCase() + word.slice(1);
    }).join("-");
    first = /[\/—(:]$/.test(tok) || tok === "/" || tok === "—";
    return out;
  }).join("");
}
const tc = (x?: string) => (x ? titleCase(x) : x);
export const BUSINESS_LINES: BusinessLine[] = RAW_LINES.map(l => ({
  ...l, label: titleCase(l.label), short: titleCase(l.short), valueLabel: titleCase(l.valueLabel), sections: l.sections.map(titleCase),
  stages: l.stages.map(st => ({ ...st, label: titleCase(st.label), reasons: st.reasons?.map(titleCase) })),
  views: l.views.map(v => ({ ...v, label: titleCase(v.label), filter: v.filter.in ? { ...v.filter, in: v.filter.in.map(titleCase) } : v.filter })),
  fields: l.fields.map(f => ({ ...f, label: titleCase(f.label), section: titleCase(f.section), options: f.options?.map(titleCase) })),
  tiles: l.tiles?.map(x => ({ ...x, label: titleCase(x.label), filter: x.filter.in ? { ...x.filter, in: x.filter.in.map(titleCase) } : x.filter })),
  stageLabel: l.stageLabel ? titleCase(l.stageLabel) : undefined,
}));
export const LENDER_STATUSES = ["To Approach", "Approached", "Interested", "Meeting Held", "Heads of Terms", "Due Diligence", "Sanctioned", "Declined"];
void tc;

export const lineById = (id?: string | null) => BUSINESS_LINES.find(l => l.id === id);
export const linesOfVertical = (v: string) => BUSINESS_LINES.filter(l => l.vertical === v);
