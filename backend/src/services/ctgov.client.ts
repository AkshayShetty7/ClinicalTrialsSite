import { config } from "../config.js";
import { TtlCache, cacheLimit } from "../utils/ttlCache.js";
import { createLogger, errInfo } from "../utils/logger.js";

const log = createLogger("ctgov");

const BASE_URL = "https://clinicaltrials.gov/api/v2";

// O-41: identical requests that start together share one call (see getConditionPool).
const inFlightRequests = new Map<string, Promise<unknown>>();

function dedupeInFlight<A extends unknown[], R>(
  name: string,
  fn: (...args: A) => Promise<R>,
): (...args: A) => Promise<R> {
  return (...args: A): Promise<R> => {
    const key = `${name}:${JSON.stringify(args)}`;
    const pending = inFlightRequests.get(key) as Promise<R> | undefined;
    if (pending) return pending;
    const request = fn(...args).finally(() => inFlightRequests.delete(key));
    inFlightRequests.set(key, request);
    return request;
  };
}


// O-08: size-limited, expiring cache (entries keep their own TTL).
const cache = new TtlCache<unknown>({ name: "ctgov", maxEntries: cacheLimit("CACHE_MAX_CTGOV", 1000) });

/** Drops cached responses so the next request fetches fresh data (Data hub "Refresh data"). */
export function clearCtgovCache(): void {
  cache.clear();
}

export function locationMatchesCountry(
  locCountry: string | null | undefined,
  targetCountry: string | undefined,
): boolean {
  if (!targetCountry) return true;
  if (!locCountry) return false;
  const a = locCountry.trim().toLowerCase();
  const b = targetCountry.trim().toLowerCase();
  return a === b || a.includes(b) || b.includes(a);
}

function getCached<T>(key: string): T | undefined {
  return cache.get(key) as T | undefined;
}

function setCached<T>(key: string, value: T, ttlMs: number): void {
  cache.set(key, value, ttlMs);
}

const MAX_HTTP_RETRIES = 3;
const RETRY_BACKOFF_BASE_MS = 500;

function retryAfterMs(value: string | null): number | null {
  if (!value) return null;

  // Retry-After supports both delay-seconds and an HTTP-date.
  const seconds = Number(value.trim());
  if (Number.isFinite(seconds) && seconds >= 0) {
    return seconds * 1000;
  }

  const retryAt = Date.parse(value);
  return Number.isNaN(retryAt) ? null : Math.max(0, retryAt - Date.now());
}

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function fetchJson<T>(url: string, timeoutMs: number): Promise<T> {
  return cache.getOrLoad<T>(
    `inflight:${timeoutMs}:${url}`,
    async () => {
      for (let attempt = 0; ; attempt += 1) {
        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), timeoutMs);

        try {
          const res = await fetch(url, {
            signal: controller.signal,
            headers: { Accept: "application/json" },
          });

          if (!res.ok) {
            const retryable =
              res.status === 429 || (res.status >= 500 && res.status <= 599);

            if (retryable && attempt < MAX_HTTP_RETRIES) {
              const retryAfter = retryAfterMs(res.headers.get("Retry-After"));
              const waitMs =
                retryAfter ?? RETRY_BACKOFF_BASE_MS * 2 ** attempt;

              try {
                await res.body?.cancel();
              } catch {
                // Ignore cancellation errors; this response will not be reused.
              }

              log.warn(
                {
                  status: res.status,
                  attempt: attempt + 1,
                  maxRetries: MAX_HTTP_RETRIES,
                  retryInMs: waitMs,
                  url,
                },
                "ClinicalTrials.gov request will be retried",
              );

              clearTimeout(timer);
              await delay(waitMs);
              continue;
            }

            throw new Error(
              `ClinicalTrials.gov responded ${res.status} for ${url}`,
            );
          }

          return (await res.json()) as T;
        } finally {
          clearTimeout(timer);
        }
      }
    },
    1,
  );
}

function warn(label: string, err: unknown): void {
  // errInfo picks up the underlying network code (e.g. ECONNRESET) from `cause`
  // without dumping the whole cause object.
  log.warn({ label, ...errInfo(err) }, "request failed");
}

export interface NctStudyLookup {
  nctId: string;
  briefTitle: string | null;
  officialTitle: string | null;
  condition: string | null;
  conditions: string[];
  overallStatus: string | null;
  phases: string[];
  enrollmentCount: number | null;
  enrollmentType: string | null;
  sex: string | null;
  minimumAge: string | null;
  maximumAge: string | null;
  healthyVolunteers: boolean | null;
  startDate: string | null;
  primaryCompletionDate: string | null;
  countries: string[];
  siteCount: number;
  facilities: LiveFacility[];
}

interface RawNctStudy {
  protocolSection?: {
    identificationModule?: {
      nctId?: string;
      briefTitle?: string;
      officialTitle?: string;
    };
    statusModule?: {
      overallStatus?: string;
      startDateStruct?: { date?: string };
      primaryCompletionDateStruct?: { date?: string };
      lastUpdatePostDateStruct?: { date?: string };
    };
    designModule?: {
      phases?: string[];
      enrollmentInfo?: { count?: number; type?: string };
    };
    conditionsModule?: { conditions?: string[] };
    eligibilityModule?: {
      sex?: string;
      minimumAge?: string;
      maximumAge?: string;
      healthyVolunteers?: boolean;
    };
    contactsLocationsModule?: {
      locations?: Array<{
        facility?: string;
        city?: string;
        state?: string;
        country?: string;
        status?: string;
      }>;
    };
  };
}

