import { useEffect, useState } from "react";
import { X, Send, Mail, Copy, ExternalLink, CheckCircle2, Loader2, History } from "lucide-react";
import { appToast } from "../lib/dialog";

// E-mail a contact from anywhere: window "email:compose" { to, to_name, client_id, client_name, lead_id, deal_id, subject }.
// Send from the CRM (firm mailbox, replies come to you, you're copied, logged in history), or open it in Outlook / your mail app.
// Replaces bare mailto: links, which do nothing when no mail app is set up on the computer.
export type EmailDraft = { to: string; to_name?: string; client_id?: string; client_name?: string; lead_id?: string; deal_id?: string; subject?: string; body?: string };
export const composeEmail = (d: EmailDraft) => window.dispatchEvent(new CustomEvent("email:compose", { detail: d }));

const TEMPLATES: { k: string; label: string; subject: (d: EmailDraft) => string; body: (d: EmailDraft, first: string) => string }[] = [
  { k: "intro", label: "Introduction", subject: d => `Introduction${d.client_name ? ` — ${d.client_name}` : ""}`,
    body: (_d, f) => `Dear ${f},\n\nGreetings from our team. I would like to introduce myself and explore how we can support you.\n\nCould we set up a short call this week at a time convenient to you?\n\n` },
  { k: "followup", label: "Follow-up after meeting", subject: () => "Thank you for your time — next steps",
    body: (_d, f) => `Dear ${f},\n\nThank you for meeting us. As discussed, the next steps are:\n\n1. \n2. \n\nPlease let me know if I have missed anything.\n\n` },
  { k: "docs", label: "Request documents", subject: () => "Documents required",
    body: (_d, f) => `Dear ${f},\n\nTo take this forward, could you please share the following:\n\n- \n- \n\nThank you.\n\n` },
  { k: "blank", label: "Blank", subject: d => d.subject || "", body: (_d, f) => `Dear ${f},\n\n` },
];

