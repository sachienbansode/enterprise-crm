import { query } from "./db";
import { VERTICALS, visibleIds } from "./visibility";

// ONE IDENTITY, A RELATIONSHIP PER BUSINESS
// A party (person or organisation) exists once in the group's client master (clients). Each business adds only its own relationship:
//   • Client of a business line      → client_verticals (retail / corporate / ib / aif / ie / amc)
//   • IB issuer                      → IB desk opportunities / mandates on that client (leads.client_id, deals.client_id)
//   • IB investor                    → investors.client_id (ticket size, sectors, deal types stay on the investor row = the relationship details)
//   • IB lender                      → ib_deal_lenders.lender_client_id (or the same name)
//   • Person at a company            → people (one row per human) + company_people.person_id (their role at that company);
//                                       people.client_id when the same human is also an individual client.
// Each business sees only its own details; the AMC (a separate entity) stays invisible to everyone else.

const NORM = (col: string) =>
  `regexp_replace(regexp_replace(lower(coalesce(${col},'')), '\\m(private|pvt|limited|ltd|llp|the|india|co|company|inc|corp|corporation)\\M', '', 'g'), '[^a-z0-9]', '', 'g')`;
const em = (v: any) => { const s = String(v || "").trim().toLowerCase(); return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(s) ? s : null; };
const mob = (v: any) => { const d = String(v || "").replace(/\D/g, ""); return d.length >= 10 ? d.slice(-10) : null; };
const pan = (v: any) => { const s = String(v || "").trim().toUpperCase(); return /^[A-Z]{5}[0-9]{4}[A-Z]$/.test(s) ? s : null; };

export async function ensurePartySchema() {
  await query(`CREATE TABLE IF NOT EXISTS people (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(), name varchar(200) NOT NULL, pan varchar(10), email varchar(200), mobile varchar(40), linkedin varchar(250),
    client_id uuid REFERENCES clients(id) ON DELETE SET NULL, created_by_name varchar(255), created_at timestamptz DEFAULT now(), updated_at timestamptz DEFAULT now())`);
  await query("CREATE INDEX IF NOT EXISTS ix_people_email ON people (lower(email))");
  await query("CREATE INDEX IF NOT EXISTS ix_people_mobile ON people (right(regexp_replace(coalesce(mobile,''),'\\D','','g'),10))");
  await query("CREATE INDEX IF NOT EXISTS ix_people_pan ON people (upper(pan))");
  await query("CREATE INDEX IF NOT EXISTS ix_people_client ON people (client_id)");
  await query("ALTER TABLE company_people ADD COLUMN IF NOT EXISTS person_id uuid REFERENCES people(id) ON DELETE SET NULL");
  await query("CREATE INDEX IF NOT EXISTS ix_company_people_person ON company_people (person_id)");
  await query("ALTER TABLE investors ADD COLUMN IF NOT EXISTS client_id uuid REFERENCES clients(id) ON DELETE SET NULL").catch(() => {});
  await query("CREATE INDEX IF NOT EXISTS ix_investors_client ON investors (client_id)").catch(() => {});
}

/** The individual client that is this human (same PAN, e-mail or mobile), if any. */
async function individualClientFor(p: { pan?: string | null; email?: string | null; mobile?: string | null }): Promise<string | null> {
  const r = await query(
    `SELECT id FROM clients WHERE COALESCE(status,'') <> 'Merged' AND type ILIKE 'individual%'
        AND (($1::text IS NOT NULL AND upper(pan)=$1) OR ($2::text IS NOT NULL AND lower(email)=$2)
             OR ($3::text IS NOT NULL AND right(regexp_replace(coalesce(mobile,''),'\\D','','g'),10)=$3))
      ORDER BY (upper(pan)=$1) DESC NULLS LAST, created_at LIMIT 1`, [p.pan || null, p.email || null, p.mobile || null]);
  return r.rows[0]?.id || null;
}

