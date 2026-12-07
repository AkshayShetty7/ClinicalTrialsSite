/**
 * Deterministic CDP engine.
 *
 * Every function here works with NO LLM configured, so the CDP workflow is
 * always usable. When an LLM is configured, ./llm.ts enriches (extraction,
 * narrative, rationale) but numeric scores always come from this file so they
 * are reproducible and auditable.
 */
import { REGION_DEFINITIONS } from "../data/regionMap.js";
import { buildLiveRegionRow } from "../pipeline/liveRegionMetrics.js";
import { resolveSpecialty } from "../pipeline/liveIndications.js";
import { mapWithConcurrency } from "../utils/concurrency.js";
import { config } from "../config.js";
import type { RegionRow } from "../types.js";
import { COUNTRY_REFERENCE, ANCESTRY_TAGS } from "./countryReference.js";
import type {
  CdpData,
  CountryMetricValue,
  CountryRecommendation,
  EvidenceGapAssessment,
  EvidenceGapInsight,
  EvidenceGapTag,
  EvidenceItem,
  ProtocolExtraction,
  StrategicObjective,
} from "./types.js";

const clamp = (n: number, lo = 0, hi = 100) => Math.max(lo, Math.min(hi, n));
const round = (n: number) => Math.round(n);

/* ======================================================================
 * 1. Heuristic protocol extraction (fallback when no LLM)
 * ==================================================================== */

const PHASE_PATTERNS: [RegExp, string][] = [
  [/phase\s*(iv|4)\b/i, "Phase IV"],
  [/phase\s*(iii|3)\b/i, "Phase III"],
  [/phase\s*(ii|2)\b/i, "Phase II"],
  [/phase\s*(i|1)\b/i, "Phase I"],
];

const KNOWN_INDICATIONS: { match: RegExp; indication: string; area: string }[] = [
  { match: /type\s*2\s*diabetes|t2dm/i, indication: "Type 2 Diabetes", area: "Endocrinology / Metabolism" },
  { match: /type\s*1\s*diabetes|t1dm/i, indication: "Type 1 Diabetes", area: "Endocrinology / Metabolism" },
  { match: /rheumatoid arthritis/i, indication: "Rheumatoid Arthritis", area: "Immunology / Rheumatology" },
  { match: /non[- ]small[- ]cell lung|nsclc/i, indication: "Non-Small Cell Lung Cancer", area: "Oncology" },
  { match: /breast cancer/i, indication: "Breast Cancer", area: "Oncology" },
  { match: /prostate cancer/i, indication: "Prostate Cancer", area: "Oncology" },
  { match: /multiple myeloma/i, indication: "Multiple Myeloma", area: "Oncology / Hematology" },
  { match: /alzheimer/i, indication: "Alzheimer's Disease", area: "Neurology" },
  { match: /parkinson/i, indication: "Parkinson's Disease", area: "Neurology" },
  { match: /multiple sclerosis/i, indication: "Multiple Sclerosis", area: "Neurology" },
  { match: /heart failure/i, indication: "Heart Failure", area: "Cardiovascular" },
  { match: /hypertension/i, indication: "Hypertension", area: "Cardiovascular" },
  { match: /asthma/i, indication: "Asthma", area: "Respiratory" },
  { match: /copd|chronic obstructive/i, indication: "COPD", area: "Respiratory" },
  { match: /psoriasis/i, indication: "Psoriasis", area: "Dermatology / Immunology" },
  { match: /atopic dermatitis/i, indication: "Atopic Dermatitis", area: "Dermatology / Immunology" },
  { match: /crohn/i, indication: "Crohn's Disease", area: "Gastroenterology" },
  { match: /ulcerative colitis/i, indication: "Ulcerative Colitis", area: "Gastroenterology" },
  { match: /obesity/i, indication: "Obesity", area: "Endocrinology / Metabolism" },
  { match: /chronic kidney disease|ckd/i, indication: "Chronic Kidney Disease", area: "Nephrology" },
  { match: /depress/i, indication: "Major Depressive Disorder", area: "Psychiatry" },
];

