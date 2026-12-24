import { useState } from "react";
import { Sparkles, Cpu, QrCode, Globe, Building2, TrendingUp, Landmark, MessageSquare, Bot, Mic, ShieldCheck, Smartphone, Plug, Users, ChevronDown, MessageCircle, Lock, SearchCheck, BarChart3, GraduationCap } from "lucide-react";

// About NIYTRI CRM — what the app does today and what changed recently. Kept in the app so every user sees the same, current list.
import { APP_VERSION, APP_COMMIT, APP_BUILT, useServerVersion } from "../lib/version";
const BUILD = (() => { try { return APP_BUILT ? new Date(APP_BUILT) : null; } catch { return null; } })();

const RELEASES: { date: string; title: string; items: string[] }[] = [
  { date: "24 Dec 2026", title: "Checks, Last Updated Everywhere, Cleaner Lists", items: [
    "Every list shows when each record was last updated and by whom, newest first — desks, opportunities, deals, clients, companies, investors, service requests, documents, call audits, recordings, users and task history. Record pages show \"Created … · last updated … by …\".",
    "Checks on every form: no future pitch / received dates, follow-ups not in the past, approvals within the amount pitched and the deal size, fees within limits, valid e-mail, 10-digit mobile, PAN, CIN and website.",
    "Names are saved in Title Case (company, person, investor, city, designation, project) — \"prithviraj pvt ltd\" becomes \"Prithviraj Pvt Ltd\"; your own capitals (eBay, HDFC) are kept.",
    "Speak to Fill: when the spoken company is like ones already in the CRM, you choose an existing company or confirm a new one.",
    "Desk lists: an Investors column (approved / rejected, amount and %), compact columns and no sideways scrolling; stage buttons, tabs and tiles wrap onto more rows on phones and laptops.",
    "Investor mapping shows when a raise is oversubscribed (e.g. 1.2×); commitments stay capped at the deal size.",
    "Access: Investment Banking investor data only for IB users; staff contact details and NI set-up visible to admins only.",
  ] },
  { date: "23 Dec 2026", title: "Investor / Lender Mapping for Every IB Transaction", items: [
    "On every desk record (Equity, Debt, Real Estate, ECM) and in Company 360 → Investors: pitch the transaction to several investors or lenders at once. If one isn't in the list, add it by name.",
    "Record each investor's journey: pitched, meeting, evaluation, due diligence, term sheet, then the decision.",
    "Rejected needs a reason (valuation, ticket size, sector fit, credit, governance…). Approved needs the amount: less than requested is saved as Approved – partial, the full amount as Approved – full.",
    "Also record committed / invested amounts, instrument, valuation, terms, the investor's contact person and the next step with a date.",
    "Totals for each transaction: amount being raised, approved (and % covered), committed, still to raise, and how many were pitched, in play, approved full or partial, and rejected.",
    "★ Final investor tag. Every decision is written to the opportunity's history. Lenders typed on the Debt / Real Estate form can be added to the mapping in one tap.",
    "No duplicate investors from typos. \"Harbor Bank Limited\", \"harbour bnak\" and \"HarbourBank\" are all recognised as \"Harbour Bank Ltd\". A close but different name (e.g. \"HDFC Securities\" vs \"HDFC Bank\") is shown back as \"Looks like…\" so you choose.",
    "The same checks run when adding from the Investor list, from Pitch to investors, from desk lenders (matched to the list, and the same lender typed twice is shown once) and in bulk upload. Investors → Duplicates lists look-alike names to merge.",
  ] },
  { date: "23 Dec 2026", title: "Investors, Bulk Upload and the 22-Dec Meeting Items", items: [
    "Speak to Fill on the New Company form and the Promoter / Management form in Companies & Promoters. An IB user saying \"add a company…\" lands on the company form, not the Client Registry.",
    "A new opportunity from Company 360 first asks which desk, then opens that desk's own form with the company filled in. It now shows on the desk and in desk search. Older IB opportunities without a desk were moved to the right desk.",
    "Investors ↔ companies: link an investor to a company, at company level or for a specific transaction. Company 360 has an Investors tab; the Investor page lists its companies and transactions.",
    "★ Final investor: tag the investors finalised for a transaction. The tag shows on the desk record and is noted in the opportunity's history.",
    "Investor Quick Log: log calls, meetings and notes from the Investor page and see the investor's activity there.",
    "Bulk upload for data migration (admins and vertical admins): companies with promoters, people, investors, clients and opportunities for each IB desk. Download a template, fill it in Excel, save as CSV, Check, then Import. Every row follows the same rules as the form, and problems can be downloaded.",
    "🎤 Speak your comment in History → Add a comment.",
    "Uploaded files open in a new browser tab (PDF, images, text). The download button is still there.",
  ] },
  { date: "22 Dec 2026", title: "CSV Downloads, E-mail from the CRM, People Search, NI Knows Your Calendar", items: [
    "Download CSV on every list screen: clients, opportunities, deals, IB desks, companies, investors, service requests, call audits, users, audit log and My Workspace. Only admins and vertical admins see it.",
    "Personal details in downloads are always masked: e-mail, mobile, PAN, Aadhaar, date of birth, address and account numbers. Every download is recorded in the audit log.",
    "The Email button opens an e-mail window with ready templates. Send from the CRM (replies come to you, the e-mail is added to the record's history), or open it in Outlook or your mail app.",
    "Search finds people (promoters, directors, contacts) by name, e-mail or mobile, with their company. It also finds investors and tasks; clients can be found by e-mail, mobile or PAN.",
    "The person page shows \"Across the Group\": also a client, roles at other companies, and the company's relationships.",
    "NI reads your own Outlook / Teams calendar and CRM meetings, so \"my meetings\" and \"my actionables\" include today's and upcoming meetings.",
  ] },
  { date: "22 Dec 2026", title: "One Client Master — A Relationship per Business", items: [
    "Each person or organisation is kept once. Clients, IB companies, company promoters and directors, investors and lenders all link to that one record.",
    "\"Across the Group\" on Client 360, Company 360 and the Investor page lists every business the party has with the group: Client, Company / Issuer, Investor, Lender.",
    "A promoter or director who is also a client shows \"Also a client\" or \"Also <role> at <company>\". Click it to open that record.",
    "You only see the details of businesses you have access to. Others show only as \"+N other businesses\".",
  ] },
  { date: "22 Dec 2026", title: "IB Desk Roles", items: [
    "Four new roles: IB Equity Fundraising User, IB Debt Syndication User, IB Real Estate Debt User and IB ECM User.",
    "Each user lands on the IB dashboard and sees only their own desk: its card, mandates, opportunities, search results and NI answers.",
    "Opening another desk's record by link is refused. The IB Senior RM still sees all four desks.",
    "Admin → User Roles: choose which IB desks a role covers.",
  ] },
  { date: "18 Dec 2026", title: "View As Role, Live Field Checklist, Why This Form", items: [
    "Super Admin: View As (top bar on computers, More menu on phones) — pick a role (and a vertical for roles assigned per user); the app reloads exactly as that role sees it — menu, home dashboard, pages, data and NIYTRI Intelligence. An amber bar shows the role; preview only, nothing can be changed; Back to Super Admin returns.",
    "Speak to Fill: while you talk (or type), Still To Fill shows the form's empty fields and lights up the ones your words mention, with how many are already filled.",
    "NIYTRI Intelligence: how-to answers about creating or updating records end with Faster — Just Speak (Speak to Fill, and Record Meeting / Quick Log for meetings and calls) plus one-tap buttons to start them. NI stays in the work area: news, politics, sport, weather and other unrelated questions get a short \"I can only help with your CRM work\" with useful CRM questions to tap.",
    "Speak from anywhere: the review now says what it opened and why — Lead / Opportunity (not yet won), Deal (won or being executed), IB desk record or Client — with the vertical and the words that decided it. Not right? One tap opens another form with the same words.",
  ] },
  { date: "18 Dec 2026", title: "IB User Role — Investment Banking Only", items: [
    "New role IB User: Investment Banking dashboard, desks, mandates & deals, companies & promoters, investors and documents, with full create / edit rights — plus My Workspace, NIYTRI Intelligence, My Calendar, User Guide and About.",
    "Home is the IB dashboard. No Overall Dashboard, Client Registry, Service Requests, Call Audits, other verticals or Administration — hidden from the menu, and refused by link or API too. Search, NI and the User Guide leave service requests out.",
    "Admin → User Roles: new option Limit to Ticked Pages — a role with it on sees only the pages ticked for it. Existing roles are unchanged.",
    "Fix: when the server was slow or not answering, signing in waited and then showed the OTP screen although no code was sent (and MFA was off). Now it stops after 25 seconds with a clear message; the OTP screen opens only when the server really sent a code.",
    "Deploys can no longer freeze the app: the database step gives up a busy table after 10 seconds instead of making every request wait, and the app closes database sessions left open for over a minute. Database connections are kept alive, recycled when idle and dropped if a query hangs for a minute, so a dead connection can no longer stall every page. New check: /api/healthz/db.",
  ] },
  { date: "18 Dec 2026", title: "🎤 Speak to Fill — See What's Captured, Speak What's Missing", items: [
    "After every round the sheet shows Captured So Far — all fields filled by voice on this form, the latest marked New or Updated — and the form's banner counts them all.",
    "Still To Fill lists the empty fields (required first, marked *). Tap one and just say the value — it goes into that field. Speak All Needed Fields asks for the required ones together; the form banner has Speak To Add.",
    "Fields the form fills by itself (e.g. city and website from a known company) drop off the list. Phone screens checked at 360 px and iPhone sizes.",
  ] },
  { date: "17 Dec 2026", title: "🎤 Speak to Fill", items: [
    "One button to fill forms by voice: Speak at the top (Ctrl+Space), + → Speak to Fill on phones, or the 🎤 that floats on any open form. Words appear live as you speak.",
    "Works on new and edit IB desk records (incl. stage, owner, lenders), leads / opportunities, deals and the client master. On an open record it opens Edit with the changes; with nothing open it opens the right form.",
    "Shows each field it filled with the words it came from, what is still needed and what it couldn't place; filled fields are marked ✨. Speak More to correct. Nothing is saved until you press Save; History notes \"Filled by voice\".",
    "Accurate names and Hinglish through the speech-to-text already set up for meetings (Groq Whisper / Azure Speech); without one it uses the phone's own recognition. Audio is not stored.",
    "Fix: right after signing in the screen could stay blank until a refresh (React error after login); the sign-in page no longer fires background calls that showed 401 errors in the console.",
  ] },
  { date: "16 Dec 2026", title: "IB Desk Dashboards and ECM Fields", items: [
    "Every IB desk has its own dashboard of ten tiles at the top of Opportunities. ECM: Total Opportunities, Live Mandates, Upcoming Mandates, Proposals Submitted, Pipeline Deal Size, Live Mandate Deal Size, Mandates Won, On-Hold, Overdue Next Actions, Follow-Ups Due in 7 Days. Tap a tile to see exactly those records (and export them).",
    "ECM: Project Name (editable; defaults to Company — Transaction Type) shown on cards, list, record and search; Pending Item is now a drop-down (PPT, Report, Company Valuation, Investor Data, Financial Model, Meeting, Other) with Pending Item Details for free text — earlier free-text items moved there.",
    "All desks: Presently Pending On (Person) next to Presently Pending With.",
    "Labels: Equity — Why No Current Work (Comments); Real Estate — the stage is shown as Stage of Discussion.",
    "A record keeps a dropdown value an admin later removed from the list — it can still be saved.",
  ] },
  { date: "09 Dec 2026", title: "User Guide with NIYTRI Intelligence", items: [
    "Menu → User Guide: how to use the CRM, showing only your verticals, IB desks and what your role can do. Search it, filter by section, and save your own copy as PDF.",
    "Ask NI how to do anything — create an opportunity, work a desk record, raise an SR. NI answers from the guide, within your access: it asks which vertical when you have several, says when something is outside your access, and does not explain administration settings.",
    "NI Learning: new lessons are auto-approved when their example query passes the checks (switch on the page). The Learning Log shows what was proposed, auto-approved, rolled back or restored, and by whom; Roll Back takes a lesson out of use with a reason, Restore puts it back.",
    "NI side panel: on a computer, dock NIYTRI Intelligence to the right (Dock to Side, or the NI button at the top) and keep using the app while you chat; expand to full page or close it — the chat is kept. On phones, the NI tab opens NI over the page you're on.",
    "NI answers now offer tap-to-answer choices (e.g. which vertical, which topic) and suggested follow-up questions; numbered steps display correctly.",
    "UAT test users and test data use yopmail.com e-mail addresses.",
    "NI: answers that mention \"follow-ups\" are no longer cut short. IB Opportunities on phones has one + (the New button).",
  ] },
  { date: "08 Dec 2026", title: "NIYTRI Intelligence (NI)", items: [
    "NI Learning: Export and Import — approved lessons move to another deployment, or ship with the app so every new deployment starts trained.",
    "Investment Banking dashboard on phones: My Day is one panel with Overdue, Actions, Meetings and Priority tabs — no empty boxes or scroll-inside-scroll; first five shown, then Show All.",
    "About now explains how NIYTRI Intelligence works — how it reads your question, which data it can see, the checks it runs before answering and how it learns from feedback.",
    "The assistant is now NIYTRI Intelligence everywhere — NI on the phone tab bar, menu badge and admin menu (NI Settings, NI Learning, NI Logs, NI Prompts & Access).",
    "Older IB opportunities now show their deal size and estimated fee on the desks (copied from the old fields once, amounts in rupees / lakh read as crore correctly).",
    "NIYTRI Intelligence: \"proposals with estimated fee\" lists every proposal and shows the fee (or \"not recorded\") instead of dropping records; follow-up questions written as lists are shown as buttons.",
  ] },
  { date: "08 Dec 2026", title: "NIYTRI Intelligence learns from feedback (admin-approved)", items: [
    "Every NIYTRI Intelligence answer has 👍 / 👎. 👎 asks what was wrong — NIYTRI Intelligence re-answers straight away with your correction and writes down the lesson.",
    "Admin → NI Settings → NI Learning: each proposed lesson (the wrong answer, the user's correction, the corrected answer, the rule and the query) is reviewed, edited, tested and approved, rejected or disabled. Only approved lessons are used — for everyone.",
    "👍 on an answer that used data proposes it as a verified example for similar questions (also approved by an admin first).",
    "Built-in checks: queries that filter on values that don't exist, or joins that multiply rows, are refused before they run and NIYTRI Intelligence fixes them; when every lookup finds nothing it must re-check its filters before answering 'none'.",
  ] },
  { date: "08 Dec 2026", title: "IB desks: Title Case, clearer history, retest fixes", items: [
    "Names on the desk screens are in Title Case (Real Estate, Mandate Signed, Construction Finance …); older values were converted.",
    "History spells out lender and disbursement changes with readable dates; closed records show their outcome; stage colours fixed; NIYTRI Intelligence reads desk tables.",
  ] },
  { date: "07 Dec 2026", title: "Investment Banking desks (Ashika BRD — IB release 1)", items: [
    "IB → Opportunities now opens four desks, each with its own stages, fields and views from the BRD: Equity Fundraising, Debt Syndication (non-real estate), Real Estate Debt, and ECM & Merchant Banking.",
    "Equity Fundraising: company coverage tracker (sector, stage, revenue, coverage status, current engagement, work status, transaction type, potential raise) through mandate, materials, investor outreach, term sheet, diligence, SHA, funds transferred and fees. Views: coverage, potential fundraises, active mandates, no immediate raise, on hold, closed.",
    "Debt Syndication: borrower requirement, mandate amount / status / reference no. (unique) / exclusivity, borrower data checklist, lenders with their status, Heads of Terms, disbursements in tranches — counted from the first disbursement, success fee worked out on the amount disbursed.",
    "Real Estate Debt: deal size, type of deal (Land Stage, Construction Finance, Inventory, LRD, Structuring), expected fee %, mandate signed, and the business's own stages: Data received → Teaser shared → Investor meeting → Term sheet → Due diligence → Disbursement.",
    "ECM & Merchant Banking: the full tracker — transaction type, specific requirement, deal size, valuation, fee %, estimated fee and fee retained after other advisors, mandate status, present status, pipeline category (Live / Upcoming), dates, pending with / pending item. Earlier IB opportunities moved here with their stages.",
    "On hold, Dropped and Lost need a reason (kept and filterable). Every field change and stage move is in the record's History with who and when. Mandate signed → one tap creates the mandate with milestones and roadshow.",
    "Built for phones first: desk cards, view chips, search, filter sheet, stage chips, full-screen record with Stage / Log / Task / Edit, tap-to-call. Desk follow-ups appear in My Workspace; NIYTRI Intelligence understands the desks. Admins can edit each desk's dropdown values; CSV export per view.",
  ] },
  { date: "24 Nov 2026", title: "Task completion with comments, task history and trail; NIYTRI Intelligence understands shorthand", items: [
    "Ticking a task or reminder no longer completes it straight away: a \"Mark this task complete?\" box asks how it was completed (comment required, quick chips). Reopening asks for a reason.",
    "Click any task title (My Workspace, Company 360) for its full detail: due date, owner, created by/at, completed by/at, completion note, linked opportunity / deal / client — and a history trail of every change (created, completed, reopened, rescheduled from → to, edited, reassigned, comments).",
    "My Workspace → Task history: every task and reminder, open or completed, filtered by completed / due / created date, type, completed late or open and overdue, and search across titles and comments; shows times rescheduled; CSV export.",
    "Meetings in My Workspace: tick a meeting to close it as Held, Cancelled or Client did not join (comment required) or Reschedule it to a new date and time; click the meeting for details, attendees, linked opportunity, recording / transcript and its history. Meetings not closed stay as overdue for 30 days.",
    "Undo: for 12 seconds after completing a task or closing a meeting an Undo bar puts it back (noted in its history). Afterwards, reopen it from the details with a reason.",
    "NIYTRI Intelligence now reads shorthand properly — \"show me all imp deals\" means important deals (largest by value, closing within 30 days, linked opportunity High / Critical), not deals named \"imp\". It says how it read an ambiguous question and retries another reading before saying nothing was found.",
  ] },
  { date: "24 Nov 2026", title: "My Workspace", items: [
    "My Workspace (Main menu): every representative's to-do list in one place — tasks, opportunity follow-ups (next action + date), personal reminders with a time, and meetings.",
    "Filters: Overdue, Today, Tomorrow, Next 7 days, This month, All open or a custom range; type, priority, vertical, open / completed; search across to-dos, clients and opportunities; export to CSV.",
    "Tick off tasks, move anything to tomorrow / next Monday / any date, and record what happened on an opportunity straight from its follow-up — the next action and date move forward automatically.",
    "My opportunities: every open opportunity and deal with its latest update, next action, days without an update and flags (follow-up overdue, no next action, no update for 14 days); 'Needs attention' filter; record an update or add a task in one click.",
    "Reminders send a notification at the set time. Managers can open a team member's workspace.",
  ] },
  { date: "21 Nov 2026", title: "Cards: several photos, every detail; website links", items: [
    "Scan Card takes up to 6 photos — front, back and any other photo of the same contact (camera or several at once from the gallery). All are read together into one draft; phones no longer read after the first photo.",
    "The draft now has every detail on the card: department, qualifications, other e-mail / mobile, WhatsApp, group, state, PIN code, PAN, GSTIN, other phone, fax, SEBI registration, ARN, other offices, links, products / services, tagline — PAN and group in their fields, the rest in the notes. All photos are kept on the contact.",
    "Company from a website link: sites that block automated readers are read like a normal browser, www / non-www / http are tried, and if a site still can't be read the draft gets the website plus a company name from the address, so the company can be created.",
  ] },
  { date: "20 Nov 2026", title: "Call audit identification and closure; sign-out after 60 minutes", items: [
    "Each call audit records which call it covers: Call ID from the telephone system (required to save the audit; one audit per Call ID), agent / extension, line / DID, investor (linked to the client record), folio, distributor ARN and transaction reference.",
    "Audit outcome panel: Call ID, result and issue category, score, SRs, auditor and closure. After all SRs are resolved the audit shows 'Ready to close' and the auditor closes it with closure remarks; closed audits can't be changed.",
    "Add recordings by path also takes 'Call ID, path' lines pasted from the telephone system's export.",
    "Sign-out after inactivity is now 60 minutes by default and can be changed in Admin → Microsoft 365 (5–480 minutes).",
  ] },
  { date: "19 Nov 2026", title: "AMC vertical", items: [
    "New AMC vertical with its own dashboard, opportunities (Prospect → Contacted → Meeting → Scheme Proposed → KYC / Application → Investment Received), investments (Application Received → Sent to RTA → Units Allotted), clients and documents.",
    "The AMC is kept separate: only users assigned to AMC see AMC records — 'All' means every broking vertical, not AMC. Super Admin sees everything.",
    "AMC roles: AMC Admin, AMC Sales Head, AMC RM, AMC Investor Service, AMC CRO, AMC Risk Analyst, AMC Compliance Officer. A role tied to AMC puts the user in the AMC vertical automatically (Create User, Edit User and Role Mapping).",
    "Call Audits is part of the AMC module (AMC → Call Audits). New role AMC-CRO: full access to the AMC vertical including Call Audits.",
    "Opportunities and deals can be created only in verticals the user works in.",
    "Call audits, and the SRs they raise, belong to their business: AMC ones are seen only by AMC users. Mutual fund SR categories added (redemption, SIP, switch / STP / SWP, CAS, NAV / IDCW, nominee / bank mandate, KYC, distributor, SCORES).",
  ] },
  { date: "18 Nov 2026", title: "Call Recording Audits", items: [
    "Call Audits (CRO, Risk, Compliance, admins): add call recordings by uploading the files, by entering each file's name and path on the recorder server / shared drive, or both; date, time and number are read from the file name.",
    "Pick a random or risk-based sample, listen at 1×–2× with ±10 s skips, and answer a 10-point checklist (identity check, disclosures, no assured returns, product information, suitability, confidential information, instruction read-back, conduct, complaint logging, follow-up).",
    "Optional transcript and NI pre-check that suggests answers — the auditor decides.",
    "Each audit ends as Passed or Issues identified (automatic when any point is 'No'). Issues need an issue category and comments and raise a Service Request (Call Audit) for the action owner automatically, with the audit reference.",
    "After the audit, 'Raise SR' creates more SRs with the same reference (e.g. training or another team). The audit shows 'Action open' until all its SRs are resolved. Export gives the full audit register.",
  ] },
  { date: "12 Nov 2026", title: "Capture anything, IB Phase 2, role limits", items: [
    "Scan Card, QR or Link — from the header, the (+) button on phones, Client Registry and Companies. One photo on a phone goes straight to a short summary to approve.",
    "Each draft shows how it was read: NIYTRI Intelligence (model e.g. OpenAI gpt-4o / Claude), on-device OCR (no NI), QR code, website or pasted text — with how sure it is.",
    "QR codes: vCard, MeCard, BizCard, LinkedIn, website, e-mail and WhatsApp codes; a QR printed on the card is read from the same photo.",
    "Paste a website (company name, e-mail, phone, address and CIN are read from the site and its contact page), a LinkedIn link, an e-mail signature or just a company name.",
    "On-device OCR when NIYTRI Intelligence is not set up or can't be reached — nothing leaves the phone.",
    "Investment Banking → Investors: investor database with ticket size, sectors and deal types; suggested investors for each mandate; roadshow / NDR meetings with interest, indicative demand and coverage.",
    "Mandate milestones: checklists for IPO, QIP, Rights, OFS / Block, M&A, PE, Debt and Restructuring with due dates and progress.",
    "Compliance and Business Head are view-only; Junior RMs see only their own opportunities, deals and service requests.",
    "Admin switches for the Probability field and for NI transcription (off = audio kept, nothing sent to NI).",
    "Duplicates are stopped at entry: the same company name (Pvt / Ltd / Limited ignored), PAN or CIN can't be added twice, and a scanned card is attached to the company that's already there.",
    "Client Registry → Duplicates (admins): finds records sharing a PAN, CIN, e-mail, mobile or name; pick the one to keep and Merge — opportunities, deals, SRs, documents, people, meetings and tasks move across, blanks are filled, the duplicate is marked Merged. Undo any merge from Merge History.",
  ] },
  { date: "29 Oct 2026", title: "UAT issue log closed", items: [
    "Global search (Ctrl+K) across clients, opportunities, deals and service requests.",
    "Convert to Deal carries everything across and links both records; a second conversion is refused.",
    "Opportunity shows the linked deal's value and flags when they differ.",
    "Duplicate PAN blocked, similar names confirmed, KYC Verified needs PAN plus mobile or e-mail.",
    "Role Mapping and User Roles save to the database; Create User has a password field.",
    "Meeting transcription can also use the LLM key (OpenAI / Azure OpenAI / Gemini) after Azure Speech and Groq.",
  ] },
  { date: "22 Oct 2026", title: "Amounts, access and sign-in", items: [
    "₹ · L · M · Cr switch applied to every amount, chart and NI answer.",
    "Each user sees only their own business verticals; Administration only for admins.",
    "Login remembers the e-mail, works with password managers, show / hide password; Ctrl+Shift+L switches light / dark.",
  ] },
  { date: "16 Oct 2026", title: "Phone app experience", items: [
    "Bottom tab bar that hides while scrolling, quick actions, every list as cards, full-screen detail.",
    "Sign-out only after 30 minutes without activity.",
  ] },
  { date: "13–14 Oct 2026", title: "IB / ECM and NIYTRI Intelligence", items: [
    "Companies & Promoters master with Company 360, ECM pipeline, stage workflow with mandatory / skippable stages, drag & drop boards.",
    "NIYTRI Intelligence chat with saved conversations, charts, tables and analysis — limited to the user's own data.",
    "One-tap meeting recorder with speakers, summary and action items; Teams transcripts fetched automatically.",
  ] },
];

