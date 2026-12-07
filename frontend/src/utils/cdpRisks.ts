import type {
  CdpData,
  CountryRecommendation,
  EnrollmentPlanResult,
  EvidenceGapAssessment,
  ExecutiveSummaryResponse,
  Milestone,
  Severity,
} from "../types/cdp";

export type KeyRiskCategory = "Recruitment" | "Evidence" | "Operational";

export interface KeyRisk {
  category: KeyRiskCategory;
  title: string;
  detail: string;
  severity: Severity;
  mitigation: string;
}

const SEV_ORDER: Record<Severity, number> = { High: 0, Medium: 1, Low: 2 };

/**
 * Derives the Final CDP Report's key risks from the generated plan outputs.
 * Rule-based and traceable: every risk points back to a specific metric.
 */
export function deriveKeyRisks(
  cdp: CdpData,
  gaps: EvidenceGapAssessment | null,
  countries: CountryRecommendation[],
  plan: EnrollmentPlanResult | null,
  milestones: Milestone[],
): KeyRisk[] {
  const risks: KeyRisk[] = [];

  // Recruitment
  if (!plan) {
    risks.push({
      category: "Recruitment",
      title: "No enrollment forecast",
      detail: "Set a Target Enrollment and choose countries to test whether recruitment is feasible.",
      severity: "Medium",
      mitigation: "Complete the Enrollment Feasibility step.",
    });
  } else {
    if (!plan.achievable) {
      risks.push({
        category: "Recruitment",
        title: "The enrollment target is at risk",
        detail: `Projected ${plan.projectedTotal.toLocaleString()} of ${plan.target.toLocaleString()} patients within the recruitment window (${plan.probability}% planning confidence).`,
        severity: plan.projectedTotal < plan.target * 0.8 ? "High" : "Medium",
        mitigation: "Add sites or high-feasibility countries, or extend the recruitment window.",
      });
    } else if (plan.probability < 65) {
      risks.push({
        category: "Recruitment",
        title: "Little headroom in enrollment capacity",
        detail: `Capacity just covers the target (${plan.probability}% planning confidence).`,
        severity: "Low",
        mitigation: "Keep backup (rescue) sites ready to activate.",
      });
    }
    for (const p of plan.perCountry.filter((x) => x.utilization > 1.05)) {
      risks.push({
        category: "Recruitment",
        title: `${p.country} is allocated beyond its capacity`,
        detail: `${p.patients} patients allocated against an estimated capacity of ${p.capacity}.`,
        severity: "Medium",
        mitigation: `Move patients to another country or add sites in ${p.country}.`,
      });
    }
  }
  for (const c of countries.filter((x) => x.competitionLevel.score >= 67)) {
    risks.push({
      category: "Recruitment",
      title: `Crowded trial landscape in ${c.country}`,
      detail: `Competition score ${c.competitionLevel.score}/100${c.activeCompetingTrials != null ? ` (${c.activeCompetingTrials} active competing trials)` : ""}.`,
      severity: "Medium",
      mitigation: "Prioritise sites with a low local trial load and strong referral networks.",
    });
  }

  // Evidence
  for (const g of (gaps?.gaps ?? []).filter((x) => x.severity !== "Low").slice(0, 5)) {
    risks.push({
      category: "Evidence",
      title: g.title,
      detail: g.detail,
      severity: g.severity,
      mitigation: g.recommendation,
    });
  }

  // Operational
  for (const c of countries.filter((x) => x.regulatoryComplexity.score >= 67)) {
    risks.push({
      category: "Operational",
      title: `Slow regulatory path in ${c.country}`,
      detail: `Regulatory complexity ${c.regulatoryComplexity.score}/100${c.regulatoryWeeks ? ` (about ${c.regulatoryWeeks} weeks to approval)` : ""}.`,
      severity: "Medium",
      mitigation: `Submit to ${c.country} first, or plan its activation for later.`,
    });
  }
  for (const c of countries.filter((x) => x.costIndex.score >= 75)) {
    risks.push({
      category: "Operational",
      title: `High cost per patient in ${c.country}`,
      detail: `Cost index ${c.costIndex.score}/100${c.avgCostPerPatientUsd ? ` (about $${Math.round(c.avgCostPerPatientUsd).toLocaleString()} per patient)` : ""}.`,
      severity: "Low",
      mitigation: "Balance with lower-cost countries if cost matters more than speed.",
    });
  }
  for (const m of milestones.filter((x) => x.status === "Delayed" || x.status === "At Risk")) {
    risks.push({
      category: "Operational",
      title: `${m.label} is ${m.status === "Delayed" ? "delayed" : "at risk"}`,
      detail: `Forecast ${m.date} against a planned ${m.plannedDate}.`,
      severity: m.status === "Delayed" ? "High" : "Medium",
      mitigation: m.decisionNote,
    });
  }
  const targetCountries = Number(cdp.enrollment.numberOfCountries) || 0;
  if (targetCountries > 0 && countries.length > 0 && countries.length < targetCountries) {
    risks.push({
      category: "Operational",
      title: "Fewer countries than planned",
      detail: `${countries.length} countries selected against a planned ${targetCountries}.`,
      severity: "Low",
      mitigation: "Add countries in Country Strategy if you need more geographic spread.",
    });
  }

  return risks.sort((a, b) => SEV_ORDER[a.severity] - SEV_ORDER[b.severity]);
}

/** Executive recommendations: the AI key points, or rule-based ones from the top risks. */
export function deriveRecommendations(
  summary: ExecutiveSummaryResponse | null,
  risks: KeyRisk[],
  countries: CountryRecommendation[],
): string[] {
  if (summary?.keyPoints?.length) return summary.keyPoints;
  const recs: string[] = [];
  if (countries.length) recs.push(`Go ahead with ${countries.map((c) => c.country).join(", ")} as the core country mix.`);
  for (const r of risks.slice(0, 4)) recs.push(r.mitigation);
  return recs.length ? recs : ["Generate the Clinical Development Plan to get recommendations."];
}
