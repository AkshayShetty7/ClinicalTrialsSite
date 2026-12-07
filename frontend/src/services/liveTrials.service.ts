import type { LiveTrialLandscapeResponse } from "../types";
import { apiJson } from "./api";

export interface LiveTrialLandscapeParams {
  indication: string;
  country?: string;
  ageGroups?: string[];
}

/* ---- O-18: one shared landscape cache for the analysis and the Ongoing Trials page ---- */

const LANDSCAPE_CACHE_TTL_MS = 15 * 60 * 1000;
const LANDSCAPE_CACHE_MAX = 30;
type LandscapeEntry = { at: number; promise: Promise<LiveTrialLandscapeResponse>; data?: LiveTrialLandscapeResponse };
const landscapeCache = new Map<string, LandscapeEntry>();

function landscapeKey(p: LiveTrialLandscapeParams): string {
  return JSON.stringify([
    p.indication.trim().toLowerCase(),
    (p.country ?? "").toLowerCase(),
    [...(p.ageGroups ?? [])].sort(),
  ]);
}

/** Cached landscape for these exact inputs, if already loaded (no request). */
export function peekLiveTrialLandscape(params: LiveTrialLandscapeParams): LiveTrialLandscapeResponse | null {
  const hit = landscapeCache.get(landscapeKey(params));
  return hit && hit.data && Date.now() - hit.at < LANDSCAPE_CACHE_TTL_MS ? hit.data : null;
}

/** Drops cached landscapes so a new analysis run gets current data. */
export function markLiveTrialLandscapeStale(): void {
  landscapeCache.clear();
}

/**
 * Live ClinicalTrials.gov landscape for an indication/country. Results are
 * cached for 15 minutes; identical requests in flight are shared; failures
 * aren't cached.
 */
export function fetchLiveTrialLandscape(
  params: LiveTrialLandscapeParams,
): Promise<LiveTrialLandscapeResponse> {
  const key = landscapeKey(params);
  const hit = landscapeCache.get(key);
  if (hit && Date.now() - hit.at < LANDSCAPE_CACHE_TTL_MS) return hit.promise;

  const entry: LandscapeEntry = { at: Date.now(), promise: requestLiveTrialLandscape(params) };
  entry.promise.then(
    (data) => {
      entry.data = data;
    },
    () => {
      if (landscapeCache.get(key) === entry) landscapeCache.delete(key);
    },
  );
  landscapeCache.delete(key);
  landscapeCache.set(key, entry);
  while (landscapeCache.size > LANDSCAPE_CACHE_MAX) {
    const oldest = landscapeCache.keys().next().value;
    if (oldest === undefined) break;
    landscapeCache.delete(oldest);
  }
  return entry.promise;
}

function requestLiveTrialLandscape(
  params: LiveTrialLandscapeParams,
): Promise<LiveTrialLandscapeResponse> {
  const qs = new URLSearchParams({ indication: params.indication });
  if (params.country) qs.set("country", params.country);
  if (params.ageGroups && params.ageGroups.length > 0) {
    qs.set("ageGroups", params.ageGroups.join(","));
  }
  return apiJson<LiveTrialLandscapeResponse>(
    `/api/live-trials?${qs.toString()}`,
    { fallbackError: "Could not load the live trial landscape." },
  );
}
