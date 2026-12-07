import { predictRegionWithLLM, llmStatus } from "./client.js";
import { REGION_DEFINITIONS } from "../data/regionMap.js";
import { buildLiveRegionRow } from "../pipeline/liveRegionMetrics.js";
import { buildLiveCandidateSites } from "../pipeline/liveCandidateSites.js";
import { buildLiveRiskRecords } from "../pipeline/liveRiskAssessment.js";
import { scoreSites } from "../pipeline/scoring.js";
import { resolveSpecialty } from "../pipeline/liveIndications.js";
import { mapWithConcurrency } from "../utils/concurrency.js";
import { config } from "../config.js";
import type {
  PipelineInput,
  RegionCandidate,
  RegionPrediction,
  RegionPredictionResponse,
} from "../types.js";

const ASSUMED_CATCHMENT = 5_000_000;

function normalize(values: number[]): number[] {
  const min = Math.min(...values);
  const max = Math.max(...values);
  if (max === min) return values.map(() => 0.5);
  return values.map((v) => (v - min) / (max - min));
}

const clamp01 = (n: number) => Math.max(0, Math.min(1, n));

function costWeightForTier(budgetTier?: string): number {
  switch ((budgetTier || "Mid").toLowerCase()) {
    case "low":
      return 1;
    case "high":
      return 0.15;
    case "all":
      return 0;
    default:
      return 0.6;
  }
}

type RegionRowLike = Awaited<ReturnType<typeof buildLiveRegionRow>>;

/**
 * Cheap first-pass score from region-level metrics only (no site work):
 * the same prevalence / regulatory / competition / cost terms and weights as
 * the full score below, re-normalised to what's available here.
 */
function preScore(rows: RegionRowLike[], budgetTier?: string): number[] {
  const nPrev = normalize(rows.map((r) => r["Prevalence (per 100k)"]));
  const nReg = normalize(rows.map((r) => r["Regulatory Approval Time (weeks)"]));
  const nComp = normalize(rows.map((r) => r["Active Competing Trials"]));
  const nCost = normalize(rows.map((r) => r["Avg Cost per Patient (USD)"]));
  const cw = costWeightForTier(budgetTier);
  return rows.map(
    (_, i) =>
      (0.22 * nPrev[i] + 0.12 * (1 - nReg[i]) + 0.1 * (1 - nComp[i]) + 0.08 * cw * (1 - nCost[i])) /
      (0.44 + 0.08 * cw),
  );
}

/**
 * Order regions for site work: regions the user picked first, then by the
 * cheap first-pass score.
 */
function shortlistOrder(rows: RegionRowLike[], input: PipelineInput): RegionRowLike[] {
  const picked = new Set((input.regions ?? []).map((r) => `${r.region}|${r.country}`.toLowerCase()));
  const pre = preScore(rows, input.budgetTier);
  return rows
    .map((r, i) => ({ r, s: pre[i], picked: picked.has(`${r.Region}|${r.Country}`.toLowerCase()) }))
    .sort((a, b) => Number(b.picked) - Number(a.picked) || b.s - a.s)
    .map((x) => x.r);
}