// How NIYTRI Intelligence works — plain-language steps shown on About.
const NI_STEPS: [any, string, string][] = [
  [MessageCircle, "1. You ask in plain words", "Type a question as you would ask a colleague — \"imp deals\", \"RE deals on hold\", \"how much was disbursed for Acme\". Shorthand and part of a name are fine."],
  [Lock, "2. It sees only your data", "NI works on a read-only copy limited to the verticals, desks and records you are allowed to see. It cannot change, delete or send anything."],
  [SearchCheck, "3. It checks before it answers", "Built-in checks stop wrong filters and double-counting before the lookup runs. If nothing is found, NI re-checks how it read the question before saying \"none\", and tells you how it read it."],
  [BarChart3, "4. You get a clear answer", "Tables, charts and short analysis, with amounts in your ₹ · L · M · Cr setting and suggested follow-up questions as buttons."],
  [GraduationCap, "5. It learns — logged and reversible", "Tap 👍 or 👎 on any answer. On 👎, say what was wrong: NI re-answers at once and writes a lesson. A lesson whose check query passes is used straight away for everyone; others wait for review. Every lesson is in the Learning Log, and an admin can roll any of them back."],
  [ShieldCheck, "6. It stays on your work", "NI helps with your CRM data, how to use the CRM (from the User Guide, within your access) and work topics — broking, IB, funds, SEBI rules, client e-mails. News, politics, sport and other unrelated questions are politely declined. It never explains the Administration module."],
  [Mic, "7. It shows the faster way", "Ask how to create or update a record and NI ends with the quicker route — 🎤 Speak to Fill, ⏺ Record Meeting or Quick Log — with a button to start it right there."],
];