function splitCriteriaBlock(text: string, start: RegExp, end: RegExp[]): string[] {
  const startMatch = start.exec(text);
  if (!startMatch) return [];
  const rest = text.slice(startMatch.index + startMatch[0].length);
  let endIdx = rest.length;
  for (const e of end) {
    const m = e.exec(rest);
    if (m && m.index < endIdx) endIdx = m.index;
  }
  return rest
    .slice(0, Math.min(endIdx, 4000))
    .split(/\n|•|;|\s(?=\d{1,2}[.)]\s)/)
    .map((l) => l.replace(/^[\s\-–*\d.)]+/, "").trim())
    .filter((l) => l.length > 6 && l.length < 300)
    .slice(0, 12);
}

function firstLineAfter(text: string, label: RegExp): string | null {
  const m = label.exec(text);
  if (!m) return null;
  const line = text
    .slice(m.index + m[0].length, m.index + m[0].length + 400)
    .split(/\n/)
    .map((s) => s.replace(/^[\s:–-]+/, "").trim())
    .find((s) => s.length > 5);
  return line ? line.slice(0, 280) : null;
}

function toMonths(value: number, unit: string): number {
  const u = unit.toLowerCase();
  if (u.startsWith("week")) return Math.max(1, Math.round(value / 4.345));
  if (u.startsWith("year")) return value * 12;
  if (u.startsWith("day")) return Math.max(1, Math.round(value / 30));
  return value;
}

const OBJECTIVE_KEYWORDS: [RegExp, StrategicObjective][] = [
  [/rapid|accelerated|fast(?:er)?\s+(?:enrol|recruit)/i, "fast-recruitment"],
  [/cost[- ]effective|cost optimi[sz]ation|budget/i, "cost-optimization"],
  [/regulatory (?:submission|approval|readiness)|registrational|pivotal/i, "regulatory-readiness"],
  [/divers(?:e|ity)|under-?represented|representative (?:population|enrol)/i, "diverse-population"],
  [/rare disease|orphan/i, "rare-disease-coverage"],
  [/risk[- ]based monitoring|low[- ]risk/i, "low-risk-execution"],
  [/experienced (?:investigators|sites)|high[- ]quality sites|centres? of excellence|centers? of excellence/i, "high-quality-sites"],
];

