// Fuzzy name matching for investors / lenders / companies — catches typos and legal-suffix differences
// ("Harbour Bank Ltd" = "Harbor Bank Limited", "HDFC Bank" ≈ "HDFC Bnak", "Kotak Mahindra Bank Ltd." = "kotak mahindra bank").
const SUFFIX = /\b(limited|ltd|pvt|private|llp|inc|incorporated|co|company|corp|corporation|plc|the|and|of|india|m\/s)\b/g;
const SPELL: [RegExp, string][] = [[/our\b/g, "or"], [/\bcentre\b/g, "center"], [/&/g, " and "], [/\bmgmt\b/g, "management"], [/\bcap\b/g, "capital"],
  [/\bfin\b/g, "finance"], [/\bnbfc\b/g, "finance"], [/\bassets?\b/g, "asset"], [/\bfunds?\b/g, "fund"], [/\bpartners?\b/g, "partner"], [/\bventures?\b/g, "venture"], [/\bopps?\b/g, "opportunities"], [/\bmf\b/g, "mutual fund"], [/\bamc\b/g, "asset management"]];

/** Comparable key: lower case, words only, legal suffixes dropped, common spellings unified. */
export function nameKey(s: string): string {
  let t = String(s || "").toLowerCase().replace(/[.,'"()\-_/]+/g, " ");
  for (const [a, b] of SPELL) t = t.replace(a, b);
  return t.replace(SUFFIX, " ").replace(/\s+/g, " ").trim();
}
/** Sound-alike spelling for the distinctive words: ph→f, doubled letters once ("Sapphire" ≈ "Saffire"). */
const sound = (w: string) => w.replace(/ph/g, "f").replace(/ck/g, "k").replace(/z/g, "s").replace(/(.)\1+/g, "$1");
/** Damerau–Levenshtein (a swapped pair of letters counts as one typo: "bnak" → "bank"). */
function lev(a: string, b: string): number {
  if (a === b) return 0; if (!a.length) return b.length; if (!b.length) return a.length;
  const d: number[][] = Array.from({ length: a.length + 1 }, (_, i) => [i, ...Array(b.length).fill(0)]);
  for (let j = 0; j <= b.length; j++) d[0][j] = j;
  for (let i = 1; i <= a.length; i++) for (let j = 1; j <= b.length; j++) {
    const c = a[i - 1] === b[j - 1] ? 0 : 1;
    d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + c);
    if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) d[i][j] = Math.min(d[i][j], d[i - 2][j - 2] + 1);
  }
  return d[a.length][b.length];
}
const ratio = (x: string, y: string) => (!x || !y ? 0 : 1 - lev(x, y) / Math.max(x.length, y.length));
// words that say what kind of firm it is, not which firm — a typo in them still counts as the same word
const GENERIC = ["bank", "capital", "finance", "fund", "partner", "venture", "asset", "management", "credit", "securities", "investment", "investments", "advisors", "advisory",
  "holdings", "holding", "group", "financial", "services", "wealth", "equity", "private", "growth", "opportunities", "trust", "insurance", "life", "general", "mutual", "family", "office", "global"];
const isGeneric = (w: string) => GENERIC.some(g => g === w || (w.length > 3 && lev(w, g) <= 1));
const initials = (s: string) => String(s || "").toLowerCase().replace(/[^a-z ]/g, " ").split(/\s+/).filter(w => w && !["of", "and", "the", "ltd", "limited", "pvt", "private"].includes(w)).map(w => w[0]).join("");

/** 0…1 — 1 = same name. The distinctive words decide ("Tata Capital" ≠ "Bajaj Capital"); typos, suffixes, spacing and acronyms ("SBI") are tolerated. */
export function nameSimilarity(a: string, b: string): number {
  const x = nameKey(a), y = nameKey(b);
  if (!x || !y) return 0; if (x === y || x.replace(/ /g, "") === y.replace(/ /g, "")) return 1;
  const dx = x.split(" ").filter(w => !isGeneric(w)), dy = y.split(" ").filter(w => !isGeneric(w));
  // acronym: "SBI" vs "State Bank of India"
  const one = [x, y].find(z => !z.includes(" ") && z.length >= 2 && z.length <= 6), other = one === x ? b : a;
  if (one && initials(other) === one) return 0.86;
  if (dx.length && dy.length) {
    const ds = Math.max(ratio(dx.join(" "), dy.join(" ")), ratio(dx.map(sound).join(" "), dy.map(sound).join(" ")) * 0.97);
    // the kind of firm matters too: "HDFC Bank" vs "HDFC Securities" are different firms of one group → only "similar"
    const gx = x.split(" ").filter(isGeneric), gy = y.split(" ").filter(isGeneric);
    const same = (w: string, list: string[]) => list.some(v => v === w || (v.length > 3 && w.length > 3 && lev(v, w) <= 1));
    const overlap = gx.filter(w => same(w, gy)).length;
    const kind = !gx.length || !gy.length ? (gx.length === gy.length ? 1 : 0.97) : overlap === Math.max(gx.length, gy.length) ? 1 : overlap ? 0.95 : 0.85;
    return ds * kind;
  }
  return ratio(x, y);
}
export type Match<T> = { item: T; score: number; exact: boolean };
/** Best matches for a name among candidates (score ≥ min), best first. exact = same key. */
export function bestMatches<T>(name: string, items: T[], get: (t: T) => string, min = 0.8, limit = 3): Match<T>[] {
  const k = nameKey(name);
  return items.map(item => ({ item, score: nameSimilarity(name, get(item)), exact: nameKey(get(item)) === k }))
    .filter(m => m.score >= min).sort((a, b) => Number(b.exact) - Number(a.exact) || b.score - a.score).slice(0, limit);
}

export const SAME = 0.97, SIMILAR = 0.75;
/** Investors whose names match this one: exact (same firm, safe to reuse) and similar (ask the user). */
export async function investorMatches(name: string, excludeId?: string) {
  const { query } = await import("./db");
  const all = (await query("SELECT id, name, investor_type, city FROM investors WHERE is_active AND ($1::uuid IS NULL OR id <> $1)", [excludeId || null])).rows;
  const m = bestMatches(name, all, (x: any) => x.name, SIMILAR, 5);
  const exact = m.find(x => x.exact || x.score >= SAME)?.item || null;
  return { exact, similar: m.filter(x => !(x.exact || x.score >= SAME)).map(x => ({ ...x.item, score: Math.round(x.score * 100) })) };
}
