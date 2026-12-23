import { useEffect, useState } from "react";
import { Upload, X, Download, Loader2, CheckCircle2, AlertTriangle, FileSpreadsheet } from "lucide-react";
import { canExportCsv } from "../lib/rolePages";
import { appToast } from "../lib/dialog";

// Bulk upload (data migration) — admins and vertical admins. Template → fill in Excel → Save As CSV → Check → Import.
// Each row goes through the same rules as the form (duplicates, required fields, lists), and history / audit are recorded.
export function BulkImportButton({ type, label = "Upload", className }: { type?: string; label?: string; className?: string }) {
  const [open, setOpen] = useState(false);
  if (!canExportCsv()) return null;
  return <>
    <button onClick={() => setOpen(true)} title="Bulk upload from a CSV file (admins)" aria-label="Bulk upload"
      className={className || "text-xs px-3 py-1.5 rounded-lg border border-slate-200 dark:border-gray-700 text-slate-600 dark:text-gray-300 hover:bg-slate-50 dark:hover:bg-gray-800 flex items-center gap-1.5 flex-shrink-0"}>
      <Upload className="w-3.5 h-3.5" />{label}</button>
    {open && <BulkImport initial={type} onClose={() => setOpen(false)} />}
  </>;
}

export default function BulkImport({ initial, onClose }: { initial?: string; onClose: () => void }) {
  const [types, setTypes] = useState<{ id: string; label: string }[]>([]);
  const [type, setType] = useState(initial || "");
  const [file, setFile] = useState<{ name: string; text: string } | null>(null);
  const [res, setRes] = useState<any>(null); const [busy, setBusy] = useState<"" | "check" | "import">("");
  useEffect(() => { fetch("/api/import/types").then(r => r.json()).then(d => { setTypes(d.types || []); if (!initial && d.types?.[0]) setType(d.types[0].id); }).catch(() => {}); }, [initial]);
  useEffect(() => { setRes(null); }, [type, file]);

  const template = async () => {
    const r = await fetch(`/api/import/template/${encodeURIComponent(type)}`); if (!r.ok) return appToast("Template not available", "error");
    const a = document.createElement("a"); a.href = URL.createObjectURL(await r.blob()); a.download = `import-${type.replace(":", "-")}-template.csv`; a.click();
  };
  const pickFile = (f?: File) => {
    if (!f) return; if (!/\.csv$/i.test(f.name)) return appToast("Save the sheet as CSV first (Excel: File → Save As → CSV UTF-8)", "error");
    if (f.size > 20 * 1048576) return appToast("File too large (max 20 MB)", "error");
    const fr = new FileReader(); fr.onload = () => setFile({ name: f.name, text: String(fr.result || "") }); fr.readAsText(f, "utf-8");
  };
  const run = async (dry: boolean) => {
    if (!file) return; setBusy(dry ? "check" : "import");
    try {
      const r = await fetch(`/api/import/${encodeURIComponent(type)}`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ csv: file.text, dry_run: dry, filename: file.name }) });
      const d = await r.json(); if (!r.ok) throw new Error(d.error || "Upload failed");
      setRes(d); if (!dry) { appToast(`${d.ok} imported${d.failed ? `, ${d.failed} skipped` : ""}`, d.failed ? "info" : "success"); window.dispatchEvent(new CustomEvent("company:changed")); }
    } catch (e: any) { appToast(e.message, "error"); } finally { setBusy(""); }
  };
  const errorReport = () => {
    const rows = (res?.results || []).filter((r: any) => !r.ok).map((r: any) => `${r.row},"${(r.errors || []).join("; ").replace(/"/g, '""')}"`);
    const a = document.createElement("a"); a.href = URL.createObjectURL(new Blob(["\uFEFFRow,Problem\r\n" + rows.join("\r\n")], { type: "text/csv" })); a.download = "import-problems.csv"; a.click();
  };
  const sel = "w-full px-3 py-2 rounded-lg border border-gray-200 dark:border-gray-700 bg-white dark:bg-gray-800 text-sm text-gray-900 dark:text-white";
  return (
    <div className="fixed inset-0 z-[85] bg-black/40 flex items-end sm:items-center justify-center" onMouseDown={e => { if (e.target === e.currentTarget) onClose(); }}>
      <div role="dialog" aria-label="Bulk upload" className="w-full sm:max-w-2xl max-h-[92vh] overflow-y-auto bg-white dark:bg-gray-900 rounded-t-2xl sm:rounded-2xl p-4 space-y-3">
        <div className="flex items-center gap-2"><FileSpreadsheet className="w-5 h-5 text-emerald-600" /><div className="flex-1"><div className="font-semibold text-gray-900 dark:text-white">Bulk upload</div>
          <div className="text-xs text-gray-500">For migrating existing data. Rows follow the same rules as the forms.</div></div>
          <button onClick={onClose} aria-label="Close" className="p-1.5 text-gray-500"><X className="w-4 h-4" /></button></div>
        <ol className="text-xs text-gray-600 dark:text-gray-300 list-decimal pl-5 space-y-0.5">
          <li>Pick what to upload and download the template (row 2 is an example, row 3 lists allowed values — delete both).</li>
          <li>Fill it in Excel, then <b>File → Save As → CSV UTF-8</b>.</li><li>Choose the file, <b>Check</b> it, fix any problems, then <b>Import</b>.</li></ol>
        <div className="flex flex-col sm:flex-row gap-2">
          <select value={type} onChange={e => setType(e.target.value)} className={sel} aria-label="What to upload">{types.map(t => <option key={t.id} value={t.id}>{t.label}</option>)}</select>
          <button onClick={template} disabled={!type} className="px-3 py-2 rounded-lg border border-gray-200 dark:border-gray-700 text-sm text-gray-700 dark:text-gray-200 flex items-center justify-center gap-1.5 whitespace-nowrap"><Download className="w-4 h-4" />Template</button>
        </div>
        <label className="block border-2 border-dashed border-gray-200 dark:border-gray-700 rounded-xl p-4 text-center cursor-pointer hover:border-emerald-500"
          onDragOver={e => e.preventDefault()} onDrop={e => { e.preventDefault(); pickFile(e.dataTransfer.files?.[0]); }}>
          <input type="file" accept=".csv,text/csv" className="hidden" onChange={e => pickFile(e.target.files?.[0] || undefined)} />
          <Upload className="w-5 h-5 mx-auto text-gray-400" /><div className="text-sm text-gray-700 dark:text-gray-200 mt-1">{file ? file.name : "Choose or drop a CSV file"}</div>
          {file && <div className="text-xs text-gray-500">{Math.max(0, file.text.split(/\r?\n/).filter(Boolean).length - 1)} data rows</div>}
        </label>
        <div className="flex gap-2">
          <button onClick={() => run(true)} disabled={!file || !!busy} className="flex-1 py-2.5 rounded-xl border border-emerald-600 text-emerald-700 dark:text-emerald-400 text-sm font-semibold flex items-center justify-center gap-2 disabled:opacity-50">{busy === "check" && <Loader2 className="w-4 h-4 animate-spin" />}Check</button>
          <button onClick={() => run(false)} disabled={!file || !!busy || !res?.dry_run || !res?.ok} className="flex-1 py-2.5 rounded-xl bg-emerald-600 text-white text-sm font-semibold flex items-center justify-center gap-2 disabled:opacity-50">{busy === "import" && <Loader2 className="w-4 h-4 animate-spin" />}Import {res?.dry_run ? `${res.ok} valid row${res.ok === 1 ? "" : "s"}` : ""}</button>
        </div>
        {res && <div className="space-y-2">
          <div className="flex items-center gap-3 text-sm flex-wrap">
            <span className="flex items-center gap-1 text-emerald-600"><CheckCircle2 className="w-4 h-4" />{res.ok} {res.dry_run ? "ready" : "imported"}</span>
            {res.failed > 0 && <span className="flex items-center gap-1 text-red-600"><AlertTriangle className="w-4 h-4" />{res.failed} with problems{res.dry_run ? " (skipped on import)" : " (skipped)"}</span>}
            {res.failed > 0 && <button onClick={errorReport} className="text-xs text-blue-600 underline">Download problems</button>}
          </div>
          {res.unknown_columns?.length > 0 && <div className="text-xs text-amber-600">Columns ignored (not in the template): {res.unknown_columns.join(", ")}</div>}
          <div className="max-h-64 overflow-y-auto rounded-lg border border-gray-200 dark:border-gray-800 text-xs">
            {res.results.filter((r: any) => !r.ok || !res.dry_run).slice(0, 300).map((r: any) => (
              <div key={r.row} className={`flex gap-2 px-3 py-1.5 border-b border-gray-100 dark:border-gray-800 ${r.ok ? "" : "bg-red-50/60 dark:bg-red-900/10"}`}>
                <span className="w-14 text-gray-500 flex-shrink-0">Row {r.row}</span>
                <span className={r.ok ? "text-emerald-700 dark:text-emerald-400" : "text-red-700 dark:text-red-300"}>{r.ok ? `Created ${r.created || ""}` : (r.errors || []).join(" · ")}</span>
              </div>))}
            {res.dry_run && !res.failed && <div className="px-3 py-2 text-emerald-700">All rows look good — press Import.</div>}
          </div>
        </div>}
      </div>
    </div>
  );
}
