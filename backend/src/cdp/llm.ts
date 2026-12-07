/**
 * LLM enrichment for the CDP module. Every export has a deterministic
 * fallback (see ./engine.ts and ./copilotFallback.ts) and the controller
 * calls the fallback whenever the LLM is unconfigured or errors.
 *
 * Guardrails: prompts tell the model to use ONLY the supplied facts and never
 * invent numbers. Protocol text is truncated before sending.
 */
import { getLlmClient } from "../llm/client.js";
import type {
  CdpData,
  CopilotMessage,
  CountryRecommendation,
  EvidenceGapAssessment,
  ProtocolExtraction,
  StrategicObjective,
} from "./types.js";

const MAX_PROTOCOL_CHARS = 60_000;

function parseJson<T>(raw: string): T {
  const cleaned = raw.trim().replace(/^```(?:json)?\s*/i, "").replace(/\s*```$/, "");
  return JSON.parse(cleaned) as T;
}

const str = (v: unknown): string | null => (typeof v === "string" && v.trim() ? v.trim() : null);
const num = (v: unknown): number | null => {
  const n = typeof v === "number" ? v : typeof v === "string" ? Number(v.replace(/[^\d.]/g, "")) : NaN;
  return Number.isFinite(n) && n > 0 ? Math.round(n) : null;
};
const strArr = (v: unknown, max = 15): string[] =>
  Array.isArray(v) ? v.map((x) => (typeof x === "string" ? x.trim() : "")).filter(Boolean).slice(0, max) : [];

export function llmConfigured(): boolean {
  return !!getLlmClient().client;
}

const PHASES = ["Phase I", "Phase II", "Phase III", "Phase IV"];
const OBJECTIVES = [
  "fast-recruitment",
  "cost-optimization",
  "regulatory-readiness",
  "diverse-population",
  "rare-disease-coverage",
  "low-risk-execution",
  "high-quality-sites",
] as const;
const AGE_LABELS = ["Child (0–17)", "Adult (18–64)", "Older Adult (65+)"];

export async function extractProtocolWithLLM(text: string, countries: string[]): Promise<ProtocolExtraction> {
  const { client, model } = getLlmClient();
  if (!client) throw new Error("LLM not configured");
  const truncated = text.length > MAX_PROTOCOL_CHARS;
  const body = text.slice(0, MAX_PROTOCOL_CHARS);

  const prompt = `You are a clinical development scientist. Extract structured study design facts from the
protocol / synopsis text below. Use ONLY information present in the text. If a field is not stated, return
null (or [] for lists) — do NOT guess numbers.

Normalization rules:
- phase: one of ${JSON.stringify(PHASES)} (for Phase II/III use the higher phase) or null
- ageGroups: subset of ${JSON.stringify(AGE_LABELS)} derived from the age eligibility
- targetGeography: country names, preferring this list where applicable: ${JSON.stringify(countries)}
- durations in whole months
- inclusionCriteria / exclusionCriteria: concise bullet strings (max 12 each)
- numberOfSites / numberOfCountries: only if the text states them (integers), otherwise null
- strategicObjectives: subset of ${JSON.stringify(OBJECTIVES)} that the text clearly supports
  (e.g. "rare disease" → rare-disease-coverage, diversity/representation goals → diverse-population,
  accelerated/rapid enrollment → fast-recruitment); [] if none are stated

Reply with ONLY a JSON object with exactly these keys:
{"studyName","sponsor","therapeuticArea","indication","phase","studyType","enrollmentTarget",
 "inclusionCriteria","exclusionCriteria","primaryEndpoint","secondaryEndpoints","studyDurationMonths",
 "recruitmentDurationMonths","targetGeography","ageGroups","studyObjectives","targetPopulation",
 "desiredOutcome","safetyExpectations","competitiveDifferentiator","numberOfCountries","numberOfSites",
 "strategicObjectives"}

PROTOCOL TEXT:
"""
${body}
"""`;

  const completion = await client.chat.completions.create({
    model,
    messages: [{ role: "user", content: prompt }],
    temperature: 0.1,
    response_format: { type: "json_object" },
  });
  const p = parseJson<Record<string, unknown>>(completion.choices[0].message.content ?? "{}");
  const phase = str(p.phase);
  return {
    studyName: str(p.studyName),
    sponsor: str(p.sponsor),
    therapeuticArea: str(p.therapeuticArea),
    indication: str(p.indication),
    phase: phase && PHASES.includes(phase) ? phase : null,
    studyType: str(p.studyType),
    enrollmentTarget: num(p.enrollmentTarget),
    inclusionCriteria: strArr(p.inclusionCriteria, 12),
    exclusionCriteria: strArr(p.exclusionCriteria, 12),
    primaryEndpoint: str(p.primaryEndpoint),
    secondaryEndpoints: strArr(p.secondaryEndpoints, 8),
    studyDurationMonths: num(p.studyDurationMonths),
    recruitmentDurationMonths: num(p.recruitmentDurationMonths),
    targetGeography: strArr(p.targetGeography, 20),
    ageGroups: strArr(p.ageGroups, 3).filter((a) => AGE_LABELS.includes(a)),
    studyObjectives: strArr(p.studyObjectives, 6),
    targetPopulation: str(p.targetPopulation),
    desiredOutcome: str(p.desiredOutcome),
    safetyExpectations: str(p.safetyExpectations),
    competitiveDifferentiator: str(p.competitiveDifferentiator),
    numberOfCountries: num(p.numberOfCountries) ?? (strArr(p.targetGeography, 20).length || null),
    numberOfSites: num(p.numberOfSites),
    strategicObjectives: strArr(p.strategicObjectives, 7).filter((o): o is StrategicObjective =>
      (OBJECTIVES as readonly string[]).includes(o),
    ),
    llm: model,
    method: "llm",
    warnings: truncated
      ? [`The protocol text was cut to the first ${MAX_PROTOCOL_CHARS.toLocaleString()} characters for AI extraction.`]
      : [],
  };
}

