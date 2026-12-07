/**
 * Clinical Development Plan (CDP) module types.
 * Mirrors backend/src/cdp/types.ts — keep both in sync.
 */

export type WorkflowMode = "DIRECT_ANALYSIS" | "CDP_DRIVEN";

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
  strategicObjectives: StrategicObjective[];
  llm: string;
  method: "llm" | "heuristic";
  warnings: string[];
}

export type EvidenceStatus = "available" | "limited" | "missing";
export type Severity = "Low" | "Medium" | "High";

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
  severity: Severity;
  category: string;
  recommendation: string;
  tags: string[];
}

export interface EvidenceGapAssessment {
  evidence: EvidenceItem[];
  gaps: EvidenceGapInsight[];
  summary: string;
  llm: string;
  method: "llm" | "heuristic";
  generatedAt: string;
}

export interface CountryMetricValue {
  score: number;
  label: string;
  source: "live" | "claims-synthetic" | "llm-estimated" | "reference" | "unavailable";
}

export type CountryMetricKey =
  | "populationMatch"
  | "recruitmentFeasibility"
  | "competitionLevel"
  | "regulatoryComplexity"
  | "costIndex"
  | "diversityContribution"
  | "evidenceGapCoverage";

export interface CountryRecommendation extends Record<CountryMetricKey, CountryMetricValue> {
  country: string;
  region: string;
  lat: number;
  lng: number;
  overallScore: number;
  recommended: boolean;
  rank: number;
  regulatoryWeeks: number | null;
  activeCompetingTrials: number | null;
  prevalencePer100k: number | null;
  avgCostPerPatientUsd: number | null;
  coveredGapTags: string[];
  rationale: string;
}

export interface CountryStrategyResponse {
  countries: CountryRecommendation[];
  weights: Record<CountryMetricKey, number>;
  narrative: string;
  llm: string;
  warnings: string[];
  generatedAt: string;
}

/** User-editable enrollment planner inputs (outputs are derived client-side). */
export interface EnrollmentPlanInputs {
  startDate: string; // ISO yyyy-mm-dd — planned study start (protocol approval)
  siteRate: number | ""; // patients / site / month override
  /** Per-country manual overrides of allocated patients. */
  allocationOverrides: Record<string, number>;
  /** Per-country manual overrides of site counts. */
  siteOverrides: Record<string, number>;
}

export interface CountryEnrollmentPlan {
  country: string;
  sites: number;
  patients: number;
  capacity: number;
  activationMonth: number;
  monthlyRate: number;
  utilization: number; // patients / capacity
}

export interface EnrollmentForecastPoint {
  month: number;
  cumulative: number;
  planned: number;
}

export interface EnrollmentPlanResult {
  target: number;
  recruitmentMonths: number;
  siteRate: number;
  perCountry: CountryEnrollmentPlan[];
  totalSites: number;
  totalCapacity: number;
  projectedTotal: number;
  achievable: boolean;
  monthsToTarget: number | null;
  curve: EnrollmentForecastPoint[];
  probability: number; // 0-100 heuristic confidence
}

export type MilestoneStatus = "Planned" | "On Track" | "At Risk" | "Delayed";
export type GoNoGo = "Go" | "Conditional" | "No-Go" | "Pending";

export interface Milestone {
  id: string;
  label: string;
  date: string; // ISO
  plannedDate: string; // ISO — target from CDP plan
  successCriteria: string;
  status: MilestoneStatus;
  decision: GoNoGo;
  decisionNote: string;
  month: number;
}

export interface CopilotMessage {
  role: "user" | "assistant";
  content: string;
  llm?: string;
}

export interface CopilotResponse {
  answer: string;
  llm: string;
  followUps: string[];
}

export interface ExecutiveSummaryResponse {
  summary: string;
  keyPoints: string[];
  llm: string;
}

export type CdpStep =
  | "cdp-dashboard"
  | "cdp-evidence"
  | "cdp-country"
  | "cdp-enrollment"
  | "cdp-milestones"
  | "cdp-report";

/** Kind of source document uploaded on the unified CDP entry screen. */
export type CdpDocumentKind = "pdf" | "word" | "text" | "pasted";

/** Source document held in memory (not persisted) until the CDP is generated. */
export interface CdpSourceDocument {
  kind: CdpDocumentKind;
  fileName: string | null;
  text: string;
  /** True once "Extract Details" has run on this exact document. */
  extracted: boolean;
  /**
   * O-20: server-side id (sha256 of the text) once the document is stored.
   * Saves then send this instead of the whole text.
   */
  docHash?: string;
}

/** Ten-factor weighted site score used in CDP-driven ranking. */
export type EnhancedFactorKey =
  | "populationMatch"
  | "protocolFit"
  | "evidenceGapCoverage"
  | "enrollmentCapacity"
  | "investigatorExperience"
  | "endpointCapability"
  | "recruitmentTimelineFit"
  | "regulatoryReadiness"
  | "historicalPerformance"
  | "riskScore";

export interface EnhancedFactor {
  key: EnhancedFactorKey;
  label: string;
  weight: number; // effective % after objective boosts & redistribution
  value: number | null; // 0-100; null = no data (weight redistributed)
  basis: string;
}

export interface EnhancedSiteScore {
  siteId: string;
  strategicScore: number;
  factors: EnhancedFactor[];
}

/** User overrides for a computed milestone's Go / No-Go decision (UI-052). */
export interface MilestoneOverride {
  decision?: GoNoGo;
  decisionNote?: string;
}

/** Everything needed to reopen a Clinical Development Plan exactly as it was saved. */
export interface CdpReportSnapshot {
  /** 1 = original format; 2 adds edits, milestone overrides, source document and step. */
  version: 1 | 2;
  cdpData: CdpData;
  evidenceGapData: EvidenceGapAssessment | null;
  countryStrategyData: CountryStrategyResponse | null;
  selectedStrategyCountries: string[];
  enrollmentInputs: EnrollmentPlanInputs;
  executiveSummary: ExecutiveSummaryResponse | null;
  generatedAt: string | null;
  /** Original AI text for each section the user edited, keyed by edit key. */
  aiOriginals?: Record<string, string>;
  milestoneOverrides?: Record<string, MilestoneOverride>;
  /** Uploaded protocol/synopsis text (may be truncated). */
  sourceDocument?: CdpSourceDocument | null;
  manualFields?: string[];
  cdpStep?: CdpStep;
}
