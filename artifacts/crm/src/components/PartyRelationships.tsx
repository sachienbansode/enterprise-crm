import { useEffect, useState } from "react";
import { Network, Building2, User, ChevronRight } from "lucide-react";
import { openRecord } from "../lib/openRecord";

// One identity, a relationship per business: everything this user may see about a party across the group —
// which businesses deal with it and in what role (client, issuer, investor, lender), and who its people are elsewhere.
type Rel = { business: string; vertical: string; role: string; summary: string };
type Person = { id: string; name: string; designation?: string; role_type?: string; also_client: null | { hidden?: boolean; id?: string; name?: string; code?: string; businesses?: string[] }; other_companies: { company_id: string; company: string; designation?: string }[] };
type View = { party: any; relationships: Rel[]; other_businesses: number; people: Person[]; roles_at_companies: { company_id: string; company: string; designation?: string; role_type?: string }[] };

const ROLE_CLS: Record<string, string> = {
  "Client": "bg-blue-600", "Company / Issuer": "bg-amber-600", "Investor": "bg-emerald-600", "Lender": "bg-violet-600",
};
const openCompany = (id: string) => window.dispatchEvent(new CustomEvent("company:open", { detail: { id } }));
const openClient = (id: string) => openRecord("client", { id });

export function useParty(clientId?: string | null) {
  const [v, setV] = useState<View | null>(null);
  useEffect(() => {
    if (!clientId) return; let live = true;
    fetch(`/api/parties/${clientId}`).then(r => (r.ok ? r.json() : null)).then(d => { if (live) setV(d); }).catch(() => {});
    return () => { live = false; };
  }, [clientId]);
  return v;
}

/** "Across the group" card — relationships per business + this person's roles at companies. */
export default function PartyRelationships({ clientId, dark, compact }: { clientId?: string | null; dark?: boolean; compact?: boolean }) {
  const v = useParty(clientId);
  if (!v) return null;
  const rels = v.relationships || [];
  const roles = v.roles_at_companies || [];
  const linkedPeople = (v.people || []).filter(p => p.also_client || p.other_companies.length);
  if (!rels.length && !roles.length && !v.other_businesses && !linkedPeople.length) return null;
  const box = dark ? "border-gray-800 bg-gray-900/60" : "border-slate-200 bg-slate-50";
  const muted = dark ? "text-gray-400" : "text-slate-500", text = dark ? "text-gray-100" : "text-slate-900";
  return (
    <div className={`rounded-xl border ${box} p-3 space-y-2`}>
      <div className={`flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wide ${muted}`}><Network className="w-3.5 h-3.5" />Across the Group</div>
      {rels.map((r, i) => (
        <div key={i} className="flex items-start gap-2 text-[12.5px]">
          <span className={`flex-shrink-0 text-[10px] font-semibold text-white px-1.5 py-0.5 rounded ${ROLE_CLS[r.role] || "bg-slate-500"}`}>{r.role}</span>
          <div className="min-w-0"><span className={`font-semibold ${text}`}>{r.business}</span> <span className={muted}>— {r.summary}</span></div>
        </div>
      ))}
      {v.other_businesses > 0 && <div className={`text-[11.5px] ${muted}`}>+ {v.other_businesses} other business{v.other_businesses === 1 ? "" : "es"} in the group also deal{v.other_businesses === 1 ? "s" : ""} with this {/^individual/i.test(v.party?.type || "") ? "person" : "party"} (details are theirs).</div>}
      {roles.length > 0 && (
        <div className="pt-1 space-y-1">
          <div className={`text-[11px] font-semibold ${muted}`}>Also at companies</div>
          {roles.map((r, i) => (
            <button key={i} onClick={() => openCompany(r.company_id)} className={`w-full flex items-center gap-2 text-left text-[12.5px] ${text} hover:underline`}>
              <Building2 className="w-3.5 h-3.5 flex-shrink-0 text-amber-600" /><span className="min-w-0 truncate"><b>{r.designation || r.role_type || "Person"}</b> at {r.company}</span><ChevronRight className={`w-3.5 h-3.5 ml-auto ${muted}`} />
            </button>
          ))}
        </div>
      )}
      {!compact && linkedPeople.length > 0 && (
        <div className="pt-1 space-y-1">
          <div className={`text-[11px] font-semibold ${muted}`}>Its people elsewhere in the group</div>
          {linkedPeople.map(p => <PersonLinks key={p.id} p={p} dark={dark} />)}
        </div>
      )}
    </div>
  );
}

/** Badges for one company person: also a client · also at other companies. */
export function PersonLinks({ p, dark, inline }: { p: Person; dark?: boolean; inline?: boolean }) {
  const muted = dark ? "text-gray-400" : "text-slate-500", text = dark ? "text-gray-100" : "text-slate-900";
  if (!p.also_client && !p.other_companies.length) return null;
  return (
    <div className={`${inline ? "" : "text-[12.5px]"} flex flex-wrap items-center gap-1.5`}>
      {!inline && <span className={`font-semibold ${text}`}><User className="w-3.5 h-3.5 inline -mt-0.5 mr-1" />{p.name}</span>}
      {p.also_client && (p.also_client.hidden
        ? <span className={`text-[10.5px] px-1.5 py-0.5 rounded border ${dark ? "border-gray-700" : "border-slate-300"} ${muted}`}>Client of another business</span>
        : <button onClick={(e) => { e.stopPropagation(); openClient(p.also_client!.id!); }} className="text-[10.5px] px-1.5 py-0.5 rounded bg-blue-600 text-white">Also a client{p.also_client.businesses?.length ? ` · ${p.also_client.businesses.join(", ")}` : ""}</button>)}
      {p.other_companies.map((o, i) => (
        <button key={i} onClick={(e) => { e.stopPropagation(); openCompany(o.company_id); }} className="text-[10.5px] px-1.5 py-0.5 rounded bg-amber-600/90 text-white">Also {o.designation ? `${o.designation} at` : "at"} {o.company}</button>
      ))}
    </div>
  );
}
