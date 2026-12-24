// "Last updated" for lists: when (relative for today / yesterday) and by whom — newest first in every list.
export function updatedText(at?: string | null) {
  if (!at) return "—";
  const d = new Date(at), now = new Date(); const mins = Math.round((now.getTime() - d.getTime()) / 60000);
  if (mins < 1) return "just now"; if (mins < 60) return `${mins} min ago`;
  const sameDay = d.toDateString() === now.toDateString();
  const t = d.toLocaleTimeString("en-IN", { hour: "2-digit", minute: "2-digit" });
  if (sameDay) return `Today, ${t}`;
  const y = new Date(now); y.setDate(now.getDate() - 1); if (d.toDateString() === y.toDateString()) return `Yesterday, ${t}`;
  return d.toLocaleDateString("en-IN", { day: "2-digit", month: "short", year: d.getFullYear() === now.getFullYear() ? undefined : "2-digit" }) + `, ${t}`;
}
export default function UpdatedCell({ at, by, inline }: { at?: string | null; by?: string | null; inline?: boolean }) {
  const full = at ? new Date(at).toLocaleString("en-IN") : "";
  if (inline) return <span className="text-[11px] text-slate-500 dark:text-gray-400" title={full}>Updated {updatedText(at)}{by ? ` · ${by}` : ""}</span>;
  return (
    <div className="leading-tight whitespace-nowrap" title={full}>
      <div className="text-[12px] text-slate-700 dark:text-gray-200">{updatedText(at)}</div>
      {by && <div className="text-[11px] text-slate-500 dark:text-gray-400 truncate max-w-[140px]">by {by}</div>}
    </div>
  );
}

/** Record footer: "Created … by A · last updated … by B" — one name when the same person did both. */
export function RecordStamp({ createdAt, createdBy, updatedAt, updatedBy, className = "" }: { createdAt?: string | null; createdBy?: string | null; updatedAt?: string | null; updatedBy?: string | null; className?: string }) {
  const f = (s?: string | null) => (s ? new Date(s).toLocaleString("en-IN", { day: "2-digit", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" }) : "");
  const by = updatedBy || createdBy; const same = !!by && by === createdBy;
  if (!createdAt && !updatedAt) return null;
  return <div className={`text-[11.5px] text-slate-400 ${className}`} data-record-stamp>
    {createdAt && <>Created {f(createdAt)}{!same && createdBy ? ` by ${createdBy}` : ""}</>}
    {updatedAt && <>{createdAt ? " · " : ""}last updated {f(updatedAt)}{by ? ` by ${by}` : ""}</>}
  </div>;
}
