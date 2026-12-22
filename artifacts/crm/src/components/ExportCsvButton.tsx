import { useState } from "react";
import { Download, Loader2 } from "lucide-react";
import { canExportCsv } from "../lib/rolePages";
import { appToast } from "../lib/dialog";

// "Download CSV" for list screens — shown to admins and vertical admins only; the server checks the role again, masks PII
// (e-mail, mobile, PAN, Aadhaar, date of birth, address, account numbers) and records the download in the audit log.
//   <ExportCsvButton screen="clients" params={{ vertical: "ib", search }} />   → GET /api/export/clients?…
//   <ExportCsvButton url="/api/lines/ib_eq/export.csv?view=all" filename="…" />  → a screen's own export
//   <ExportCsvButton rows={{ screen, head, rows }} filename="…" />              → a list built in the browser
type Props = { screen?: string; params?: Record<string, any>; url?: string; rows?: { screen: string; head: string[]; rows: any[][] }; filename?: string; label?: string; className?: string; iconOnly?: boolean };

export async function downloadCsv(p: Props) {
  let r: Response;
  if (p.rows) r = await fetch("/api/export/rows", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ ...p.rows, filename: p.filename }) });
  else {
    const qs = new URLSearchParams(); Object.entries(p.params || {}).forEach(([k, v]) => { if (v != null && v !== "" && v !== "all") qs.set(k, String(v)); });
    r = await fetch(p.url || `/api/export/${p.screen}${qs.toString() ? `?${qs}` : ""}`);
  }
  if (!r.ok) { const j = await r.json().catch(() => ({})); throw new Error(j.error || `Download failed (${r.status})`); }
  const cd = r.headers.get("Content-Disposition") || "", name = cd.match(/filename="([^"]+)"/)?.[1] || p.filename || "export.csv";
  const a = document.createElement("a"); a.href = URL.createObjectURL(await r.blob()); a.download = name; document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 5000);
}

export default function ExportCsvButton(p: Props) {
  const [busy, setBusy] = useState(false);
  if (!canExportCsv()) return null;
  const go = async () => {
    setBusy(true);
    try { await downloadCsv(p); appToast("CSV downloaded — personal details are masked", "success"); }
    catch (e: any) { appToast(e.message || "Download failed", "error"); } finally { setBusy(false); }
  };
  return (
    <button onClick={go} disabled={busy} title="Download CSV (personal details masked) — admins only" aria-label="Download CSV"
      className={p.className || "text-xs px-3 py-1.5 rounded-lg border border-slate-200 dark:border-gray-700 text-slate-600 dark:text-gray-300 hover:bg-slate-50 dark:hover:bg-gray-800 flex items-center gap-1.5 flex-shrink-0 disabled:opacity-60"}>
      {busy ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Download className="w-3.5 h-3.5" />}{!p.iconOnly && (p.label || "Download CSV")}
    </button>
  );
}
