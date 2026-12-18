import { useEffect, useRef, useState } from "react";
import { Mic, Square, X, Sparkles, RefreshCw, AlertTriangle, CheckCircle2, Keyboard, AudioLines, CircleDashed, ChevronDown, ChevronUp } from "lucide-react";
import { activeVoiceTarget, onTargetsChange, setPendingVoice, takePendingVoice, peekPendingVoice, requestVoiceForm, startVoice, type VoiceResult } from "../lib/voice";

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

/** The 🎤 button (header / anywhere). */
export function VoiceButton({ className = "", label = false }: { className?: string; label?: boolean }) {
  return (
    <button onClick={() => window.dispatchEvent(new CustomEvent("voice:start"))} title="Speak to fill (Ctrl+Space)" aria-label="Speak to fill"
      className={`flex items-center gap-1.5 rounded-lg bg-gradient-to-r from-fuchsia-600 to-violet-600 text-white hover:from-fuchsia-500 hover:to-violet-500 transition ${label ? "px-3 py-2 text-xs font-semibold" : "p-2"} ${className}`}>
      <AudioLines className="w-4 h-4" />{label && "Speak"}
    </button>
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
  type Cap = { label: string; display: string; said: string; round: number; changed: boolean };
  const [captured, setCaptured] = useState<Record<string, Cap>>({}); const round = useRef(0); const capRef = useRef<Record<string, Cap>>({});
  const [focus, setFocus] = useState<{ k: string; label: string }[]>([]); const focusRef = useRef<{ k: string; label: string }[]>([]);
  const [showMore, setShowMore] = useState(false);
  const resetSession = () => { prior.current = ""; round.current = 0; capRef.current = {}; setCaptured({}); };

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
    const t = activeVoiceTarget(); setTargetLabel(t?.label || "");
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
    for (const d of s.desks || []) list.push({ id: `desk:${d.id}`, label: `New Investment Banking record — ${d.label} desk` });
    list.push({ id: "client:new", label: "New client (Client Registry — individual or company)" });
    for (const v of s.verticals || []) if (VID[v]) { list.push({ id: `lead:${VID[v]}`, label: `New ${v} lead / opportunity` }); list.push({ id: `deal:${VID[v]}`, label: `New ${v} deal` }); }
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
        openTarget(d.target, d.transcript); return;
      }
      const r0 = ++round.current; const cap = { ...capRef.current };
      for (const [k, f] of Object.entries(d.fields || {}) as any) cap[k] = { label: f.label, display: f.display, said: f.said, round: r0, changed: !!cap[k] && cap[k].display !== f.display };
      capRef.current = cap; setCaptured(cap);
      d.allFields = Object.fromEntries(Object.entries(cap).map(([k, c]) => [k, { value: null, display: c.display, said: c.said, label: c.label }]));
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
    const fn = () => { const p = peekPendingVoice(); const t = activeVoiceTarget(); if (p && t) { takePendingVoice(); resetSession(); setOpen(true); send({ transcript: p.text, textOnly: true }); } };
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
                        {fresh && f.said && <div className="text-[11.5px] text-slate-400 truncate">from “{f.said}”</div>}</div>
                    </div>); }) : <div className="px-3 py-3 text-[13px] text-slate-500">Nothing to fill from that — try naming the details (company, amount, next step…).</div>}
                </div>
                {caps.length > 0 && Object.keys(result.fields).length === 0 && <div className="text-[12px] text-slate-500 mt-1">Nothing new from the last words.</div>}
              </div>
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