const AREAS: { icon: any; title: string; points: string[] }[] = [
  { icon: Users, title: "Clients & KYC", points: ["Client Registry with KYC, PAN, banking & demat, contacts", "Client 360 with SRs, deals, opportunities and documents", "Masked personal data with access requests", "Duplicate check and merge with undo"] },
  { icon: TrendingUp, title: "Opportunities & Deals", points: ["Pipelines per vertical with stage rules", "Next action, probability, expected fee, lost reasons", "Convert to deal with full link back"] },
  { icon: Landmark, title: "Investment Banking", points: ["Companies & Promoters, Company 360", "Mandate milestones and roadshows", "Investor database and matching"] },
  { icon: MessageSquare, title: "Service Requests", points: ["SLA timers and escalation levels", "Conversation, documents and activity trail", "Export to CSV"] },
  { icon: Bot, title: "NIYTRI Intelligence", points: ["Ask about pipeline, clients, SRs, tasks and IB desks", "Charts, tables and analysis", "Works only on data you are allowed to see", "Learns from 👍 / 👎 — logged, with roll back", "Stays on CRM work; how-to answers from the User Guide"] },
  { icon: Mic, title: "Meetings", points: ["Record in-person meetings with consent", "Speakers, summary and tasks", "Teams transcripts after the meeting"] },
  { icon: Mic, title: "🎤 Speak to Fill", points: ["One button — say it, the form fills", "Captured so far and still-to-fill fields; tap one to speak it", "Picks lead, deal, IB record or client and says why", "Nothing saved until you press Save"] },
  { icon: QrCode, title: "Capture", points: ["Business card photo (NI or on-device OCR)", "QR codes and LinkedIn links", "Websites, e-mail signatures, company names"] },
  { icon: Mic, title: "Call Audits", points: ["Recordings by upload or file path", "Sampling, checklist and scoring", "Auto action SR for non-compliant calls"] },
  { icon: ShieldCheck, title: "Security & Access", points: ["Microsoft 365 or app sign-in with OTP", "Vertical-based access, read-only roles, own-records roles", "Page limits per role (e.g. IB User) and Super Admin View As preview", "Audit log of every change"] },
  { icon: Smartphone, title: "Phone", points: ["Bottom tabs, quick actions, card lists", "One-tap scan and record", "Works in any phone browser"] },
  { icon: Plug, title: "Integrations", points: ["Microsoft 365 mail, calendar and Teams", "OpenAI / Azure OpenAI / Claude / Gemini", "Azure Speech, Groq, Fireflies"] },
];