/** Find the person (same PAN, e-mail or mobile) or create them; fill blanks; link to the individual client who is the same human. */
export async function personFor(raw: { name: string; pan?: any; email?: any; mobile?: any; linkedin?: any }, by = "system"): Promise<string> {
  const p = { name: String(raw.name || "").trim(), pan: pan(raw.pan), email: em(raw.email), mobile: mob(raw.mobile), linkedin: String(raw.linkedin || "").trim() || null };
  let row = (p.pan || p.email || p.mobile) ? (await query(
    `SELECT * FROM people WHERE ($1::text IS NOT NULL AND upper(pan)=$1) OR ($2::text IS NOT NULL AND lower(email)=$2)
        OR ($3::text IS NOT NULL AND right(regexp_replace(coalesce(mobile,''),'\\D','','g'),10)=$3)
      ORDER BY (upper(pan)=$1) DESC NULLS LAST, created_at LIMIT 1`, [p.pan, p.email, p.mobile])).rows[0] : null;
  if (!row) {
    row = (await query("INSERT INTO people (name, pan, email, mobile, linkedin, created_by_name) VALUES ($1,$2,$3,$4,$5,$6) RETURNING *",
      [p.name || "Unnamed", p.pan, p.email, raw.mobile ? String(raw.mobile).trim() : null, p.linkedin, by])).rows[0];
  } else {
    await query(`UPDATE people SET pan=COALESCE(pan,$2), email=COALESCE(email,$3), mobile=COALESCE(mobile,$4), linkedin=COALESCE(linkedin,$5), updated_at=now() WHERE id=$1`,
      [row.id, p.pan, p.email, raw.mobile ? String(raw.mobile).trim() : null, p.linkedin]);
  }
  if (!row.client_id) {
    const cid = await individualClientFor({ pan: p.pan || row.pan, email: p.email || em(row.email), mobile: p.mobile || mob(row.mobile) });
    if (cid) await query("UPDATE people SET client_id=$2 WHERE id=$1 AND client_id IS NULL", [row.id, cid]);
  }
  return row.id;
}

/** A new / edited individual client: the people records that are the same human (PAN, e-mail or mobile) point to it. */
export async function linkPeopleToClient(clientId: string) {
  const c = (await query("SELECT id, type, pan, email, mobile FROM clients WHERE id=$1", [clientId])).rows[0];
  if (!c || !/^individual/i.test(String(c.type || ""))) return 0;
  const r = await query(`UPDATE people SET client_id=$1, updated_at=now() WHERE client_id IS NULL AND (
      ($2::text IS NOT NULL AND upper(pan)=$2) OR ($3::text IS NOT NULL AND lower(email)=$3) OR ($4::text IS NOT NULL AND right(regexp_replace(coalesce(mobile,''),'\\D','','g'),10)=$4))`,
    [clientId, pan(c.pan), em(c.email), mob(c.mobile)]);
  return r.rowCount || 0;
}

/** A company person row → link it to its person (one human, many companies). */
export async function linkCompanyPerson(companyPersonId: string, by = "system") {
  const r = (await query("SELECT * FROM company_people WHERE id=$1", [companyPersonId])).rows[0];
  if (!r) return null;
  const pid = await personFor({ name: r.name, email: r.email, mobile: r.mobile, linkedin: r.linkedin }, by);
  await query("UPDATE company_people SET person_id=$2 WHERE id=$1", [companyPersonId, pid]);
  return pid;
}

/** An organisation in the group master: the same name (Pvt / Ltd / punctuation ignored) or a new Non-Individual client. */
export async function orgClientFor(name: string, opts: { vertical?: string; source?: string; city?: string | null; website?: string | null } = {}, by = "system"): Promise<string | null> {
  const n = String(name || "").trim();
  if (n.length < 2) return null;
  const same = (await query(`SELECT id FROM clients WHERE ${NORM("name")} = ${NORM("$1::text")} AND length(${NORM("$1::text")}) >= 3 AND COALESCE(status,'') <> 'Merged'
                                ORDER BY created_at LIMIT 1`, [n])).rows[0];
  let id = same?.id as string | undefined;
  if (!id) {
    const mx = await query("SELECT COALESCE(MAX(substring(client_code FROM '^NIYT-C-([0-9]+)$')::int), 0) AS n FROM clients");
    const code = `NIYT-C-${String(Number(mx.rows[0].n) + 1).padStart(6, "0")}`;
    id = (await query(`INSERT INTO clients (client_code, name, type, category, status, kyc_status, hq_city, website, info_source, info_updated_by, info_updated_at)
                       VALUES ($1,$2,'Non-Individual','Institutional','Active','Pending',$3,$4,$5,$6,NOW()) RETURNING id`,
      [code, n, opts.city || null, opts.website || null, opts.source || null, by])).rows[0].id;
  }
  if (opts.vertical) await query("INSERT INTO client_verticals (client_id, vertical) VALUES ($1,$2) ON CONFLICT DO NOTHING", [id, opts.vertical]).catch(() => {});
  return id!;
}

/** Link an investor row to its organisation in the group master. */
export async function linkInvestor(investorId: string, by = "system") {
  const r = (await query("SELECT id, name, city, website, client_id FROM investors WHERE id=$1", [investorId])).rows[0];
  if (!r || r.client_id) return r?.client_id || null;
  const cid = await orgClientFor(r.name, { vertical: "ib", source: "IB investor master", city: r.city, website: r.website }, by);
  if (cid) await query("UPDATE investors SET client_id=$2 WHERE id=$1", [investorId, cid]);
  return cid;
}