const NCT_LOOKUP_FIELDS = [
  "NCTId",
  "BriefTitle",
  "OfficialTitle",
  "Condition",
  "OverallStatus",
  "Phase",
  "EnrollmentCount",
  "EnrollmentType",
  "Sex",
  "MinimumAge",
  "MaximumAge",
  "HealthyVolunteers",
  "StartDate",
  "PrimaryCompletionDate",
  "LastUpdatePostDate",
  "LocationFacility",
  "LocationCity",
  "LocationState",
  "LocationCountry",
  "LocationStatus",
].join(",");

export async function getStudyByNctId(
  nctId: string,
): Promise<NctStudyLookup | null> {
  const id = nctId.trim().toUpperCase();
  if (!id) return null;
  if (!config.ctgov.enabled) return null;

  const cacheKey = `nct-lookup:${id}`;
  const cached = getCached<NctStudyLookup | null>(cacheKey);
  if (cached !== undefined) return cached;

  const url = `${BASE_URL}/studies/${encodeURIComponent(id)}?fields=${NCT_LOOKUP_FIELDS}`;

  try {
    const json = await fetchJson<RawNctStudy>(url, config.ctgov.timeoutMs);
    const ps = json.protocolSection;
    if (!ps?.identificationModule?.nctId) {
      setCached(cacheKey, null, config.ctgov.cacheTtlMs);
      return null;
    }
    const locations = ps.contactsLocationsModule?.locations ?? [];
    const countries = [
      ...new Set(
        locations
          .map((l) => l.country)
          .filter((c): c is string => !!c && c.trim().length > 0),
      ),
    ];
    const conditions = ps.conditionsModule?.conditions ?? [];
    const lastUpdatePostDate =
      ps.statusModule?.lastUpdatePostDateStruct?.date ?? null;
    const facilities: LiveFacility[] = locations.map((loc) => ({
      nctId: ps.identificationModule!.nctId!,
      briefTitle: ps.identificationModule?.briefTitle ?? null,
      facility: loc.facility ?? null,
      city: loc.city ?? null,
      state: loc.state ?? null,
      country: loc.country ?? null,
      status: loc.status ?? ps.statusModule?.overallStatus ?? null,
      lastUpdatePostDate,
      minimumAge: ps.eligibilityModule?.minimumAge ?? null,
      maximumAge: ps.eligibilityModule?.maximumAge ?? null,
    }));
    const result: NctStudyLookup = {
      nctId: ps.identificationModule.nctId,
      briefTitle: ps.identificationModule.briefTitle ?? null,
      officialTitle: ps.identificationModule.officialTitle ?? null,
      condition: conditions[0] ?? null,
      conditions,
      overallStatus: ps.statusModule?.overallStatus ?? null,
      phases: ps.designModule?.phases ?? [],
      enrollmentCount:
        typeof ps.designModule?.enrollmentInfo?.count === "number"
          ? ps.designModule.enrollmentInfo.count
          : null,
      enrollmentType: ps.designModule?.enrollmentInfo?.type ?? null,
      sex: ps.eligibilityModule?.sex ?? null,
      minimumAge: ps.eligibilityModule?.minimumAge ?? null,
      maximumAge: ps.eligibilityModule?.maximumAge ?? null,
      healthyVolunteers:
        typeof ps.eligibilityModule?.healthyVolunteers === "boolean"
          ? ps.eligibilityModule.healthyVolunteers
          : null,
      startDate: ps.statusModule?.startDateStruct?.date ?? null,
      primaryCompletionDate:
        ps.statusModule?.primaryCompletionDateStruct?.date ?? null,
      countries,
      siteCount: locations.length,
      facilities,
    };
    setCached(cacheKey, result, config.ctgov.cacheTtlMs);
    return result;
  } catch (err) {
    warn(`NCT lookup failed for "${id}"`, err);
    return null;
  }
}

export async function getActiveCompetingTrialsCount(
  condition: string,
  country: string,
): Promise<number | null> {
  if (!config.ctgov.enabled) return null;
  const statuses = config.competingTrials.statuses;
  const cacheKey = `competing:${condition.toLowerCase()}|${country.toLowerCase()}|${statuses.join(",")}`;
  const cached = getCached<number>(cacheKey);
  if (cached !== undefined) return cached;

  let url =
    `${BASE_URL}/studies?query.cond=${encodeURIComponent(condition)}` +
    `&filter.overallStatus=${encodeURIComponent(statuses.join(","))}` +
    `&countTotal=true&pageSize=1`;
  if (country) url += `&query.locn=${encodeURIComponent(country)}`;

  try {
    const json = await fetchJson<{ totalCount?: number }>(
      url,
      config.ctgov.timeoutMs,
    );
    const count = typeof json.totalCount === "number" ? json.totalCount : null;
    if (count !== null) setCached(cacheKey, count, config.ctgov.cacheTtlMs);
    return count;
  } catch (err) {
    warn(
      `competing-trials lookup failed for "${condition}" / "${country}"`,
      err,
    );
    return null;
  }
}

export interface EligibilityCriteriaSample {
  sourceNctId: string;
  sourceBriefTitle: string | null;
  eligibilityCriteriaText: string | null;
  sex: string | null;
  minimumAge: string | null;
  maximumAge: string | null;
  healthyVolunteers: boolean | null;
}

