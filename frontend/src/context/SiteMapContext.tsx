import {
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import type {
  CombinedCatchmentResponse,
  EligibilityFilterOption,
  EligibilityFilterSetResponse,
  LiveMapResponse,
  MapSiteRow,
} from "../types";
import { fetchCohortRules } from "../services/cohort.service";
import { useWorkflowStore } from "../store/workflowStore";

/** Stable empty list, so the store selectors below don't re-render on every call. */
const EMPTY_CRITERIA: string[] = [];
import {
  fetchCombinedCatchment,
  fetchLiveSiteMap,
  peekLiveSiteMap,
} from "../services/map.service";
import { fetchEligibilityFilters } from "../services/eligibilityFilters.service";
import { usePipelineSelect } from "../hooks/usePipeline";
import {
  SITE_MAP_RADIUS_MILES,
  type SortKey,
} from "../utils/siteMapFormat";

import { SiteMapContext, type SiteMapState } from "./siteMapContextObject";

export { SiteMapContext };
export type { SiteMapState };


export function SiteMapProvider({ children }: { children: ReactNode }) {
  const { form, running, selectedCountries, nctScope } = usePipelineSelect((s) => ({ form: s.form, running: s.running, selectedCountries: s.selectedCountries, nctScope: s.nctScope }));
  const indication = form.indication;
  const ageGroups = form.ageGroups;

  const [country, setCountry] = useState("");
  const [data, setData] = useState<LiveMapResponse | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [selectedSiteId, setSelectedSiteId] = useState<string | null>(null);
  const [search, setSearch] = useState("");
  const [sortKey, setSortKey] = useState<SortKey>("net");
  const [sortDir, setSortDir] = useState<"asc" | "desc">("desc");

  const [combineIds, setCombineIds] = useState<Set<string>>(new Set());
  const [combineResult, setCombineResult] =
    useState<CombinedCatchmentResponse | null>(null);
  const [combineLoading, setCombineLoading] = useState(false);
  const [combineError, setCombineError] = useState<string | null>(null);

  const [eligFilters, setEligFilters] =
    useState<EligibilityFilterSetResponse | null>(null);
  const [eligFiltersLoading, setEligFiltersLoading] = useState(false);
  const [eligFiltersError, setEligFiltersError] = useState<string | null>(
    null,
  );
  const [selectedFilterIds, setSelectedFilterIds] = useState<Set<string>>(
    new Set(),
  );
  const [filterPanelOpen, setFilterPanelOpen] = useState(false);

  const [excludeEnrolled, setExcludeEnrolled] = useState(true);

  // O-10 option B: the live map is only fetched while a screen that shows it
  // is open (useActiveSiteMap), not on every screen as soon as an indication is set.
  const [activeCount, setActiveCount] = useState(0);
  const active = activeCount > 0;
  const activate = useCallback(() => {
    setActiveCount((c) => c + 1);
    return () => setActiveCount((c) => Math.max(0, c - 1));
  }, []);

  // Cohort Builder: the eligibility rules are also needed there (without the map).
  const [filtersWantedCount, setFiltersWantedCount] = useState(0);
  const wantEligFilters = useCallback(() => {
    setFiltersWantedCount((c) => c + 1);
    return () => setFiltersWantedCount((c) => Math.max(0, c - 1));
  }, []);
  const filtersWanted = active || filtersWantedCount > 0;

  // Cohort Builder: in the CDP workflow, rules come from the user's own
  // protocol criteria instead of a ClinicalTrials.gov sample.
  const protocolInclusion = useWorkflowStore((s) =>
    s.workflowMode === "CDP_DRIVEN" ? s.cdpData.protocol.inclusionCriteria : EMPTY_CRITERIA,
  );
  const protocolExclusion = useWorkflowStore((s) =>
    s.workflowMode === "CDP_DRIVEN" ? s.cdpData.protocol.exclusionCriteria : EMPTY_CRITERIA,
  );
  const hasProtocolCriteria = protocolInclusion.length > 0 || protocolExclusion.length > 0;
  const eligLoadKey = indication
    ? hasProtocolCriteria
      ? `${indication}\u0000${JSON.stringify([protocolInclusion, protocolExclusion])}`
      : indication
    : "";

  // O-11: eligibility filters (a ClinicalTrials.gov sample + an AI call on the
  // backend) are also only loaded while a map screen is open, once per indication.
  const eligLoadedForRef = useRef("");
  // UI-037: bumped by "Retry" after a failed load, so the effect below runs again.
  const [eligRetry, setEligRetry] = useState(0);
  const retryEligFilters = useCallback(() => {
    eligLoadedForRef.current = "";
    setEligRetry((n) => n + 1);
  }, []);
  useEffect(() => {
    if (!indication) {
      eligLoadedForRef.current = "";
      setEligFilters(null);
      setSelectedFilterIds(new Set());
      return;
    }
    if (eligLoadedForRef.current && eligLoadedForRef.current !== eligLoadKey) {
      // Indication (or protocol criteria) changed: the old filters no longer apply.
      eligLoadedForRef.current = "";
      setEligFilters(null);
      setEligFiltersError(null);
      setSelectedFilterIds(new Set());
    }
    if (!filtersWanted || eligLoadedForRef.current === eligLoadKey) return;
    const forIndication = eligLoadKey;
    eligLoadedForRef.current = forIndication;
    setEligFiltersLoading(true);
    setEligFiltersError(null);
    setSelectedFilterIds(new Set());
    (hasProtocolCriteria
      ? fetchCohortRules({
          indication,
          inclusionCriteria: protocolInclusion,
          exclusionCriteria: protocolExclusion,
        })
      : fetchEligibilityFilters(indication))
      .then((res) => {
        if (eligLoadedForRef.current === forIndication) setEligFilters(res);
      })
      .catch((err) => {
        if (eligLoadedForRef.current !== forIndication) return;
        eligLoadedForRef.current = ""; // try again next time a map screen opens
        setEligFiltersError((err as Error).message);
        setEligFilters(null);
      })
      .finally(() => {
        if (eligLoadedForRef.current === forIndication || eligLoadedForRef.current === "") {
          setEligFiltersLoading(false);
        }
      });
    // eslint-disable-next-line react-hooks/exhaustive-deps -- eligLoadKey covers the protocol criteria
  }, [indication, eligLoadKey, filtersWanted, eligRetry]);

  const toggleEligFilter = useCallback((id: string) => {
    setSelectedFilterIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }, []);

  // Cohort Builder edits. Because the site map reads the same rules, an edit
  // here changes the patient numbers on the map pages too.
  const updateEligFilter = useCallback(
    (id: string, patch: Partial<Pick<EligibilityFilterOption, "label" | "detail" | "estimatedExcludedPercent">>) => {
      setEligFilters((prev) =>
        prev
          ? {
              ...prev,
              filters: prev.filters.map((f) =>
                f.id !== id
                  ? f
                  : {
                      ...f,
                      ...patch,
                      estimatedExcludedPercent:
                        patch.estimatedExcludedPercent != null
                          ? Math.max(0, Math.min(99, patch.estimatedExcludedPercent))
                          : f.estimatedExcludedPercent,
                      originalExcludedPercent: f.originalExcludedPercent ?? f.estimatedExcludedPercent,
                    },
              ),
            }
          : prev,
      );
    },
    [],
  );

  const addEligFilter = useCallback(
    (rule: { label: string; type: "inclusion" | "exclusion"; estimatedExcludedPercent: number }) => {
      const label = rule.label.trim();
      if (!label || !eligFilters) return;
      const taken = new Set(eligFilters.filters.map((f) => f.id));
      const base = `custom-${label.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/(^-|-$)/g, "") || "rule"}`;
      let newId = base;
      let n = 2;
      while (taken.has(newId)) newId = `${base}-${n++}`;
      setEligFilters((prev) => {
        if (!prev) return prev;
        return {
          ...prev,
          filters: [
            ...prev.filters,
            {
              id: newId,
              label: label.slice(0, 60),
              detail: label,
              type: rule.type,
              estimatedExcludedPercent: Math.max(0, Math.min(99, rule.estimatedExcludedPercent)),
              custom: true,
            },
          ],
        };
      });
      // A new rule is applied straight away.
      setSelectedFilterIds((prev) => new Set(prev).add(newId));
    },
    [eligFilters],
  );

  const removeEligFilter = useCallback((id: string) => {
    setEligFilters((prev) =>
      prev ? { ...prev, filters: prev.filters.filter((f) => f.id !== id) } : prev,
    );
    setSelectedFilterIds((prev) => {
      if (!prev.has(id)) return prev;
      const next = new Set(prev);
      next.delete(id);
      return next;
    });
  }, []);

  const selectAllEligFilters = useCallback(() => {
    setSelectedFilterIds(new Set((eligFilters?.filters ?? []).map((f) => f.id)));
  }, [eligFilters]);

  const allFilterIds = useMemo(() => eligFilters?.filters.map((f) => f.id) ?? [], [eligFilters]);
  const allFiltersSelected =
    allFilterIds.length > 0 &&
    allFilterIds.every((id) => selectedFilterIds.has(id));

  const clearEligFilters = useCallback(() => {
    setSelectedFilterIds(new Set());
  }, []);

  const toggleSelectAllFilters = useCallback(() => {
    setSelectedFilterIds(allFiltersSelected ? new Set() : new Set(allFilterIds));
  }, [allFiltersSelected, allFilterIds]);

  const activeEligFilters = useMemo(
    () => (eligFilters?.filters ?? []).filter((f) => selectedFilterIds.has(f.id)),
    [eligFilters, selectedFilterIds],
  );

  const combinedRetainFraction = useMemo(
    () =>
      activeEligFilters.reduce(
        (acc, f) => acc * (1 - f.estimatedExcludedPercent / 100),
        1,
      ),
    [activeEligFilters],
  );

  const baseAvailable = useCallback(
    (site: MapSiteRow): number =>
      excludeEnrolled ? site.netAvailablePatients : site.grossEligiblePatients,
    [excludeEnrolled],
  );

  const adjustedNetAvailable = useCallback(
    (site: MapSiteRow): number => {
      const base = baseAvailable(site);
      if (activeEligFilters.length === 0) return base;
      return Math.max(0, Math.round(base * combinedRetainFraction));
    },
    [baseAvailable, activeEligFilters, combinedRetainFraction],
  );

  const expectedRecruitment = useCallback(
    (site: MapSiteRow): number =>
      Math.max(0, Math.round(adjustedNetAvailable(site) * site.assumedConsentRate)),
    [adjustedNetAvailable],
  );

  const toggleCombine = useCallback((siteId: string) => {
    setCombineResult(null);
    setCombineError(null);
    setCombineIds((prev) => {
      const next = new Set(prev);
      if (next.has(siteId)) next.delete(siteId);
      else next.add(siteId);
      return next;
    });
  }, []);

  const clearCombine = useCallback(() => {
    setCombineIds(new Set());
    setCombineResult(null);
    setCombineError(null);
  }, []);

  const allSites = useMemo(() => data?.sites ?? [], [data]);

  const computeCombined = useCallback(async () => {
    const chosen = allSites.filter((s) => combineIds.has(s.siteId));
    if (chosen.length < 2 || !data) return;
    setCombineLoading(true);
    setCombineError(null);
    try {
      const res = await fetchCombinedCatchment({
        indication,
        country: chosen[0].country,
        radiusMiles: SITE_MAP_RADIUS_MILES,
        sites: chosen.map((s) => ({
          siteId: s.siteId,
          lat: s.lat,
          lng: s.lng,
          netAvailablePatients: s.netAvailablePatients,
        })),
        ageGroups,
      });
      setCombineResult(res);
    } catch (err) {
      setCombineError((err as Error).message);
      setCombineResult(null);
    } finally {
      setCombineLoading(false);
    }
  }, [allSites, combineIds, data, indication, ageGroups]);

  useEffect(() => {
    if (selectedCountries.length === 0) {
      if (country) setCountry("");
    } else if (!selectedCountries.includes(country)) {
      setCountry(selectedCountries[0]);
    }
  }, [selectedCountries]);

  // Only the latest request may update the table, so a slow earlier response
  // (e.g. the previous country) can never overwrite the current one.
  const requestIdRef = useRef(0);

  const runSearch = useCallback(
    async (opts: { force?: boolean } = {}) => {
      if (!indication) return;
      const params = {
        indication,
        country: country || undefined,
        radiusMiles: SITE_MAP_RADIUS_MILES,
        ageGroups,
        nctId: nctScope || undefined,
      };
      const requestId = ++requestIdRef.current;
      setError(null);
      setSelectedSiteId(null);
      setSearch("");

      // Already loaded this country: show it straight away.
      const cached = opts.force ? null : peekLiveSiteMap(params);
      if (cached) {
        setData(cached);
        setLoading(false);
        return;
      }
      // Clear the previous country's rows so they're never shown under the new name.
      setData(null);
      setLoading(true);
      try {
        const res = await fetchLiveSiteMap(params, opts);
        if (requestId !== requestIdRef.current) return; // a newer request superseded this one
        setData(res);
      } catch (err) {
        if (requestId !== requestIdRef.current) return;
        setError((err as Error).message);
        setData(null);
      } finally {
        if (requestId === requestIdRef.current) setLoading(false);
      }
    },
    [indication, country, ageGroups, nctScope],
  );

  const wasRunningRef = useRef(false);
  useEffect(() => {
    const justStarted = running && !wasRunningRef.current;
    wasRunningRef.current = running;
    // The map cache was cleared when the run started, so a normal search
    // fetches fresh data (shared with other map screens). If no map screen is
    // open, nothing is fetched until one opens.
    if (justStarted && indication && active) {
      void runSearch();
    }
  }, [running]);

  const ageGroupsKey = ageGroups.join("|");
  useEffect(() => {
    if (!active || !indication) return;
    if (selectedCountries.length > 0 && !country) return;
    void runSearch();
  }, [active, indication, country, selectedCountries, nctScope, ageGroupsKey]);

  const filteredSites = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return allSites;
    return allSites.filter((s) =>
      [s.siteName, s.city, s.state, s.country]
        .filter(Boolean)
        .some((v) => (v as string).toLowerCase().includes(q)),
    );
  }, [allSites, search]);

  const sortedSites = useMemo(() => {
    const copy = [...filteredSites];
    const dir = sortDir === "asc" ? 1 : -1;
    copy.sort((a, b) => {
      switch (sortKey) {
        case "site":
          return a.siteName.localeCompare(b.siteName) * dir;
        case "location": {
          const la = [a.city, a.state, a.country].filter(Boolean).join(", ");
          const lb = [b.city, b.state, b.country].filter(Boolean).join(", ");
          return la.localeCompare(lb) * dir;
        }
        case "gross":
          return (a.grossEligiblePatients - b.grossEligiblePatients) * dir;
        case "risk":
          return ((a.riskScore ?? -1) - (b.riskScore ?? -1)) * dir;
        case "net":
        default:
          return (a.netAvailablePatients - b.netAvailablePatients) * dir;
      }
    });
    return copy;
  }, [filteredSites, sortKey, sortDir]);

  const toggleSort = useCallback(
    (key: SortKey) => {
      if (sortKey === key) {
        setSortDir((d) => (d === "asc" ? "desc" : "asc"));
      } else {
        setSortKey(key);
        setSortDir("desc");
      }
    },
    [sortKey],
  );

  const sortArrow = useCallback(
    (key: SortKey): string => {
      if (sortKey !== key) return "";
      return sortDir === "asc" ? " ▲" : " ▼";
    },
    [sortKey, sortDir],
  );

  // O-11: one stable object; readers re-render only when something they get changes.
  const value = useMemo<SiteMapState>(
    () => ({
      indication,
      selectedCountries,
      country,
      setCountry,
      data,
      loading,
      error,
      runSearch,
      activate,
      allSites,
      filteredSites,
      sortedSites,
      selectedSiteId,
      setSelectedSiteId,
      search,
      setSearch,
      sortKey,
      sortDir,
      toggleSort,
      sortArrow,
      combineIds,
      toggleCombine,
      combineResult,
      combineLoading,
      combineError,
      computeCombined,
      clearCombine,
      eligFilters,
      eligFiltersLoading,
      eligFiltersError,
      retryEligFilters,
      selectedFilterIds,
      toggleEligFilter,
      wantEligFilters,
      updateEligFilter,
      addEligFilter,
      removeEligFilter,
      selectAllEligFilters,
      clearEligFilters,
      allFiltersSelected,
      toggleSelectAllFilters,
      activeEligFilters,
      filterPanelOpen,
      setFilterPanelOpen,
      excludeEnrolled,
      setExcludeEnrolled,
      baseAvailable,
      adjustedNetAvailable,
      expectedRecruitment,
    }),
    [
      indication, selectedCountries, country, data, loading, error, runSearch, activate,
      allSites, filteredSites, sortedSites, selectedSiteId, search, sortKey, sortDir,
      toggleSort, sortArrow, combineIds, toggleCombine, combineResult, combineLoading,
      combineError, computeCombined, clearCombine, eligFilters, eligFiltersLoading,
      eligFiltersError, retryEligFilters, selectedFilterIds, toggleEligFilter, clearEligFilters,
      wantEligFilters, updateEligFilter, addEligFilter, removeEligFilter, selectAllEligFilters,
      allFiltersSelected, toggleSelectAllFilters, activeEligFilters, filterPanelOpen,
      excludeEnrolled, baseAvailable, adjustedNetAvailable, expectedRecruitment,
    ],
  );

  return (
    <SiteMapContext.Provider value={value}>{children}</SiteMapContext.Provider>
  );
}

/**
 * For screens that display the live map: same as useSiteMap(), and while the
 * screen is mounted the map data is loaded (and kept up to date).
 */
export function useActiveSiteMap(): SiteMapState {
  const ctx = useSiteMap();
  const { activate } = ctx;
  useEffect(() => activate(), [activate]);
  return ctx;
}

/**
 * Like useSiteMap(), but returns null instead of throwing when there's no
 * provider. For optional readers (e.g. the Data transparency window), so they
 * can never take the whole app down.
 */
export function useOptionalSiteMap(): SiteMapState | null {
  return useContext(SiteMapContext);
}

export function useSiteMap(): SiteMapState {
  const ctx = useContext(SiteMapContext);
  if (!ctx) {
    throw new Error("useSiteMap() must be used within a SiteMapProvider");
  }
  return ctx;
}