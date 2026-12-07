/**
 * CDP-driven 10-factor strategic site score.
 *
 * Built ON TOP of the shared pipeline's RankingRow output (no backend change),
 * blending site-level components with CDP country strategy signals and
 * re-weighting by the plan's strategic objectives. Factors without data are
 * excluded and their weight is redistributed — the same convention the
 * existing 5-component score already uses.
 */
import { ENHANCED_FACTORS, FACTOR_OBJECTIVE_BOOSTS } from "../constants/cdp";
import type { RankingRow } from "../types";
import type {
  CountryRecommendation,
  EnhancedFactor,
  EnhancedFactorKey,
  EnhancedSiteScore,
  StrategicObjective,
} from "../types/cdp";

const clamp = (n: number) => Math.max(0, Math.min(100, n));
const avg = (...xs: (number | null | undefined)[]) => {
  const v = xs.filter((x): x is number => typeof x === "number" && !Number.isNaN(x));
  return v.length ? v.reduce((a, b) => a + b, 0) / v.length : null;
};

export function objectiveFactorWeights(objectives: StrategicObjective[]): Record<EnhancedFactorKey, number> {
  const w = Object.fromEntries(ENHANCED_FACTORS.map((f) => [f.key, f.baseWeight])) as Record<EnhancedFactorKey, number>;
  for (const o of objectives) {
    for (const [k, v] of Object.entries(FACTOR_OBJECTIVE_BOOSTS[o] ?? {})) w[k as EnhancedFactorKey] += v as number;
  }
  const total = Object.values(w).reduce((a, b) => a + b, 0);
  (Object.keys(w) as EnhancedFactorKey[]).forEach((k) => (w[k] = (w[k] / total) * 100));
  return w;
}

export function computeEnhancedScore(
  row: RankingRow,
  country: CountryRecommendation | null,
  objectives: StrategicObjective[],
  studyDurationMonths: number | null,
): EnhancedSiteScore {
  const c = row.components;
  const checks = row.requirementChecks ?? [];
  const riskBase = row.riskLevel === "Low" ? 90 : row.riskLevel === "Medium" ? 60 : 25;
  const fc = row.enrollmentForecast;

  let timeline: number | null = null;
  let timelineBasis = "No enrollment forecast is available for this site.";
  if (fc?.probability != null) {
    timeline = fc.probability;
    timelineBasis = `Chance of reaching the site's target in time, from its own trial history: ${fc.probability}%.`;
  } else if (fc && fc.estimatedMonthsToTarget > 0) {
    const horizon = studyDurationMonths || fc.durationMonths;
    timeline = clamp((horizon / fc.estimatedMonthsToTarget) * 70);
    timelineBasis = `About ${fc.estimatedMonthsToTarget.toFixed(1)} months to target against a ${horizon}-month window.`;
  }

  const raw: Record<EnhancedFactorKey, { value: number | null; basis: string }> = {
    populationMatch: {
      value: country
        ? c.diversity != null
          ? 0.6 * country.populationMatch.score + 0.4 * c.diversity
          : country.populationMatch.score
        : c.diversity,
      basis: country
        ? `Country population match ${country.populationMatch.score}, blended with the site's diversity score.`
        : "Site diversity score (no country strategy available).",
    },
    protocolFit: {
      value: checks.length ? (checks.filter((x) => x.pass).length / checks.length) * 100 : null,
      basis: checks.length ? `${checks.filter((x) => x.pass).length} of ${checks.length} protocol requirements met.` : "No protocol requirement checks available.",
    },
    evidenceGapCoverage: {
      value: country ? clamp(0.7 * country.evidenceGapCoverage.score + 0.3 * (c.diversity ?? country.evidenceGapCoverage.score)) : null,
      basis: country
        ? `Country evidence-gap coverage ${country.evidenceGapCoverage.score} (${country.coveredGapTags.join(", ") || "no tagged gaps"}).`
        : "Needs a CDP country strategy.",
    },
    enrollmentCapacity: { value: c.recruitment, basis: "Pipeline recruitment component (historical enrollment rate and competing trials)." },
    investigatorExperience: { value: c.quality, basis: "Pipeline quality component (investigator and site track record)." },
    endpointCapability: {
      value: avg(c.quality, row.suitabilityScore),
      basis: "Quality component blended with site suitability for the required specialty.",
    },
    recruitmentTimelineFit: { value: timeline, basis: timelineBasis },
    regulatoryReadiness: {
      value: country ? 100 - country.regulatoryComplexity.score : null,
      basis: country ? `Country regulatory path: ${country.regulatoryComplexity.label}.` : "Needs a CDP country strategy.",
    },
    historicalPerformance: {
      value: avg(c.retention, row.suitabilityScore),
      basis: "Retention (dropout) component blended with the overall suitability history.",
    },
    riskScore: {
      value: clamp(riskBase - 5 * (row.highRiskCount ?? 0)),
      basis: `${row.riskLevel} risk, ${row.highRiskCount ?? 0} high-severity record(s). Higher is safer.`,
    },
  };

  const weights = objectiveFactorWeights(objectives);
  const availableWeight = ENHANCED_FACTORS.reduce(
    (a, f) => a + (raw[f.key].value === null ? 0 : weights[f.key]),
    0,
  );

  const factors: EnhancedFactor[] = ENHANCED_FACTORS.map((f) => {
    const value = raw[f.key].value;
    const effective = value === null || availableWeight === 0 ? 0 : (weights[f.key] / availableWeight) * 100;
    return {
      key: f.key,
      label: f.label,
      weight: Number(effective.toFixed(1)),
      value: value === null ? null : Math.round(clamp(value)),
      basis: raw[f.key].basis,
    };
  });

  const strategicScore = Math.round(
    factors.reduce((a, f) => a + (f.value === null ? 0 : (f.value * f.weight) / 100), 0),
  );
  return { siteId: row.siteId, strategicScore, factors };
}