export async function getEligibilityCriteriaSample(
  condition: string,
): Promise<EligibilityCriteriaSample | null> {
  if (!config.ctgov.enabled) return null;
  const cacheKey = `eligibility-sample:${condition.toLowerCase()}`;
  const cached = getCached<EligibilityCriteriaSample | null>(cacheKey);
  if (cached !== undefined) return cached;

  const pool = await getConditionPool(condition);
  if (!pool) return null;
  // Same preference as before: the first recruiting study, otherwise the first study.
  const study =
    pool.find(
      (x) => (x.protocolSection?.statusModule?.overallStatus ?? "").toUpperCase() === "RECRUITING",
    ) ?? pool[0];
  if (!study) {
    setCached(cacheKey, null, config.ctgov.cacheTtlMs);
    return null;
  }
  const elig = study.protocolSection?.eligibilityModule;
  const result: EligibilityCriteriaSample = {
    sourceNctId: study.protocolSection?.identificationModule?.nctId ?? "",
    sourceBriefTitle: study.protocolSection?.identificationModule?.briefTitle ?? null,
    eligibilityCriteriaText: elig?.eligibilityCriteria ?? null,
    sex: elig?.sex ?? null,
    minimumAge: elig?.minimumAge ?? null,
    maximumAge: elig?.maximumAge ?? null,
    healthyVolunteers: typeof elig?.healthyVolunteers === "boolean" ? elig.healthyVolunteers : null,
  };
  setCached(cacheKey, result, config.ctgov.cacheTtlMs);
  return result;
}

export interface LiveFacility {
  nctId: string;
  briefTitle: string | null;
  facility: string | null;
  city: string | null;
  state: string | null;
  country: string | null;
  status: string | null;
  lastUpdatePostDate: string | null;
  minimumAge: string | null;
  maximumAge: string | null;
}

export function selectedStdAgeValues(ageGroups: string[] | undefined): Set<string> {
  const values = new Set<string>();
  for (const g of ageGroups ?? []) {
    if (/older\s*adult/i.test(g)) values.add("OLDER_ADULT");
    else if (/^child/i.test(g)) values.add("CHILD");
    else if (/^adult/i.test(g)) values.add("ADULT");
  }
  return values;
}

const CHILD_UPPER_YEARS = 18;
const OLDER_ADULT_LOWER_YEARS = 65;

function parseAgeYears(age: string | null | undefined): number | null {
  if (!age) return null;
  const m = age.trim().match(/^(\d+(?:\.\d+)?)\s*(year|month|week|day)s?$/i);
  if (!m) return null;
  const n = Number(m[1]);
  switch (m[2].toLowerCase()) {
    case "year":
      return n;
    case "month":
      return n / 12;
    case "week":
      return n / 52;
    default:
      return n / 365;
  }
}

export function studyAgeGroups(
  minimumAge: string | null | undefined,
  maximumAge: string | null | undefined,
): Set<string> {
  const minYears = parseAgeYears(minimumAge) ?? 0;
  const maxYears = parseAgeYears(maximumAge) ?? Infinity;
  const groups = new Set<string>();
  if (minYears < CHILD_UPPER_YEARS) groups.add("CHILD");
  if (maxYears >= CHILD_UPPER_YEARS && minYears < OLDER_ADULT_LOWER_YEARS) {
    groups.add("ADULT");
  }
  if (maxYears >= OLDER_ADULT_LOWER_YEARS) groups.add("OLDER_ADULT");
  return groups;
}

export async function getFacilitiesForCondition(
  condition: string,
  opts: {
    country?: string;
    pageSize?: number;
    ageGroups?: string[];
    statuses?: string[];
    /** Kept for compatibility; the shared request uses the pool timeout. */
    timeoutMs?: number;
  } = {},
): Promise<LiveFacility[]> {
  if (!config.ctgov.enabled) return [];
  const pageSize = opts.pageSize ?? 30;
  const ageKey = (opts.ageGroups ?? []).slice().sort().join(",").toLowerCase();
  const statusKey = (opts.statuses ?? []).slice().sort().join(",").toUpperCase();
  const cacheKey = `facilities:${condition.toLowerCase()}|${(opts.country ?? "").toLowerCase()}|${pageSize}|${ageKey}|${statusKey}`;
  const cached = getCached<LiveFacility[]>(cacheKey);
  if (cached !== undefined) return cached;

  const pool = await getConditionPool(condition);
  if (!pool) return [];

  const selectedAges = selectedStdAgeValues(opts.ageGroups);
  const facilities: LiveFacility[] = [];
  let taken = 0;
  for (const study of pool) {
    // The first `pageSize` studies matching the status and country filters.
    if (taken >= pageSize) break;
    if (!poolHasStatus(study, opts.statuses)) continue;
    if (!poolInCountry(study, opts.country)) continue;
    taken += 1;
    if (selectedAges.size > 0) {
      const groups = studyAgeGroups(
        study.protocolSection?.eligibilityModule?.minimumAge,
        study.protocolSection?.eligibilityModule?.maximumAge,
      );
      const overlaps = [...selectedAges].some((g) => groups.has(g));
      if (!overlaps) continue;
    }
    const nctId = study.protocolSection?.identificationModule?.nctId ?? "";
    const briefTitle = study.protocolSection?.identificationModule?.briefTitle ?? null;
    const overallStatus = study.protocolSection?.statusModule?.overallStatus ?? null;
    const lastUpdatePostDate =
      study.protocolSection?.statusModule?.lastUpdatePostDateStruct?.date ?? null;
    for (const loc of poolLocations(study)) {
      if (!locationMatchesCountry(loc.country, opts.country)) continue;
      facilities.push({
        nctId,
        briefTitle,
        facility: loc.facility ?? null,
        city: loc.city ?? null,
        state: loc.state ?? null,
        country: loc.country ?? null,
        status: loc.status ?? overallStatus ?? null,
        lastUpdatePostDate,
        minimumAge: study.protocolSection?.eligibilityModule?.minimumAge ?? null,
        maximumAge: study.protocolSection?.eligibilityModule?.maximumAge ?? null,
      });
    }
  }
  setCached(cacheKey, facilities, config.ctgov.cacheTtlMs);
  return facilities;
}