/** Lets the LLM rewrite gap wording and add insights; severities/tags validated. */
export async function refineEvidenceGapsWithLLM(
  cdp: CdpData,
  baseline: EvidenceGapAssessment,
): Promise<EvidenceGapAssessment> {
  const { client, model } = getLlmClient();
  if (!client) throw new Error("LLM not configured");

  const prompt = `You are a clinical development strategist reviewing evidence readiness for this plan.

CDP: ${JSON.stringify({ profile: cdp.profile, tpp: cdp.tpp, enrollment: cdp.enrollment, objectives: cdp.objectives, protocol: cdp.protocol })}

A rule-based baseline assessment is below. Review it: keep items that are valid, adjust status/severity only
when the CDP facts justify it, and add up to 3 additional indication-specific gaps (e.g. known regulatory
expectations for this indication). Do NOT invent study results or numbers.

BASELINE: ${JSON.stringify({ evidence: baseline.evidence, gaps: baseline.gaps })}

Allowed evidence status: "available" | "limited" | "missing". Allowed severity: "Low" | "Medium" | "High".
Allowed tags: asian, hispanic-latino, african, european, middle-eastern, elderly, pediatric, long-term,
biomarker, recruitment, safety, rare-disease.

Reply with ONLY JSON: {"evidence":[{"id","label","status","rationale"}],"gaps":[{"id","title","detail","severity","category","recommendation","tags"}],"summary":"<2 sentences>"}`;

  const completion = await client.chat.completions.create({
    model,
    messages: [{ role: "user", content: prompt }],
    temperature: 0.3,
    response_format: { type: "json_object" },
  });
  const p = parseJson<Partial<EvidenceGapAssessment>>(completion.choices[0].message.content ?? "{}");
  const statuses = ["available", "limited", "missing"];
  const sev = ["Low", "Medium", "High"];
  const tags = new Set(["asian", "hispanic-latino", "african", "european", "middle-eastern", "elderly", "pediatric", "long-term", "biomarker", "recruitment", "safety", "rare-disease"]);

  const evidence = Array.isArray(p.evidence)
    ? p.evidence
        .filter((e) => e && e.label && statuses.includes(e.status as string))
        .map((e, i) => ({ id: str(e.id) ?? `ev-${i}`, label: String(e.label), status: e.status, rationale: String(e.rationale ?? "") }))
    : [];
  const gaps = Array.isArray(p.gaps)
    ? p.gaps
        .filter((g) => g && g.title && sev.includes(g.severity as string))
        .map((g, i) => ({
          id: str(g.id) ?? `gap-${i}`,
          title: String(g.title),
          detail: String(g.detail ?? ""),
          severity: g.severity,
          category: String(g.category ?? "General"),
          recommendation: String(g.recommendation ?? ""),
          tags: (Array.isArray(g.tags) ? g.tags : []).filter((t) => tags.has(t as string)),
        }))
    : [];
  if (evidence.length === 0 || gaps.length === 0) throw new Error("LLM evidence response incomplete");

  return {
    evidence: evidence as EvidenceGapAssessment["evidence"],
    gaps: gaps as EvidenceGapAssessment["gaps"],
    summary: str(p.summary) ?? baseline.summary,
    llm: model,
    method: "llm",
    generatedAt: new Date().toISOString(),
  };
}

