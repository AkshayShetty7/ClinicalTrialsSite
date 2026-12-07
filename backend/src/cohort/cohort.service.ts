/**
 * Cohort Builder (trial design step before site selection).
 *
 * Three jobs:
 *  1. Rules: turn eligibility criteria into structured rules, each with an
 *     AI-estimated "% of patients excluded". Criteria come from the user's
 *     protocol (CDP) when available, otherwise from a real ClinicalTrials.gov
 *     trial for the same indication (the existing eligibility-filter set).
 *  2. Base pool: estimate how many people in the selected countries/regions
 *     have the indication, using data the app already has:
 *       population (COUNTRY_REFERENCE) x prevalence per 100k (Orphanet /
 *       claims / AI estimate, same source as the main run) x age share.
 *  3. Relax suggestions: ask the AI how the most restrictive rules could be
 *     loosened, and roughly how many more patients that would allow.
 *
 * All numbers are ESTIMATES for feasibility conversations, not patient counts
 * from a real-world-data source. The response says so (`method`, `warnings`).
 */
import { createHash } from "node:crypto";
import { COUNTRY_REFERENCE } from "../cdp/countryReference.js";
import { REGION_DEFINITIONS } from "../data/regionMap.js";
import { getAgeEligibleFraction } from "../data/ageDemographics.js";
import { buildLiveRegionRow } from "../pipeline/liveRegionMetrics.js";
import { resolveSpecialty } from "../pipeline/liveIndications.js";
import {
  buildEligibilityFilterSet,
  type EligibilityFilterSet,
} from "../pipeline/eligibilityFilters.js";
import {
  estimateEligibilityFilterImpact,
  getLlmClient,
  llmStatus,
} from "../llm/client.js";
import { mapWithConcurrency } from "../utils/concurrency.js";
import { TtlCache, cacheLimit } from "../utils/ttlCache.js";
import { config } from "../config.js";
import { createLogger, errInfo } from "../utils/logger.js";

const log = createLogger("cohort");

/* ---------------------------------- rules ---------------------------------- */

export type CohortRuleSet = Omit<EligibilityFilterSet, "filtersSource"> & {
  filtersSource: EligibilityFilterSet["filtersSource"] | "protocol-llm";
};

const protocolRulesCache = new TtlCache<CohortRuleSet>({
  name: "cohortProtocolRules",
  maxEntries: cacheLimit("CACHE_MAX_COHORT_RULES", 200),
  defaultTtlMs: config.ctgov.cacheTtlMs,
});

function cleanList(v: unknown, max = 40): string[] {
  if (!Array.isArray(v)) return [];
  return v
    .filter((s): s is string => typeof s === "string")
    .map((s) => s.trim().slice(0, 600))
    .filter(Boolean)
    .slice(0, max);
}

export async function buildCohortRules(input: {
  indication: string;
  inclusionCriteria?: unknown;
  exclusionCriteria?: unknown;
}): Promise<CohortRuleSet> {
  const inclusion = cleanList(input.inclusionCriteria);
  const exclusion = cleanList(input.exclusionCriteria);

  // No protocol criteria: use the existing ClinicalTrials.gov-based rule set.
  if (inclusion.length === 0 && exclusion.length === 0) {
    return buildEligibilityFilterSet(input.indication);
  }

  const criteriaText = [
    "Inclusion Criteria:",
    ...inclusion.map((c) => `- ${c}`),
    "",
    "Exclusion Criteria:",
    ...exclusion.map((c) => `- ${c}`),
  ].join("\n");

  const key = createHash("sha256")
    .update(`${input.indication.toLowerCase()}\n${criteriaText}`)
    .digest("hex");
  const cached = protocolRulesCache.get(key);
  if (cached) return cached;

  const base: CohortRuleSet = {
    indication: input.indication,
    sourceNctId: null,
    criteriaText,
    sex: null,
    minimumAge: null,
    maximumAge: null,
    healthyVolunteers: null,
    filters: [],
    filtersSource: "unavailable",
  };

  if (!llmStatus().configured) {
    return {
      ...base,
      warning:
        "AI is not configured on the server, so the protocol criteria can't be turned into estimated rules. Showing the criteria text only.",
    };
  }

  try {
    const estimate = await estimateEligibilityFilterImpact({
      indication: input.indication,
      criteriaText,
    });
    const value: CohortRuleSet = {
      ...base,
      filters: estimate.filters.filter((f) => !/\bage\b/i.test(f.label)),
      filtersSource: "protocol-llm",
      warning:
        estimate.filters.length === 0
          ? "The protocol criteria were too vague for the AI to turn into rules. Showing the criteria text only."
          : undefined,
    };
    protocolRulesCache.set(key, value);
    return value;
  } catch (err) {
    log.warn({ indication: input.indication, ...errInfo(err) }, "protocol rule extraction failed");
    return {
      ...base,
      warning: `AI rule extraction failed (${(err as Error).message}). Showing the criteria text only.`,
    };
  }
}