export interface FacilityTrialRecord {
  nctId: string;
  briefTitle: string | null;
  overallStatus: string | null;
  whyStopped: string | null;
  hasResults: boolean | null;
  primaryCompletionDate: string | null;
  enrollmentCount: number | null;
  enrollmentType: string | null;
  designAllocation: string | null;
  designInterventionModel: string | null;
  designMasking: string | null;
  interventionTypes: string[];
  lastUpdatePostDate: string | null;
  statusVerifiedDate: string | null;
  startDate: string | null;
}

export interface FacilityHistory {
  facility: string;
  city: string | null;
  state: string | null;
  country: string | null;
  trials: FacilityTrialRecord[];
}

interface RawHistoryStudy {
  hasResults?: boolean;
  protocolSection?: {
    identificationModule?: { nctId?: string; briefTitle?: string };
    statusModule?: {
      overallStatus?: string;
      whyStopped?: string;
      primaryCompletionDateStruct?: { date?: string };
      lastUpdatePostDateStruct?: { date?: string };
      statusVerifiedDate?: string;
      startDateStruct?: { date?: string };
    };
    designModule?: {
      enrollmentInfo?: { count?: number; type?: string };
      designInfo?: {
        allocation?: string;
        interventionModel?: string;
        maskingInfo?: { masking?: string };
      };
    };
    armsInterventionsModule?: {
      interventions?: Array<{ type?: string }>;
    };
    contactsLocationsModule?: {
      locations?: Array<{
        facility?: string;
        city?: string;
        state?: string;
        country?: string;
      }>;
    };
  };
}

interface HistoryStudiesResponse {
  studies?: RawHistoryStudy[];
}

const HISTORY_FIELDS = [
  "NCTId",
  "BriefTitle",
  "OverallStatus",
  "WhyStopped",
  "HasResults",
  "PrimaryCompletionDate",
  "EnrollmentCount",
  "EnrollmentType",
  "DesignAllocation",
  "DesignInterventionModel",
  "DesignMasking",
  "InterventionType",
  "LastUpdatePostDate",
  "StatusVerifiedDate",
  "StartDate",
  "LocationFacility",
  "LocationCity",
  "LocationState",
  "LocationCountry",
].join(",");

// O-41: one broad ClinicalTrials.gov request per condition. Facilities, trial
// histories, completed-trial benchmarks and the eligibility sample are all built
// from this single response instead of one request per list.
const POOL_PAGE_SIZE = 1000; // ClinicalTrials.gov's maximum page size
const POOL_TIMEOUT_MS = Math.max(config.ctgov.timeoutMs, 60_000);
const POOL_FIELDS = [
  HISTORY_FIELDS,
  "LocationStatus",
  "Phase",
  "MinimumAge",
  "MaximumAge",
  "Sex",
  "HealthyVolunteers",
  "EligibilityCriteria",
].join(",");

interface PoolStudy {
  hasResults?: boolean;
  protocolSection?: {
    identificationModule?: { nctId?: string; briefTitle?: string };
    statusModule?: {
      overallStatus?: string;
      whyStopped?: string;
      primaryCompletionDateStruct?: { date?: string };
      lastUpdatePostDateStruct?: { date?: string };
      statusVerifiedDate?: string;
      startDateStruct?: { date?: string };
    };
    designModule?: {
      phases?: string[];
      enrollmentInfo?: { count?: number; type?: string };
      designInfo?: {
        allocation?: string;
        interventionModel?: string;
        maskingInfo?: { masking?: string };
      };
    };
    armsInterventionsModule?: { interventions?: Array<{ type?: string }> };
    eligibilityModule?: {
      eligibilityCriteria?: string;
      sex?: string;
      minimumAge?: string;
      maximumAge?: string;
      healthyVolunteers?: boolean;
    };
    contactsLocationsModule?: {
      locations?: Array<{
        facility?: string;
        city?: string;
        state?: string;
        country?: string;
        status?: string;
      }>;
    };
  };
}

/**
 * Indication names from the app's own list can carry a qualifier such as
 * "Obesity (BMI>30)". ClinicalTrials.gov indexes conditions without it, so an
 * exact search can come back empty. This drops the parenthesised part.
 */
function simplifyCondition(condition: string): string {
  return condition.replace(/\([^)]*\)/g, " ").replace(/\s+/g, " ").trim();
}

async function requestConditionPool(term: string): Promise<PoolStudy[]> {
  const url =
    `${BASE_URL}/studies?query.cond=${encodeURIComponent(term)}` +
    `&fields=${POOL_FIELDS}&pageSize=${POOL_PAGE_SIZE}`;
  const json = await fetchJson<{ studies?: PoolStudy[] }>(url, POOL_TIMEOUT_MS);
  return json.studies ?? [];
}