async function buildCandidates(
  input: PipelineInput,
  specialty: string,
): Promise<{ candidates: RegionCandidate[]; excludedNoSites: number; regionsConsidered: number; regionsTotal: number }> {
  const sampleSize = Number(input.sampleSize) || 300;
  const durationMonths = Number(input.durationMonths) || 18;
  const { budgetTier } = input;

  const regionRows = await mapWithConcurrency(
    REGION_DEFINITIONS,
    config.ctgov.regionConcurrency,
    (def) =>
      buildLiveRegionRow({
        region: def.region,
        country: def.country,
        indication: input.indication,
        specialty,
      }),
  );

  let excludedNoSites = 0;

  const avg = (arr: number[]) =>
    arr.length ? arr.reduce((a, b) => a + b, 0) / arr.length : 0;

  // O-02: build candidate sites only for a shortlist of the most promising
  // regions (capped sites each), instead of every region. If fewer than two of
  // them have live sites, the next batch is tried so a prediction is still made.
  const ordered = shortlistOrder(regionRows, input);
  const batchSize = Math.max(1, config.predictRegion.shortlist);
  const built: (Awaited<ReturnType<typeof buildRegion>>)[] = [];
  let regionsConsidered = 0;
  while (regionsConsidered < ordered.length) {
    const batch = ordered.slice(regionsConsidered, regionsConsidered + batchSize);
    regionsConsidered += batch.length;
    built.push(...(await mapWithConcurrency(batch, config.ctgov.regionConcurrency, buildRegion)));
    if (built.filter((b) => b !== null).length >= 2) break;
  }

  async function buildRegion(r: RegionRowLike) {
      const liveCandidates = await buildLiveCandidateSites({
        indication: input.indication,
        specialty,
        region: r.Region,
        country: r.Country,
        regulatoryWeeks: r["Regulatory Approval Time (weeks)"],
        regionCompetingTrials: r["Active Competing Trials"],
        avgCostPerPatient: r["Avg Cost per Patient (USD)"],
        maxSites: config.predictRegion.maxSites,
      }).catch(() => []);

      const scorable = liveCandidates.filter((c) => c.evalRow);
      if (scorable.length === 0) {
        excludedNoSites += 1;
        return null;
      }

      const evalRows = scorable.map((c) => c.evalRow!);
      const scored = scoreSites(evalRows);
      const suitabilities = scored.map((s) => s.score);

      const enrollmentRates = evalRows
        .map((e) => e["Historical Enrollment Rate (pts/month)"])
        .filter((n): n is number => typeof n === "number");

      const highRiskCount = (
        await Promise.all(
          scorable.map(async (c) => {
            try {
              const result = await buildLiveRiskRecords({
                siteId: c.site["Site ID"],
                facilityName: c.site["Site Name"],
                city: c.site.City || null,
                country: c.site.Country,
                indication: input.indication,
                specialty,
                region: r.Region,
                nearbyCompetingTrials: c.nearbyCompetingTrials,
                history: c.history,
                facilityWideHistory: c.facilityWideHistory,
                benchmarkMedianSampleSize: c.benchmarkMedianSampleSize,
              });
              return result.risks.filter(
                (x) => x["Overall Risk Rating"] === "High",
              ).length;
            } catch {
              return 0;
            }
          }),
        )
      ).reduce((a, b) => a + b, 0);

      const avgEnrollmentRate = avg(enrollmentRates);
      const capacityPerMonth = avgEnrollmentRate * scorable.length;
      const monthsToEnroll =
        capacityPerMonth > 0 ? sampleSize / capacityPerMonth : Infinity;

      return {
        region: r.Region,
        country: r.Country,
        prevalence: r["Prevalence (per 100k)"],
        regulatoryWeeks: r["Regulatory Approval Time (weeks)"],
        competingTrials: r["Active Competing Trials"],
        competingTrialsSource: r.competingTrialsSource ?? "live",
        avgCostPerPatient: r["Avg Cost per Patient (USD)"],
        siteCount: scorable.length,
        avgSuitability: Math.round(avg(suitabilities) * 10) / 10,
        bestSuitability: suitabilities.length ? Math.max(...suitabilities) : 0,
        highRiskCount,
        highRiskPerSite:
          Math.round((highRiskCount / scorable.length) * 100) / 100,
        avgEnrollmentRate: Math.round(avgEnrollmentRate * 10) / 10,
        estimatedPatients: Math.round(
          (r["Prevalence (per 100k)"] / 100000) * ASSUMED_CATCHMENT,
        ),
        monthsToEnroll:
          monthsToEnroll === Infinity
            ? null
            : Math.round(monthsToEnroll * 10) / 10,
        score: 0, // filled in below, once the whole set is known
      };
  }

  const rows = built.filter((r): r is NonNullable<typeof r> => r !== null);
  const regionsTotal = regionRows.length;

  if (rows.length === 0) return { candidates: [], excludedNoSites, regionsConsidered, regionsTotal };

  const nPrevalence = normalize(rows.map((r) => r.prevalence));
  const nSuitability = normalize(rows.map((r) => r.avgSuitability));
  const nRegulatory = normalize(rows.map((r) => r.regulatoryWeeks));
  const nCompeting = normalize(rows.map((r) => r.competingTrials));
  const nCost = normalize(rows.map((r) => r.avgCostPerPatient));
  const nRisk = normalize(rows.map((r) => r.highRiskPerSite));
  const nDepth = normalize(rows.map((r) => r.siteCount));

  const costWeight = costWeightForTier(budgetTier);

  rows.forEach((r, i) => {
    const enrollFeasibility =
      r.monthsToEnroll === null
        ? 0
        : clamp01((durationMonths * 0.6) / r.monthsToEnroll);

    const score =
      0.22 * nPrevalence[i] +
      0.2 * nSuitability[i] +
      0.16 * enrollFeasibility +
      0.12 * (1 - nRegulatory[i]) +
      0.1 * (1 - nCompeting[i]) +
      0.1 * (1 - nRisk[i]) +
      0.1 * nDepth[i] +
      0.08 * costWeight * (1 - nCost[i]);

    r.score = Math.round((score / (1 + 0.08 * costWeight)) * 1000) / 10;
  });

  rows.sort((a, b) => b.score - a.score);
  return { candidates: rows, excludedNoSites, regionsConsidered, regionsTotal };
}