/* -------------------------------- base pool -------------------------------- */

export interface CohortRegionInput {
  region: string;
  country: string;
}

export interface CohortCountryBase {
  country: string;
  regions: string[];
  /** Share of the country covered by the picked regions (1 = whole country). */
  regionShare: number;
  populationMillions: number | null;
  prevalencePer100k: number | null;
  prevalenceSource: string;
  prevalenceCitation?: string;
  ageFraction: number;
  /** People with the indication in the picked area (before age). */
  patientsWithCondition: number;
  /** After the trial's age groups are applied. */
  ageEligiblePatients: number;
}

export interface CohortBaseResponse {
  indication: string;
  ageGroups: string[];
  countries: CohortCountryBase[];
  totalPatientsWithCondition: number;
  totalAgeEligible: number;
  /** Share of eligible patients assumed to consent/enrol (same default as site planning). */
  assumedConsentRate: number;
  method: string;
  warnings: string[];
}

const regionsPerCountry = REGION_DEFINITIONS.reduce<Record<string, number>>((acc, r) => {
  acc[r.country] = (acc[r.country] ?? 0) + 1;
  return acc;
}, {});

const MAX_REGIONS = 80;

export async function estimateCohortBase(input: {
  indication: string;
  regions: CohortRegionInput[];
  ageGroups: string[];
}): Promise<CohortBaseResponse> {
  const warnings: string[] = [];
  const regions = input.regions.slice(0, MAX_REGIONS);

  let specialty = "General";
  try {
    specialty = await resolveSpecialty(input.indication);
  } catch (err) {
    log.warn({ indication: input.indication, ...errInfo(err) }, "specialty lookup failed; using General");
  }

  const rows = await mapWithConcurrency(regions, config.ctgov.regionConcurrency, async (r) => {
    try {
      return await buildLiveRegionRow({
        region: r.region,
        country: r.country,
        indication: input.indication,
        specialty,
      });
    } catch (err) {
      log.warn({ ...r, indication: input.indication, ...errInfo(err) }, "region metrics failed");
      return null;
    }
  });

  // Group the picked regions by country.
  const byCountry = new Map<
    string,
    { regions: string[]; prevalences: number[]; source: string; citation?: string }
  >();
  regions.forEach((r, i) => {
    const row = rows[i];
    const entry = byCountry.get(r.country) ?? { regions: [], prevalences: [], source: "unavailable" };
    entry.regions.push(r.region);
    const prev = row?.["Prevalence (per 100k)"] ?? 0;
    if (prev > 0) {
      entry.prevalences.push(prev);
      entry.source = row?.prevalenceSource ?? entry.source;
      entry.citation = entry.citation ?? row?.prevalenceCitation;
    }
    byCountry.set(r.country, entry);
  });

  const countries: CohortCountryBase[] = [];
  for (const [country, entry] of byCountry) {
    const ref = COUNTRY_REFERENCE[country];
    const totalRegions = regionsPerCountry[country] ?? entry.regions.length;
    const regionShare = Math.min(1, entry.regions.length / Math.max(1, totalRegions));
    const prevalence =
      entry.prevalences.length > 0
        ? entry.prevalences.reduce((a, b) => a + b, 0) / entry.prevalences.length
        : null;
    const age = getAgeEligibleFraction(input.ageGroups, country);

    if (!ref) warnings.push(`${country}: no population figure available, so it adds 0 patients.`);
    if (prevalence == null) {
      warnings.push(`${country}: no prevalence estimate for "${input.indication}", so it adds 0 patients.`);
    }
    if (!age.matched && input.ageGroups.length > 0) {
      warnings.push(`${country}: age mix not on file; a global average was used.`);
    }

    const people = ref ? ref.populationMillions * 1_000_000 * regionShare : 0;
    const withCondition = prevalence != null ? Math.round((people * prevalence) / 100_000) : 0;

    countries.push({
      country,
      regions: entry.regions,
      regionShare,
      populationMillions: ref ? ref.populationMillions : null,
      prevalencePer100k: prevalence,
      prevalenceSource: entry.source,
      prevalenceCitation: entry.citation,
      ageFraction: age.fraction,
      patientsWithCondition: withCondition,
      ageEligiblePatients: Math.round(withCondition * age.fraction),
    });
  }

  countries.sort((a, b) => b.ageEligiblePatients - a.ageEligiblePatients);
  if (countries.some((c) => c.regionShare < 1)) {
    warnings.push(
      "Where only some regions of a country were picked, that country's population is split evenly across its regions (a rough approximation).",
    );
  }

  return {
    indication: input.indication,
    ageGroups: input.ageGroups,
    countries,
    totalPatientsWithCondition: countries.reduce((a, c) => a + c.patientsWithCondition, 0),
    totalAgeEligible: countries.reduce((a, c) => a + c.ageEligiblePatients, 0),
    assumedConsentRate: config.siteCombination?.assumedConsentRate ?? 0.1,
    method:
      "Estimate: country population x prevalence per 100k (Orphanet, claims data or AI estimate, same sources as the main analysis) x share of the selected age groups. Each rule then removes its AI-estimated % of patients, treating rules as independent.",
    warnings,
  };
}