export default function EmailComposer() {
  const [d, setD] = useState<EmailDraft | null>(null);
  const [f, setF] = useState({ to: "", cc: "", subject: "", body: "", copyMe: true });
  const [st, setSt] = useState<{ configured: boolean; sender: string | null } | null>(null);
  const [busy, setBusy] = useState(false), [err, setErr] = useState(""), [opened, setOpened] = useState<string | null>(null);

  useEffect(() => {
    const h = (e: any) => {
      const x: EmailDraft = e.detail || { to: "" };
      const first = (x.to_name || "").trim().split(/\s+/)[0] || "Sir / Madam";
      const t = TEMPLATES[3];
      setD(x); setErr(""); setOpened(null);
      setF({ to: x.to || "", cc: "", subject: x.subject || t.subject(x), body: x.body || t.body(x, first), copyMe: true });
      fetch("/api/email/status").then(r => r.json()).then(setSt).catch(() => setSt({ configured: false, sender: null }));
    };
    window.addEventListener("email:compose", h); return () => window.removeEventListener("email:compose", h);
  }, []);
  useEffect(() => { const h = (e: KeyboardEvent) => { if (e.key === "Escape" && d) setD(null); }; window.addEventListener("keydown", h); return () => window.removeEventListener("keydown", h); }, [d]);
  if (!d) return null;

  const first = (d.to_name || "").trim().split(/\s+/)[0] || "Sir / Madam";
  const set = (k: string, v: any) => setF(p => ({ ...p, [k]: v }));
  const enc = encodeURIComponent;
  const canLog = !!(d.client_id || d.lead_id);

  const send = async () => {
    setBusy(true); setErr("");
    try {
      const r = await fetch("/api/email/send", { method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ to: f.to, cc: f.cc, subject: f.subject, body: f.body, copy_me: f.copyMe, to_name: d.to_name, client_id: d.client_id, lead_id: d.lead_id, deal_id: d.deal_id }) });
      const j = await r.json().catch(() => ({}));
      if (!r.ok) { setErr(j.error || `Could not send (${r.status})`); return; }
      appToast(j.logged ? "E-mail sent and added to history" : "E-mail sent", "success");
      window.dispatchEvent(new CustomEvent("quicklog:saved", { detail: {} }));
      setD(null);
    } catch { setErr("No connection — try again, or open it in Outlook."); } finally { setBusy(false); }
  };
  const openOutlook = () => { window.open(`https://outlook.office.com/mail/deeplink/compose?to=${enc(f.to)}${f.cc ? `&cc=${enc(f.cc)}` : ""}&subject=${enc(f.subject)}&body=${enc(f.body)}`, "_blank", "noopener"); setOpened("Outlook"); };
  const openApp = () => { window.location.href = `mailto:${f.to}?${f.cc ? `cc=${enc(f.cc)}&` : ""}subject=${enc(f.subject)}&body=${enc(f.body)}`; setOpened("mail app"); };
  const copy = async () => { try { await navigator.clipboard.writeText(`To: ${f.to}\nSubject: ${f.subject}\n\n${f.body}`); appToast("Copied — paste it into any mail app", "success"); setOpened("copied text"); } catch { appToast("Copy not allowed by the browser", "error"); } };
  const logIt = async () => {
    const r = await fetch("/api/email/log", { method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ to: f.to, to_name: d.to_name, subject: f.subject, body: f.body, via: opened, client_id: d.client_id, lead_id: d.lead_id, deal_id: d.deal_id }) }).catch(() => null);
    if (r?.ok) { appToast("Added to history", "success"); window.dispatchEvent(new CustomEvent("quicklog:saved", { detail: {} })); setD(null); } else appToast("Could not add to history", "error");
  };

  const inp = "w-full px-3 py-2.5 rounded-xl border border-gray-200 dark:border-gray-700 bg-white dark:bg-gray-800 text-sm text-gray-900 dark:text-white outline-none focus:ring-2 focus:ring-blue-500";
  return (
    <div className="fixed inset-0 z-[95] flex items-end sm:items-center justify-center bg-black/40" onMouseDown={e => { if (e.target === e.currentTarget) setD(null); }}>
      <div role="dialog" aria-label="Write an e-mail" className="w-full sm:max-w-xl max-h-[95vh] overflow-y-auto bg-white dark:bg-gray-900 rounded-t-2xl sm:rounded-2xl shadow-2xl">
        <div className="sticky top-0 z-10 flex items-center gap-2 px-4 py-3 border-b border-gray-100 dark:border-gray-800 bg-white dark:bg-gray-900">
          <Mail className="w-5 h-5 text-blue-600" />
          <div className="flex-1 min-w-0"><div className="text-[15px] font-bold text-gray-900 dark:text-white truncate">E-mail {d.to_name || f.to}</div>
            {d.client_name && <div className="text-xs text-gray-500 truncate">{d.client_name}</div>}</div>
          <button onClick={() => setD(null)} aria-label="Close" className="p-2 rounded-lg text-gray-500 hover:bg-gray-100 dark:hover:bg-gray-800"><X className="w-5 h-5" /></button>
        </div>

        {opened ? (
          <div className="p-5 space-y-4 text-center">
            <CheckCircle2 className="w-10 h-10 text-emerald-500 mx-auto" />
            <div className="text-sm text-gray-700 dark:text-gray-300">Opened in {opened}. After you send it there, add it to the record's history so the team can see it.</div>
            <div className="flex flex-col sm:flex-row gap-2 justify-center">
              {canLog && <button onClick={logIt} className="px-4 py-2.5 rounded-xl bg-blue-600 text-white text-sm font-semibold flex items-center justify-center gap-2"><History className="w-4 h-4" />I sent it — add to history</button>}
              <button onClick={() => setOpened(null)} className="px-4 py-2.5 rounded-xl border border-gray-200 dark:border-gray-700 text-sm text-gray-700 dark:text-gray-300">Back to the e-mail</button>
              <button onClick={() => setD(null)} className="px-4 py-2.5 rounded-xl text-sm text-gray-500">Close</button>
            </div>
          </div>
        ) : (
          <div className="p-4 space-y-3">
            <div className="flex gap-1.5 flex-wrap">
              {TEMPLATES.map(t => <button key={t.k} onClick={() => setF(p => ({ ...p, subject: t.subject(d), body: t.body(d, first) }))}
                className="text-xs px-2.5 py-1.5 rounded-full border border-gray-200 dark:border-gray-700 text-gray-600 dark:text-gray-300 hover:border-blue-400">{t.label}</button>)}
            </div>
            <label className="block"><span className="text-xs text-gray-500">To</span><input value={f.to} onChange={e => set("to", e.target.value)} inputMode="email" autoCapitalize="off" className={inp} /></label>
            <label className="block"><span className="text-xs text-gray-500">Cc (optional)</span><input value={f.cc} onChange={e => set("cc", e.target.value)} inputMode="email" autoCapitalize="off" placeholder="name@company.com, …" className={inp} /></label>
            <label className="block"><span className="text-xs text-gray-500">Subject</span><input value={f.subject} onChange={e => set("subject", e.target.value)} className={inp} /></label>
            <label className="block"><span className="text-xs text-gray-500">Message</span><textarea value={f.body} onChange={e => set("body", e.target.value)} rows={9} className={`${inp} resize-y`} /></label>
            {st?.configured && <label className="flex items-center gap-2 text-xs text-gray-600 dark:text-gray-400"><input type="checkbox" checked={f.copyMe} onChange={e => set("copyMe", e.target.checked)} />Copy me (replies come to my mailbox)</label>}
            {err && <div className="text-sm text-red-600 bg-red-50 dark:bg-red-900/20 rounded-lg px-3 py-2">{err}</div>}
            <div className="flex flex-col sm:flex-row gap-2 pt-1">
              {st?.configured !== false && (
                <button onClick={send} disabled={busy || !st} className="flex-1 px-4 py-2.5 rounded-xl bg-blue-600 hover:bg-blue-700 disabled:opacity-60 text-white text-sm font-semibold flex items-center justify-center gap-2">
                  {busy ? <Loader2 className="w-4 h-4 animate-spin" /> : <Send className="w-4 h-4" />}Send from CRM</button>)}
              <button onClick={openOutlook} className={`${st?.configured === false ? "flex-1 bg-blue-600 text-white font-semibold" : "border border-gray-200 dark:border-gray-700 text-gray-700 dark:text-gray-300"} px-4 py-2.5 rounded-xl text-sm flex items-center justify-center gap-2`}><ExternalLink className="w-4 h-4" />Open in Outlook</button>
              <button onClick={openApp} className="px-4 py-2.5 rounded-xl border border-gray-200 dark:border-gray-700 text-sm text-gray-700 dark:text-gray-300 flex items-center justify-center gap-2"><Mail className="w-4 h-4" />Mail app</button>
              <button onClick={copy} aria-label="Copy e-mail" className="px-3 py-2.5 rounded-xl border border-gray-200 dark:border-gray-700 text-gray-500 flex items-center justify-center"><Copy className="w-4 h-4" /></button>
            </div>
            <div className="text-[11px] text-gray-400">{st?.configured ? `Sent from ${st.sender || "the firm's mailbox"}; replies go to you.${canLog ? " Added to this record's history." : ""}` : st ? "Sending from the CRM isn't set up yet (Admin → Integrations → Email) — use Outlook or your mail app." : ""}</div>
          </div>
        )}
      </div>
    </div>
  );
}
