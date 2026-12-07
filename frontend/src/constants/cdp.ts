import type {
  CdpData,
  CdpStep,
  CountryMetricKey,
  EnhancedFactorKey,
  StrategicObjective,
} from "../types/cdp";

export const CDP_STEPS: { key: CdpStep; label: string; short: string }[] = [
  { key: "cdp-dashboard", label: "Clinical Development Plan", short: "CDP" },
  { key: "cdp-evidence", label: "Evidence Gap Assessment", short: "Evidence Gaps" },
  { key: "cdp-country", label: "Country Strategy", short: "Countries" },
  { key: "cdp-enrollment", label: "Enrollment Feasibility", short: "Enrollment" },
  { key: "cdp-milestones", label: "Milestones & Decisions", short: "Milestones" },
  { key: "cdp-report", label: "Final CDP Report", short: "CDP Report" },
];

/** Stages shown in the Generate Clinical Development Plan loader (in order). */
export const CDP_GENERATION_STAGES = [
  "Analyzing Study Protocol",
  "Identifying Evidence Gaps",
  "Building Country Strategy",
  "Estimating Enrollment Feasibility",
  "Generating Milestones",
  "Generating Final Clinical Development Plan",
] as const;

export const STRATEGIC_OBJECTIVES: {
  value: StrategicObjective;
  label: string;
  hint: string;
}[] = [
  { value: "fast-recruitment", label: "Fast Recruitment", hint: "Favours large patient pools and low competition" },
  { value: "cost-optimization", label: "Cost Optimization", hint: "Favours lower per-patient cost markets" },
  { value: "regulatory-readiness", label: "Regulatory Readiness", hint: "Favours short approval timelines" },
  { value: "diverse-population", label: "Diverse Population", hint: "Favours ancestrally diverse, underrepresented populations" },
  { value: "rare-disease-coverage", label: "Rare Disease Coverage", hint: "Favours populous markets and registries" },
  { value: "low-risk-execution", label: "Low Risk Execution", hint: "Favours low-risk sites and predictable regulators" },
  { value: "high-quality-sites", label: "High Quality Sites", hint: "Favours experienced investigators and strong track records" },
];

export const CDP_PHASES = ["Phase I", "Phase II", "Phase III", "Phase IV"];
export const CDP_AGE_GROUPS = ["Child (0–17)", "Adult (18–64)", "Older Adult (65+)"];
export const THERAPEUTIC_AREAS = [
  "Oncology",
  "Endocrinology / Metabolism",
  "Immunology / Rheumatology",
  "Cardiovascular",
  "Neurology",
  "Respiratory",
  "Infectious Disease",
  "Dermatology / Immunology",
  "Gastroenterology",
  "Nephrology",
  "Psychiatry",
  "Rare Disease",
  "Hematology",
  "Ophthalmology",
];
export const STUDY_TYPES = [
  "Interventional — Randomized",
  "Interventional — Single Arm",
  "Interventional — Adaptive",
  "Observational",
  "Registry / Real-World Evidence",
];

export const PHASE_SITE_RATE: Record<string, number> = {
  "Phase I": 1.2,
  "Phase II": 0.7,
  "Phase III": 0.5,
  "Phase IV": 0.9,
};

export function emptyCdp(): CdpData {
  return {
    profile: { studyName: "", sponsor: "", therapeuticArea: "", indication: "", phase: "", studyType: "" },
    tpp: { targetPopulation: "", desiredOutcome: "", safetyExpectations: "", competitiveDifferentiator: "" },
    enrollment: {
      targetEnrollment: "",
      numberOfCountries: 5,
      numberOfSites: "",
      recruitmentDurationMonths: "",
      studyDurationMonths: "",
    },
    objectives: [],
    protocol: {
      inclusionCriteria: [],
      exclusionCriteria: [],
      primaryEndpoint: "",
      secondaryEndpoints: [],
      targetGeography: [],
      ageGroups: [],
      studyObjectives: [],
    },
    source: "manual",
    updatedAt: null,
  };
}

