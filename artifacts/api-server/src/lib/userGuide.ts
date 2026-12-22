import { query } from "./db";
import { userDesks, visibleNames, isReadOnlyRole, OWN_RECORDS_ROLE, CALL_AUDIT_ROLE } from "./visibility";
import { BUSINESS_LINES, type BusinessLine } from "./businessLines";
import { rolePages } from "./rolePages";

// In-app User Guide — the one source for the Help page, the PDF and NIYTRI Intelligence's "how do I…" answers.
// Every user gets only the topics for what they can use: their verticals, their IB desks, write vs view-only, call audits.
// The Administration module is deliberately NOT in the guide (and NI will not explain it to anyone).

export type GuideTopic = { id: string; section: string; title: string; text: string; keywords?: string };
export type GuideScope = { verticals: string[]; desks: { id: string; label: string }[]; readOnly: boolean; ownOnly: boolean; audit: boolean; role: string; name: string; pages?: Record<string, boolean> | null };
type Need = { vertical?: string; anyVertical?: string[]; desk?: string; write?: boolean; audit?: boolean; ib?: boolean };
type Static = GuideTopic & { need?: Need };

const MANAGER = /(super admin|admin|head|manager|director|ceo)/i;

/** What this signed-in user can use (same rules as the screens and the data sandbox). */
export async function guideScope(user: any): Promise<GuideScope> {
  const verticals = await visibleNames("leads");
  let mine: string[] | null = null;
  if (user?.id) {
    const u = (await query("SELECT business_lines FROM users WHERE id=$1", [user.id]).catch(() => ({ rows: [] as any[] }))).rows[0];
    mine = Array.isArray(u?.business_lines) && u.business_lines.length ? u.business_lines : null;
  }
  const roleDesks = userDesks();
  const desks = BUSINESS_LINES.filter(l => verticals.includes(l.verticalName) && (!roleDesks || roleDesks.includes(l.id)) && (roleDesks || !mine || MANAGER.test(String(user?.role || "")) || mine.includes(l.id)))
    .map(l => ({ id: l.id, label: l.label }));
  const role = String(user?.role || "");
  return { verticals, desks, readOnly: isReadOnlyRole(role), ownOnly: OWN_RECORDS_ROLE.test(role.trim()), audit: CALL_AUDIT_ROLE.test(role), role, name: String(user?.name || ""), pages: await rolePages(role) };
}

const S = { start: "Getting Started", ws: "My Workspace", capture: "Capture on the Go", clients: "Clients", opp: "Opportunities & Deals", ib: "Investment Banking", sr: "Service Requests", amc: "AMC — Call Audits", ni: "NIYTRI Intelligence", more: "Calendar, Dashboards & More" };

