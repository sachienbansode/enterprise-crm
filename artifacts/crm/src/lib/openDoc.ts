import { appToast } from "./dialog";
// Open an uploaded document in a new browser tab (PDF, images, text show there; Word / Excel files the browser can't show are downloaded).
// The file is fetched with the user's session (header token), so a plain link would be refused — hence the blank tab first (no popup block), then the file.
const VIEWABLE = /\.(pdf|png|jpe?g|gif|webp|bmp|svg|txt|csv|json|html?|mp3|mp4|wav|m4a|webm)$/i;
export async function openDocument(doc: { id: string; name?: string }, opts: { download?: boolean } = {}) {
  const name = doc.name || "document";
  const view = !opts.download && VIEWABLE.test(name);
  const tab = view ? window.open("", "_blank") : null;
  if (tab) { tab.document.title = name; tab.document.body.innerHTML = `<p style="font:14px system-ui;color:#555;padding:24px">Opening ${name.replace(/[<&]/g, "")}…</p>`; }
  try {
    const r = await fetch(`/api/documents/${doc.id}/download${view ? "?inline=1" : ""}`);
    if (r.status === 422) { const j = await r.json(); tab?.close(); appToast(j.message || "This document can't be opened.", "error"); return; }
    if (!r.ok) throw new Error();
    const url = URL.createObjectURL(await r.blob());
    if (tab) tab.location.href = url;
    else { const a = document.createElement("a"); a.href = url; a.download = name; document.body.appendChild(a); a.click(); a.remove(); }
    setTimeout(() => URL.revokeObjectURL(url), 60_000);
  } catch { tab?.close(); appToast("Couldn't open the document.", "error"); }
}
