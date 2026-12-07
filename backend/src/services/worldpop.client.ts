import { config } from "../config.js";
import { getWorldPopApiKey, isDemoKey } from "../runtimeSecrets.js";
import type { LatLng } from "./geo.service.js";
import { TtlCache, cacheLimit } from "../utils/ttlCache.js";
import { createLogger, errInfo } from "../utils/logger.js";

const log = createLogger("worldpop");
const STATS_URL = "https://api.worldpop.org/v1/services/stats";
const TASK_URL = "https://api.worldpop.org/v1/tasks";
const DATASET = "wpgppop";

// O-08: size-limited, expiring cache (entries keep their own TTL).
const cache = new TtlCache<unknown>({ name: "worldpop", maxEntries: cacheLimit("CACHE_MAX_WORLDPOP", 5000) });

/** Drops cached population results (Data hub "Sync now"). */
export function clearWorldPopCache(): void {
  cache.clear();
}

/**
 * Quick reachability check for the Manage connections "Test" button. Demo keys
 * aren't sent; the request then runs without a key, which WorldPop allows.
 */
export async function pingWorldPop(key: string | null): Promise<{ ok: boolean; message: string }> {
  const params = new URLSearchParams();
  if (key && !isDemoKey(key)) params.set("key", key);
  const qs = params.toString();
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 8000);
  try {
    const res = await fetch(`https://api.worldpop.org/v1/services${qs ? `?${qs}` : ""}`, {
      signal: controller.signal,
      headers: { Accept: "application/json" },
    });
    if (res.status === 401 || res.status === 403) return { ok: false, message: "WorldPop rejected the API key." };
    if (!res.ok) return { ok: false, message: `WorldPop returned HTTP ${res.status}.` };
    return { ok: true, message: "WorldPop API reachable." };
  } catch (err) {
    const aborted = (err as Error).name === "AbortError";
    return { ok: false, message: aborted ? "WorldPop didn't respond within 8 seconds." : `Couldn't reach WorldPop: ${(err as Error).message}` };
  } finally {
    clearTimeout(timer);
  }
}

function getCached<T>(key: string): T | undefined {
  return cache.get(key) as T | undefined;
}
function setCached<T>(key: string, value: T, ttlMs: number): void {
  cache.set(key, value, ttlMs);
}

function warn(label: string, err: unknown): void {
  log.warn({ label, ...errInfo(err) }, "request failed");
}

function circlePolygon(origin: LatLng, radiusMiles: number, points = 32) {
  const earthRadiusMiles = 3958.8;
  const latRad = (origin.lat * Math.PI) / 180;
  const coords: [number, number][] = [];
  for (let i = 0; i <= points; i++) {
    const angle = (i / points) * 2 * Math.PI;
    const dLat = (radiusMiles / earthRadiusMiles) * Math.cos(angle);
    const dLng =
      ((radiusMiles / earthRadiusMiles) * Math.sin(angle)) /
      Math.cos(latRad);
    const lat = origin.lat + (dLat * 180) / Math.PI;
    const lng = origin.lng + (dLng * 180) / Math.PI;
    coords.push([lng, lat]);
  }
  return {
    type: "FeatureCollection" as const,
    features: [
      {
        type: "Feature" as const,
        properties: {},
        geometry: {
          type: "Polygon" as const,
          coordinates: [coords],
        },
      },
    ],
  };
}

interface StatsResponse {
  status: "created" | "finished" | "started" | "error" | string;
  status_code: number;
  error: boolean;
  error_message: string | null;
  taskid?: string;
  data?: { total_population?: number };
}

async function fetchJson(
  url: string,
  timeoutMs = config.worldPop.timeoutMs,
): Promise<StatsResponse | null> {
  const controller = new AbortController();
  const timer = setTimeout(
    () => controller.abort(),
    Math.max(1, timeoutMs),
  );
  try {
    const res = await fetch(url, {
      signal: controller.signal,
      headers: { Accept: "application/json" },
    });
    if (!res.ok) {
      warn(`HTTP ${res.status} from ${url}`, null);
      return null;
    }
    return (await res.json()) as StatsResponse;
  } catch (err) {
    warn(`request failed for ${url}`, err);
    return null;
  } finally {
    clearTimeout(timer);
  }
}

