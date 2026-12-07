/**
 * Editable AI text in the Clinical Development Plan (UI-052).
 *
 * Edits are written straight into the plan data, so every screen and export
 * (PDF, PowerPoint, Word) shows the edited text. The original AI text is kept
 * in `aiOriginals` (keyed as below) so it can be restored and the section can
 * be marked "Edited by you".
 *
 *   summary                      executive summary paragraph
 *   gapsSummary                  evidence-gap summary line
 *   gap:<gapId>:recommendation   recommended action for a gap
 *   country:<country>:rationale  rationale for a recommended country
 */
import type { CountryStrategyResponse, EvidenceGapAssessment, ExecutiveSummaryResponse } from "../types/cdp";

export interface EditableSlices {
  executiveSummary: ExecutiveSummaryResponse | null;
  evidenceGapData: EvidenceGapAssessment | null;
  countryStrategyData: CountryStrategyResponse | null;
}

export const editKey = {
  summary: () => "summary",
  gapsSummary: () => "gapsSummary",
  gapRecommendation: (gapId: string) => `gap:${gapId}:recommendation`,
  countryRationale: (country: string) => `country:${country}:rationale`,
};

/** Current text for an edit key, or null if that item doesn't exist. */
export function readText(s: EditableSlices, key: string): string | null {
  if (key === "summary") return s.executiveSummary?.summary ?? null;
  if (key === "gapsSummary") return s.evidenceGapData?.summary ?? null;
  const [kind, id, field] = splitKey(key);
  if (kind === "gap" && field === "recommendation") {
    return s.evidenceGapData?.gaps.find((g) => g.id === id)?.recommendation ?? null;
  }
  if (kind === "country" && field === "rationale") {
    return s.countryStrategyData?.countries.find((c) => c.country === id)?.rationale ?? null;
  }
  return null;
}

/** Returns the slices with `text` written at `key` (unchanged if the key doesn't exist). */
export function writeText(s: EditableSlices, key: string, text: string): Partial<EditableSlices> {
  if (key === "summary" && s.executiveSummary) {
    return { executiveSummary: { ...s.executiveSummary, summary: text } };
  }
  if (key === "gapsSummary" && s.evidenceGapData) {
    return { evidenceGapData: { ...s.evidenceGapData, summary: text } };
  }
  const [kind, id, field] = splitKey(key);
  if (kind === "gap" && field === "recommendation" && s.evidenceGapData) {
    return {
      evidenceGapData: {
        ...s.evidenceGapData,
        gaps: s.evidenceGapData.gaps.map((g) => (g.id === id ? { ...g, recommendation: text } : g)),
      },
    };
  }
  if (kind === "country" && field === "rationale" && s.countryStrategyData) {
    return {
      countryStrategyData: {
        ...s.countryStrategyData,
        countries: s.countryStrategyData.countries.map((c) => (c.country === id ? { ...c, rationale: text } : c)),
      },
    };
  }
  return {};
}

/** Splits "kind:id:field", allowing ":" inside the id (e.g. country names). */
function splitKey(key: string): [string, string, string] {
  const first = key.indexOf(":");
  const last = key.lastIndexOf(":");
  if (first < 0 || first === last) return [key, "", ""];
  return [key.slice(0, first), key.slice(first + 1, last), key.slice(last + 1)];
}

/** Edit keys that belong to a regenerated section. */
export const EDIT_GROUPS = {
  summary: (k: string) => k === "summary",
  evidence: (k: string) => k === "gapsSummary" || k.startsWith("gap:"),
  countries: (k: string) => k.startsWith("country:"),
};

export function dropKeys(originals: Record<string, string>, match: (k: string) => boolean): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(originals)) if (!match(k)) out[k] = v;
  return out;
}