const STATIC: Static[] = [
  // ── Getting started ──
  { id: "signin", section: S.start, title: "Sign In and Sign Out", keywords: "login password otp microsoft 365 logout",
    text: `- Open the CRM link in any browser — phone, tablet or computer. Nothing to install.
- Sign in with **Microsoft 365** (your work account) or with your **e-mail and password**; app sign-in sends a one-time code (OTP) to your e-mail.
- To sign out, open your profile (your initials, top right) and choose **Sign out**. On a shared device, always sign out.
- Forgot your password or locked out? Contact your administrator — NIYTRI Intelligence cannot reset access.` },
  { id: "navigate", section: S.start, title: "Find Your Way Around", keywords: "menu navigation sidebar bottom tabs phone more",
    text: `- **On a computer:** the left menu has Main (Overall Dashboard, My Workspace, Client Registry, Service Requests, NIYTRI Intelligence, My Calendar, User Guide) and one group per business vertical you work in.
- **On a phone:** the bottom bar has **Home**, **Pipeline**, the centre **+** (quick actions), **NI** and **More** (the full menu).
- You only see the verticals, desks and pages your role allows.
- The back button on your phone or browser goes to the previous page.` },
  { id: "search", section: S.start, title: "Search Anything", keywords: "global search find client company person ctrl k",
    text: `- Use the search box at the top (on a computer press **Ctrl+K**).
- Type part of a name, code, mobile or e-mail — clients, companies, people, opportunities and deals appear as you type.
- Pick a result to open it.` },
  { id: "units", section: S.start, title: "Amounts: ₹, Lakh, Million, Crore", keywords: "currency unit crore lakh million format",
    text: `- The **₹ · L · M · Cr** switch at the top changes how every amount, chart and NI answer is shown.
- It only changes the display — stored values don't change.` },
  { id: "alerts", section: S.start, title: "Notifications and Reminders", keywords: "bell notification reminder alert",
    text: `- The bell (top right) shows reminders, tasks due, service requests assigned to you and meeting summaries.
- Tap a notification to open the record. Unread ones show a red count.` },

  // ── Workspace ──
  { id: "workspace", section: S.ws, title: "My Workspace — Your Day in One Place", keywords: "workspace to do todo tasks follow ups today overdue",
    text: `- Open **My Workspace** from the menu (Home on a phone).
- **To-do** lists what needs you now: overdue and due-today tasks, follow-ups (next actions) on your opportunities, and today's meetings.
- **Opportunities** shows your open opportunities with their next action — sort by "longest without update" to find ones going quiet.
- **Updates** shows what changed on your records in a period.
- Filters at the top narrow by vertical, priority and timing.` },
  { id: "tasks", section: S.ws, title: "Create, Complete and Reschedule Tasks", need: { write: true }, keywords: "task add complete done reschedule reopen reminder",
    text: `1. On a client, company, opportunity or desk record choose **Add Task** (or create one from a Quick Log action item).
2. Enter what needs doing, the due date, priority and — optionally — a reminder time.
3. To finish it, tap the circle next to the task (**Mark done**) and add a short comment on what was done. The task history keeps who did what and when.
4. To move it, choose **Reschedule** and pick a new date; the original date stays in the history.
5. Completed by mistake? **Reopen** it with a reason.` },
  { id: "ws-meetings", section: S.ws, title: "Close a Meeting with Its Outcome", need: { write: true }, keywords: "meeting held cancelled no show outcome close reopen undo",
    text: `1. Tap a meeting in My Workspace to open it.
2. Tap the circle next to it (**Close meeting**) and choose how it went — **Held**, **Cancelled** or **Client did not join** — and add a note (what was discussed, or why it didn't happen).
3. Need to change it? **Reopen** with a reason, or **Reschedule** to a new time. Every change is kept in the meeting's trail.` },

  // ── Capture ──
  { id: "speak", section: S.capture, title: "🎤 Speak to Fill — Talk Instead of Typing", need: { write: true }, keywords: "voice speak dictate mic microphone fill form whisper talk",
    text: `- One button: **Speak** at the top (computer, or **Ctrl+Space**), **+ → Speak to Fill** on a phone, or the round 🎤 that floats on any open form.
- **A form is open** (new / edit IB record, lead, deal, client): say the details in your own words — English or Hinglish — e.g. "IPO for Peregrine Defence, around 80 crore, high priority, send the fee proposal by Friday, Riya will handle it". Tap stop.
- **A record is open:** say the change — "make it 90 crore, move to term sheet, next action call the CFO on Monday" — and Edit opens with the changes filled in.
- **Nothing open:** say what to create ("new retail lead…", "add a client…", "new ECM lead…") — the right form opens and fills. The review says what it opened and why: **Lead / opportunity** (not yet won), **Deal** (won or being executed), **IB desk record** or **Client**, with the vertical. Not right? Tap another form — the same words fill it.
- **While you talk**, **Still to fill** shows the form's empty fields and lights up the ones your words mention.
- After every round you see **Captured so far** — every field filled by voice on this form, with the latest ones marked New / Updated and the words they came from — and anything it heard but couldn't place. Filled fields are marked ✨ on the form.
- **Still to fill** lists the fields that are still empty (required ones first, marked *). Tap one and say just the value ("Mumbai", "Pharma") — it goes into that field. **Speak All Needed Fields** asks for every required one in turn; on the form, the banner's **Speak to add** button does the same.
- **Speak More** for anything else or a correction ("not Friday, Monday"). Then check the form and press **Save** — nothing is saved by voice alone.
- Prefer typing? Tap the keyboard icon. If the microphone is blocked, allow it for the site (lock icon in the address bar).
- Only options you can use are filled (e.g. verticals outside your access are listed as not filled). History shows "Filled by voice".` },
  { id: "quicklog", section: S.capture, title: "Quick Log — Speak or Type a Call / Meeting Note", need: { write: true }, keywords: "quick log voice dictate call note meeting note mic",
    text: `1. Tap the centre **+** → **Quick Log** (or the Quick Log button on a dashboard).
2. Speak or type what happened in your own words — e.g. "Met CFO of Acme, they need ₹50 Cr term loan, send teaser by Friday".
3. The CRM drafts the title, company, opportunity, summary, key points, next follow-up and action items.
4. Check and correct the draft, then **Save**. Action items become tasks; the follow-up date updates the opportunity.
- Nothing is saved until you press Save.` },
  { id: "record", section: S.capture, title: "Record an In-Person Meeting", need: { write: true }, keywords: "record meeting audio transcript consent speakers",
    text: `1. Tap **+** → **Record Meeting**, pick the company and (optionally) the opportunity, and give it a title.
2. Confirm everyone has agreed to be recorded, then start.
3. Stop when done — the recording uploads (even after a weak connection) and is transcribed with each speaker named.
4. Open the meeting to read the summary, decisions and action items.` },
  { id: "scan", section: S.capture, title: "Scan a Business Card or QR Code", need: { write: true }, keywords: "scan card business card qr linkedin contact ocr",
    text: `1. Tap **+** → **Scan Card / QR** and take a photo of the card (front, and back if needed) — or scan a QR code, or paste a LinkedIn link, website or e-mail signature.
2. The CRM drafts the company and contact person. Existing companies and people are matched so they're updated, not duplicated.
3. Review the draft, fix anything, then approve. Nothing is saved until you approve.` },

  // ── Clients ──
  { id: "clients", section: S.clients, title: "Find a Client and See Everything About Them", keywords: "client registry client 360 kyc profile",
    text: `- Open **Client Registry** (or **Clients** inside a vertical). Search by name, code, PAN, mobile or e-mail.
- Open a client to see **Client 360**: profile and KYC, contacts, opportunities, deals, service requests, documents and activity.
- Personal data (PAN, mobile, account numbers) may be masked. Use **Request access** if you need to see it — an approver decides.` },
  { id: "client-new", section: S.clients, title: "Add a New Client", need: { write: true }, keywords: "new client create client add client duplicate",
    text: `1. In Client Registry choose **New Client**.
2. Pick Individual or Non-Individual, enter the name and category, contact details and the verticals the client belongs to.
3. Save. If a client with the same name, PAN, mobile or e-mail exists, the CRM shows it — open the existing one instead of creating a duplicate.
- **Faster:** tap 🎤 **Speak to Fill** and just say it — the form fills for you to check and save (see Capture on the Go › Speak to Fill).` },

  // ── Opportunities & deals (non-IB verticals) ──
  { id: "opp-new", section: S.opp, title: "Create an Opportunity", need: { write: true, anyVertical: ["Retail Broking", "Corporate Broking", "AIF", "Institutional Equities", "AMC"] }, keywords: "new opportunity new lead create lead pipeline",
    text: `1. Open your vertical → **Opportunities** (Pipeline on a phone) and tap **New Lead** (+).
2. Enter the opportunity name, client, value, source and product, the stage, priority and the **next action with its date**.
3. Save. It appears on the board in its stage.
- Investment Banking works differently — see the Investment Banking section.
- **Faster:** tap 🎤 **Speak to Fill** and just say it — the form fills for you to check and save (see Capture on the Go › Speak to Fill).` },
  { id: "opp-move", section: S.opp, title: "Move an Opportunity Through Its Stages", need: { write: true, anyVertical: ["Retail Broking", "Corporate Broking", "AIF", "Institutional Equities", "AMC"] }, keywords: "stage move won lost next action update",
    text: `- Open the opportunity and change its **Stage** (or drag the card on the board on a computer).
- Keep the **next action and date** current — it drives your My Workspace follow-ups.
- Marking it **Lost** asks for a reason and a comment.
- Each stage change is kept in the opportunity's history.` },
  { id: "deal-convert", section: S.opp, title: "Convert an Opportunity into a Deal", need: { write: true, anyVertical: ["Retail Broking", "Corporate Broking", "AIF", "Institutional Equities", "AMC"] }, keywords: "convert deal won create deal",
    text: `1. Open a won (or ready) opportunity and choose **Convert**.
2. Confirm — a deal is created with the company, type, RM, value, expected close and fee. The opportunity stays and links to the deal.
- You can also create a deal directly: **Deals** → **New Deal**, then fill in name, client, type, value and stage.
- **Faster:** tap 🎤 **Speak to Fill** and just say it — the form fills for you to check and save (see Capture on the Go › Speak to Fill).` },

  // ── Investment Banking (general) ──
  { id: "ib-desks", section: S.ib, title: "How Investment Banking Is Organised: the Desks", need: { ib: true }, keywords: "ib desks equity debt real estate ecm business line",
    text: `- Investment Banking work is split into **desks** — each with its own fields, stages and views: Equity Fundraising, Debt Syndication, Real Estate Debt and ECM & Merchant Banking (you see the ones assigned to you).
- Open **Investment Banking → Opportunities** (Pipeline on a phone). The desk cards at the top switch desk and show open / on-hold counts.
- Under the desk: **views** (e.g. All Open, Signed Mandates, On Hold), search, filters, **stage chips** and totals for the view.
- The **desk dashboard** at the top shows ten tiles for the desk (e.g. for ECM: total opportunities, live and upcoming mandates, proposals submitted, pipeline and live-mandate deal size, mandates won, on hold, overdue next actions, follow-ups due in 7 days). Tap a tile to list exactly those records; tap ✕ on the blue chip to go back.
- **New** creates a record on the current desk; the download button exports the current view to CSV.` },
  { id: "ib-new", section: S.ib, title: "Create an IB Record (Any Desk)", need: { ib: true, write: true }, keywords: "new ib record create lead opportunity mandate equity debt real estate ecm",
    text: `1. In Investment Banking → Opportunities pick the desk, then tap **New**.
2. **Company is required** — start typing to pick an existing company, or create a new one in place (duplicates are caught).
3. Fill in what you know; each desk only asks for what matters to it (see the desk topics).
4. Pick the stage, priority, owner and the **next action with its date**, then **Save**.
- Every change is recorded in the record's **History** (who, what, when).
- **Faster:** tap 🎤 **Speak to Fill** and just say it — the form fills for you to check and save (see Capture on the Go › Speak to Fill).` },
  { id: "ib-work", section: S.ib, title: "Work a Record: Stage, Log, Task, Edit", need: { ib: true, write: true }, keywords: "stage log task edit hold lost resume history",
    text: `- Open a record — it fills the screen on a phone. The bar at the bottom has **Stage**, **Log**, **Task** and **Edit**; tap the phone number to call.
- **Stage:** move forward or back. **On Hold** and **Lost / Dropped** ask for a reason (and a comment for lost). Resuming from hold is a normal stage move.
- **Log:** a quick note or call record on the timeline.
- **Task:** a follow-up with a due date — it appears in My Workspace.
- **Edit:** change any field; the History shows old → new values.
- **Faster:** tap 🎤 **Speak to Fill** and just say it — the form fills for you to check and save (see Capture on the Go › Speak to Fill).` },
  { id: "ib-companies", section: S.ib, title: "Companies & Promoters (Company 360)", need: { ib: true }, keywords: "company promoter company 360 people directors",
    text: `- **Investment Banking → Clients** lists IB companies. Search by company, CIN, group or person.
- Open a company to see its profile, financials, key people (promoters, CFO, board) and all its desk records, mandates, meetings and tasks.
- Add people from a business card scan or manually.` },
  { id: "ib-investors", section: S.ib, title: "Investors and Roadshows", need: { ib: true }, keywords: "investor roadshow meeting interest indicative",
    text: `- **Investment Banking → Investors** is the investor list (type, AUM, ticket size, sectors, deal types, relationship).
- On a mandate, add **roadshow meetings** with each investor: date, mode, status, interest, indicative amount, feedback and next step.` },
  { id: "ib-dashboard", section: S.ib, title: "Investment Banking Dashboard", need: { ib: true }, keywords: "ib dashboard my day pipeline fee win rate",
    text: `- **My Day** (top) has four tabs — **Overdue**, **Actions**, **Meetings**, **Priority** — each with its count; the first five are shown, then **Show all**.
- Switch **Team / Mine** to see the whole team or only your records.
- Below: open pipeline, transaction value, expected fee, mandates won / lost, win rate, the conversion funnel, pipeline by stage, sector and type, lost reasons and RM performance. Tap a tile or bar to open the records.` },

  // ── Service requests ──
  { id: "sr-new", section: S.sr, title: "Raise a Service Request", need: { write: true }, keywords: "service request sr raise new complaint query ticket",
    text: `1. Open **Service Requests** and choose **New Service Request**.
2. Pick the client, enter the subject, category and subcategory, channel and priority, and describe the request; attach documents if needed.
3. Check the summary and **Confirm New Service Request** — the SR gets a code (SR-…) and an SLA deadline from its category; it can be assigned to a team member.` },
  { id: "sr-work", section: S.sr, title: "Track, Reply, Escalate and Resolve an SR", keywords: "sr status sla escalated resolved closed conversation breach",
    text: `- The list shows status (Open, In Progress, Escalated, Resolved, Closed) and **SLA** (OK, warning, breached). Filter or export to CSV.
- Open an SR to see the conversation, documents and activity trail; add replies as you work.
- SRs not resolved in time escalate automatically to the next level; you can also **Escalate** one yourself, or **Reopen** a resolved one.
- Mark **Resolved** with resolution notes; it is **Closed** once confirmed.` },

  // ── AMC call audits ──
  { id: "ca-audit", section: S.amc, title: "Audit a Call Recording", need: { audit: true }, keywords: "call audit recording checklist sample cro compliance",
    text: `1. Open **AMC → Call Audits**. Sampled calls waiting for review are listed first (Pending).
2. Open a call, play the recording (or read the transcript) and go through the **checklist** — identity check, disclosures, no assured returns, suitability, confidentiality and more.
3. Record the result (Passed / Issues identified), outcome, severity and observations, then save.
4. If issues were found, an action **service request** is raised for the employee's owner; the audit shows **Action open** until that SR is resolved, then you **close** the audit with remarks.` },

  // ── NI ──
  { id: "ni-ask", section: S.ni, title: "Ask NIYTRI Intelligence (NI)", keywords: "ni ask question chart analysis how to",
    text: `- Open **NI** (phone) or **NIYTRI Intelligence** (menu) and ask in plain words — e.g. "my overdue follow-ups", "debt deals with lenders interested", "how do I convert an opportunity?".
- NI looks up live data you're allowed to see and answers with tables, charts and suggested follow-up questions.
- It also answers **how to use the CRM** from this guide, for the verticals and desks you work in.
- NI only reads data — it cannot change, delete or send anything.` },
  { id: "ni-feedback", section: S.ni, title: "Tell NI When an Answer Is Wrong", keywords: "feedback thumbs wrong answer correct learn",
    text: `- Tap 👍 or 👎 under any answer.
- On 👎, say what was wrong — NI re-answers straight away with your correction.
- The correction becomes a lesson NI uses for everyone once its checks pass; administrators see every lesson and can roll back any that is wrong.` },
  { id: "ni-limits", section: S.ni, title: "What NI Will Not Do", keywords: "limits access admin cannot",
    text: `- Show data or explain screens for verticals, desks or records outside your access.
- Explain or change administration settings (users, roles, permissions, configuration) — please contact your administrator for those.
- Change any data. Use the screens for that.` },

  // ── More ──
  { id: "calendar", section: S.more, title: "My Calendar and Teams Meetings", keywords: "calendar teams outlook meeting join",
    text: `- **My Calendar** shows your meetings for the week (from Microsoft 365 when connected).
- Join a Teams meeting from the calendar or from My Workspace. After a Teams meeting, its transcript and summary are attached automatically when available.` },
  { id: "dashboards", section: S.more, title: "Dashboards", keywords: "dashboard overall executive kpi",
    text: `- **Overall Dashboard** summarises every vertical you work in; each vertical also has its own dashboard.
- Tap a tile or chart to open the records behind it.` },
  { id: "readonly", section: S.more, title: "View-Only Roles", keywords: "read only view only compliance cannot edit",
    text: `- Compliance, risk and other view-only roles can open and export everything in their verticals but cannot create or change records — the save buttons are not available.` },
];