async function fetchConditionPool(condition: string): Promise<PoolStudy[] | null> {
  const cacheKey = `pool:${condition.toLowerCase()}`;
  const cached = getCached<PoolStudy[]>(cacheKey);
  if (cached !== undefined) return cached;
  try {
    let studies = await requestConditionPool(condition);
    if (studies.length === 0) {
      // Nothing for the exact wording: retry once without the qualifier.
      const simpler = simplifyCondition(condition);
      if (simpler && simpler.toLowerCase() !== condition.trim().toLowerCase()) {
        studies = await requestConditionPool(simpler);
        if (studies.length > 0) {
          log.info({ condition, simpler, studies: studies.length }, "study pool found using simplified condition");
        }
      }
    }
    setCached(cacheKey, studies, config.ctgov.cacheTtlMs);
    return studies;
  } catch (err) {
    warn(`study pool lookup failed for "${condition}"`, err);
    return null;
  }
}

const getConditionPool = dedupeInFlight("getConditionPool", fetchConditionPool);

function poolLocations(study: PoolStudy) {
  return study.protocolSection?.contactsLocationsModule?.locations ?? [];
}

function poolInCountry(study: PoolStudy, country: string | undefined): boolean {
  if (!country) return true;
  return poolLocations(study).some((l) => locationMatchesCountry(l.country, country));
}

function poolHasStatus(study: PoolStudy, statuses: string[] | undefined): boolean {
  if (!statuses || statuses.length === 0) return true;
  const overall = (study.protocolSection?.statusModule?.overallStatus ?? "").toUpperCase();
  return statuses.some((x) => x.toUpperCase() === overall);
}

function trialRecordFrom(study: RawHistoryStudy): FacilityTrialRecord {
  return {
    nctId: study.protocolSection?.identificationModule?.nctId ?? "",
    briefTitle: study.protocolSection?.identificationModule?.briefTitle ?? null,
    overallStatus: study.protocolSection?.statusModule?.overallStatus ?? null,
    whyStopped: study.protocolSection?.statusModule?.whyStopped ?? null,
    hasResults: typeof study.hasResults === "boolean" ? study.hasResults : null,
    primaryCompletionDate:
      study.protocolSection?.statusModule?.primaryCompletionDateStruct?.date ??
      null,
    enrollmentCount:
      typeof study.protocolSection?.designModule?.enrollmentInfo?.count ===
      "number"
        ? (study.protocolSection.designModule.enrollmentInfo.count as number)
        : null,
    enrollmentType:
      study.protocolSection?.designModule?.enrollmentInfo?.type ?? null,
    designAllocation:
      study.protocolSection?.designModule?.designInfo?.allocation ?? null,
    designInterventionModel:
      study.protocolSection?.designModule?.designInfo?.interventionModel ??
      null,
    designMasking:
      study.protocolSection?.designModule?.designInfo?.maskingInfo?.masking ??
      null,
    interventionTypes: (
      study.protocolSection?.armsInterventionsModule?.interventions ?? []
    )
      .map((i) => i.type)
      .filter((t): t is string => !!t),
    lastUpdatePostDate:
      study.protocolSection?.statusModule?.lastUpdatePostDateStruct?.date ??
      null,
    statusVerifiedDate:
      study.protocolSection?.statusModule?.statusVerifiedDate ?? null,
    startDate: study.protocolSection?.statusModule?.startDateStruct?.date ?? null,
  };
}

export async function getFacilityHistories(
  condition: string,
  opts: { country?: string; pageSize?: number } = {},
): Promise<Map<string, FacilityHistory>> {
  if (!config.ctgov.enabled) return new Map();
  const pageSize = opts.pageSize ?? 60;
  const cacheKey = `facility-history:${condition.toLowerCase()}|${(opts.country ?? "").toLowerCase()}|${pageSize}`;
  const cached = getCached<Map<string, FacilityHistory>>(cacheKey);
  if (cached !== undefined) return cached;

  const pool = await getConditionPool(condition);
  if (!pool) return new Map();

  const map = new Map<string, FacilityHistory>();
  let taken = 0;
  for (const study of pool) {
    if (taken >= pageSize) break;
    if (!poolInCountry(study, opts.country)) continue;
    taken += 1;
    const record = trialRecordFrom(study);
    for (const loc of poolLocations(study)) {
      if (!loc.facility) continue;
      if (!locationMatchesCountry(loc.country, opts.country)) continue;
      const key = `${loc.facility}|${loc.city ?? ""}|${loc.country ?? ""}`.toLowerCase();
      if (!map.has(key)) {
        map.set(key, {
          facility: loc.facility,
          city: loc.city ?? null,
          state: loc.state ?? null,
          country: loc.country ?? null,
          trials: [],
        });
      }
      map.get(key)!.trials.push(record);
    }
  }
  setCached(cacheKey, map, config.ctgov.cacheTtlMs);
  return map;
}

export async function getFacilityWideHistory(
  facility: string,
  city: string | null,
  country: string | null,
): Promise<FacilityHistory | null> {
  if (!config.ctgov.enabled || !facility) return null;
  const cacheKey = `facility-wide:${facility.toLowerCase()}|${(city ?? "").toLowerCase()}|${(country ?? "").toLowerCase()}`;
  const cached = getCached<FacilityHistory | null>(cacheKey);
  if (cached !== undefined) return cached;

  const url =
    `${BASE_URL}/studies?query.locn=${encodeURIComponent(facility)}` +
    `&fields=${HISTORY_FIELDS}&pageSize=100`;

  try {
    const json = await fetchJson<HistoryStudiesResponse>(
      url,
      config.ctgov.timeoutMs,
    );
    const cityKey = (city ?? "").trim().toLowerCase();
    const facilityKey = facility.trim().toLowerCase();
    const trials: FacilityTrialRecord[] = [];
    for (const study of json.studies ?? []) {
      const locations =
        study.protocolSection?.contactsLocationsModule?.locations ?? [];
      const matches = locations.some((loc) => {
        if (!loc.facility) return false;
        if (loc.facility.trim().toLowerCase() !== facilityKey) return false;
        if (cityKey && (loc.city ?? "").trim().toLowerCase() !== cityKey) {
          return false;
        }
        if (!locationMatchesCountry(loc.country, country ?? undefined)) {
          return false;
        }
        return true;
      });
      if (!matches) continue;
      trials.push(trialRecordFrom(study));
    }
    if (trials.length === 0) {
      setCached(cacheKey, null, config.ctgov.cacheTtlMs);
      return null;
    }
    const result: FacilityHistory = { facility, city, state: null, country, trials };
    setCached(cacheKey, result, config.ctgov.cacheTtlMs);
    return result;
  } catch (err) {
    warn(`facility-wide history lookup failed for "${facility}"`, err);
    return null;
  }
}

