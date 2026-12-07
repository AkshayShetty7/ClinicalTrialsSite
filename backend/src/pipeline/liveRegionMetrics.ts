import type { RegionRow } from "../types.js";
import { getActiveCompetingTrialsCount } from "../services/ctgov.client.js";
import { estimateRegionMetrics, llmStatus } from "../llm/client.js";
import { config } from "../config.js";
import { getClaimsRegionMetrics } from "./claimsRegionMetrics.js";
import { getOrphanetPrevalencePer100k } from "../services/orphadata.client.js";
import { TtlCache, cacheLimit } from "../utils/ttlCache.js";
import { createLogger, errInfo } from "../utils/logger.js";

const log = createLogger("liveRegionMetrics");

export interface BuildLiveRegionRowParams {
  region: string;
  country: string;
  indication: string;
  specialty: string;
}

interface MetricsCacheEntry {
  fields: {
    prevalencePer100k: number | null;
    regulatoryApprovalWeeks: number | null;
    avgCostPerPatientUsd: number | null;
  };
  rationale: string;
}
// O-08: size-limited, expiring cache.
const metricsCache = new TtlCache<MetricsCacheEntry>({
  name: "regionMetrics",
  maxEntries: cacheLimit("CACHE_MAX_REGION_METRICS", 2000),
});

const NO_PREVALENCE_RETRY_MS = 10 * 60 * 1000;

export async function buildLiveRegionRow(
  params: BuildLiveRegionRowParams,
): Promise<RegionRow> {
  const competingCountRaw = await getActiveCompetingTrialsCount(
    params.indication,
    params.country,
  );
  const competingTrials = competingCountRaw ?? 0;

  let orphanetPrevalence: Awaited<ReturnType<typeof getOrphanetPrevalencePer100k>> = null;
  try {
    orphanetPrevalence = await getOrphanetPrevalencePer100k(params.indication, params.country);
  } catch (err) {
    log.warn(
      { region: params.region, country: params.country, indication: params.indication, ...errInfo(err) },
      "Orphanet prevalence lookup failed",
    );
  }

  const cacheKey = `${params.region}|${params.country}|${params.indication}`.toLowerCase();
  let prevalence = 0;
  let regulatoryWeeks = 0;
  let avgCostPerPatient = 0;
  let regionMetricsSource: RegionRow["regionMetricsSource"] = "unavailable";
  let metricsWarning: string | undefined;

  const claimsMetrics = getClaimsRegionMetrics(params.indication, params.country);
  if (claimsMetrics) {
    return {
      Region: params.region,
      Country: params.country,
      Indication: params.indication,
      "Prevalence (per 100k)": orphanetPrevalence?.perHundredK ?? claimsMetrics.prevalencePer100k,
      "Regulatory Approval Time (weeks)": claimsMetrics.regulatoryApprovalWeeks,
      "Active Competing Trials": competingTrials,
      "Avg Cost per Patient (USD)": claimsMetrics.avgCostPerPatientUsd,
      competingTrialsSource: "live",
      regionMetricsSource: "claims-synthetic",
      metricsWarning: undefined,
      prevalenceSource: orphanetPrevalence ? "orphanet-live" : "claims-synthetic",
      prevalenceCitation: orphanetPrevalence?.citation,
    };
  }

  const cached = metricsCache.get(cacheKey);
  if (cached) {
    prevalence = cached.fields.prevalencePer100k ?? 0;
    regulatoryWeeks = cached.fields.regulatoryApprovalWeeks ?? 0;
    avgCostPerPatient = cached.fields.avgCostPerPatientUsd ?? 0;
    regionMetricsSource = "llm-estimated";
    if (cached.fields.prevalencePer100k == null && !orphanetPrevalence) {
      metricsWarning = `${params.region}, ${params.country}: no prevalence estimate is available for "${params.indication}", so Gross Eligible/Available/Expected Recruitment are shown as 0 for every site in this country. Try the indication's standard name (e.g. one from the indication list).`;
    }
  } else if (llmStatus().configured) {
    try {
      const estimate = await estimateRegionMetrics({
        region: params.region,
        country: params.country,
        indication: params.indication,
        specialty: params.specialty,
      });
      metricsCache.set(
        cacheKey,
        { fields: estimate.fields, rationale: estimate.rationale },
        // No prevalence means every site shows 0 patients, so don't keep that
        // answer for hours: retry after a few minutes.
        estimate.fields.prevalencePer100k == null ? NO_PREVALENCE_RETRY_MS : config.ctgov.cacheTtlMs,
      );
      prevalence = estimate.fields.prevalencePer100k ?? 0;
      regulatoryWeeks = estimate.fields.regulatoryApprovalWeeks ?? 0;
      avgCostPerPatient = estimate.fields.avgCostPerPatientUsd ?? 0;
      regionMetricsSource = "llm-estimated";
      if (estimate.fields.prevalencePer100k === null && !orphanetPrevalence) {
        metricsWarning = `${params.region}, ${params.country}: LLM returned prevalencePer100k=null for "${params.indication}" (it estimated the other fields but said it had no basis for prevalence) — Gross Eligible/Available/Expected Recruitment are all shown as 0 for every site in this country as a direct result.`;
      }
    } catch (err) {
      log.error(
        { region: params.region, country: params.country, indication: params.indication, ...errInfo(err) },
        "estimateRegionMetrics failed",
      );
      metricsWarning = `${params.region}, ${params.country}: LLM region-metrics estimate failed (${(err as Error).message}) (AI-estimated fields unavailable) — ${orphanetPrevalence ? "Regulatory/Cost" : "Prevalence/Regulatory/Cost"} shown as 0.`;
    }
  } else {
    metricsWarning = `${params.region}, ${params.country}: LLM not configured — no public source exists for Regulatory/Cost at this granularity, so ${orphanetPrevalence ? "those fields are" : "Prevalence/Regulatory/Cost are"} unavailable (shown as 0).`;
  }

  return {
    Region: params.region,
    Country: params.country,
    Indication: params.indication,
    "Prevalence (per 100k)": orphanetPrevalence?.perHundredK ?? prevalence,
    "Regulatory Approval Time (weeks)": regulatoryWeeks,
    "Active Competing Trials": competingTrials,
    "Avg Cost per Patient (USD)": avgCostPerPatient,
    competingTrialsSource: "live",
    regionMetricsSource,
    metricsWarning,
    prevalenceSource: orphanetPrevalence
      ? "orphanet-live"
      : regionMetricsSource === "llm-estimated"
        ? "llm-estimated"
        : "unavailable",
    prevalenceCitation: orphanetPrevalence?.citation,
  };
}