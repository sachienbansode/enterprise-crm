import { useEffect, useRef, useState } from "react";
import { Mic, Square, Loader2 } from "lucide-react";
import { appToast } from "../lib/dialog";

// 🎤 Dictate into any text box (comments, notes). Live words from the browser while you talk; on stop the clip is
// transcribed on the server (better with names / Hinglish) and the text is added to the box. Max 3 minutes.
export default function DictateButton({ onText, className = "", title = "Speak your comment" }: { onText: (text: string) => void; className?: string; title?: string }) {
  const [state, setState] = useState<"idle" | "rec" | "busy">("idle");
  const [live, setLive] = useState("");
  const rec = useRef<MediaRecorder | null>(null), chunks = useRef<Blob[]>([]), sr = useRef<any>(null), heard = useRef(""), timer = useRef<any>(null);
  useEffect(() => () => { try { rec.current?.stop(); sr.current?.stop(); } catch { /* */ } clearTimeout(timer.current); }, []);

  const start = async () => {
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const m = new MediaRecorder(stream); chunks.current = []; heard.current = ""; setLive("");
      m.ondataavailable = e => e.data.size && chunks.current.push(e.data);
      m.onstop = () => { stream.getTracks().forEach(t => t.stop()); finish(m.mimeType || "audio/webm"); };
      m.start(); rec.current = m; setState("rec");
      const SR: any = (window as any).SpeechRecognition || (window as any).webkitSpeechRecognition;
      if (SR) { const r = new SR(); r.lang = "en-IN"; r.continuous = true; r.interimResults = true;
        r.onresult = (e: any) => { let f = "", i = ""; for (const x of e.results) (x.isFinal ? (f += x[0].transcript + " ") : (i += x[0].transcript)); heard.current = f.trim(); setLive((f + i).trim()); };
        try { r.start(); sr.current = r; } catch { /* */ } }
      timer.current = setTimeout(stop, 180_000);
    } catch { appToast("Microphone not available — allow it in the browser and try again.", "error"); }
  };
  const stop = () => { clearTimeout(timer.current); try { sr.current?.stop(); } catch { /* */ } if (rec.current?.state === "recording") rec.current.stop(); };
  const finish = async (mime: string) => {
    setState("busy");
    try {
      const blob = new Blob(chunks.current, { type: mime });
      const b64 = await new Promise<string>(ok => { const fr = new FileReader(); fr.onload = () => ok(String(fr.result).split(",")[1] || ""); fr.readAsDataURL(blob); });
      const r = await fetch("/api/voice/dictate", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ audio_b64: blob.size ? b64 : undefined, mime, transcript: heard.current || live }) });
      const j = await r.json().catch(() => ({}));
      if (r.ok && j.text) onText(j.text); else if (heard.current || live) onText(heard.current || live); else appToast(j.error || "Didn't catch that — try again.", "error");
    } catch { if (heard.current) onText(heard.current); } finally { setState("idle"); setLive(""); }
  };

  return (
    <span className="relative inline-flex">
      <button type="button" onClick={state === "rec" ? stop : state === "idle" ? start : undefined} disabled={state === "busy"} title={state === "rec" ? "Stop and add the text" : title}
        aria-label={state === "rec" ? "Stop dictation" : title}
        className={className || `p-2 rounded-lg border ${state === "rec" ? "border-red-500 bg-red-500 text-white animate-pulse" : "border-slate-200 dark:border-gray-700 text-slate-500 hover:text-violet-500 hover:border-violet-400"} disabled:opacity-60`}>
        {state === "busy" ? <Loader2 className="w-4 h-4 animate-spin" /> : state === "rec" ? <Square className="w-4 h-4" /> : <Mic className="w-4 h-4" />}
      </button>
      {state === "rec" && <span className="absolute bottom-full right-0 mb-1 w-64 max-w-[70vw] text-[11px] px-2 py-1.5 rounded-lg bg-gray-900 text-white shadow-lg">{live || "Listening… tap ■ when done"}</span>}
    </span>
  );
}
