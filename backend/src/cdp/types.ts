/**
 * Clinical Development Plan (CDP) module — shared request/response contracts.
 *
 * These mirror `frontend/src/types/cdp.ts`. Keep both files in sync when a
 * field changes. Everything here is additive: the existing site-selection
 * pipeline types in ../types.ts are untouched.
 */

export type StrategicObjective =
  | "fast-recruitment"
  | "cost-optimization"
  | "regulatory-readiness"
  | "diverse-population"
  | "rare-disease-coverage"
  | "low-risk-execution"
  | "high-quality-sites";

export interface CdpStudyProfile {
  studyName: string;
  sponsor: string;
  therapeuticArea: string;
  indication: string;
  phase: string;
  studyType: string;
}

export interface CdpTargetProductProfile {
  targetPopulation: string;
  desiredOutcome: string;
  safetyExpectations: string;
  competitiveDifferentiator: string;
}

export interface CdpEnrollmentStrategy {
  targetEnrollment: number | "";
  numberOfCountries: number | "";
  numberOfSites: number | "";
  recruitmentDurationMonths: number | "";
  studyDurationMonths: number | "";
}

export interface CdpProtocolDetails {
  inclusionCriteria: string[];
  exclusionCriteria: string[];
  primaryEndpoint: string;
  secondaryEndpoints: string[];
  targetGeography: string[];
  ageGroups: string[];
  studyObjectives: string[];
}

export interface CdpData {
  profile: CdpStudyProfile;
  tpp: CdpTargetProductProfile;
  enrollment: CdpEnrollmentStrategy;
  objectives: StrategicObjective[];
  protocol: CdpProtocolDetails;
  source: "manual" | "ai-extracted";
  updatedAt: string | null;
}

/* ---------- AI protocol extraction ---------- */

export interface ProtocolExtractionRequest {
  text: string;
  fileName?: string;
}

export interface ProtocolExtraction {
  studyName: string | null;
  sponsor: string | null;
  therapeuticArea: string | null;
  indication: string | null;
  phase: string | null;
  studyType: string | null;
  enrollmentTarget: number | null;
  inclusionCriteria: string[];
  exclusionCriteria: string[];
  primaryEndpoint: string | null;
  secondaryEndpoints: string[];
  studyDurationMonths: number | null;
  recruitmentDurationMonths: number | null;
  targetGeography: string[];
  ageGroups: string[];
  studyObjectives: string[];
  targetPopulation: string | null;
  desiredOutcome: string | null;
  safetyExpectations: string | null;
  competitiveDifferentiator: string | null;
  numberOfCountries: number | null;
  numberOfSites: number | null;
  /** Objectives inferred from the document; subset of StrategicObjective. */
  strategicObjectives: StrategicObjective[];
  llm: string;
  method: "llm" | "heuristic";
  warnings: string[];
}

/* ---------- Evidence gap assessment ---------- */

export type EvidenceStatus = "available" | "limited" | "missing";

export type EvidenceGapTag =
  | "asian"
  | "hispanic-latino"
  | "african"
  | "european"
  | "middle-eastern"
  | "elderly"
  | "pediatric"
  | "long-term"
  | "biomarker"
  | "recruitment"
  | "safety"
  | "rare-disease";

export interface EvidenceItem {
  id: string;
  label: string;
  status: EvidenceStatus;
  rationale: string;
}

export interface EvidenceGapInsight {
  id: string;
  title: string;
  detail: string;
  severity: "Low" | "Medium" | "High";
  category: string;
  recommendation: string;
  tags: EvidenceGapTag[];
}

export interface EvidenceGapAssessment {
  evidence: EvidenceItem[];
  gaps: EvidenceGapInsight[];
  summary: string;
  llm: string;
  method: "llm" | "heuristic";
  generatedAt: string;
}

/* ---------- Country strategy ---------- */

export interface CountryMetricValue {
  score: number; // 0-100, direction documented per metric
  label: string; // human-readable band, e.g. "Low", "12 wks"
  source: "live" | "claims-synthetic" | "llm-estimated" | "reference" | "unavailable";
}

export interface CountryRecommendation {
  country: string;
  region: string;
  lat: number;
  lng: number;
  overallScore: number;
  recommended: boolean;
  rank: number;
  /** Higher = better match. */
  populationMatch: CountryMetricValue;
  /** Higher = more feasible. */
  recruitmentFeasibility: CountryMetricValue;
  /** Higher = MORE competition (worse). */
  competitionLevel: CountryMetricValue;
  /** Higher = MORE complex (worse). */
  regulatoryComplexity: CountryMetricValue;
  /** Higher = MORE expensive (worse). */
  costIndex: CountryMetricValue;
  /** Higher = better. */
  diversityContribution: CountryMetricValue;
  /** Higher = better. */
  evidenceGapCoverage: CountryMetricValue;
  regulatoryWeeks: number | null;
  activeCompetingTrials: number | null;
  prevalencePer100k: number | null;
  avgCostPerPatientUsd: number | null;
  coveredGapTags: EvidenceGapTag[];
  rationale: string;
}

export interface CountryStrategyRequest {
  cdp: CdpData;
  evidenceGaps?: EvidenceGapAssessment | null;
}

export interface CountryStrategyResponse {
  countries: CountryRecommendation[];
  weights: Record<string, number>;
  narrative: string;
  llm: string;
  warnings: string[];
  generatedAt: string;
}

/* ---------- Copilot & executive summary ---------- */

export interface CopilotMessage {
  role: "user" | "assistant";
  content: string;
}

export interface CopilotRequest {
  question: string;
  history?: CopilotMessage[];
  /** Compact JSON snapshot of the current workflow state, built client-side. */
  context?: Record<string, unknown>;
}

export interface CopilotResponse {
  answer: string;
  llm: string;
  followUps: string[];
}

export interface ExecutiveSummaryRequest {
  context: Record<string, unknown>;
}

export interface ExecutiveSummaryResponse {
  summary: string;
  keyPoints: string[];
  llm: string;
}