function deskTopic(l: BusinessLine, write: boolean): GuideTopic {
  const open = l.stages.filter(s => !s.won && !s.lost && !s.hold).map(s => s.label);
  const won = l.stages.find(s => s.won)?.label;
  const hold = l.stages.find(s => s.hold);
  const lost = l.stages.filter(s => s.lost);
  const sections = l.sections.filter(s => !["Next Step", "Notes"].includes(s));
  const lines = [
    `- **What it's for:** ${l.sub}.`,
    `- **Stages in order:** ${open.join(" → ")}${won ? ` → **${won}** (won)` : ""}.`,
    hold ? `- **${hold.label}** needs a reason: ${(hold.reasons || []).join(", ")}.` : "",
    lost.length ? `- **${lost.map(x => x.label).join(" / ")}** needs a reason (${(lost[0].reasons || []).slice(0, 6).join(", ")}…); add a comment to explain.` : "",
    `- **Sections on the form:** ${sections.join(", ")}. Main amount: **${l.valueLabel}** (₹ crore).`,
  ];
  if (l.id === "ib_ecm") lines.push("- **Fees:** Estimated fee = deal size × fee %; if other advisors share the mandate, enter their share % and the CRM works out the fee retained.");
  if (l.fields.some(f => f.kind === "lenders")) lines.push("- **Lenders:** add each lender approached and keep its status current (To Approach → Approached → Interested → Meeting Held → Heads of Terms → Due Diligence → Sanctioned, or Declined).");
  if (l.countsOn === "first_disbursement") lines.push(`- **Disbursements:** record each tranche (date, amount, lender). You can only mark it **${won}** after the first disbursement is recorded; success fee = disbursed × fee %.`);
  if (l.fields.some(f => f.k === "mandate_ref")) lines.push("- **Mandate reference** must be unique — the CRM warns if it is already used.");
  if (l.convertTo === "mandate" && write) lines.push("- **Mandate:** once the engagement is signed, tap **Mandate** on the record — a mandate (deal) is created with milestones, investors and roadshow, linked back to the record.");
  lines.push(`- **Views:** ${l.views.map(v => v.label).join(", ")}.`);
  return { id: `desk-${l.id}`, section: S.ib, title: `${l.label} Desk`, text: lines.filter(Boolean).join("\n"), keywords: `${l.short} ${l.label} ${l.id} desk stages fields` };
}

