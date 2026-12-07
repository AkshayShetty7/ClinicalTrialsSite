import type { FinalResult, RankingRow, TrialForm } from "../types";
import type {
  CdpData,
  CountryStrategyResponse,
  EnrollmentPlanResult,
  EvidenceGapAssessment,
  Milestone,
  WorkflowMode,
} from "../types/cdp";
import { computeEnhancedScore } from "./enhancedRanking";

/**
 * Compact, JSON-safe snapshot of the workflow sent to the Copilot and the
 * executive-summary endpoint. Only planning/analysis data — no user identity.
 */
export function buildWorkflowContext(args: {
  workflowMode: WorkflowMode;
  cdpData: CdpData;
  gaps: EvidenceGapAssessment | null;
  strategy: CountryStrategyResponse | null;
  selectedCountries: string[];
  plan: EnrollmentPlanResult | null;
  milestones: Milestone[];
  ranking: RankingRow[] | null;
  form: TrialForm;
  analysisCountry: string;
  finalResult: FinalResult | null;
}): Record<string, unknown> {
  const { workflowMode, cdpData, gaps, strategy, selectedCountries, plan, milestones, ranking, form, analysisCountry, finalResult } = args;
  const isCdp = workflowMode === "CDP_DRIVEN";
  const countryRec = strategy?.countries.find((c) => c.country === analysisCountry) ?? null;

  const sites = (ranking ?? []).slice(0, 12).map((r) => ({
    rank: r.rank,
    siteName: r.siteName,
    region: r.region,
    score: r.score,
    strategicScore: isCdp
      ? computeEnhancedScore(r, countryRec, cdpData.objectives, Number(cdpData.enrollment.studyDurationMonths) || null).strategicScore
      : null,
    riskLevel: r.riskLevel,
    diversity: r.components.diversity,
    recruitment: r.components.recruitment,
    enrollmentRate: r.enrollmentForecast?.rate ?? null,
    meetsRequirements: r.meetsRequirements,
  }));

  const base: Record<string, unknown> = {
    workflowMode,
    analysis: {
      indication: form.indication,
      phase: form.phase,
      sampleSize: form.sampleSize,
      durationMonths: form.durationMonths,
      ageGroups: form.ageGroups,
      country: analysisCountry || null,
    },
    sites,
    finalRecommendation: finalResult
      ? {
          site: finalResult.recommendedSite,
          country: finalResult.country,
          score: finalResult.score,
          riskLevel: finalResult.riskLevel,
          estimatedPatients: finalResult.estimatedPatients,
        }
      : null,
  };
  if (!isCdp) return base;

  return {
    ...base,
    study: cdpData.profile,
    tpp: cdpData.tpp,
    enrollment: cdpData.enrollment,
    objectives: cdpData.objectives,
    primaryEndpoint: cdpData.protocol.primaryEndpoint,
    evidence: gaps?.evidence.map((e) => ({ label: e.label, status: e.status })) ?? [],
    evidenceGaps: gaps?.gaps.map((g) => ({ title: g.title, severity: g.severity, tags: g.tags })) ?? [],
    countries: (strategy?.countries ?? []).slice(0, 12).map((c) => ({
      country: c.country,
      rank: c.rank,
      overallScore: c.overallScore,
      recommended: selectedCountries.includes(c.country),
      populationMatch: c.populationMatch.score,
      recruitmentFeasibility: c.recruitmentFeasibility.score,
      competitionLevel: c.competitionLevel.score,
      regulatoryComplexity: c.regulatoryComplexity.score,
      costIndex: c.costIndex.score,
      diversityContribution: c.diversityContribution.score,
      evidenceGapCoverage: c.evidenceGapCoverage.score,
      coveredGapTags: c.coveredGapTags,
      rationale: c.rationale,
    })),
    enrollmentPlan: plan
      ? {
          target: plan.target,
          projectedTotal: plan.projectedTotal,
          achievable: plan.achievable,
          monthsToTarget: plan.monthsToTarget,
          probability: plan.probability,
          siteRate: plan.siteRate,
          totalSites: plan.totalSites,
          perCountry: plan.perCountry.map((p) => ({ country: p.country, sites: p.sites, patients: p.patients, capacity: p.capacity })),
        }
      : null,
    milestones: milestones.map((m) => ({ label: m.label, date: m.date, status: m.status, decision: m.decision })),
  };
}