/* ---------------------------- relax suggestions ---------------------------- */

export interface CohortRuleInput {
  id: string;
  label: string;
  detail?: string;
  type: "inclusion" | "exclusion";
  estimatedExcludedPercent: number;
}

export interface RelaxSuggestion {
  ruleId: string;
  suggestion: string;
  newEstimatedExcludedPercent: number;
  scientificRisk: "low" | "medium" | "high";
  rationale: string;
}

export interface RelaxResponse {
  suggestions: RelaxSuggestion[];
  summary: string;
}

const relaxCache = new TtlCache<RelaxResponse>({
  name: "cohortRelax",
  maxEntries: cacheLimit("CACHE_MAX_COHORT_RELAX", 200),
  defaultTtlMs: config.ctgov.cacheTtlMs,
});

export async function suggestRuleRelaxations(input: {
  indication: string;
  phase?: string;
  rules: CohortRuleInput[];
}): Promise<RelaxResponse> {
  const { client, model } = getLlmClient();
  if (!client) {
    throw new Error("AI is not configured on the server, so suggestions are unavailable.");
  }

  const rules = input.rules
    .slice()
    .sort((a, b) => b.estimatedExcludedPercent - a.estimatedExcludedPercent)
    .slice(0, 12);

  const key = createHash("sha256")
    .update(JSON.stringify({ i: input.indication, p: input.phase ?? "", r: rules }))
    .digest("hex");
  const cached = relaxCache.get(key);
  if (cached) return cached;

  const prompt = `You are a clinical trial protocol-optimisation advisor.
A sponsor is designing a ${input.phase ? `${input.phase} ` : ""}trial in "${input.indication}".
These eligibility rules are currently applied. Each has an estimated % of patients with the
condition that the rule alone excludes:

${rules
  .map(
    (r) =>
      `- id="${r.id}" [${r.type}] ${r.label}${r.detail && r.detail !== r.label ? ` (${r.detail})` : ""}: excludes ~${Math.round(r.estimatedExcludedPercent)}%`,
  )
  .join("\n")}

Pick up to 4 rules where a modest, scientifically defensible change would recruit noticeably
more patients (for example widening a lab threshold, shortening a washout period, or allowing
stable well-controlled comorbidities). Do NOT suggest removing safety-critical exclusions
outright. For each, give the new wording, a new estimated % excluded (lower than the current
one), and how much it could affect the scientific validity or safety of the trial.

Reply with ONLY a JSON object:
{
  "suggestions": [
    {
      "ruleId": "<one of the ids above>",
      "suggestion": "<new rule wording, <= 120 characters>",
      "newEstimatedExcludedPercent": <number 0-100>,
      "scientificRisk": "low" | "medium" | "high",
      "rationale": "<1 sentence>"
    }
  ],
  "summary": "<1-2 sentences overall>"
}`;

  const completion = await client.chat.completions.create({
    model,
    messages: [{ role: "user", content: prompt }],
    temperature: 0.3,
    response_format: { type: "json_object" },
  });

  const raw = (completion.choices[0]?.message.content ?? "")
    .trim()
    .replace(/^```(?:json)?\s*/i, "")
    .replace(/\s*```$/, "");
  let parsed: { suggestions?: Partial<RelaxSuggestion>[]; summary?: string };
  try {
    parsed = JSON.parse(raw);
  } catch {
    throw new Error("The AI reply could not be read. Please try again.");
  }

  const byId = new Map(rules.map((r) => [r.id, r]));
  const suggestions: RelaxSuggestion[] = (Array.isArray(parsed.suggestions) ? parsed.suggestions : [])
    .filter((s) => s && typeof s.ruleId === "string" && byId.has(s.ruleId) && typeof s.suggestion === "string")
    .slice(0, 4)
    .map((s) => {
      const current = byId.get(s.ruleId!)!.estimatedExcludedPercent;
      const proposed = Number(s.newEstimatedExcludedPercent);
      return {
        ruleId: s.ruleId!,
        suggestion: s.suggestion!.trim().slice(0, 160),
        newEstimatedExcludedPercent: Number.isFinite(proposed)
          ? Math.max(0, Math.min(current, proposed))
          : current,
        scientificRisk:
          s.scientificRisk === "low" || s.scientificRisk === "high" ? s.scientificRisk : "medium",
        rationale: typeof s.rationale === "string" ? s.rationale.trim().slice(0, 300) : "",
      };
    });

  const value: RelaxResponse = {
    suggestions,
    summary: typeof parsed.summary === "string" ? parsed.summary.trim().slice(0, 400) : "",
  };
  relaxCache.set(key, value);
  return value;
}