async function verticalStages(names: string[]): Promise<GuideTopic[]> {
  const VID: Record<string, string> = { "Retail Broking": "retail", "Corporate Broking": "corporate", "AIF": "aif", "Institutional Equities": "ie", "AMC": "amc" };
  const out: GuideTopic[] = [];
  for (const n of names) {
    const vid = VID[n]; if (!vid) continue;
    const rows = (await query("SELECT entity, label, is_won, is_lost FROM pipeline_stages WHERE vertical=$1 AND is_active ORDER BY entity, sort_order", [vid]).catch(() => ({ rows: [] as any[] }))).rows;
    const lead = rows.filter((r: any) => r.entity === "lead"), deal = rows.filter((r: any) => r.entity === "deal");
    if (!lead.length) continue;
    const fmt = (xs: any[]) => xs.map((r: any) => r.is_won ? `**${r.label}** (won)` : r.is_lost ? `${r.label} (lost)` : r.label).join(" → ");
    out.push({ id: `stages-${vid}`, section: S.opp, title: `${n}: Opportunity and Deal Stages`, keywords: `${n} stages pipeline deal`,
      text: `- **Opportunity stages:** ${fmt(lead)}.${deal.length ? `\n- **Deal stages:** ${fmt(deal)}.` : ""}\n- Open **${n} → Opportunities** to work the pipeline and **${n} → Deals** for deals.` });
  }
  return out;
}