async function pollTask(
  taskid: string,
  deadlineAt: number,
): Promise<number | null> {
  for (let attempt = 0; attempt < config.worldPop.maxPollAttempts; attempt++) {
    const remainingBeforeWait = deadlineAt - Date.now();
    if (remainingBeforeWait <= 0) break;

    // Never sleep past the per-site deadline.
    const waitMs = Math.min(config.worldPop.pollIntervalMs, remainingBeforeWait);
    await new Promise((resolve) => setTimeout(resolve, waitMs));

    const remainingBeforeFetch = deadlineAt - Date.now();
    if (remainingBeforeFetch <= 0) break;

    const result = await fetchJson(
      `${TASK_URL}/${taskid}`,
      Math.min(config.worldPop.timeoutMs, remainingBeforeFetch),
    );
    if (!result) {
      if (Date.now() >= deadlineAt) break;
      continue;
    }
    if (result.error) {
      warn(`task ${taskid} errored`, result.error_message);
      return null;
    }
    if (result.status === "finished") {
      return typeof result.data?.total_population === "number"
        ? result.data.total_population
        : null;
    }
  }
  warn(
    `task ${taskid} did not finish within the ${config.worldPop.overallTimeoutMs}ms per-site WorldPop time budget`,
    null,
  );
  return null;
}

export interface WorldPopPopulationResult {
  populationInRadius: number;
  source: "worldpop-live";
  citation: string;
}

async function loadPopulationInRadius(
  origin: LatLng,
  radiusMiles: number,
): Promise<WorldPopPopulationResult | null> {
  const year = config.worldPop.datasetYear;
  const cacheKey = `${origin.lat.toFixed(3)}|${origin.lng.toFixed(3)}|${Math.round(radiusMiles)}|${year}`;
  const cached = getCached<WorldPopPopulationResult>(cacheKey);
  if (cached) return cached;

  // One deadline covers the initial stats request plus all async task polling.
  const deadlineAt = Date.now() + config.worldPop.overallTimeoutMs;

  try {
    const geojson = circlePolygon(origin, radiusMiles);
    const params = new URLSearchParams({
      dataset: DATASET,
      year: String(year),
      geojson: JSON.stringify(geojson),
      runasync: "false",
    });
    const apiKey = getWorldPopApiKey();
    if (apiKey && !isDemoKey(apiKey)) params.set("key", apiKey);

    const initialRequestBudget = Math.min(
      config.worldPop.timeoutMs,
      Math.max(1, deadlineAt - Date.now()),
    );
    let result = await fetchJson(
      `${STATS_URL}?${params.toString()}`,
      initialRequestBudget,
    );
    if (!result) return null;
    if (result.error) {
      warn("stats query errored", result.error_message);
      return null;
    }

    let totalPopulation: number | null = null;
    if (result.status === "finished") {
      totalPopulation =
        typeof result.data?.total_population === "number"
          ? result.data.total_population
          : null;
    } else if (result.status === "created" && result.taskid) {
      totalPopulation = await pollTask(result.taskid, deadlineAt);
    }

    if (totalPopulation === null || !Number.isFinite(totalPopulation)) {
      if (Date.now() >= deadlineAt) {
        warn(
          `WorldPop lookup exceeded the ${config.worldPop.overallTimeoutMs}ms per-site time budget`,
          null,
        );
      }
      return null;
    }

    const out: WorldPopPopulationResult = {
      populationInRadius: Math.round(totalPopulation),
      source: "worldpop-live",
      citation: `WorldPop (www.worldpop.org), Global per-country ${year} population grid — total population within a ${Math.round(radiusMiles)}-mile radius.`,
    };
    setCached(cacheKey, out, config.worldPop.cacheTtlMs);
    return out;
  } catch (err) {
    warn("getPopulationInRadius failed", err);
    return null;
  }
}

export async function getPopulationInRadius(
  origin: LatLng,
  radiusMiles: number,
): Promise<WorldPopPopulationResult | null> {
  const year = config.worldPop.datasetYear;
  const cacheKey = `${origin.lat.toFixed(3)}|${origin.lng.toFixed(3)}|${Math.round(radiusMiles)}|${year}`;
  return cache.getOrLoad(
    cacheKey,
    () => loadPopulationInRadius(origin, radiusMiles),
    config.worldPop.cacheTtlMs,
  );
}