export default function AboutPage({ t }: { t: any; isDark?: boolean }) {
  const [openRel, setOpenRel] = useState(0);
  const server = useServerVersion();
  return (
    <div className="h-full overflow-y-auto">
      <div className="max-w-5xl mx-auto px-4 sm:px-6 py-6 space-y-6">
        <div className="flex items-start gap-4 flex-wrap">
          <div className="w-12 h-12 rounded-2xl bg-gradient-to-br from-orange-500 to-amber-500 text-white flex items-center justify-center text-2xl font-black">N</div>
          <div className="flex-1 min-w-0">
            <div className={`text-xl font-bold ${t.text}`}>NIYTRI Enterprise CRM</div>
            <div className={`text-sm ${t.textMuted}`}>One CRM for Retail Broking, Corporate Broking, Investment Banking, AIF, Institutional Equities and the AMC.</div>
            <div className={`text-xs ${t.textMuted} mt-1`}>Version <b className={t.text}>{APP_VERSION}</b>{APP_COMMIT ? ` · commit ${APP_COMMIT}` : ""}{BUILD && !isNaN(BUILD.getTime()) ? ` · deployed ${BUILD.toLocaleString("en-IN", { day: "2-digit", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" })}` : ""}</div>
            {server && <div className={`text-xs ${t.textMuted}`}>Server {server.version}{server.version === APP_VERSION ? " — up to date" : " — reload the page to update"}</div>}
          </div>
        </div>

        {/* How NIYTRI Intelligence works */}
        <div className={`rounded-2xl border ${t.border} p-4`}>
          <div className={`flex items-center gap-2 text-sm font-semibold ${t.text} mb-3`}><Sparkles className="w-4 h-4 text-violet-500" /> How NIYTRI Intelligence (NI) Works</div>
          <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-3 text-[13px]">
            {NI_STEPS.map(([Icon, title, text]) => (
              <div key={title} className={`rounded-xl ${t.bgCard2} p-3`}>
                <div className={`flex items-center gap-2 font-semibold ${t.text}`}><Icon className="w-4 h-4 text-violet-500 flex-shrink-0" /> {title}</div>
                <div className={`mt-1 ${t.textMuted}`}>{text}</div>
              </div>
            ))}
          </div>
          <div className={`text-xs ${t.textMuted} mt-3`}>The model is chosen by the admin in LLM Settings, with a backup model if it is unavailable. NI answers are a guide — check key figures on the record before you act on them.</div>
        </div>

        {/* How capture reads things — AI vs on-device */}
        <div className={`rounded-2xl border ${t.border} p-4`}>
          <div className={`text-sm font-semibold ${t.text} mb-3`}>How Scan Card, QR or Link reads the details</div>
          <div className="grid sm:grid-cols-2 lg:grid-cols-4 gap-3 text-[13px]">
            {[
              [Sparkles, "NIYTRI Intelligence", "Card photos are read by the model set in LLM Settings (with the backup model if it fails). The review screen names the model.", "text-violet-500"],
              [Cpu, "On-device OCR", "If NIYTRI Intelligence is not set up or can't be reached, the phone reads the text itself. No data leaves the device.", "text-amber-500"],
              [QrCode, "QR code", "Contact QR codes are read exactly — no NI. A QR on the card overrides NI's e-mail, phone and links.", "text-sky-500"],
              [Globe, "Website / text", "A pasted website is read by the CRM server; a signature or name is read on the device.", "text-emerald-500"],
            ].map(([Icon, title, text, tone]: any) => (
              <div key={title} className={`rounded-xl ${t.bgCard2} p-3`}>
                <div className={`flex items-center gap-2 font-semibold ${t.text}`}><Icon className={`w-4 h-4 ${tone}`} /> {title}</div>
                <div className={`mt-1 ${t.textMuted}`}>{text}</div>
              </div>
            ))}
          </div>
          <div className={`text-xs ${t.textMuted} mt-3`}>Nothing is saved until you approve the draft. Existing contacts and companies are matched so they are updated, not duplicated.</div>
        </div>

        <div>
          <div className={`text-sm font-semibold ${t.text} mb-2`}>What's New</div>
          <div className="space-y-2">
            {RELEASES.map((r, i) => (
              <div key={r.date} className={`rounded-xl border ${t.border} overflow-hidden`}>
                <button onClick={() => setOpenRel(openRel === i ? -1 : i)} className="w-full flex items-center gap-3 px-4 py-3 text-left">
                  <span className={`text-xs font-semibold px-2 py-0.5 rounded-md ${i === 0 ? "bg-blue-600 text-white" : `${t.bgCard2} ${t.textMuted}`}`}>{r.date}</span>
                  <span className={`flex-1 text-sm font-medium ${t.text}`}>{r.title}</span>
                  <ChevronDown className={`w-4 h-4 ${t.textMuted} transition-transform ${openRel === i ? "rotate-180" : ""}`} />
                </button>
                {openRel === i && (
                  <ul className={`px-5 pb-4 space-y-1.5 text-[13px] ${t.textMuted} list-disc list-outside ml-4`}>
                    {r.items.map(x => <li key={x}>{x}</li>)}
                  </ul>
                )}
              </div>
            ))}
          </div>
        </div>

        <div>
          <div className={`text-sm font-semibold ${t.text} mb-2`}>Features</div>
          <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-3">
            {AREAS.map(a => (
              <div key={a.title} className={`rounded-xl border ${t.border} p-4`}>
                <div className={`flex items-center gap-2 text-sm font-semibold ${t.text}`}><a.icon className="w-4 h-4 text-blue-500" /> {a.title}</div>
                <ul className={`mt-2 space-y-1 text-[13px] ${t.textMuted}`}>{a.points.map(p => <li key={p}>• {p}</li>)}</ul>
              </div>
            ))}
          </div>
        </div>
        <div className={`text-xs ${t.textMuted} flex items-center gap-1.5 pb-4`}><Building2 className="w-3.5 h-3.5" /> NIYTRI Technologies Private Limited</div>
      </div>
    </div>
  );
}