function heuristicPrediction(
  candidates: RegionCandidate[],
  note: string,
): RegionPrediction {
  const top = candidates[0];
  const second = candidates[1];
  const gap = second ? top.score - second.score : 100;

  const keyFactors = [
    `${top.estimatedPatients.toLocaleString()} estimated eligible patients`,
    `${top.siteCount} candidate site(s), avg suitability ${top.avgSuitability}/100`,
    `${top.regulatoryWeeks}-week regulatory approval`,
    `${top.competingTrials} active competing trial(s)`,
    `$${top.avgCostPerPatient.toLocaleString()} avg cost per patient`,
  ];

  const watchOuts: string[] = [];
  if (top.highRiskPerSite >= 1)
    watchOuts.push(
      `${top.highRiskCount} high-severity risk record(s) across ${top.siteCount} site(s)`,
    );
  if (top.monthsToEnroll !== null && top.monthsToEnroll > 12)
    watchOuts.push(
      `Estimated ~${top.monthsToEnroll} months to full enrollment at historical rates`,
    );
  if (gap < 3 && second)
    watchOuts.push(
      `${second.region} scores within ${gap.toFixed(1)} points — the two are close to interchangeable`,
    );

  return {
    region: top.region,
    country: top.country,
    confidence: gap >= 8 ? "High" : gap >= 3 ? "Medium" : "Low",
    confidenceReason: !second
      ? "Only one region has viable sites for this indication, so there is nothing to weigh it against."
      : gap >= 8
        ? `${top.region} leads the runner-up (${second.region}) by ${gap.toFixed(1)} points — a clear, not marginal, win.`
        : gap >= 3
          ? `${top.region} leads ${second.region} by ${gap.toFixed(1)} points — ahead, but not decisively.`
          : `${top.region} and ${second.region} are within ${gap.toFixed(1)} points, so the ordering could flip on small changes to trial assumptions.`,
    rationale:
      `${note} ${top.region}, ${top.country} ranks first on the weighted composite score ` +
      `(${top.score}/100) built from prevalence, site suitability, enrollment capacity, ` +
      `regulatory timeline, competing-trial load, risk density and cost. Prevalence, ` +
      `regulatory timeline and cost figures are (AI-estimated) — no public source publishes them ` +
      `at this granularity.`,
    keyFactors,
    watchOuts,
    alternatives: candidates.slice(1, 3).map((c) => ({
      region: c.region,
      country: c.country,
      why: `Score ${c.score}/100 — ${c.siteCount} site(s), ${c.estimatedPatients.toLocaleString()} est. patients, ${c.regulatoryWeeks}-week approval.`,
    })),
  };
}