export interface RaceBreakdownEntry {
  category: string;
  percent: number;
}

export interface FacilityResultsSignal {
  dropoutRatePercent: number | null;
  diversityIndex: number | null;
  raceBreakdown: RaceBreakdownEntry[] | null;
  seriousAdverseEventRatePercent: number | null;
  sourceNctId: string;
}

interface FlowAchievement {
  groupId?: string;
  numSubjects?: string;
}
interface FlowMilestone {
  type?: string;
  achievements?: FlowAchievement[];
}
interface FlowPeriod {
  title?: string;
  milestones?: FlowMilestone[];
}
interface BaselineMeasurement {
  groupId?: string;
  value?: string;
}
interface BaselineCategory {
  title?: string;
  measurements?: BaselineMeasurement[];
}
interface BaselineClass {
  categories?: BaselineCategory[];
}
interface BaselineMeasure {
  title?: string;
  classes?: BaselineClass[];
}
interface AdverseEventGroup {
  id?: string;
  title?: string;
  seriousNumAffected?: number;
  seriousNumAtRisk?: number;
}
interface StudyResultsResponse {
  resultsSection?: {
    participantFlowModule?: { periods?: FlowPeriod[] };
    baselineCharacteristicsModule?: { measures?: BaselineMeasure[] };
    adverseEventsModule?: { eventGroups?: AdverseEventGroup[] };
  };
}

function sumMilestone(period: FlowPeriod, type: string): number | null {
  const milestone = period.milestones?.find(
    (m) => (m.type ?? "").toUpperCase() === type,
  );
  if (!milestone?.achievements?.length) return null;
  let total = 0;
  let any = false;
  for (const a of milestone.achievements) {
    const n = Number(a.numSubjects);
    if (Number.isFinite(n)) {
      total += n;
      any = true;
    }
  }
  return any ? total : null;
}

interface RaceDiversityResult {
  index: number | null;
  breakdown: RaceBreakdownEntry[] | null;
}

function raceDiversityIndex(
  measures: BaselineMeasure[] | undefined,
): RaceDiversityResult {
  const raceMeasure = (measures ?? []).find((m) =>
    /race|ethnicity/i.test(m.title ?? ""),
  );
  if (!raceMeasure) return { index: null, breakdown: null };
  const entries: { category: string; total: number }[] = [];
  for (const cls of raceMeasure.classes ?? []) {
    for (const cat of cls.categories ?? []) {
      let catTotal = 0;
      let any = false;
      for (const m of cat.measurements ?? []) {
        const n = Number(m.value);
        if (Number.isFinite(n)) {
          catTotal += n;
          any = true;
        }
      }
      if (any) entries.push({ category: cat.title ?? "Unspecified", total: catTotal });
    }
  }
  const grandTotal = entries.reduce((a, b) => a + b.total, 0);
  if (grandTotal <= 0 || entries.length < 2) return { index: null, breakdown: null };
  const sumSquares = entries.reduce(
    (sum, e) => sum + Math.pow(e.total / grandTotal, 2),
    0,
  );
  const index = Math.round((1 - sumSquares) * 1000) / 10;
  const breakdown: RaceBreakdownEntry[] = entries
    .map((e) => ({
      category: e.category,
      percent: Math.round((e.total / grandTotal) * 1000) / 10,
    }))
    .sort((a, b) => b.percent - a.percent);
  return { index, breakdown };
}

export async function getFacilityResultsSignal(
  nctId: string,
): Promise<FacilityResultsSignal | null> {
  if (!config.ctgov.enabled || !nctId) return null;
  const cacheKey = `results-signal:${nctId.toUpperCase()}`;
  const cached = getCached<FacilityResultsSignal | null>(cacheKey);
  if (cached !== undefined) return cached;

  const fields = [
    "resultsSection.participantFlowModule",
    "resultsSection.baselineCharacteristicsModule",
    "resultsSection.adverseEventsModule.eventGroups",
  ].join(",");
  const url = `${BASE_URL}/studies/${encodeURIComponent(nctId)}?fields=${fields}`;

  try {
    const json = await fetchJson<StudyResultsResponse>(url, config.ctgov.timeoutMs);
    const periods = json.resultsSection?.participantFlowModule?.periods ?? [];
    let dropoutRatePercent: number | null = null;
    for (const period of periods) {
      const started = sumMilestone(period, "STARTED");
      const completed = sumMilestone(period, "COMPLETED");
      if (started !== null && started > 0 && completed !== null) {
        dropoutRatePercent =
          Math.round(((started - completed) / started) * 1000) / 10;
        break;
      }
    }
    const { index: diversityIndex, breakdown: raceBreakdown } = raceDiversityIndex(
      json.resultsSection?.baselineCharacteristicsModule?.measures,
    );
    const seriousAdverseEventRatePercent = seriousAdverseEventRateFrom(
      json.resultsSection?.adverseEventsModule?.eventGroups,
    );
    if (
      dropoutRatePercent === null &&
      diversityIndex === null &&
      seriousAdverseEventRatePercent === null
    ) {
      setCached(cacheKey, null, config.ctgov.cacheTtlMs);
      return null;
    }
    const result: FacilityResultsSignal = {
      dropoutRatePercent,
      diversityIndex,
      raceBreakdown,
      seriousAdverseEventRatePercent,
      sourceNctId: nctId,
    };
    setCached(cacheKey, result, config.ctgov.cacheTtlMs);
    return result;
  } catch (err) {
    warn(`results-signal lookup failed for "${nctId}"`, err);
    return null;
  }
}