export async function countryNarrativeWithLLM(
  cdp: CdpData,
  top: CountryRecommendation[],
): Promise<{ narrative: string; rationales: Record<string, string> }> {
  const { client, model } = getLlmClient();
  if (!client) throw new Error("LLM not configured");
  const compact = top.map((c) => ({
    country: c.country,
    overall: c.overallScore,
    populationMatch: c.populationMatch.score,
    recruitmentFeasibility: c.recruitmentFeasibility.score,
    competition_higherIsWorse: c.competitionLevel.score,
    regulatoryComplexity_higherIsWorse: c.regulatoryComplexity.score,
    cost_higherIsWorse: c.costIndex.score,
    diversity: c.diversityContribution.score,
    evidenceGapCoverage: c.evidenceGapCoverage.score,
    coveredGaps: c.coveredGapTags,
    regulatoryWeeks: c.regulatoryWeeks,
    activeCompetingTrials: c.activeCompetingTrials,
  }));
  const prompt = `You are a clinical operations strategist. Using ONLY the pre-computed scores below (do not
recompute or invent figures), explain the recommended country mix for this study.

Study: ${cdp.profile.indication} · ${cdp.profile.phase} · target ${cdp.enrollment.targetEnrollment} patients
Strategic objectives: ${cdp.objectives.join(", ") || "none specified"}
Recommended countries: ${JSON.stringify(compact)}

Reply with ONLY JSON: {"narrative":"<3-4 sentence portfolio-level strategy>","rationales":{"<country>":"<1-2 sentences citing its scores>"}}`;

  const completion = await client.chat.completions.create({
    model,
    messages: [{ role: "user", content: prompt }],
    temperature: 0.3,
    response_format: { type: "json_object" },
  });
  const p = parseJson<{ narrative?: unknown; rationales?: Record<string, unknown> }>(completion.choices[0].message.content ?? "{}");
  const rationales: Record<string, string> = {};
  for (const [k, v] of Object.entries(p.rationales ?? {})) if (typeof v === "string") rationales[k] = v;
  return { narrative: str(p.narrative) ?? "", rationales };
}

export async function copilotWithLLM(
  question: string,
  history: CopilotMessage[],
  context: Record<string, unknown>,
): Promise<string> {
  const { client, model } = getLlmClient();
  if (!client) throw new Error("LLM not configured");
  const system = `You are the AI Copilot inside a Clinical Development Planning & Site Selection platform.
Answer the user's question using ONLY the JSON workflow context provided. Cite concrete scores and numbers
from the context. If the context does not contain what is needed, say so plainly and suggest which workflow
step would produce it. Be concise (max ~180 words), use short paragraphs or bullets, and never invent data.
Scores: 0-100. For competitionLevel, regulatoryComplexity and costIndex a HIGHER score is WORSE.

WORKFLOW CONTEXT:
${JSON.stringify(context).slice(0, 24_000)}`;

  const completion = await client.chat.completions.create({
    model,
    messages: [
      { role: "system", content: system },
      ...history.slice(-8).map((m) => ({ role: m.role, content: m.content.slice(0, 2000) })),
      { role: "user", content: question.slice(0, 2000) },
    ],
    temperature: 0.3,
  });
  return completion.choices[0].message.content ?? "";
}

export async function executiveSummaryWithLLM(
  context: Record<string, unknown>,
): Promise<{ summary: string; keyPoints: string[] }> {
  const { client, model } = getLlmClient();
  if (!client) throw new Error("LLM not configured");
  const prompt = `Write an executive summary for a Clinical Development Plan and site-selection outcome, for a
pharma leadership audience. Use ONLY the facts in the context JSON; do not invent numbers.

CONTEXT: ${JSON.stringify(context).slice(0, 24_000)}

Reply with ONLY JSON: {"summary":"<5-7 sentence paragraph>","keyPoints":["<4-6 crisp decision-oriented bullets>"]}`;
  const completion = await client.chat.completions.create({
    model,
    messages: [{ role: "user", content: prompt }],
    temperature: 0.3,
    response_format: { type: "json_object" },
  });
  const p = parseJson<{ summary?: unknown; keyPoints?: unknown }>(completion.choices[0].message.content ?? "{}");
  const summary = str(p.summary);
  if (!summary) throw new Error("LLM returned no summary");
  return { summary, keyPoints: strArr(p.keyPoints, 6) };
}