/** Illustrative example plan (clearly labelled in the UI as sample data). */
export function sampleCdp(): CdpData {
  return {
    profile: {
      studyName: "SAMPLE-T2D-301: Once-Daily Oral Agent in Type 2 Diabetes",
      sponsor: "Sample Sponsor",
      therapeuticArea: "Endocrinology / Metabolism",
      indication: "Type 2 Diabetes",
      phase: "Phase III",
      studyType: "Interventional — Randomized",
    },
    tpp: {
      targetPopulation: "Adults with Type 2 Diabetes inadequately controlled on metformin",
      desiredOutcome: "HbA1c reduction ≥ 1.0% vs placebo at Week 26",
      safetyExpectations: "Low hypoglycemia risk; no clinically meaningful weight gain",
      competitiveDifferentiator: "Once-daily oral therapy with no titration",
    },
    enrollment: {
      targetEnrollment: 600,
      numberOfCountries: 5,
      numberOfSites: 80,
      recruitmentDurationMonths: 18,
      studyDurationMonths: 36,
    },
    objectives: ["fast-recruitment", "diverse-population", "high-quality-sites"],
    protocol: {
      inclusionCriteria: [
        "Adults aged 18–75 with T2D diagnosed ≥ 6 months",
        "HbA1c 7.0%–10.5% at screening",
        "Stable metformin ≥ 1,500 mg/day for ≥ 3 months",
      ],
      exclusionCriteria: [
        "Type 1 diabetes or history of DKA",
        "eGFR < 30 mL/min/1.73m²",
        "Use of insulin within 3 months",
      ],
      primaryEndpoint: "Change from baseline in HbA1c at Week 26",
      secondaryEndpoints: ["Change in fasting plasma glucose", "Change in body weight", "Incidence of hypoglycemia"],
      targetGeography: ["United States", "Poland"],
      ageGroups: ["Adult (18–64)", "Older Adult (65+)"],
      studyObjectives: ["Demonstrate superiority vs placebo on HbA1c at Week 26"],
    },
    source: "manual",
    updatedAt: null,
  };
}

export const COUNTRY_METRICS: {
  key: CountryMetricKey;
  label: string;
  inverted: boolean;
  hint: string;
}[] = [
  { key: "populationMatch", label: "Population Match", inverted: false, hint: "Prevalent patient pool × age-structure fit" },
  { key: "recruitmentFeasibility", label: "Recruitment Feasibility", inverted: false, hint: "Patient pool per competing trial, adjusted for approval speed" },
  { key: "competitionLevel", label: "Competition Level", inverted: true, hint: "Active competing trials (higher = more competition)" },
  { key: "regulatoryComplexity", label: "Regulatory Complexity", inverted: true, hint: "Approval timeline (higher = slower)" },
  { key: "costIndex", label: "Cost Index", inverted: true, hint: "Avg cost per patient (higher = costlier)" },
  { key: "diversityContribution", label: "Diversity Contribution", inverted: false, hint: "Ancestral diversity and underrepresented populations" },
  { key: "evidenceGapCoverage", label: "Evidence Gap Coverage", inverted: false, hint: "Share of evidence gaps (weighted by severity) this country helps close" },
];

export const ENHANCED_FACTORS: {
  key: EnhancedFactorKey;
  label: string;
  short: string;
  baseWeight: number;
}[] = [
  { key: "populationMatch", label: "Population Match", short: "Pop", baseWeight: 12 },
  { key: "protocolFit", label: "Protocol Fit", short: "Fit", baseWeight: 12 },
  { key: "evidenceGapCoverage", label: "Evidence Gap Coverage", short: "Gap", baseWeight: 8 },
  { key: "enrollmentCapacity", label: "Enrollment Capacity", short: "Cap", baseWeight: 14 },
  { key: "investigatorExperience", label: "Investigator Experience", short: "Inv", baseWeight: 10 },
  { key: "endpointCapability", label: "Endpoint Capability", short: "End", baseWeight: 8 },
  { key: "recruitmentTimelineFit", label: "Recruitment Timeline Fit", short: "Time", baseWeight: 10 },
  { key: "regulatoryReadiness", label: "Regulatory Readiness", short: "Reg", baseWeight: 8 },
  { key: "historicalPerformance", label: "Historical Performance", short: "Hist", baseWeight: 8 },
  { key: "riskScore", label: "Risk Score", short: "Risk", baseWeight: 10 },
];

export const FACTOR_OBJECTIVE_BOOSTS: Record<StrategicObjective, Partial<Record<EnhancedFactorKey, number>>> = {
  "fast-recruitment": { enrollmentCapacity: 6, recruitmentTimelineFit: 6 },
  "cost-optimization": { enrollmentCapacity: 3, historicalPerformance: 3 },
  "regulatory-readiness": { regulatoryReadiness: 8 },
  "diverse-population": { populationMatch: 5, evidenceGapCoverage: 5 },
  "rare-disease-coverage": { populationMatch: 6, enrollmentCapacity: 3 },
  "low-risk-execution": { riskScore: 8 },
  "high-quality-sites": { investigatorExperience: 4, endpointCapability: 3, historicalPerformance: 3 },
};