/** The guide for this user — only what they can use. */
export async function guideFor(user: any): Promise<{ scope: GuideScope; topics: GuideTopic[] }> {
  const scope = await guideScope(user);
  const ok = (n?: Need) => {
    if (!n) return true;
    if (n.write && scope.readOnly) return false;
    if (n.audit && !(scope.audit && scope.verticals.includes("AMC"))) return false;
    if (n.ib && !scope.desks.length) return false;
    if (n.vertical && !scope.verticals.includes(n.vertical)) return false;
    if (n.anyVertical && !n.anyVertical.some(v => scope.verticals.includes(v))) return false;
    return true;
  };
  const off = (k: string) => scope.pages?.[k] === false;   // a page-limited role (e.g. IB User): no topics for pages it doesn't have
  const topics: GuideTopic[] = STATIC.filter(t => ok(t.need) && !(off("ServiceRequests") && t.section === S.sr) && !(off("ClientRegistry") && t.section === S.clients))
    .map(({ need: _n, ...t }) => {
      if (!scope.pages) return t;
      if (t.id === "navigate") {
        const main = ["Overall Dashboard", "My Workspace", "Client Registry", "Service Requests", "NIYTRI Intelligence", "My Calendar", "User Guide"]
          .filter(x => !(x === "Overall Dashboard" && off("OverallDashboard")) && !(x === "Client Registry" && off("ClientRegistry")) && !(x === "Service Requests" && off("ServiceRequests")) && !(x === "NIYTRI Intelligence" && off("AIAssistant")));
        return { ...t, text: t.text.replace(/Main \([^)]*\)/, `Main (${main.join(", ")})`) };
      }
      if (t.id === "dashboards" && off("OverallDashboard")) return { ...t, text: "- Your **Home** is your vertical's dashboard (e.g. Investment Banking → Dashboard: My Day, desk tiles).\n- Tap a tile or chart to open the records behind it." };
      return t;
    });
  if (!scope.readOnly) { const i = topics.findIndex(t => t.id === "readonly"); if (i >= 0) topics.splice(i, 1); }
  const stageTopics = await verticalStages(scope.verticals);
  const deskTopics = BUSINESS_LINES.filter(l => scope.desks.some(d => d.id === l.id)).map(l => deskTopic(l, !scope.readOnly));
  // stage topics follow the opportunity topics, desk topics follow the IB topics; then keep the sections in their fixed order
  const all = [...topics, ...stageTopics, ...deskTopics];
  const order = Object.values(S);
  all.forEach((t, i) => ((t as any)._i = i));
  all.sort((a, b) => order.indexOf(a.section) - order.indexOf(b.section) || (a as any)._i - (b as any)._i);
  topics.length = 0; all.forEach(t => { delete (t as any)._i; topics.push(t); });
  return { scope, topics };
}