function seriousAdverseEventRateFrom(
  eventGroups: AdverseEventGroup[] | undefined,
): number | null {
  if (!eventGroups || eventGroups.length === 0) return null;
  let affected = 0;
  let atRisk = 0;
  let any = false;
  for (const g of eventGroups) {
    if (typeof g.seriousNumAffected === "number") {
      affected += g.seriousNumAffected;
      any = true;
    }
    if (typeof g.seriousNumAtRisk === "number") {
      atRisk += g.seriousNumAtRisk;
    }
  }
  if (!any || atRisk <= 0) return null;
  return Math.round((affected / atRisk) * 1000) / 10;
}

export interface TrialBenchmark {
  sampleCount: number;
  phaseDistribution: Record<string, number>;
  medianSampleSize: number | null;
  medianDurationMonths: number | null;
  medianEnrollmentRatePerMonth: number | null;
}

function median(values: number[]): number | null {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 0
    ? (sorted[mid - 1] + sorted[mid]) / 2
    : sorted[mid];
}

function monthsBetween(start: string, end: string): number | null {
  const startDate = new Date(start);
  const endDate = new Date(end);
  if (Number.isNaN(startDate.getTime()) || Number.isNaN(endDate.getTime())) {
    return null;
  }
  const months =
    (endDate.getFullYear() - startDate.getFullYear()) * 12 +
    (endDate.getMonth() - startDate.getMonth());
  return months >= 0 ? months : null;
}

export async function getCompletedTrialBenchmarks(
  condition: string,
  pageSize = 50,
): Promise<TrialBenchmark> {
  const empty: TrialBenchmark = {
    sampleCount: 0,
    phaseDistribution: {},
    medianSampleSize: null,
    medianDurationMonths: null,
    medianEnrollmentRatePerMonth: null,
  };
  if (!config.ctgov.enabled) return empty;

  const cacheKey = `benchmarks:${condition.toLowerCase()}|${pageSize}`;
  const cached = getCached<TrialBenchmark>(cacheKey);
  if (cached !== undefined) return cached;

  const pool = await getConditionPool(condition);
  if (!pool) return empty;

  const studies = pool
    .filter((x) => (x.protocolSection?.statusModule?.overallStatus ?? "").toUpperCase() === "COMPLETED")
    .slice(0, pageSize);

  const phaseDistribution: Record<string, number> = {};
  const sampleSizes: number[] = [];
  const durations: number[] = [];
  const enrollmentRates: number[] = [];
  for (const study of studies) {
    const design = study.protocolSection?.designModule;
    for (const phase of design?.phases ?? []) {
      phaseDistribution[phase] = (phaseDistribution[phase] ?? 0) + 1;
    }
    const count = design?.enrollmentInfo?.count;
    if (typeof count === "number") sampleSizes.push(count);
    const start = study.protocolSection?.statusModule?.startDateStruct?.date;
    const end = study.protocolSection?.statusModule?.primaryCompletionDateStruct?.date;
    let months: number | null = null;
    if (start && end) {
      months = monthsBetween(start, end);
      if (months !== null) durations.push(months);
    }
    if (typeof count === "number" && months !== null && months > 0) {
      enrollmentRates.push(count / months);
    }
  }

  const result: TrialBenchmark = {
    sampleCount: studies.length,
    phaseDistribution,
    medianSampleSize: median(sampleSizes),
    medianDurationMonths: median(durations),
    medianEnrollmentRatePerMonth: median(enrollmentRates),
  };
  setCached(cacheKey, result, config.ctgov.cacheTtlMs);
  return result;
}

export interface DropoutRateBenchmark {
  sampleCount: number;
  medianDropoutRatePercent: number | null;
}

interface ParticipantFlowStudiesResponse {
  studies?: Array<{
    resultsSection?: {
      participantFlowModule?: {
        periods?: Array<{
          milestones?: Array<{
            type?: string;
            achievements?: Array<{ groupId?: string; numSubjects?: string }>;
          }>;
        }>;
      };
    };
  }>;
}

function sumAchievements(
  achievements: Array<{ groupId?: string; numSubjects?: string }> | undefined,
): number {
  if (!achievements) return 0;
  return achievements.reduce((sum, a) => {
    const n = Number(a.numSubjects);
    return sum + (Number.isFinite(n) ? n : 0);
  }, 0);
}

const DROPOUT_FAILURE_TTL_MS = 5 * 60 * 1000;

