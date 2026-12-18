import { useEffect, useRef } from "react";

// 🎤 Speak to fill — shared plumbing.
// Forms register themselves as the voice target while open (newest wins). The one global button records, sends the clip + the
// open form's field list to /api/voice/fill, and hands the checked values back to the form, which shows them before the user saves.
// With no form open, the server picks which form the user means; the app opens it and the words are applied once it registers.

export type VField = { k: string; label: string; kind: string; options?: (string | { value: string; label: string })[]; required?: boolean; help?: string };
export type VoiceResult = { transcript: string; source: string; fields: Record<string, { value: any; display: string; said: string; label: string }>; unmatched: { about: string; said: string }[]; missing: string[]; route?: VoiceRoute; pending?: { k: string; label: string; required: boolean }[]; allFields?: Record<string, { value: any; display: string; said: string; label: string }>; warning?: string | null };
export type VoiceTarget = {
  id: string; label: string; fields: VField[];
  getValues: () => Record<string, any>;
  apply: (values: Record<string, any>, result: VoiceResult) => void;
  /** close the form (used when the user picks a different form for the same words) */
  close?: () => void;
};
/** Why the app chose this form when nothing was open (shown on the review sheet). */
export type VoiceRoute = { target: string; label: string; kind?: string; vertical?: string; reason?: string; alternatives?: { id: string; label: string }[] };

const stack: { key: number; ref: { current: VoiceTarget | null } }[] = [];
let seq = 0;
const listeners = new Set<() => void>();
const notify = () => listeners.forEach(l => l());
export const onTargetsChange = (fn: () => void) => { listeners.add(fn); return () => { listeners.delete(fn); }; };
/** The form the 🎤 button will fill right now (the most recently opened one), if any. */
export const activeVoiceTarget = (): VoiceTarget | null => { for (let i = stack.length - 1; i >= 0; i--) if (stack[i].ref.current) return stack[i].ref.current; return null; };

/** Register the open form. Pass null while the form isn't ready (e.g. still loading its dropdowns). */
export function useVoiceTarget(target: VoiceTarget | null) {
  const ref = useRef<VoiceTarget | null>(target);
  ref.current = target;
  const ready = !!target;
  useEffect(() => {
    if (!ready) return;
    const key = ++seq; stack.push({ key, ref }); notify();
    window.dispatchEvent(new CustomEvent("voice:target-ready"));
    return () => { const i = stack.findIndex(s => s.key === key); if (i >= 0) stack.splice(i, 1); notify(); };
  }, [ready]);
}

// Words spoken before the right form was open; applied by the 🎤 sheet when that form registers.
let pending: { text: string; target: string; at: number } | null = null;
export const setPendingVoice = (text: string, target: string) => { pending = { text, target, at: Date.now() }; };
export const takePendingVoice = (): { text: string; target: string } | null => { const p = pending; pending = null; return p && Date.now() - p.at < 60000 ? p : null; };
export const peekPendingVoice = () => (pending && Date.now() - pending.at < 60000 ? pending : null);

/** Ask the app to open a form (desk:ib_ecm, client:new, lead:retail, deal:aif …). Pages that own that form pick it up — now or when they mount. */
export function requestVoiceForm(target: string) {
  try { sessionStorage.setItem("voice_open", JSON.stringify({ target, at: Date.now() })); } catch { /* ignore */ }
  window.dispatchEvent(new CustomEvent("voice:open-form", { detail: { target } }));
}
function takeRequested(match: (t: string) => boolean): string | null {
  try {
    const raw = sessionStorage.getItem("voice_open"); if (!raw) return null;
    const j = JSON.parse(raw); if (Date.now() - j.at > 30000) { sessionStorage.removeItem("voice_open"); return null; }
    if (!match(j.target)) return null;
    sessionStorage.removeItem("voice_open"); return j.target;
  } catch { return null; }
}
/** A page that can open a form for these targets: handler runs when such a form is requested (on mount, or later). */
export function useVoiceFormRequest(match: (t: string) => boolean, handler: (t: string) => void) {
  const h = useRef(handler); h.current = handler; const m = useRef(match); m.current = match;
  useEffect(() => {
    const t = takeRequested(m.current); if (t) setTimeout(() => h.current(t), 50);
    const fn = () => { const x = takeRequested(m.current); if (x) h.current(x); };
    window.addEventListener("voice:open-form", fn);
    return () => window.removeEventListener("voice:open-form", fn);
  }, []);
}
/** Open the 🎤 sheet; with focus, it asks for those fields (keys + labels) and the words go to them. */
export const startVoice = (focus?: { k: string; label: string }[]) => window.dispatchEvent(new CustomEvent("voice:start", { detail: focus?.length ? { focus } : undefined }));
