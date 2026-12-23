// Title Case for names — same rules as the database function niytri_title(): only all-lower-case words change, the user's own capitals stay,
// e-mails / web addresses untouched, known short forms upper-cased, small joining words lower-case after the first word.
const UP = new Set(["llp", "nbfc", "it", "ai", "hr", "ipo", "qip", "amc", "pms", "aif", "huf", "uae", "usa", "uk", "ncr", "bfsi", "fmcg", "ev", "esg", "sme", "msme", "llc", "inc", "plc", "nri"]);
const SMALL = new Set(["and", "of", "the", "for", "in", "on", "at", "to", "by", "with", "a", "an"]);
export function titleCase(t: any): any {
  if (typeof t !== "string" || !/[a-z]/.test(t)) return t;
  return t.trim().replace(/\s+/g, " ").split(" ").map((w, i) => {
    if (/@/.test(w) || /^(https?:\/\/|www\.)/i.test(w) || /\.(com|in|co|org|net|io|ai)(\/|$)/i.test(w) || /[A-Z]/.test(w) || !/[a-z]/.test(w)) return w;
    if (/^[a-z]+[.,]?$/.test(w) && UP.has(w.replace(/[^a-z]/g, ""))) return w.toUpperCase();
    if (i > 0 && SMALL.has(w)) return w;
    return w.toLowerCase().replace(/(^|[^a-z0-9'])([a-z])/g, (_m, a, b) => a + b.toUpperCase());
  }).join(" ");
}
/** Desk text fields that hold names: city, contact, designation, pending-on person, project. */
export const NAME_FIELD = /(^|_)(city|name|designation|pending_on|project|industry|group_name|contact)$/;
