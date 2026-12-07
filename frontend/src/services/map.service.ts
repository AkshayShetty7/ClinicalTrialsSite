import type { CombinedCatchmentResponse, LiveMapResponse } from "../types";
import { apiJson, postJson } from "./api";

export interface LiveSiteMapParams {
  indication: string;
  country?: string;
  radiusMiles?: number;
  ageGroups?: string[];
  nctId?: string;
}

/* ---- Live-map cache: a country you've already opened shows instantly ---- */

const MAP_CACHE_TTL_MS = 15 * 60 * 1000;
const MAP_CACHE_MAX = 30;
/** A forced refresh reuses another forced request for the same inputs started this recently (O-10). */
const FORCE_SHARE_MS = 5000;
type MapCacheEntry = { at: number; promise: Promise<LiveMapResponse>; data?: LiveMapResponse; forced?: boolean };
const mapCache = new Map<string, MapCacheEntry>();

/**
 * Drops every cached map so the next request for any country fetches fresh
 * data. Called once when a new analysis starts; screens that then load the
 * map share one request per country instead of each forcing their own.
 */
export function markLiveMapStale(): void {
  mapCache.clear();
}

function mapKey(p: LiveSiteMapParams): string {
  return JSON.stringify([
    p.indication.trim().toLowerCase(),
    (p.country ?? "").toLowerCase(),
    p.radiusMiles ?? null,
    [...(p.ageGroups ?? [])].sort(),
    p.nctId ?? "",
  ]);
}

/** Cached result for these exact inputs, if it's already loaded (no request). */
export function peekLiveSiteMap(params: LiveSiteMapParams): LiveMapResponse | null {
  const hit = mapCache.get(mapKey(params));
  return hit && hit.data && Date.now() - hit.at < MAP_CACHE_TTL_MS ? hit.data : null;
}

/**
 * Loads the site map for a country. Results are cached for 15 minutes per
 * (indication, country, radius, age groups, NCT); identical requests already
 * in flight are shared. `force` skips the cache (e.g. a new analysis run).
 */
export function fetchLiveSiteMap(
  params: LiveSiteMapParams,
  opts: { force?: boolean } = {},
): Promise<LiveMapResponse> {
  const key = mapKey(params);
  const hit = mapCache.get(key);
  if (!opts.force && hit && Date.now() - hit.at < MAP_CACHE_TTL_MS) return hit.promise;
  // Two screens forcing a refresh at the same moment share one request.
  if (opts.force && hit?.forced && Date.now() - hit.at < FORCE_SHARE_MS) return hit.promise;

  const entry: MapCacheEntry = {
    at: Date.now(),
    promise: requestLiveSiteMap(params),
    forced: !!opts.force,
  };
  entry.promise.then(
    (data) => {
      entry.data = data;
    },
    () => {
      if (mapCache.get(key) === entry) mapCache.delete(key); // don't cache failures
    },
  );
  mapCache.delete(key);
  mapCache.set(key, entry);
  while (mapCache.size > MAP_CACHE_MAX) {
    const oldest = mapCache.keys().next().value;
    if (oldest === undefined) break;
    mapCache.delete(oldest);
  }
  return entry.promise;
}

function requestLiveSiteMap(params: LiveSiteMapParams): Promise<LiveMapResponse> {
  const qs = new URLSearchParams({ indication: params.indication });
  if (params.country) qs.set("country", params.country);
  if (params.radiusMiles) qs.set("radiusMiles", String(params.radiusMiles));
  if (params.ageGroups && params.ageGroups.length > 0) {
    qs.set("ageGroups", params.ageGroups.join(","));
  }
  if (params.nctId) qs.set("nctId", params.nctId);
  return apiJson<LiveMapResponse>(`/api/live-map?${qs.toString()}`, {
    fallbackError: "Could not load the site map.",
  });
}

export interface CombinedCatchmentParams {
  indication: string;
  country: string;
  radiusMiles: number;
  sites: { siteId: string; lat: number; lng: number; netAvailablePatients: number }[];
  ageGroups?: string[];
}

export function fetchCombinedCatchment(
  params: CombinedCatchmentParams,
): Promise<CombinedCatchmentResponse> {
  return postJson<CombinedCatchmentResponse>(
    "/api/live-map/combined-catchment",
    params,
    "Could not compute the combined catchment for the selected sites.",
  );
}