/** Guide text for NIYTRI Intelligence's system prompt: the user's access, the rules, and the topics most relevant to the question. */
export async function guideForNI(user: any, question: string): Promise<string> {
  const { scope, topics } = await guideFor(user);
  const words = (t: string) => new Set(String(t || "").toLowerCase().match(/[a-z0-9]{3,}/g) || []);
  const q = words(question);
  const scored = topics.map(t => { const w = words(`${t.title} ${t.keywords || ""} ${t.section}`); let hit = 0; w.forEach(x => { if (q.has(x)) hit++; }); return { t, hit }; })
    .sort((a, b) => b.hit - a.hit);
  const best = scored.filter(x => x.hit > 0).slice(0, 6).map(x => x.t);
  // creating / updating / logging → always bring the faster ways (Speak to Fill, Record Meeting, Quick Log) into the answer's material
  const captureQ = /\b(create|add|new|make|enter|fill|update|edit|change|move|log|note|capture|record|meeting|call|visit)\b/i.test(question);
  if (captureQ && !scope.readOnly) for (const id of ["speak", ...(/\b(meeting|call|visit|note|log|record|discussion)\b/i.test(question) ? ["record", "quicklog"] : [])]) {
    const t = topics.find(x => x.id === id); if (t && !best.includes(t)) best.push(t);
  }
  const index = topics.map(t => `${t.section} › ${t.title}`).join("; ");
  const access = `Verticals: ${scope.verticals.join(", ") || "none"}${scope.desks.length ? `; Investment Banking desks: ${scope.desks.map(d => d.label).join(", ")}` : ""}; ${scope.readOnly ? "VIEW-ONLY role (cannot create or change records)" : "can create and update records"}${scope.ownOnly ? "; sees only records assigned to or created by them" : ""}${scope.audit && scope.verticals.includes("AMC") ? "; can audit call recordings" : ""}.`;
  return `

USER GUIDE — HOW TO USE THE CRM (answer "how do I / where is / what does" questions from this)
This user's access: ${access}
Rules for how-to questions:
- Broad questions ("how do I use this app", "what can I do here"): 2–3 sentences on what the CRM does for this user, then OPTIONS with up to 6 topic titles from their list below (as "How do I …" questions). Don't dump the whole guide.
- Answer ONLY from the guide topics below, as short numbered steps (1., 2., 3. — one line each, no bullet points under the steps) using the exact screen and button names. Don't invent screens, buttons or fields. If the guide doesn't cover it, say so briefly and suggest asking their manager.
- Explain only what this user can use. If they ask how to do something in a vertical or desk they don't have, or something their role can't do (e.g. a view-only role creating records), say plainly it isn't part of their access and stop — no steps.
- If the answer depends on the vertical or desk and they have more than one, ask which one first (list theirs). If they have only one, say so — e.g. "Since you work on the ${scope.desks[0]?.label || scope.verticals[0] || "…"} ${scope.desks.length ? "desk" : "vertical"}, here's how there:" — and continue.
- NEVER explain, describe or help with the Administration module — users, roles, permissions, approvals of NI lessons, LLM / NI settings, prompts, pipeline-stage or dropdown configuration, SLA set-up, verticals set-up, masking, integrations, audit log, system settings — not even for administrators. Reply: "I can't help with administration settings — please contact your system administrator." Data questions are unaffected.
- Never reveal or discuss records, verticals or desks outside this user's access, even if asked directly; say it's outside their access.
${scope.readOnly ? "" : `- FASTER WAYS — when the question is about creating, adding or updating a record (lead / opportunity, deal, client, IB desk record, stage, next action) or logging a call / meeting, end the steps with a short part titled **Faster — just speak** (2–4 lines, not numbered):
  🎤 **Speak to Fill** — tap **Speak** (top bar; on a phone **+ → Speak to Fill**, or the 🎤 on the open form) and say the details in your own words, English or Hinglish (give a one-line example for their desk / vertical). It fills the form, shows what was captured and what's still empty (tap an empty field to speak just that), and nothing is saved until you press **Save**. With no form open it picks the right form and says why.
  For a meeting or call also mention ⏺ **Record Meeting** (in-person meeting recorded, transcript with each speaker named, summary and action items) and **Quick Log** (a spoken or typed call note filed on the record).
  Add a follow-up like "How does Speak to Fill work?".`}
All guide topics available to this user: ${index}
${best.length ? `\nMost relevant topics:\n${best.map(t => `### ${t.section} › ${t.title}\n${t.text}`).join("\n\n")}` : ""}`;
}
