// Investment Banking opportunities live on the four desks (business_line ib_eq / ib_debt / ib_re / ib_ecm).
// An IB opportunity saved without a desk (older "New opportunity" form on Company 360, voice "IB lead", imports) was invisible:
// not on any desk list or desk search. adoptIbLead() puts it on the right desk; adoptLooseIbLeads() fixes existing ones at start-up.
import { query } from "./db";

const STAGE: Record<string, Record<string, string>> = {   // old generic IB stage → desk stage
  ib_ecm: { identified: "identified", contacted: "identified", qualified: "meeting", meeting: "meeting", pitch: "pitch", negotiation: "negotiation", mandate: "mandate", execution: "execution", closed: "closed", lost: "lost" },
  ib_eq: { identified: "research", contacted: "initial_meeting", qualified: "initial_meeting", meeting: "initial_meeting", pitch: "advanced", negotiation: "advanced", mandate: "mandate", execution: "outreach", closed: "fees", lost: "lost" },
  ib_debt: { identified: "identified", contacted: "contacted", qualified: "contacted", meeting: "borrower_meeting", pitch: "borrower_meeting", negotiation: "borrower_meeting", mandate: "mandate", execution: "outreach", closed: "disbursed", lost: "lost" },
  ib_re: { identified: "lead", contacted: "lead", qualified: "lead", meeting: "lead", pitch: "lead", negotiation: "lead", mandate: "mandate", execution: "teaser", closed: "disbursement", lost: "lost" },
};

/** Which desk an IB opportunity belongs to, from its product / deal type / name. */
export function guessDesk(l: { product?: string | null; deal_type?: string | null; opportunity_type?: string | null; name?: string | null }): string {
  const t = [l.product, l.deal_type, l.opportunity_type, l.name].filter(Boolean).join(" ").toLowerCase();
  if (/\b(ipo|qip|ofs|rights|fpo|sme ipo|buy-?back|open offer|delist|ecm|merchant bank|pre-ipo listing)\b/.test(t)) return "ib_ecm";
  if (/real estate|realty|\blrd\b|construction finance|project finance.*(residential|commercial)|developer/.test(t)) return "ib_re";
  if (/\b(debt|loan|ncd|bond|term loan|working capital|structured|refinanc|credit|syndicat|lender|nbfc funding)\b/.test(t)) return "ib_debt";
  return "ib_eq";
}

export async function adoptIbLead(id: string, desk?: string, by = "System"): Promise<string | null> {
  const l = (await query("SELECT id, lead_code, name, stage, product, deal_type, opportunity_type, business_line, vertical FROM leads WHERE id=$1", [id])).rows[0];
  if (!l || l.vertical !== "Investment Banking" || (l.business_line && l.business_line.startsWith("ib_"))) return null;
  const line = desk && STAGE[desk] ? desk : guessDesk(l);
  const valid = (await query("SELECT stage_id FROM pipeline_stages WHERE entity='lead' AND vertical=$1 AND is_active ORDER BY sort_order", [line])).rows.map((r: any) => r.stage_id);
  const want = STAGE[line][l.stage] || l.stage;
  const stage = valid.includes(want) ? want : valid[0] || l.stage;
  // the desk's own code series (ECM-…, EQ-…, DS-…, RE-…), like records created on the desk
  const prefix = ({ ib_eq: "EQ", ib_debt: "DS", ib_re: "RE", ib_ecm: "ECM" } as any)[line];
  const n = (await query(`SELECT COALESCE(MAX(NULLIF(regexp_replace(lead_code, '^${prefix}-', ''), lead_code)::int), 1000) AS m FROM leads WHERE lead_code ~ '^${prefix}-[0-9]+$'`)).rows[0].m;
  const code = `${prefix}-${Number(n) + 1}`;
  await query("UPDATE leads SET business_line=$2, stage=$3, lead_code=$4, updated_at=now() WHERE id=$1", [id, line, stage, code]);
  const table = ({ ib_eq: "ib_equity_opportunities", ib_debt: "ib_debt_mandates", ib_re: "ib_re_deals", ib_ecm: "ib_ecm_opportunities" } as any)[line];
  await query(`INSERT INTO ${table} (lead_id) VALUES ($1) ON CONFLICT (lead_id) DO NOTHING`, [id]).catch(() => {});
  await query(`INSERT INTO interactions (type, lead_id, client_id, vertical, title, summary, source, created_by_name)
               SELECT 'Note', l.id, l.client_id, l.vertical, 'Placed on desk', $2, 'system', $3 FROM leads l WHERE l.id=$1`,
    [id, `Opportunity ${l.lead_code} → ${code}, placed on the ${({ ib_eq: "Equity Fundraising", ib_debt: "Debt Syndication", ib_re: "Real Estate Debt", ib_ecm: "ECM & Merchant Banking" } as any)[line]} desk (stage ${stage}).`, by]).catch(() => {});
  return line;
}

export async function adoptLooseIbLeads() {
  const ids = (await query("SELECT id FROM leads WHERE vertical='Investment Banking' AND (business_line IS NULL OR business_line NOT LIKE 'ib\\_%') AND stage <> 'deleted'")).rows;
  for (const r of ids) await adoptIbLead(r.id).catch(e => console.error("[ib-adopt]", r.id, e.message));
  if (ids.length) console.log(`[ib-adopt] ${ids.length} IB opportunities placed on desks`);
}