export async function getDropoutRateBenchmark(
  condition: string,
  pageSize = 20,
): Promise<{ sampleCount: number; medianDropoutRatePercent: number | null }> {
  const empty = { sampleCount: 0, medianDropoutRatePercent: null };
  if (!config.ctgov.enabled) return empty;

  const cacheKey = `dropout:${condition.toLowerCase()}|${pageSize}`;
  const cached = getCached<DropoutRateBenchmark>(cacheKey);
  if (cached !== undefined) return cached;

  // O-06: only the participant flow is read below, so only that is requested.
  // Without `fields`, the API returned 20 full records (all results sections,
  // often several MB), which regularly hit the timeout and left the
  // "Max Acceptable Dropout" requirement blank.
  const url =
    `${BASE_URL}/studies?query.cond=${encodeURIComponent(condition)}` +
    `&filter.overallStatus=COMPLETED&aggFilters=results:with` +
    `&fields=resultsSection.participantFlowModule&pageSize=${pageSize}`;

  try {
    const json = await fetchJson<ParticipantFlowStudiesResponse>(
      url,
      config.ctgov.timeoutMs,
    );
    const studies = json.studies ?? [];
    const dropoutRates: number[] = [];
    let contributingStudies = 0;

    for (const study of studies) {
      const before = dropoutRates.length;
      const periods =
        study.resultsSection?.participantFlowModule?.periods ?? [];
      for (const period of periods) {
        let started = 0;
        let completed = 0;
        for (const milestone of period.milestones ?? []) {
          const type = (milestone.type ?? "").toUpperCase();
          if (type === "STARTED") {
            started += sumAchievements(milestone.achievements);
          } else if (type === "COMPLETED") {
            completed += sumAchievements(milestone.achievements);
          }
        }
        if (started > 0) {
          dropoutRates.push(((started - completed) / started) * 100);
        }
      }
      if (dropoutRates.length > before) contributingStudies += 1;
    }

    const result = {
      // Studies that actually produced a dropout rate (not just studies returned).
      sampleCount: contributingStudies,
      medianDropoutRatePercent: median(dropoutRates),
    };
    setCached(cacheKey, result, config.ctgov.cacheTtlMs);
    return result;
  } catch (err) {
    warn(`dropout-rate benchmark lookup failed for "${condition}"`, err);
    // Remember the failure briefly so back-to-back runs don't repeat a request
    // that's failing; it's retried after a few minutes.
    setCached(cacheKey, empty, DROPOUT_FAILURE_TTL_MS);
    return empty;
  }
}

export interface FieldTopValue {
  value: string;
  count: number;
}

interface FieldValuesResponse {
  topValues?: Array<{ value?: string; count?: number }>;
  uniqueValuesCount?: number;
}

export async function getFieldTopValues(
  fields: string[],
): Promise<Record<string, FieldTopValue[]>> {
  const out: Record<string, FieldTopValue[]> = {};
  if (!config.ctgov.enabled) return out;

  await Promise.all(
    fields.map(async (field) => {
      const cacheKey = `field-values:${field}`;
      const cached = getCached<FieldTopValue[]>(cacheKey);
      if (cached !== undefined) {
        out[field] = cached;
        return;
      }
      const url = `${BASE_URL}/stats/field/values?fields=${encodeURIComponent(field)}`;
      try {
        const json = await fetchJson<FieldValuesResponse>(
          url,
          config.ctgov.timeoutMs,
        );
        const values: FieldTopValue[] = (json.topValues ?? [])
          .filter((v) => v.value !== undefined && v.count !== undefined)
          .map((v) => ({ value: v.value as string, count: v.count as number }));
        setCached(cacheKey, values, config.ctgov.cacheTtlMs);
        out[field] = values;
      } catch (err) {
        warn(`field-values lookup failed for "${field}"`, err);
        out[field] = [];
      }
    }),
  );

  return out;
}

interface ConditionSearchResponse {
  studies?: Array<{
    protocolSection?: {
      conditionsModule?: { conditions?: string[] };
    };
  }>;
}

const CONDITION_SEARCH_PAGE_SIZE = 50;
const CONDITION_SEARCH_RESULT_LIMIT = 20;
export async function searchConditions(query: string): Promise<string[]> {
  if (!config.ctgov.enabled) return [];
  const trimmed = query.trim();
  if (trimmed.length < 2) return [];

  const cacheKey = `condition-search:${trimmed.toLowerCase()}`;
  const cached = getCached<string[]>(cacheKey);
  if (cached !== undefined) return cached;

  const fields = ["NCTId", "Condition"].join(",");
  const url =
    `${BASE_URL}/studies?query.cond=${encodeURIComponent(trimmed)}` +
    `&fields=${fields}&pageSize=${CONDITION_SEARCH_PAGE_SIZE}`;

  try {
    const json = await fetchJson<ConditionSearchResponse>(url, config.ctgov.timeoutMs);
    const lowerQuery = trimmed.toLowerCase();
    // lowercased -> first-seen original casing, so results stay real,
    // sponsor-disclosed text rather than a normalized/re-cased version.
    const seen = new Map<string, string>();
    for (const study of json.studies ?? []) {
      const conditions = study.protocolSection?.conditionsModule?.conditions ?? [];
      for (const c of conditions) {
        if (!c) continue;
        const key = c.toLowerCase();
        if (!key.includes(lowerQuery)) continue;
        if (!seen.has(key)) seen.set(key, c);
      }
    }
    const values = [...seen.values()]
      .sort((a, b) => a.length - b.length || a.localeCompare(b))
      .slice(0, CONDITION_SEARCH_RESULT_LIMIT);

    setCached(cacheKey, values, config.ctgov.cacheTtlMs);
    return values;
  } catch (err) {
    warn(`condition search failed for "${trimmed}"`, err);
    return [];
  }
}