/* ---- Result cache (O-02): same inputs → same prediction, shared by concurrent callers ---- */

const PREDICTION_CACHE_MAX = 100;
const predictionCache = new Map<string, { at: number; promise: Promise<RegionPredictionResponse> }>();

function cacheKey(input: PipelineInput): string {
  return JSON.stringify({
    i: (input.indication ?? "").trim().toLowerCase(),
    p: input.phase ?? "",
    s: Number(input.sampleSize) || null,
    d: Number(input.durationMonths) || null,
    b: (input.budgetTier ?? "").toLowerCase(),
    r: (input.regions ?? []).map((r) => `${r.region}|${r.country}`.toLowerCase()).sort(),
    a: [...(input.ageGroups ?? [])].sort(),
  });
}

export function predictRegion(input: PipelineInput): Promise<RegionPredictionResponse> {
  const key = cacheKey(input);
  const now = Date.now();
  const hit = predictionCache.get(key);
  if (hit && now - hit.at < config.predictRegion.cacheTtlMs) return hit.promise;

  const promise = computePrediction(input);
  predictionCache.delete(key); // re-insert so the newest is last (oldest evicted first)
  predictionCache.set(key, { at: now, promise });
  // Failures aren't cached, so the next click tries again.
  promise.catch(() => {
    if (predictionCache.get(key)?.promise === promise) predictionCache.delete(key);
  });
  while (predictionCache.size > PREDICTION_CACHE_MAX) {
    const oldest = predictionCache.keys().next().value;
    if (oldest === undefined) break;
    predictionCache.delete(oldest);
  }
  return promise;
}

async function computePrediction(
  input: PipelineInput,
): Promise<RegionPredictionResponse> {
  const { indication } = input;

  if (!indication) {
    throw new Error(
      `Missing indication. Pick an indication before predicting a region.`,
    );
  }
  const specialty = await resolveSpecialty(indication);

  const { candidates, excludedNoSites, regionsConsidered, regionsTotal } = await buildCandidates(
    input,
    specialty,
  );
  const coverage = { regionsConsidered, regionsTotal };
  if (candidates.length === 0) {
    throw new Error(
      `No region has live ${specialty} candidate sites on ClinicalTrials.gov for "${indication}", so there is nothing to predict from.`,
    );
  }

  const status = llmStatus();
  if (!status.configured) {
    return {
      llm: "mock",
      indication,
      specialty,
      candidates,
      excludedNoSites,
      ...coverage,
      prediction: heuristicPrediction(
        candidates,
        "[MOCK — no API key configured, so this is the deterministic scoring fallback rather than an LLM prediction]",
      ),
    };
  }

  try {
    const prediction = await predictRegionWithLLM({
      input,
      specialty,
      candidates: candidates.slice(0, 8),
    });

    const match = candidates.find(
      (c) =>
        c.region.toLowerCase() === (prediction.region || "").toLowerCase() &&
        c.country.toLowerCase() === (prediction.country || "").toLowerCase(),
    );
    if (!match) {
      prediction.region = candidates[0].region;
      prediction.country = candidates[0].country;
    }

    return {
      llm: status.model,
      indication,
      specialty,
      candidates,
      excludedNoSites,
      ...coverage,
      prediction,
    };
  } catch (err) {
    return {
      llm: "fallback (scoring model)",
      indication,
      specialty,
      candidates,
      excludedNoSites,
      ...coverage,
      prediction: heuristicPrediction(
        candidates,
        `[LLM call failed (${(err as Error).message}) — showing the deterministic scoring fallback.]`,
      ),
    };
  }
}