export function heuristicExtract(text: string): ProtocolExtraction {
  const warnings: string[] = [
    "Extracted with rule-based parsing (no LLM configured). Review every field before continuing.",
  ];
  const phase = PHASE_PATTERNS.find(([re]) => re.test(text))?.[1] ?? null;
  const known = KNOWN_INDICATIONS.find((k) => k.match.test(text));
  let indication = known?.indication ?? null;
  if (!indication) {
    const m = /(?:patients|subjects|participants|adults)\s+with\s+([A-Za-z0-9'\- ]{3,60}?)(?:[.,;(]|\s+who|\s+and)/i.exec(text);
    if (m) indication = m[1].trim();
  }

  const enrollMatch =
    /(?:approximately|total of|up to|enrol+|randomi[sz]e)\D{0,20}(\d{2,5})\s*(?:patients|participants|subjects)/i.exec(text) ??
    /(\d{2,5})\s*(?:patients|participants|subjects)\s*(?:will be|are planned)/i.exec(text);
  const enrollmentTarget = enrollMatch ? Number(enrollMatch[1]) : null;

  const durMatch = /(?:study|trial|total)\s+duration\D{0,30}(\d{1,3})\s*(weeks?|months?|years?)/i.exec(text);
  const studyDurationMonths = durMatch ? toMonths(Number(durMatch[1]), durMatch[2]) : null;
  const recMatch = /(?:recruitment|enrol+ment)\s+(?:period|duration)\D{0,30}(\d{1,3})\s*(weeks?|months?|years?)/i.exec(text);
  const recruitmentDurationMonths = recMatch ? toMonths(Number(recMatch[1]), recMatch[2]) : null;

  const ageGroups: string[] = [];
  const minAge = /(?:aged?|age)\s*(?:≥|>=|of at least|between)?\s*(\d{1,2})\s*(?:years|yrs)?/i.exec(text);
  const minAgeN = minAge ? Number(minAge[1]) : 18;
  if (minAgeN < 18) ageGroups.push("Child (0–17)");
  ageGroups.push("Adult (18–64)");
  if (!/(?:≤|<=|up to|to)\s*6[0-4]\s*years/i.test(text)) ageGroups.push("Older Adult (65+)");

  const targetGeography = Object.keys(COUNTRY_REFERENCE).filter((c) =>
    new RegExp(`\\b${c.replace(/\s+/g, "\\s+")}\\b`, "i").test(text),
  );

  const inclusionCriteria = splitCriteriaBlock(text, /inclusion criteria[:\s]*/i, [/exclusion criteria/i, /\n\s*\n\s*[A-Z][A-Za-z ]{3,40}\n/]);
  const exclusionCriteria = splitCriteriaBlock(text, /exclusion criteria[:\s]*/i, [/\n\s*\n\s*[A-Z][A-Za-z ]{3,40}\n/, /(?:primary|secondary) (?:end ?point|outcome)/i]);

  const primaryEndpoint = firstLineAfter(text, /primary (?:end ?point|outcome(?: measure)?)s?[:\s]/i);
  const secondaryLine = firstLineAfter(text, /secondary (?:end ?point|outcome(?: measure)?)s?[:\s]/i);
  const secondaryEndpoints = secondaryLine
    ? secondaryLine.split(/;|,\s(?=[A-Z])/).map((s) => s.trim()).filter(Boolean).slice(0, 6)
    : [];
  const objectiveLine = firstLineAfter(text, /(?:primary )?objectives?[:\s]/i);
  const titleLine = firstLineAfter(text, /(?:study|protocol) title[:\s]/i) ?? text.split(/\n/).find((l) => l.trim().length > 15)?.trim().slice(0, 160) ?? null;
  const sponsor = firstLineAfter(text, /sponsor[:\s]/i);

  const sitesMatch = /(?:approximately|about|up to|at)?\s*(\d{1,4})\s+(?:investigational\s+|clinical\s+|study\s+)?(?:sites|centers|centres)\b/i.exec(text);
  const countriesMatch = /(\d{1,2})\s+countries\b/i.exec(text);

  if (!indication) warnings.push("Indication could not be detected.");
  if (!enrollmentTarget) warnings.push("Enrollment target could not be detected.");
  if (inclusionCriteria.length === 0) warnings.push("No inclusion criteria section detected.");

  return {
    studyName: titleLine,
    sponsor: sponsor ? sponsor.slice(0, 80) : null,
    therapeuticArea: known?.area ?? null,
    indication,
    phase,
    studyType: /observational/i.test(text) ? "Observational" : /randomi[sz]ed/i.test(text) ? "Interventional — Randomized" : "Interventional",
    enrollmentTarget,
    inclusionCriteria,
    exclusionCriteria,
    primaryEndpoint,
    secondaryEndpoints,
    studyDurationMonths,
    recruitmentDurationMonths,
    targetGeography,
    ageGroups,
    studyObjectives: objectiveLine ? [objectiveLine] : [],
    targetPopulation: indication ? `Patients with ${indication}` : null,
    desiredOutcome: primaryEndpoint,
    safetyExpectations: null,
    competitiveDifferentiator: null,
    numberOfCountries: countriesMatch ? Number(countriesMatch[1]) : targetGeography.length || null,
    numberOfSites: sitesMatch ? Number(sitesMatch[1]) : null,
    strategicObjectives: OBJECTIVE_KEYWORDS.filter(([re]) => re.test(text)).map(([, o]) => o),
    llm: "heuristic",
    method: "heuristic",
    warnings,
  };
}

/* ======================================================================
 * 2. Evidence gap assessment (deterministic baseline)
 * ==================================================================== */

const PHASE_RANK: Record<string, number> = { "Phase I": 1, "Phase II": 2, "Phase III": 3, "Phase IV": 4 };
const BIOMARKER_RE = /hba1c|ldl|pd-?l1|her2|egfr|crp|das28|biomarker|ctdna|eGFR|psa|viral load|fev1/i;
/** Typical enrolment rate (patients/site/month) by phase — industry rule-of-thumb, used for feasibility flags only. */
export const PHASE_SITE_RATE: Record<string, number> = { "Phase I": 1.2, "Phase II": 0.7, "Phase III": 0.5, "Phase IV": 0.9 };

function geographyAncestry(geo: string[]): Set<EvidenceGapTag> {
  const tags = new Set<EvidenceGapTag>();
  for (const c of geo) COUNTRY_REFERENCE[c]?.ancestry.forEach((t) => tags.add(t));
  return tags;
}

export function heuristicEvidenceGaps(cdp: CdpData): EvidenceGapAssessment {
  const phaseRank = PHASE_RANK[cdp.profile.phase] ?? 2;
  const ages = cdp.protocol.ageGroups;
  const geo = cdp.protocol.targetGeography;
  const geoTags = geographyAncestry(geo);
  const duration = Number(cdp.enrollment.studyDurationMonths) || 0;
  const endpointText = [cdp.protocol.primaryEndpoint, ...cdp.protocol.secondaryEndpoints, cdp.tpp.desiredOutcome].join(" ");
  const hasBiomarker = BIOMARKER_RE.test(endpointText);

  const evidence: EvidenceItem[] = [
    {
      id: "phase1-safety",
      label: "Phase I Safety Data",
      status: phaseRank >= 3 ? "available" : phaseRank === 2 ? "limited" : "missing",
      rationale:
        phaseRank === 1
          ? "This study is the first-in-human safety step, so this evidence is being generated now."
          : "Assumed from phase progression. Check this against the Investigator's Brochure.",
    },
    {
      id: "biomarker",
      label: "Biomarker Data",
      status: hasBiomarker ? "available" : "limited",
      rationale: hasBiomarker
        ? "The endpoints use a measurable biomarker, which supports stratification and PK/PD modelling."
        : "No validated biomarker was found in the endpoints. Consider an exploratory biomarker substudy.",
    },
    {
      id: "long-term-efficacy",
      label: "Long-Term Efficacy Data",
      status: phaseRank >= 3 && duration >= 24 ? "limited" : phaseRank === 4 ? "available" : "missing",
      rationale:
        duration >= 24
          ? `A planned duration of ${duration} months gives partial durability evidence.`
          : `A planned duration of ${duration || "unknown"} months is too short to show durability of effect.`,
    },
    {
      id: "pediatric",
      label: "Pediatric Data",
      status: ages.includes("Child (0–17)") ? "limited" : "missing",
      rationale: ages.includes("Child (0–17)")
        ? "Children are included. Pediatric dosing and safety evidence will be generated."
        : "No pediatric population. A PIP/iPSP waiver or deferral may be needed.",
    },
    {
      id: "regional",
      label: "Regional Population Data",
      status: geoTags.size >= 3 ? "available" : geoTags.size >= 1 ? "limited" : "missing",
      rationale:
        geo.length > 0
          ? `The target geography (${geo.join(", ")}) covers ${geoTags.size} ancestry group(s).`
          : "No target geography is defined yet, so regional representation is unknown.",
    },
  ];

  const gaps: EvidenceGapInsight[] = [];
  const pushGap = (g: EvidenceGapInsight) => gaps.push(g);

  if (!geoTags.has("asian")) {
    pushGap({
      id: "gap-asian",
      title: "More Asian population representation needed",
      detail: "Too few Asian participants may limit ICH E5 bridging for Japan, China and Korea filings.",
      severity: phaseRank >= 3 ? "High" : "Medium",
      category: "Population Representation",
      recommendation: "Add at least one East or South Asian country, such as Japan, South Korea or India.",
      tags: ["asian"],
    });
  }
  if (cdp.objectives.includes("diverse-population") && !(geoTags.has("hispanic-latino") && geoTags.has("african"))) {
    pushGap({
      id: "gap-diversity",
      title: "Hispanic/Latino and Black participants underrepresented",
      detail: "The diverse-population objective is not met by the current geography, and FDA diversity action plans expect representative enrolment.",
      severity: "Medium",
      category: "Diversity",
      recommendation: "Consider Brazil, Colombia, South Africa or US sites with diverse catchments.",
      tags: ["hispanic-latino", "african"],
    });
  }
  pushGap({
    id: "gap-elderly",
    title: ages.includes("Older Adult (65+)") ? "Elderly subgroup data may be underpowered" : "Elderly subgroup data required",
    detail: ages.includes("Older Adult (65+)")
      ? "Adults over 65 are eligible but usually enrol below their share of disease prevalence."
      : "Excluding adults over 65 creates a labelling gap for a population that often carries a high disease burden.",
    severity: ages.includes("Older Adult (65+)") ? "Low" : "Medium",
    category: "Subgroup Evidence",
    recommendation: "Set an enrolment target for participants over 65 and favour countries with older populations.",
    tags: ["elderly"],
  });
  if (phaseRank >= 2 && duration < 24) {
    pushGap({
      id: "gap-long-term",
      title: "Long-term efficacy evidence missing",
      detail: `A ${duration || "short"}-month design will not show durability. Payers and HTA bodies often ask for 52 weeks or more.`,
      severity: phaseRank >= 3 ? "High" : "Medium",
      category: "Efficacy Evidence",
      recommendation: "Plan an open-label extension or registry follow-up.",
      tags: ["long-term"],
    });
  }
  if (!hasBiomarker) {
    pushGap({
      id: "gap-biomarker",
      title: "No predictive biomarker strategy",
      detail: "Without a biomarker, responder enrichment and dose selection depend only on clinical endpoints.",
      severity: "Low",
      category: "Translational Evidence",
      recommendation: "Add exploratory biomarker sampling at baseline and at the primary endpoint visit.",
      tags: ["biomarker"],
    });
  }

  // Recruitment feasibility check using a phase rule-of-thumb site rate.
  const target = Number(cdp.enrollment.targetEnrollment) || 0;
  const sites = Number(cdp.enrollment.numberOfSites) || 0;
  const months = Number(cdp.enrollment.recruitmentDurationMonths) || 0;
  const benchRate = PHASE_SITE_RATE[cdp.profile.phase] ?? 0.6;
  if (target > 0 && sites > 0 && months > 0) {
    const required = target / (sites * months);
    if (required > benchRate * 1.1) {
      pushGap({
        id: "gap-recruitment",
        title: "Recruitment feasibility risk identified",
        detail: `The plan needs ${required.toFixed(2)} patients per site per month, but the typical ${cdp.profile.phase || "trial"} rate is about ${benchRate}.`,
        severity: required > benchRate * 1.6 ? "High" : "Medium",
        category: "Operational Feasibility",
        recommendation: `Add sites (about ${Math.ceil(target / (benchRate * months))} needed), extend recruitment, or favour high-prevalence countries.`,
        tags: ["recruitment"],
      });
    }
  }
  if (cdp.objectives.includes("rare-disease-coverage")) {
    pushGap({
      id: "gap-rare",
      title: "Limited natural-history data",
      detail: "In rare diseases, patients are scattered and external-control or natural-history evidence is often needed.",
      severity: "Medium",
      category: "Rare Disease",
      recommendation: "Work with patient registries and centres of excellence in populous countries.",
      tags: ["rare-disease", "recruitment"],
    });
  }

  const high = gaps.filter((g) => g.severity === "High").length;
  const missing = evidence.filter((e) => e.status === "missing").length;
  return {
    evidence,
    gaps,
    summary: `${missing} of ${evidence.length} evidence areas are missing and ${gaps.length} gap(s) were found (${high} high severity). The most important: ${gaps[0]?.title ?? "none"}.`,
    llm: "heuristic",
    method: "heuristic",
    generatedAt: new Date().toISOString(),
  };
}

/* ======================================================================
 * 3. Country strategy (live metrics + reference data + objective weights)
 * ==================================================================== */

export type CountryMetricKey =
  | "populationMatch"
  | "recruitmentFeasibility"
  | "competitionLevel"
  | "regulatoryComplexity"
  | "costIndex"
  | "diversityContribution"
  | "evidenceGapCoverage";

const BASE_WEIGHTS: Record<CountryMetricKey, number> = {
  populationMatch: 0.2,
  recruitmentFeasibility: 0.2,
  competitionLevel: 0.1,
  regulatoryComplexity: 0.1,
  costIndex: 0.1,
  diversityContribution: 0.1,
  evidenceGapCoverage: 0.2,
};

const OBJECTIVE_BOOSTS: Record<StrategicObjective, Partial<Record<CountryMetricKey, number>>> = {
  "fast-recruitment": { recruitmentFeasibility: 0.15, competitionLevel: 0.05 },
  "cost-optimization": { costIndex: 0.15 },
  "regulatory-readiness": { regulatoryComplexity: 0.15 },
  "diverse-population": { diversityContribution: 0.15, evidenceGapCoverage: 0.05 },
  "rare-disease-coverage": { populationMatch: 0.15 },
  "low-risk-execution": { regulatoryComplexity: 0.05, competitionLevel: 0.05 },
  "high-quality-sites": { recruitmentFeasibility: 0.05, regulatoryComplexity: 0.05 },
};

export function countryWeights(objectives: StrategicObjective[]): Record<CountryMetricKey, number> {
  const w = { ...BASE_WEIGHTS };
  for (const o of objectives) {
    for (const [k, v] of Object.entries(OBJECTIVE_BOOSTS[o] ?? {})) {
      w[k as CountryMetricKey] += v as number;
    }
  }
  const total = Object.values(w).reduce((a, b) => a + b, 0);
  (Object.keys(w) as CountryMetricKey[]).forEach((k) => (w[k] = Number((w[k] / total).toFixed(3))));
  return w;
}

/** Metrics where a higher raw score is WORSE; overall uses (100 - score). */
const INVERTED: CountryMetricKey[] = ["competitionLevel", "regulatoryComplexity", "costIndex"];

function normalize(values: (number | null)[], log = false): (number | null)[] {
  const xs = values.map((v) => (v === null || v <= 0 ? null : log ? Math.log10(v + 1) : v));
  const valid = xs.filter((v): v is number => v !== null);
  if (valid.length === 0) return xs.map(() => null);
  const min = Math.min(...valid);
  const max = Math.max(...valid);
  return xs.map((v) => (v === null ? null : max === min ? 50 : ((v - min) / (max - min)) * 100));
}

const band = (score: number) => (score < 34 ? "Low" : score < 67 ? "Medium" : "High");

function withTimeout<T>(p: Promise<T>, ms: number): Promise<T | null> {
  return Promise.race([p, new Promise<null>((resolve) => setTimeout(() => resolve(null), ms))]);
}

function uniqueCountries(): { region: string; country: string }[] {
  const seen = new Set<string>();
  const out: { region: string; country: string }[] = [];
  for (const def of REGION_DEFINITIONS) {
    if (seen.has(def.country)) continue;
    seen.add(def.country);
    out.push(def);
  }
  return out;
}

function sourceOf(row: RegionRow | null, field: "prevalence" | "other"): CountryMetricValue["source"] {
  if (!row) return "unavailable";
  if (field === "prevalence") {
    if (row.prevalenceSource === "orphanet-live") return "live";
    if (row.prevalenceSource === "claims-synthetic") return "claims-synthetic";
    if (row.prevalenceSource === "llm-estimated") return "llm-estimated";
    return "unavailable";
  }
  if (row.regionMetricsSource === "claims-synthetic") return "claims-synthetic";
  if (row.regionMetricsSource === "llm-estimated") return "llm-estimated";
  return "unavailable";
}

export async function computeCountryStrategy(
  cdp: CdpData,
  gaps: EvidenceGapAssessment | null | undefined,
): Promise<{ countries: CountryRecommendation[]; weights: Record<CountryMetricKey, number>; warnings: string[] }> {
  const warnings: string[] = [];
  const indication = cdp.profile.indication.trim();
  const defs = uniqueCountries().filter((d) => COUNTRY_REFERENCE[d.country]);

  let specialty = "General Medicine";
  if (indication) {
    try {
      specialty = await resolveSpecialty(indication);
    } catch {
      warnings.push(`Could not find a specialty for "${indication}", so a generic specialty was used for the live metrics.`);
    }
  }

  const rows: (RegionRow | null)[] = indication
    ? await mapWithConcurrency(defs, config.ctgov.regionConcurrency, async (d) => {
        try {
          return await withTimeout(
            buildLiveRegionRow({ region: d.region, country: d.country, indication, specialty }),
            15000,
          );
        } catch {
          return null;
        }
      })
    : defs.map(() => null);

  const missingLive = rows.filter((r) => !r).length;
  if (!indication) warnings.push("No indication set, so countries were scored on reference data only.");
  else if (missingLive > 0) warnings.push(`Live metrics were unavailable or timed out for ${missingLive} country(ies). Neutral values were used for those.`);

  const ages = cdp.protocol.ageGroups;
  const wantsElderly = ages.includes("Older Adult (65+)");
  const wantsChild = ages.includes("Child (0–17)");

  const pools = defs.map((d, i) => {
    const ref = COUNTRY_REFERENCE[d.country];
    const prev = rows[i]?.["Prevalence (per 100k)"] ?? 0;
    return prev > 0 ? prev * ref.populationMillions * 10 : null;
  });
  const popOnly = defs.map((d) => COUNTRY_REFERENCE[d.country].populationMillions);
  const poolScores = normalize(pools, true);
  const popScores = normalize(popOnly, true);

  const ageFit = defs.map((d) => {
    const ref = COUNTRY_REFERENCE[d.country];
    let s = 50;
    if (wantsElderly) s = clamp((ref.elderlySharePct / 25) * 100);
    if (wantsChild) s = wantsElderly ? (s + clamp((ref.pediatricSharePct / 40) * 100)) / 2 : clamp((ref.pediatricSharePct / 40) * 100);
    return s;
  });

  const competing = defs.map((_, i) => rows[i]?.["Active Competing Trials"] ?? null);
  const competitionScores = normalize(competing.map((c) => (c === null ? null : c + 1)), true);
  const costs = defs.map((_, i) => {
    const c = rows[i]?.["Avg Cost per Patient (USD)"] ?? 0;
    return c > 0 ? c : null;
  });
  const costScores = normalize(costs);
  const feasRaw = defs.map((_, i) => {
    const pool = pools[i] ?? popOnly[i] * 10;
    return pool / (1 + (competing[i] ?? 0));
  });
  const feasScores = normalize(feasRaw, true);

  const weightedGaps = (gaps?.gaps ?? []).filter((g) => g.tags.some((t) => t !== "biomarker" && t !== "long-term" && t !== "safety"));
  const sevWeight = { High: 3, Medium: 2, Low: 1 } as const;
  const totalGapWeight = weightedGaps.reduce((a, g) => a + sevWeight[g.severity], 0);
  const preferred = new Set(cdp.protocol.targetGeography.map((c) => c.toLowerCase()));

  const weights = countryWeights(cdp.objectives);

  const scored: CountryRecommendation[] = defs.map((d, i) => {
    const ref = COUNTRY_REFERENCE[d.country];
    const row = rows[i];

    const poolScore = poolScores[i] ?? (popScores[i] ?? 50) * 0.7;
    const populationMatch: CountryMetricValue = {
      score: round(0.75 * poolScore + 0.25 * ageFit[i]),
      label: pools[i] ? `~${Math.round(pools[i]!).toLocaleString()} prevalent pts` : `${ref.populationMillions}M population`,
      source: pools[i] ? sourceOf(row, "prevalence") : "reference",
    };

    const regWeeks = row && row["Regulatory Approval Time (weeks)"] > 0 ? row["Regulatory Approval Time (weeks)"] : null;
    const regScore = regWeeks === null ? 50 : clamp(((regWeeks - 6) / (30 - 6)) * 100);
    const regulatoryComplexity: CountryMetricValue = {
      score: round(regScore),
      label: regWeeks === null ? "Unknown" : `${band(regScore)} · ${regWeeks} wks`,
      source: regWeeks === null ? "unavailable" : sourceOf(row, "other"),
    };

    const recruitmentFeasibility: CountryMetricValue = {
      score: round(0.8 * (feasScores[i] ?? 50) + 0.2 * (100 - regScore)),
      label: band(0.8 * (feasScores[i] ?? 50) + 0.2 * (100 - regScore)),
      source: row ? "live" : "reference",
    };

    const compScore = competitionScores[i] ?? 50;
    const competitionLevel: CountryMetricValue = {
      score: round(compScore),
      label: competing[i] === null ? "Unknown" : `${band(compScore)} · ${competing[i]} active`,
      source: competing[i] === null ? "unavailable" : "live",
    };

    const costScore = costScores[i] ?? 50;
    const costIndex: CountryMetricValue = {
      score: round(costScore),
      label: costs[i] === null ? "Unknown" : `${band(costScore)} · $${Math.round(costs[i]!).toLocaleString()}/pt`,
      source: costs[i] === null ? "unavailable" : sourceOf(row, "other"),
    };

    const underrepresented = ref.ancestry.some((t) => t !== "european");
    const divScore = 0.6 * ref.heterogeneity + 0.4 * (underrepresented ? 100 : 30);
    const diversityContribution: CountryMetricValue = {
      score: round(divScore),
      label: `${band(divScore)} · ${ref.ancestry.join(", ")}`,
      source: "reference",
    };

    const countryTags = new Set<EvidenceGapTag>(ref.ancestry);
    if (ref.elderlySharePct >= 17) countryTags.add("elderly");
    if (ref.pediatricSharePct >= 25) countryTags.add("pediatric");
    if (poolScore >= 60) countryTags.add("recruitment");
    if (ref.populationMillions >= 100) countryTags.add("rare-disease");
    const covered = weightedGaps.filter((g) => g.tags.some((t) => countryTags.has(t)));
    const coveredWeight = covered.reduce((a, g) => a + sevWeight[g.severity], 0);
    const gapScore = totalGapWeight > 0 ? (coveredWeight / totalGapWeight) * 100 : 50;
    const coveredGapTags = [...new Set(covered.flatMap((g) => g.tags.filter((t) => countryTags.has(t))))];
    const evidenceGapCoverage: CountryMetricValue = {
      score: round(gapScore),
      label: totalGapWeight > 0 ? `${covered.length}/${weightedGaps.length} gaps addressed` : "No regional gaps",
      source: "reference",
    };

    const metrics: Record<CountryMetricKey, CountryMetricValue> = {
      populationMatch,
      recruitmentFeasibility,
      competitionLevel,
      regulatoryComplexity,
      costIndex,
      diversityContribution,
      evidenceGapCoverage,
    };
    let overall = 0;
    for (const k of Object.keys(weights) as CountryMetricKey[]) {
      const s = metrics[k].score;
      overall += weights[k] * (INVERTED.includes(k) ? 100 - s : s);
    }
    if (preferred.has(d.country.toLowerCase())) overall += 5;

    return {
      country: d.country,
      region: d.region,
      lat: ref.lat,
      lng: ref.lng,
      overallScore: round(clamp(overall)),
      recommended: false,
      rank: 0,
      ...metrics,
      regulatoryWeeks: regWeeks,
      activeCompetingTrials: competing[i],
      prevalencePer100k: row && row["Prevalence (per 100k)"] > 0 ? row["Prevalence (per 100k)"] : null,
      avgCostPerPatientUsd: costs[i],
      coveredGapTags,
      rationale: "",
    };
  });

  scored.sort((a, b) => b.overallScore - a.overallScore);
  const n = Math.max(1, Math.min(12, Number(cdp.enrollment.numberOfCountries) || 5));
  scored.forEach((c, i) => {
    c.rank = i + 1;
    c.recommended = i < n;
    c.rationale = deterministicRationale(c, weights);
  });

  return { countries: scored, weights, warnings };
}

const METRIC_LABEL: Record<CountryMetricKey, string> = {
  populationMatch: "population match",
  recruitmentFeasibility: "recruitment feasibility",
  competitionLevel: "low competition",
  regulatoryComplexity: "fast regulatory path",
  costIndex: "cost efficiency",
  diversityContribution: "diversity contribution",
  evidenceGapCoverage: "evidence-gap coverage",
};

export function deterministicRationale(c: CountryRecommendation, weights: Record<CountryMetricKey, number>): string {
  const contributions = (Object.keys(weights) as CountryMetricKey[]).map((k) => {
    const s = c[k].score;
    return { k, value: INVERTED.includes(k) ? 100 - s : s };
  });
  const strengths = [...contributions].sort((a, b) => b.value - a.value).slice(0, 2);
  const weakest = [...contributions].sort((a, b) => a.value - b.value)[0];
  const gapLine = c.coveredGapTags.length ? ` It helps close evidence gaps for: ${c.coveredGapTags.join(", ")}.` : "";
  return `${c.country} ranks #${c.rank} (${c.overallScore}/100), led by ${METRIC_LABEL[strengths[0].k]} (${Math.round(strengths[0].value)}) and ${METRIC_LABEL[strengths[1].k]} (${Math.round(strengths[1].value)}).${gapLine} Main watch-out: ${METRIC_LABEL[weakest.k]} (${Math.round(weakest.value)}).`;
}

export { ANCESTRY_TAGS };