/** Start-up backfill (idempotent): people for every company person, investors linked to the master, lenders matched by name. */
export async function syncParties() {
  const cps = (await query("SELECT id FROM company_people WHERE person_id IS NULL ORDER BY created_at LIMIT 5000")).rows;
  for (const r of cps) await linkCompanyPerson(r.id).catch(() => {});
  const unlinked = (await query("SELECT id, pan, email, mobile FROM people WHERE client_id IS NULL LIMIT 5000")).rows;
  for (const p of unlinked) {
    const cid = await individualClientFor({ pan: pan(p.pan), email: em(p.email), mobile: mob(p.mobile) }).catch(() => null);
    if (cid) await query("UPDATE people SET client_id=$2 WHERE id=$1", [p.id, cid]);
  }
  const inv = (await query("SELECT id FROM investors WHERE client_id IS NULL").catch(() => ({ rows: [] as any[] }))).rows;
  for (const r of inv) await linkInvestor(r.id).catch(() => {});
  await query(`UPDATE ib_deal_lenders l SET lender_client_id = c.id FROM clients c
                WHERE l.lender_client_id IS NULL AND COALESCE(c.status,'') <> 'Merged' AND length(${NORM("l.lender_name")}) >= 3
                  AND ${NORM("c.name")} = ${NORM("l.lender_name")}`).catch(() => {});
  return { companyPeople: cps.length, investors: inv.length };
}

// ── The party view: every relationship this user may see ──
const V_NAME: Record<string, string> = Object.fromEntries(VERTICALS.map(v => [v.id, v.name]));
const DESK: Record<string, string> = { ib_eq: "Equity Fundraising", ib_debt: "Debt Syndication", ib_re: "Real Estate Debt", ib_ecm: "ECM & Merchant Banking" };

