import {
  CLAIMS_INDICATION_METRICS,
  type ClaimsIndicationMetrics,
} from "../data/claimsIndicationMetrics.js";

/** Lower-case, drop bracketed qualifiers and punctuation: "Heart Failure (HFrEF)" → "heart failure". */
function baseName(s: string): string {
  return s
    .toLowerCase()
    .replace(/\([^)]*\)/g, " ")
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

const KEYS = Object.keys(CLAIMS_INDICATION_METRICS);
const BASES = KEYS.map((k) => ({ key: k, base: baseName(k) }));
const resolved = new Map<string, string | null>();

/**
 * Finds the claims-data indication for what the user typed. Previously only
 * an exact, case-sensitive match worked, so e.g. "Heart failure" or
 * "Type 2 diabetes mellitus" got no prevalence and every site showed 0
 * patients. Matching order:
 *   1. exact, then case-insensitive;
 *   2. same name ignoring brackets/punctuation ("Heart Failure" = "Heart Failure (HFrEF)");
 *   3. the typed name is MORE specific and contains a list name as whole words
 *      ("Type 2 diabetes mellitus" → "Type 2 Diabetes"); the longest such name wins.
 * A less specific name never matches ("Diabetes" does not become "Type 2 Diabetes").
 */
export function resolveClaimsIndication(indication: string): string | null {
  const raw = indication.trim();
  if (!raw) return null;
  if (resolved.has(raw)) return resolved.get(raw)!;
  let out: string | null = null;
  if (CLAIMS_INDICATION_METRICS[raw]) out = raw;
  if (!out) out = KEYS.find((k) => k.toLowerCase() === raw.toLowerCase()) ?? null;
  const b = baseName(raw);
  if (!out && b) {
    const same = BASES.filter((x) => x.base === b);
    if (same.length === 1) out = same[0].key;
  }
  if (!out && b) {
    const padded = ` ${b} `;
    const contained = BASES.filter((x) => x.base && padded.includes(` ${x.base} `)).sort(
      (x, y) => y.base.length - x.base.length,
    );
    if (contained.length > 0) out = contained[0].key;
  }
  resolved.set(raw, out);
  return out;
}

export function getClaimsRegionMetrics(
  indication: string,
  country: string,
): ClaimsIndicationMetrics | null {
  const key = resolveClaimsIndication(indication);
  if (!key) return null;
  const entry = CLAIMS_INDICATION_METRICS[key]?.[country];
  return entry ?? null;
}
