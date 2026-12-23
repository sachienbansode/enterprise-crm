import { pageOff } from "../lib/rolePages";
import { useEffect, useRef, useState } from "react";
import { Mic, Square, X, Sparkles, RefreshCw, AlertTriangle, CheckCircle2, Keyboard, AudioLines, CircleDashed, ChevronDown, ChevronUp, Compass } from "lucide-react";
import { activeVoiceTarget, onTargetsChange, setPendingVoice, takePendingVoice, peekPendingVoice, requestVoiceForm, startVoice, type VoiceResult, type VoiceRoute } from "../lib/voice";

// 🎤 Speak to fill — the one button and its sheet. Live words while speaking (the browser's own recognition, free), the clip transcribed
// on the server for accuracy, then the open form is filled and the sheet shows field → value → the words it came from. Nothing is saved here.

const MAX_SECS = 120;
const fmt = (s: number) => `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
const blobB64 = (b: Blob) => new Promise<string>((ok, bad) => { const r = new FileReader(); r.onload = () => ok(String(r.result).split(",")[1] || ""); r.onerror = bad; r.readAsDataURL(b); });

type Phase = "idle" | "recording" | "working" | "result" | "error" | "choose";

/** Small banner a form shows after a voice fill: which fields were filled. */
export function VoiceBanner({ result, onDismiss }: { result: VoiceResult | null; onDismiss: () => void }) {
  if (!result) return null;
  const all = result.allFields || result.fields;   // everything voice filled on this form so far (all rounds)
  const n = Object.keys(all).length;
  return (
    <div className="rounded-xl border border-violet-300 dark:border-violet-800 bg-violet-50 dark:bg-violet-950/40 px-3 py-2 text-[12.5px] text-violet-900 dark:text-violet-100 flex items-start gap-2">
      <Sparkles className="w-4 h-4 flex-shrink-0 mt-0.5 text-violet-600" />
      <div className="min-w-0 flex-1">
        {result.route && <div className="mb-1 text-sky-800 dark:text-sky-200"><b>Opened as {KIND[kindOf(result.route)] || result.route.label}{result.route.vertical ? ` · ${result.route.vertical}` : ""}</b>{result.route.reason ? ` — ${result.route.reason}` : ""}</div>}
        <b>Filled by voice — {n} field{n === 1 ? "" : "s"}:</b> {Object.values(all).map(f => f.label).join(", ") || "none"}.
        {result.missing.length > 0 && <span className="text-amber-700 dark:text-amber-300"> Still needed: {result.missing.join(", ")}.</span>} Check and save.
        {(result.pending?.length || 0) > 0 && (
          <button type="button" onClick={() => startVoice((result.pending || []).filter(p => p.required).length ? (result.pending || []).filter(p => p.required) : (result.pending || []).slice(0, 4))}
            className="mt-1.5 flex items-center gap-1.5 rounded-lg bg-violet-600 text-white px-2.5 py-1 text-[12px] font-semibold">
            <Mic className="w-3.5 h-3.5" />{result.missing.length ? `Speak to add: ${result.missing.slice(0, 3).join(", ")}` : `Speak to add more (${result.pending!.length} empty)`}
          </button>)}
      </div>
      <button onClick={onDismiss} className="p-0.5 opacity-60 hover:opacity-100" aria-label="Dismiss"><X className="w-3.5 h-3.5" /></button>
    </div>
  );
}

const KIND: Record<string, string> = { lead: "Lead / opportunity — not yet won", deal: "Deal — won or being executed", ib: "Investment Banking desk record", client: "Client master — no business yet" };
const kindOf = (r: VoiceRoute) => r.kind && KIND[r.kind] ? r.kind : r.target.startsWith("desk:") ? "ib" : r.target.startsWith("deal:") ? "deal" : r.target.startsWith("lead:") ? "lead" : r.target.startsWith("client") ? "client" : "";
/** Why NIYTRI Intelligence opened this form (speak from anywhere), with a one-tap switch to another form. */
function RoutePanel({ route, others, onPick }: { route: VoiceRoute; others: { id: string; label: string }[]; onPick: (id: string, label: string) => void }) {
  const [all, setAll] = useState(false);
  const k = kindOf(route);
  const alts = (route.alternatives || []).filter(a => a.id !== route.target);
  const rest = others.filter(o => o.id !== route.target && !alts.some(a => a.id === o.id));
  return (
    <div className="rounded-2xl border border-sky-200 dark:border-sky-900 bg-sky-50 dark:bg-sky-950/30 p-3 text-[12.5px] text-sky-950 dark:text-sky-100 space-y-1.5">
      <div className="flex items-start gap-2"><Compass className="w-4 h-4 mt-0.5 flex-shrink-0 text-sky-600" />
        <div className="min-w-0"><div><b>Opened:</b> {route.label}</div>
          <div className="flex flex-wrap gap-1.5 mt-1">{k && <span className="px-2 py-0.5 rounded-full bg-sky-600 text-white text-[11px] font-semibold">{KIND[k]}</span>}{route.vertical && <span className="px-2 py-0.5 rounded-full border border-sky-300 dark:border-sky-700 text-[11px]">{route.vertical}</span>}</div>
          {route.reason && <div className="mt-1"><b>Why:</b> {route.reason}</div>}</div></div>
      {(alts.length > 0 || rest.length > 0) && (
        <div className="flex flex-wrap items-center gap-1.5 pt-0.5"><span className="text-sky-800 dark:text-sky-300">Not right?</span>
          {alts.map(a => <button key={a.id} onClick={() => onPick(a.id, a.label)} className="px-2 py-1 rounded-lg bg-white dark:bg-gray-900 border border-sky-300 dark:border-sky-700 text-[12px]">{a.label}</button>)}
          {rest.length > 0 && (all ? rest.map(a => <button key={a.id} onClick={() => onPick(a.id, a.label)} className="px-2 py-1 rounded-lg bg-white dark:bg-gray-900 border border-slate-200 dark:border-gray-700 text-[12px]">{a.label}</button>)
            : <button onClick={() => setAll(true)} className="px-2 py-1 text-[12px] text-sky-700 dark:text-sky-300 underline">Other form…</button>)}
        </div>)}
    </div>
  );
}

/** The 🎤 button (header / anywhere). */
export function VoiceButton({ className = "", label = false }: { className?: string; label?: boolean }) {
  return (
    <button onClick={() => window.dispatchEvent(new CustomEvent("voice:start"))} title="Speak to fill (Ctrl+Space)" aria-label="Speak to fill"
      className={`flex items-center gap-1.5 rounded-lg bg-gradient-to-r from-fuchsia-600 to-violet-600 text-white hover:from-fuchsia-500 hover:to-violet-500 transition ${label ? "px-3 py-2 text-xs font-semibold" : "p-2"} ${className}`}>
      <AudioLines className="w-4 h-4" />{label && "Speak"}
    </button>
  );
}

// ── live checklist while speaking: which fields the words already seem to cover (a hint only — the real filling happens after Stop) ──
type CheckItem = { k: string; label: string; required: boolean; done: boolean; words: string[]; opts: string[]; re?: RegExp; amt?: boolean };
const STOP = new Set("the of and or to for in by on with a an from is are be name details date type status number value no yes current presently specific requirement other any if".split(" "));
const ALIAS: Record<string, string[]> = { email: ["email", "e-mail", "mail", "dot com"], phone: ["mobile", "phone", "number", "contact"], user: ["owner", "handle", "handling", "assign", "responsible"], company: ["company", "limited", "ltd", "pvt", "private"], client: ["client", "customer", "investor"], pct: ["percent"] };
const esc = (x: string) => x.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const emptyV = (v: any) => v == null || v === "" || (Array.isArray(v) && !v.length) || (typeof v === "object" && !Array.isArray(v) && !v.name && !v.id && !Object.keys(v).length);
function buildChecklist(t: ReturnType<typeof activeVoiceTarget>, done: Record<string, any>): CheckItem[] {
  if (!t) return [];
  const vals = t.getValues();
  return t.fields.filter(f => !f.k.startsWith("__") && !["tranches", "readonly", "computed"].includes(f.kind)).map(f => {
    const words = [...new Set([...f.label.toLowerCase().replace(/\(.*?\)/g, " ").split(/[^a-z]+/).filter(w => w.length >= 3 && !STOP.has(w)), ...(ALIAS[f.kind] || [])])];
    const opts = (f.options || []).map(o => (typeof o === "string" ? o : o.label)).filter(o => o && o.length >= 3 && o.length <= 40 && !/^(yes|no|other|none|n\/a)$/i.test(o));
    const all = [...words, ...opts.map(o => o.toLowerCase())].filter(Boolean);
    return { k: f.k, label: f.label, required: !!f.required, amt: f.kind === "money" || f.kind === "money_rupees", done: !!done[f.k] || !emptyV(vals[f.k]), words, opts, re: all.length ? new RegExp(`(^|[^a-z0-9])(${all.map(esc).join("|")})([^a-z0-9]|$)`, "i") : undefined };
  }).sort((a, b) => Number(b.required) - Number(a.required));
}
function LiveChecklist({ items, text, focus }: { items: CheckItem[]; text: string; focus: { k: string }[] }) {
  const [more, setMore] = useState(false);
  if (!items.length) return null;
  // an amount said without naming the field counts for the first money field still open (usually the main size / value)
  const amountSaid = /\d[\d.,\s]*(crore|cr\b|lakh|lac|million|rupees)/i.test(text);
  const named = (c: CheckItem) => !!text && !!c.re && c.re.test(text);
  const firstAmt = items.find(c => !c.done && c.amt && !named(c))?.k;
  const heard = (c: CheckItem) => named(c) || (!!c.amt && amountSaid && c.k === firstAmt);
  const fk = new Set(focus.map(f => f.k));
  const pend = items.filter(c => !c.done).sort((a, b) => Number(fk.has(b.k)) - Number(fk.has(a.k)) || Number(heard(b)) - Number(heard(a)));
  const doneN = items.filter(c => c.done).length, heardN = pend.filter(heard).length;
  const shown = more ? pend : pend.slice(0, 8);
  return (
    <div className="rounded-2xl border border-slate-200 dark:border-gray-800 p-2.5">
      <div className="flex items-center justify-between text-[12px] mb-1.5">
        <span className="font-semibold text-slate-700 dark:text-gray-200">Still to fill{heardN ? <span className="ml-1.5 text-violet-600 dark:text-violet-300">· {heardN} heard so far</span> : null}</span>
        {doneN > 0 && <span className="text-emerald-600 dark:text-emerald-400">✓ {doneN} already filled</span>}
      </div>
      <div className="flex flex-wrap gap-1.5">
        {shown.map(c => { const h = heard(c); return (
          <span key={c.k} className={`flex items-center gap-1 text-[12px] px-2 py-1 rounded-full border transition-colors ${h ? "bg-violet-600 border-violet-600 text-white" : c.required ? "border-amber-300 dark:border-amber-700 text-amber-800 dark:text-amber-200" : "border-slate-200 dark:border-gray-700 text-slate-600 dark:text-gray-300"}`}>
            {h ? <CheckCircle2 className="w-3 h-3" /> : <CircleDashed className="w-3 h-3 opacity-60" />}{c.label}{c.required && !h && <span className="text-red-500">*</span>}
          </span>); })}
        {pend.length > 8 && <button onClick={() => setMore(x => !x)} className="text-[12px] px-1.5 py-1 text-violet-700 dark:text-violet-300">{more ? "Less" : `+${pend.length - 8} more`}</button>}
        {!pend.length && <span className="text-[12px] text-emerald-600 dark:text-emerald-400">Every field has a value — say anything to change.</span>}
      </div>
      <div className="text-[10.5px] text-slate-400 mt-1.5">Purple = mentioned in what you said; the fields are filled after you stop.</div>
    </div>
  );
}

export default function VoiceFill({ readOnly }: { readOnly?: boolean }) {
  const [open, setOpen] = useState(false);
  const [phase, setPhase] = useState<Phase>("idle");
  const [live, setLive] = useState(""); const [secs, setSecs] = useState(0); const [level, setLevel] = useState(0);
  const [typed, setTyped] = useState(""); const [typing, setTyping] = useState(false);
  const [result, setResult] = useState<VoiceResult | null>(null); const [err, setErr] = useState("");
  const [targetLabel, setTargetLabel] = useState(""); const [hasTarget, setHasTarget] = useState(!!activeVoiceTarget());
  const [question, setQuestion] = useState(""); const [choices, setChoices] = useState<{ id: string; label: string }[]>([]);
  const rec = useRef<MediaRecorder | null>(null); const chunks = useRef<Blob[]>([]); const stream = useRef<MediaStream | null>(null);
  const sr = useRef<any>(null); const finalText = useRef(""); const timer = useRef<any>(null); const raf = useRef<number>(0);
  const prior = useRef(""); const lastTranscript = useRef(""); const liveRef = useRef("");
  // everything captured by voice on this form so far (all rounds), and the fields being asked for right now
  type Choice = { spoken: string; options: { id: string; name: string; client_code?: string; city?: string; sector?: string; score?: number }[]; chosen: string | null; ask?: boolean; open?: boolean; exact?: boolean; picked?: boolean };
  type Cap = { label: string; display: string; said: string; round: number; changed: boolean; choices?: Choice };
  const [captured, setCaptured] = useState<Record<string, Cap>>({}); const round = useRef(0); const capRef = useRef<Record<string, Cap>>({});
  const [focus, setFocus] = useState<{ k: string; label: string }[]>([]); const focusRef = useRef<{ k: string; label: string }[]>([]);
  const [showMore, setShowMore] = useState(false); const [checklist, setChecklist] = useState<CheckItem[]>([]);
  const routeRef = useRef<VoiceRoute | null>(null); const routeText = useRef(""); const allTargets = useRef<{ id: string; label: string }[]>([]);
  const [route, setRoute] = useState<VoiceRoute | null>(null);
  // the user says it's the wrong form: close it and open the one they picked, with the same words
  const switchTo = (id: string, label: string) => {
    routeRef.current = { target: id, label, reason: "You picked this form.", alternatives: [] };
    activeVoiceTarget()?.close?.(); setResult(null);
    setTimeout(() => openTarget(id, routeText.current || lastTranscript.current), 250);
  };
  // a spoken company that looks like existing ones: the user picks one of them, or confirms a new company
  const choose = (k: string, opt: any | null) => {
    const t = activeVoiceTarget(); const c = capRef.current[k]; if (!t || !c?.choices) return;
    if (c.choices.open) {   // the company form itself: open the existing company instead of creating a duplicate
      if (opt) { t.close?.(); setResult(null); setPhase("idle"); window.dispatchEvent(new CustomEvent("company:open", { detail: { id: opt.id } })); return; }
      capRef.current = { ...capRef.current, [k]: { ...c, display: `${c.choices.spoken} (new)`, choices: { ...c.choices, chosen: null, picked: true } } }; setCaptured(capRef.current); return;
    }
    const value = opt ? opt : { name: c.choices.spoken };
    capRef.current = { ...capRef.current, [k]: { ...c, display: opt ? `${opt.name} (existing)` : `${c.choices.spoken} (new)`, changed: true, choices: { ...c.choices, chosen: opt ? opt.id : null, picked: true } } };
    setCaptured(capRef.current);
    const all = Object.fromEntries(Object.entries(capRef.current).map(([kk, cc]) => [kk, { value: null, display: cc.display, said: cc.said, label: cc.label }]));
    t.apply({ [k]: value }, { ...(result || {}), allFields: all } as any);
  };
  const resetSession = () => { prior.current = ""; round.current = 0; capRef.current = {}; setCaptured({}); setRoute(null); };

  useEffect(() => onTargetsChange(() => setHasTarget(!!activeVoiceTarget())), []);

  const stopAll = () => {
    clearInterval(timer.current); cancelAnimationFrame(raf.current);
    try { sr.current?.stop(); } catch { /* ignore */ } sr.current = null;
    stream.current?.getTracks().forEach(t => t.stop()); stream.current = null;
  };
  useEffect(() => () => stopAll(), []);

  const start = async (want?: { k: string; label: string }[]) => {
    focusRef.current = want || []; setFocus(want || []);
    if (readOnly) { setOpen(true); setPhase("error"); setErr("Your role is view-only — there are no forms to fill."); return; }
    setOpen(true); setErr(""); setLive(""); liveRef.current = ""; setSecs(0); finalText.current = ""; chunks.current = []; setTyping(false); setTyped("");
    const t = activeVoiceTarget(); setTargetLabel(t?.label || ""); setChecklist(buildChecklist(t, capRef.current));
    if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === "undefined") { setTyping(true); setPhase("idle"); return; }
    try {
      const s = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true } });
      stream.current = s;
      const mime = ["audio/webm;codecs=opus", "audio/webm", "audio/mp4", "audio/ogg"].find(m => (MediaRecorder as any).isTypeSupported?.(m)) || "";
      const r = new MediaRecorder(s, mime ? { mimeType: mime } : undefined); rec.current = r;
      r.ondataavailable = e => { if (e.data.size) chunks.current.push(e.data); };
      r.start(500);
      // live words (free, on the device) — Chrome / Edge / Android / iPhone Safari
      const SR = (window as any).SpeechRecognition || (window as any).webkitSpeechRecognition;
      if (SR) {
        const x = new SR(); x.lang = "en-IN"; x.interimResults = true; x.continuous = true;
        x.onresult = (e: any) => { let interim = ""; for (let i = e.resultIndex; i < e.results.length; i++) { const w = e.results[i][0].transcript; if (e.results[i].isFinal) finalText.current += w + " "; else interim += w; } liveRef.current = (finalText.current + interim).trim(); setLive(liveRef.current); };
        x.onerror = () => { /* keep recording; server transcription still runs */ };
        x.onend = () => { if (sr.current === x && rec.current?.state === "recording") try { x.start(); } catch { /* ignore */ } };
        try { x.start(); sr.current = x; } catch { /* ignore */ }
      }
      // level meter
      try {
        const ctx = new (window.AudioContext || (window as any).webkitAudioContext)(); const an = ctx.createAnalyser(); an.fftSize = 256;
        ctx.createMediaStreamSource(s).connect(an); const buf = new Uint8Array(an.frequencyBinCount);
        const tick = () => { an.getByteFrequencyData(buf); setLevel(Math.min(1, buf.reduce((a, b) => a + b, 0) / buf.length / 90)); raf.current = requestAnimationFrame(tick); };
        tick();
      } catch { /* ignore */ }
      const t0 = Date.now();
      timer.current = setInterval(() => { const n = Math.floor((Date.now() - t0) / 1000); setSecs(n); if (n >= MAX_SECS) stop(); }, 250);
      setPhase("recording");
    } catch (e: any) {
      setTyping(true); setPhase("idle");
      setErr(/denied|not allowed|permission/i.test(String(e?.message || e?.name)) ? "Microphone blocked — allow it for this site (lock icon in the address bar), or type below." : "Couldn't start the microphone — type below instead.");
    }
  };

  const stop = () => {
    const r = rec.current; if (!r || r.state !== "recording") return;
    r.onstop = async () => {
      const blob = new Blob(chunks.current, { type: r.mimeType || "audio/webm" }); stopAll();
      await send({ transcript: (liveRef.current || finalText.current).trim(), blob });
    };
    try { r.stop(); } catch { stopAll(); }
    setPhase("working");
  };

  const targetsCatalog = async () => {
    const g = await fetch("/api/guide").then(r => r.json()).catch(() => null);
    const s = g?.scope || { verticals: [], desks: [] };
    const VID: Record<string, string> = { "Retail Broking": "retail", "Corporate Broking": "corporate", "AIF": "aif", "Institutional Equities": "ie", "AMC": "amc" };
    const list: { id: string; label: string; hint?: string }[] = [];
    for (const d of s.desks || []) list.push({ id: `desk:${d.id}`, label: `New Investment Banking record — ${d.label} desk`, hint: "IB opportunity or mandate" });
    if ((s.desks || []).length) list.push({ id: "company:new", label: "New company with its promoters / directors (Companies & Promoters — Investment Banking)", hint: "IB company master; no opportunity yet" });
    if (!pageOff("ClientRegistry")) list.push({ id: "client:new", label: "New client (Client Registry — individual or company)", hint: "no business yet" });
    for (const v of s.verticals || []) if (VID[v]) { list.push({ id: `lead:${VID[v]}`, label: `New ${v} lead / opportunity`, hint: "not yet won" }); list.push({ id: `deal:${VID[v]}`, label: `New ${v} deal`, hint: "won / being executed" }); }
    return list;
  };

  const send = async ({ transcript, blob, textOnly }: { transcript: string; blob?: Blob; textOnly?: boolean }) => {
    setPhase("working"); setErr("");
    try {
      const t = activeVoiceTarget();
      const body: any = { transcript, prior: prior.current || undefined, focus: focusRef.current.length ? focusRef.current.map(f => f.k) : undefined };
      if (blob && blob.size > 2000 && !textOnly) { body.audio_b64 = await blobB64(blob); body.mime = blob.type; }
      if (t) body.target = { id: t.id, label: t.label, fields: t.fields, values: t.getValues() };
      else body.targets = await targetsCatalog();
      const r = await fetch("/api/voice/fill", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
      const d = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(d.error || "Couldn't fill the form");
      lastTranscript.current = d.transcript || transcript;
      if (!t) {   // no form open: open the one the user meant, then fill it when it registers
        if (!d.target) { setQuestion(d.question || "Which form should I fill?"); setChoices(body.targets); setPhase("choose"); return; }
        routeRef.current = d.route || { target: d.target, label: d.target }; routeText.current = d.transcript; allTargets.current = body.targets;
        openTarget(d.target, d.transcript); return;
      }
      const r0 = ++round.current; const cap = { ...capRef.current };
      for (const [k, f] of Object.entries(d.fields || {}) as any) cap[k] = { label: f.label, display: f.display, said: f.said, round: r0, changed: !!cap[k] && cap[k].display !== f.display, choices: f.choices };
      capRef.current = cap; setCaptured(cap);
      d.allFields = Object.fromEntries(Object.entries(cap).map(([k, c]) => [k, { value: null, display: c.display, said: c.said, label: c.label }]));
      if (routeRef.current && routeRef.current.target === t.id) d.route = routeRef.current;   // opened by "speak from anywhere": say why this form
      t.apply(Object.fromEntries(Object.entries(d.fields || {}).map(([k, v]: any) => [k, v.value])), d);
      prior.current = [prior.current, d.transcript].filter(Boolean).join(" … ").slice(-2000);
      focusRef.current = []; setFocus([]); setShowMore(false);
      setResult(d); setTargetLabel(t.label); setPhase("result");
      // the form may fill more by itself (e.g. a known company brings its city / website): drop those from "still to fill"
      setTimeout(() => {
        const t2 = activeVoiceTarget(); if (!t2 || !d.pending) return; const vals = t2.getValues();
        const empty = (v: any) => v == null || v === "" || (Array.isArray(v) && !v.length) || (typeof v === "object" && !Array.isArray(v) && !v.name && !v.id && !Object.keys(v).length);
        const pending = d.pending.filter((p: any) => empty(vals[p.k]));
        if (pending.length !== d.pending.length) { d.pending = pending; d.missing = pending.filter((p: any) => p.required).map((p: any) => p.label); setResult((r: any) => r && r.transcript === d.transcript ? { ...d } : r); }
      }, 300);
    } catch (e: any) { setErr(e.message); setPhase("error"); }
  };
  const openTarget = (target: string, text: string) => { setPendingVoice(text, target); setPhase("working"); setTargetLabel("Opening the form…"); requestVoiceForm(target); };

  // a form opened for the words already spoken → fill it
  useEffect(() => {
    const fn = () => { const p = peekPendingVoice(); const t = activeVoiceTarget(); if (p && t) { takePendingVoice(); resetSession(); setRoute(routeRef.current && routeRef.current.target === t.id ? routeRef.current : null); setOpen(true); send({ transcript: p.text, textOnly: true }); } };
    window.addEventListener("voice:target-ready", fn); return () => window.removeEventListener("voice:target-ready", fn);
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  // the button / Ctrl+Space
  useEffect(() => {
    const go = (e?: Event) => { if (phase === "recording") stop(); else { if (!activeVoiceTarget()) resetSession(); start((e as CustomEvent)?.detail?.focus); } };
    const key = (e: KeyboardEvent) => { if ((e.ctrlKey || e.metaKey) && e.code === "Space") { e.preventDefault(); go(); } };
    window.addEventListener("voice:start", go); window.addEventListener("keydown", key);
    return () => { window.removeEventListener("voice:start", go); window.removeEventListener("keydown", key); };
  });
  // a new form → a fresh session (corrections only apply to the same form)
  useEffect(() => onTargetsChange(() => { if (!activeVoiceTarget()) resetSession(); }), []);

  const close = () => { if (rec.current?.state === "recording") { rec.current.onstop = null; try { rec.current.stop(); } catch { /* ignore */ } } stopAll(); setOpen(false); setPhase("idle"); };
  const again = (want?: { k: string; label: string }[]) => { setResult(null); start(want); };

  return (<>
    {/* while a form is open the 🎤 floats on it (forms cover the header button and the phone's bottom bar): phones bottom-right above the
        form's Save bar, computers bottom-left (clear of Save) */}
    {hasTarget && !open && (
      <button onClick={() => start()} aria-label="Speak to fill" title="Speak to fill (Ctrl+Space)"
        className="fixed right-4 bottom-[calc(96px+env(safe-area-inset-bottom))] lg:right-auto lg:left-6 lg:bottom-6 z-[95] h-14 w-14 lg:w-auto lg:px-5 rounded-full bg-gradient-to-br from-fuchsia-600 to-violet-600 text-white shadow-xl shadow-violet-600/30 flex items-center justify-center gap-2 active:scale-95">
        <Mic className="w-6 h-6 lg:w-5 lg:h-5" /><span className="hidden lg:inline text-sm font-semibold">Speak to Fill</span>
      </button>
    )}
    {open && (
      <div className="fixed inset-0 z-[100] print:hidden" role="dialog" aria-label="Speak to fill">
        <div className="absolute inset-0 bg-black/40" onClick={phase === "recording" ? undefined : close} />
        <div className="absolute inset-x-0 bottom-0 sm:inset-auto sm:right-6 sm:bottom-6 sm:w-[440px] max-h-[85dvh] overflow-y-auto rounded-t-3xl sm:rounded-3xl bg-white dark:bg-gray-900 shadow-2xl p-4 pb-[calc(16px+env(safe-area-inset-bottom))]">
          <div className="flex items-center gap-2 mb-3">
            <div className="w-9 h-9 rounded-xl bg-gradient-to-br from-fuchsia-600 to-violet-600 text-white flex items-center justify-center"><AudioLines className="w-5 h-5" /></div>
            <div className="min-w-0 flex-1">
              <div className="text-[15px] font-semibold text-slate-900 dark:text-white">Speak to Fill</div>
              <div className="text-[12px] text-slate-500 truncate">{targetLabel ? `Filling: ${targetLabel}` : "Say what to create — lead, deal, client, IB record — and the details"}</div>
            </div>
            <button onClick={close} className="p-2 rounded-lg text-slate-500 hover:bg-slate-100 dark:hover:bg-gray-800" aria-label="Close"><X className="w-5 h-5" /></button>
          </div>

          {(phase === "recording" || (phase === "idle" && !typing)) && (
            <div className="space-y-3">
              {focus.length > 0 && <div className="rounded-xl bg-violet-50 dark:bg-violet-950/40 border border-violet-200 dark:border-violet-800 px-3 py-2 text-[13px] text-violet-900 dark:text-violet-100">
                <b>Say {focus.length === 1 ? "the" : "these"}:</b> {focus.map(f => f.label).join(", ")}
              </div>}
              <div className="min-h-[96px] rounded-2xl bg-slate-50 dark:bg-gray-950 border border-slate-200 dark:border-gray-800 p-3 text-[15px] leading-relaxed text-slate-900 dark:text-gray-100">
                {live || <span className="text-slate-400">{focus.length ? `e.g. just the value${focus.length > 1 ? "s, in order" : ""} — “${focus.length > 1 ? "Mumbai, Pharma" : "Mumbai"}”` : prior.current ? "Say what to change — e.g. “make it 90 crore”, “owner is Riya”…" : "Listening… e.g. “New ECM lead, Orbit Agritech, SME IPO around 80 crore, met the CFO today, send the fee proposal by Friday, high priority.”"}</span>}
              </div>
              <LiveChecklist items={checklist} text={live} focus={focus} />
              <div className="flex items-center gap-3">
                <button onClick={stop} className="relative w-16 h-16 rounded-full bg-red-600 text-white flex items-center justify-center shadow-lg active:scale-95" aria-label="Stop and fill">
                  <span className="absolute inset-0 rounded-full bg-red-500/40" style={{ transform: `scale(${1 + level * 0.6})`, transition: "transform 80ms" }} />
                  <Square className="w-6 h-6 relative fill-white" />
                </button>
                <div className="flex-1">
                  <div className="text-[13px] font-semibold text-slate-900 dark:text-white">Tap to stop and fill</div>
                  <div className="text-[12px] text-slate-500">{fmt(secs)} / {fmt(MAX_SECS)}<span className="hidden sm:inline"> · Ctrl+Space</span></div>
                </div>
                <button onClick={() => { if (rec.current?.state === "recording") { rec.current.onstop = null; try { rec.current.stop(); } catch { /* ignore */ } } stopAll(); setTyping(true); setPhase("idle"); setTyped(live); }}
                  className="p-2.5 rounded-xl border border-slate-200 dark:border-gray-700 text-slate-600 dark:text-gray-300" title="Type instead" aria-label="Type instead"><Keyboard className="w-5 h-5" /></button>
              </div>
            </div>
          )}

          {phase === "idle" && typing && (
            <div className="space-y-2">
              {err && <div className="text-[12.5px] text-amber-700 dark:text-amber-300 flex gap-1.5"><AlertTriangle className="w-4 h-4 flex-shrink-0" />{err}</div>}
              <textarea autoFocus value={typed} onChange={e => setTyped(e.target.value)} rows={4} placeholder="Type (or use your keyboard's mic) what you'd say…"
                className="w-full rounded-xl border border-slate-300 dark:border-gray-700 bg-white dark:bg-gray-950 text-base sm:text-sm text-slate-900 dark:text-gray-100 px-3 py-2 outline-none focus:ring-2 focus:ring-violet-500" />
              <LiveChecklist items={checklist} text={typed} focus={focus} />
              <div className="flex gap-2">
                <button onClick={() => start()} className="h-11 px-3 rounded-xl border border-slate-200 dark:border-gray-700 text-sm text-slate-700 dark:text-gray-200 flex items-center gap-1.5"><Mic className="w-4 h-4" />Speak</button>
                <button disabled={!typed.trim()} onClick={() => send({ transcript: typed.trim(), textOnly: true })} className="flex-1 h-11 rounded-xl bg-violet-600 text-white text-sm font-semibold disabled:opacity-50">Fill the Form</button>
              </div>
            </div>
          )}

          {phase === "working" && (
            <div className="py-6 text-center space-y-2">
              <RefreshCw className="w-6 h-6 animate-spin text-violet-600 mx-auto" />
              <div className="text-[13px] text-slate-600 dark:text-gray-300">{targetLabel === "Opening the form…" ? "Opening the right form…" : "Writing down what you said and filling the fields…"}</div>
              {live && <div className="text-[12.5px] text-slate-500 italic line-clamp-3">“{live}”</div>}
            </div>
          )}

          {phase === "choose" && (
            <div className="space-y-2">
              <div className="text-[13.5px] text-slate-900 dark:text-white">{question}</div>
              <div className="flex flex-wrap gap-2">{choices.map(c => <button key={c.id} onClick={() => openTarget(c.id, lastTranscript.current)} className="text-[13px] px-3 py-2 rounded-xl bg-violet-600 text-white text-left">{c.label}</button>)}</div>
            </div>
          )}

          {phase === "error" && (
            <div className="space-y-3">
              <div className="text-[13px] text-red-700 dark:text-red-300 flex gap-1.5"><AlertTriangle className="w-4 h-4 flex-shrink-0 mt-0.5" />{err}</div>
              {!readOnly && <div className="flex gap-2"><button onClick={() => start()} className="flex-1 h-11 rounded-xl bg-violet-600 text-white text-sm font-semibold flex items-center justify-center gap-1.5"><Mic className="w-4 h-4" />Try Again</button>
                <button onClick={() => { setTyping(true); setPhase("idle"); setTyped(lastTranscript.current || live); }} className="h-11 px-3 rounded-xl border border-slate-200 dark:border-gray-700 text-sm text-slate-700 dark:text-gray-200">Type Instead</button></div>}
            </div>
          )}

          {phase === "result" && result && (() => {
            const caps = Object.entries(captured).sort((a, b) => b[1].round - a[1].round);
            const pend = result.pending || result.missing.map(l => ({ k: "", label: l, required: true }));
            const need = pend.filter(p => p.required && p.k); const opt = pend.filter(p => !p.required && p.k);
            const shownOpt = showMore ? opt : opt.slice(0, 6);
            return (
            <div className="space-y-3">
              {route && <RoutePanel route={route} others={allTargets.current} onPick={switchTo} />}
              <div className="text-[12.5px] text-slate-500 italic line-clamp-3">“{result.transcript}”</div>
              {result.warning && <div className="text-[12px] text-amber-700 dark:text-amber-300">{result.warning}</div>}
              {pend.length > 0 && (
                <div>
                  <div className="text-[12px] font-semibold text-slate-700 dark:text-gray-200 mb-1">Still to fill · tap one to speak it</div>
                  <div className="flex flex-wrap gap-1.5">
                    {need.map(p => <button key={p.k} onClick={() => again([p])} className="flex items-center gap-1 text-[12.5px] px-2.5 py-1.5 rounded-full border border-amber-300 dark:border-amber-700 bg-amber-50 dark:bg-amber-950/30 text-amber-800 dark:text-amber-200"><Mic className="w-3 h-3" />{p.label}<span className="text-red-500">*</span></button>)}
                    {pend.filter(p => !p.k).map(p => <span key={p.label} className="text-[12.5px] px-2.5 py-1.5 rounded-full border border-amber-300 text-amber-800 dark:text-amber-200">{p.label}*</span>)}
                    {shownOpt.map(p => <button key={p.k} onClick={() => again([p])} className="flex items-center gap-1 text-[12.5px] px-2.5 py-1.5 rounded-full border border-slate-200 dark:border-gray-700 text-slate-700 dark:text-gray-200"><CircleDashed className="w-3 h-3 text-slate-400" />{p.label}</button>)}
                    {opt.length > 6 && <button onClick={() => setShowMore(x => !x)} className="flex items-center gap-0.5 text-[12px] px-2 py-1.5 text-violet-700 dark:text-violet-300">{showMore ? <>Less <ChevronUp className="w-3 h-3" /></> : <>+{opt.length - 6} more <ChevronDown className="w-3 h-3" /></>}</button>}
                  </div>
                  {need.length > 1 && <button onClick={() => again(need)} className="mt-2 w-full h-10 rounded-xl border border-amber-300 dark:border-amber-700 text-[13px] font-semibold text-amber-800 dark:text-amber-200 flex items-center justify-center gap-1.5"><Mic className="w-4 h-4" />Speak All {need.length} Needed Fields</button>}
                </div>
              )}
              <div>
                <div className="text-[12px] font-semibold text-slate-700 dark:text-gray-200 mb-1">Captured so far · {caps.length} field{caps.length === 1 ? "" : "s"}</div>
                <div className="rounded-2xl border border-slate-200 dark:border-gray-800 divide-y divide-slate-100 dark:divide-gray-800">
                  {caps.length ? caps.map(([k, f]) => {
                    const fresh = f.round === round.current;
                    return (
                    <div key={k} className={`px-3 ${fresh ? "py-2" : "py-1.5"} flex gap-2 text-[13px] ${fresh ? "bg-emerald-50/60 dark:bg-emerald-950/20" : ""}`}>
                      <CheckCircle2 className={`w-4 h-4 flex-shrink-0 mt-0.5 ${fresh ? "text-emerald-500" : "text-slate-300 dark:text-gray-600"}`} />
                      <div className="min-w-0 flex-1"><div><span className="text-slate-500">{f.label}:</span> <b className="text-slate-900 dark:text-white">{f.display}</b>
                        {fresh && <span className={`ml-1.5 text-[10px] font-semibold px-1.5 py-0.5 rounded ${f.changed ? "bg-amber-100 text-amber-800 dark:bg-amber-900/40 dark:text-amber-200" : "bg-emerald-100 text-emerald-800 dark:bg-emerald-900/40 dark:text-emerald-200"}`}>{f.changed ? "Updated" : "New"}</span>}</div>
                        {fresh && f.said && <div className="text-[11.5px] text-slate-400 truncate">from “{f.said}”</div>}
                        {f.choices && <div data-company-choice className={`mt-1.5 rounded-xl border p-2 ${f.choices.ask && !f.choices.picked ? "border-amber-300 bg-amber-50 dark:border-amber-800 dark:bg-amber-950/30" : "border-slate-200 dark:border-gray-800"}`}>
                          <div className="text-[12px] font-semibold text-slate-700 dark:text-gray-200 mb-1">
                            {f.choices.open ? (f.choices.exact ? "This company already exists — open it?" : "Similar companies already exist — open one, or create a new company:")
                              : f.choices.ask && !f.choices.picked ? "Similar companies exist — pick one, or confirm a new company:" : "Existing companies with a similar name:"}</div>
                          <div className="flex flex-col gap-1">
                            {f.choices.options.map(o => (
                              <button key={o.id} onClick={() => choose(k, o)} className={`text-left px-2.5 py-1.5 rounded-lg border text-[12.5px] ${f.choices!.chosen === o.id ? "border-emerald-500 bg-emerald-50 dark:bg-emerald-950/30" : "border-slate-200 dark:border-gray-700 hover:border-violet-400"}`}>
                                <b className="text-slate-900 dark:text-white">{f.choices!.chosen === o.id ? "✓ " : ""}{o.name}</b>
                                <span className="text-slate-500"> {[o.client_code, o.city, o.sector].filter(Boolean).join(" · ")}</span>
                                <span className="text-violet-600 dark:text-violet-300 ml-1">{f.choices!.open ? "Open →" : f.choices!.chosen === o.id ? "" : "Use this"}</span></button>))}
                            <button onClick={() => choose(k, null)} className={`text-left px-2.5 py-1.5 rounded-lg border text-[12.5px] ${f.choices.picked && !f.choices.chosen ? "border-emerald-500 bg-emerald-50 dark:bg-emerald-950/30" : "border-dashed border-slate-300 dark:border-gray-600 hover:border-violet-400"}`}>
                              <b className="text-slate-900 dark:text-white">{f.choices.picked && !f.choices.chosen ? "✓ " : "+ "}Create new: “{f.choices.spoken}”</b></button>
                          </div></div>}</div>
                    </div>); }) : <div className="px-3 py-3 text-[13px] text-slate-500">Nothing to fill from that — try naming the details (company, amount, next step…).</div>}
                </div>
                {caps.length > 0 && Object.keys(result.fields).length === 0 && <div className="text-[12px] text-slate-500 mt-1">Nothing new from the last words.</div>}
              </div>
              {Object.values(captured).some(c => c.choices?.ask && !c.choices.picked) && <div className="text-[12px] font-semibold text-amber-700 dark:text-amber-300 flex items-center gap-1.5"><AlertTriangle className="w-3.5 h-3.5" />Please choose an existing company or confirm a new one above.</div>}
              {result.unmatched.length > 0 && <div className="text-[12px] text-slate-500"><b>Heard but not filled:</b> {result.unmatched.map(u => `${u.about}${u.said ? ` (“${u.said}”)` : ""}`).join("; ")}</div>}
              <div className="flex gap-2">
                <button onClick={() => again()} className="h-11 px-3 rounded-xl border border-violet-300 dark:border-violet-800 text-sm text-violet-700 dark:text-violet-300 flex items-center gap-1.5"><Mic className="w-4 h-4" />Speak More</button>
                <button onClick={close} className="flex-1 h-11 rounded-xl bg-violet-600 text-white text-sm font-semibold">Review the Form</button>
              </div>
              <div className="text-[11px] text-slate-400 text-center">Nothing is saved until you press Save on the form.</div>
            </div>); })()}
        </div>
      </div>
    )}
  </>);
}