export async function partyView(clientId: string) {
  const c = (await query(`SELECT c.id, c.client_code, c.name, c.type, c.category, c.kyc_status, c.cin, c.status, u.name AS rm_name,
                                 array_agg(DISTINCT cv.vertical) FILTER (WHERE cv.vertical IS NOT NULL) AS verticals
                            FROM clients c LEFT JOIN users u ON u.id = COALESCE(c.relationship_owner_id, c.rm_id) LEFT JOIN client_verticals cv ON cv.client_id = c.id
                           WHERE c.id=$1 GROUP BY c.id, u.name`, [clientId])).rows[0];
  if (!c) return null;
  const mine = await visibleIds();                       // businesses this user may see (AMC only for AMC users)
  const canIB = mine.includes("ib");
  const verts: string[] = (c.verticals || []).map((v: string) => String(v).toLowerCase());
  if (verts.length && !verts.some(v => mine.includes(v))) return { hidden: true };
  const rel: any[] = [];

  // Client of a business line
  const counts = (await query(`SELECT vertical, COUNT(*) FILTER (WHERE t='lead')::int leads, COUNT(*) FILTER (WHERE t='deal')::int deals FROM (
      SELECT vertical, 'lead' t FROM leads WHERE client_id=$1 AND stage<>'deleted' UNION ALL SELECT vertical, 'deal' FROM deals WHERE client_id=$1 AND stage<>'deleted') x GROUP BY vertical`, [clientId])).rows;
  for (const v of verts) {
    if (!mine.includes(v)) continue;
    const n = counts.find(x => x.vertical === V_NAME[v]) || { leads: 0, deals: 0 };
    rel.push({ business: V_NAME[v] || v, vertical: v, role: v === "ib" ? "Company / Issuer" : "Client",
      summary: [n.leads ? `${n.leads} opportunit${n.leads === 1 ? "y" : "ies"}` : null, n.deals ? `${n.deals} deal${n.deals === 1 ? "" : "s"}` : null, c.kyc_status && v !== "ib" ? `KYC ${c.kyc_status}` : null].filter(Boolean).join(" · ") || "No open business yet" });
  }
  const otherBusinesses = verts.filter(v => !mine.includes(v) && v !== "amc").length;   // identity is group-wide; details are not (AMC never shown)

  if (canIB) {
    // IB desks on this company (issuer)
    const desks = (await query(`SELECT business_line, COUNT(*)::int n FROM leads WHERE client_id=$1 AND stage<>'deleted' AND business_line LIKE 'ib_%' GROUP BY business_line`, [clientId])).rows;
    const ibRow = rel.find(r => r.vertical === "ib");
    if (desks.length) {
      const s = desks.map(d => `${DESK[d.business_line] || d.business_line}: ${d.n}`).join(" · ");
      if (ibRow) ibRow.summary = s; else rel.push({ business: "Investment Banking", vertical: "ib", role: "Company / Issuer", summary: s });
    }
    // IB investor
    const inv = (await query("SELECT id, investor_type, ticket_min_cr, ticket_max_cr, sectors, relationship, (SELECT COUNT(*)::int FROM roadshow_meetings r WHERE r.investor_id=i.id) AS meetings FROM investors i WHERE client_id=$1", [clientId]).catch(() => ({ rows: [] as any[] }))).rows;
    for (const i of inv) rel.push({ business: "Investment Banking", vertical: "ib", role: "Investor", link: { kind: "investor", id: i.id },
      summary: [i.investor_type, (i.ticket_min_cr || i.ticket_max_cr) ? `ticket ₹${i.ticket_min_cr ?? "?"}–${i.ticket_max_cr ?? "?"} Cr` : null, i.relationship, i.meetings ? `${i.meetings} roadshow meeting${i.meetings === 1 ? "" : "s"}` : null].filter(Boolean).join(" · ") });
    // IB lender
    const len = (await query(`SELECT COUNT(DISTINCT l.lead_id)::int deals, string_agg(DISTINCT l.status, ', ') statuses FROM ib_deal_lenders l JOIN leads d ON d.id=l.lead_id AND d.stage<>'deleted'
                               WHERE l.lender_client_id=$1 OR (l.lender_client_id IS NULL AND ${NORM("l.lender_name")} = ${NORM("$2::text")})`, [clientId, c.name])).rows[0];
    if (len?.deals) rel.push({ business: "Investment Banking", vertical: "ib", role: "Lender", summary: `Lender on ${len.deals} deal${len.deals === 1 ? "" : "s"}${len.statuses ? ` · ${len.statuses}` : ""}` });
  }

  // an organisation that is only an IB investor / lender (no IB opportunities or mandates) isn't an issuer
  const ibIdx = rel.findIndex(r => r.vertical === "ib" && r.role === "Company / Issuer");
  if (ibIdx >= 0 && rel[ibIdx].summary === "No open business yet" && rel.some(r => r.role === "Investor" || r.role === "Lender")) rel.splice(ibIdx, 1);

  // People at this company — each with their other roles in the group
  const people = (await query(
    `SELECT cp.id, cp.name, cp.designation, cp.role_type, cp.person_id, p.client_id AS person_client_id, pc.name AS person_client_name, pc.client_code AS person_client_code,
            (SELECT array_agg(DISTINCT vv.vertical) FROM client_verticals vv WHERE vv.client_id = p.client_id) AS person_client_verticals,
            (SELECT json_agg(json_build_object('company_id', o.client_id, 'company', oc.name, 'designation', o.designation)) FROM company_people o JOIN clients oc ON oc.id=o.client_id
              WHERE o.person_id = cp.person_id AND o.client_id <> cp.client_id) AS other_companies
       FROM company_people cp LEFT JOIN people p ON p.id=cp.person_id LEFT JOIN clients pc ON pc.id=p.client_id
      WHERE cp.client_id=$1 ORDER BY cp.is_key DESC, cp.name`, [clientId])).rows.map((r: any) => {
        const pv: string[] = (r.person_client_verticals || []).map((x: string) => String(x).toLowerCase());
        const seeClient = r.person_client_id && (!pv.length || pv.some(v => mine.includes(v)));
        return { id: r.id, name: r.name, designation: r.designation, role_type: r.role_type, person_id: r.person_id,
          also_client: r.person_client_id ? (seeClient ? { id: r.person_client_id, name: r.person_client_name, code: r.person_client_code, businesses: pv.filter(v => mine.includes(v)).map(v => V_NAME[v]) } : { hidden: true }) : null,
          other_companies: r.other_companies || [] };
      });

  // This client is a person who also holds roles at companies
  const rolesAt = (await query(`SELECT cp.client_id AS company_id, co.name AS company, cp.designation, cp.role_type FROM people p JOIN company_people cp ON cp.person_id=p.id JOIN clients co ON co.id=cp.client_id
                                 WHERE p.client_id=$1 ORDER BY co.name`, [clientId])).rows;

  return { party: { id: c.id, code: c.client_code, name: c.name, type: c.type, category: c.category, cin: c.cin, rm: c.rm_name }, relationships: rel, other_businesses: otherBusinesses, people, roles_at_companies: rolesAt };
}
