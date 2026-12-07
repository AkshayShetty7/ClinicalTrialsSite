import { createContext } from "react";
import type {
  CombinedCatchmentResponse,
  EligibilityFilterOption,
  EligibilityFilterSetResponse,
  LiveMapResponse,
  MapSiteRow,
} from "../types";
import type { SortKey } from "../utils/siteMapFormat";

/*
 * The site-map context object lives in its own file with no runtime imports
 * besides React. When the dev server hot-reloads the provider (or anything it
 * imports, like the pipeline store), this file is NOT re-run, so the provider
 * and the screens that read it always share the same context object.
 * (Before, a reload could leave them with different objects, giving
 * "useSiteMap() must be used within a SiteMapProvider".)
 */
export interface SiteMapState {
  indication: string;
  selectedCountries: string[];
  country: string;
  setCountry: (c: string) => void;

  data: LiveMapResponse | null;
  loading: boolean;
  error: string | null;
  runSearch: (opts?: { force?: boolean }) => Promise<void>;
  /** Registers a screen that shows map data; returns the cleanup. See useActiveSiteMap. */
  activate: () => () => void;

  allSites: MapSiteRow[];
  filteredSites: MapSiteRow[];
  sortedSites: MapSiteRow[];

  selectedSiteId: string | null;
  setSelectedSiteId: (id: string | null) => void;

  search: string;
  setSearch: (s: string) => void;

  sortKey: SortKey;
  sortDir: "asc" | "desc";
  toggleSort: (key: SortKey) => void;
  sortArrow: (key: SortKey) => string;

  combineIds: Set<string>;
  toggleCombine: (siteId: string) => void;
  combineResult: CombinedCatchmentResponse | null;
  combineLoading: boolean;
  combineError: string | null;
  computeCombined: () => Promise<void>;
  clearCombine: () => void;

  eligFilters: EligibilityFilterSetResponse | null;
  eligFiltersLoading: boolean;
  eligFiltersError: string | null;
  /** Loads the eligibility filters again after a failed load. */
  retryEligFilters: () => void;
  selectedFilterIds: Set<string>;
  toggleEligFilter: (id: string) => void;
  /** Cohort Builder: load the rules while mounted, without loading the map. Returns the cleanup. */
  wantEligFilters: () => () => void;
  /** Cohort Builder: change a rule (e.g. its estimated % excluded). */
  updateEligFilter: (
    id: string,
    patch: Partial<Pick<EligibilityFilterOption, "label" | "detail" | "estimatedExcludedPercent">>,
  ) => void;
  /** Cohort Builder: add a user-defined rule (applied straight away). */
  addEligFilter: (rule: { label: string; type: "inclusion" | "exclusion"; estimatedExcludedPercent: number }) => void;
  removeEligFilter: (id: string) => void;
  selectAllEligFilters: () => void;
  clearEligFilters: () => void;
  allFiltersSelected: boolean;
  toggleSelectAllFilters: () => void;
  activeEligFilters: EligibilityFilterSetResponse["filters"];
  filterPanelOpen: boolean;
  setFilterPanelOpen: (open: boolean | ((v: boolean) => boolean)) => void;

  excludeEnrolled: boolean;
  setExcludeEnrolled: (v: boolean) => void;
  baseAvailable: (site: MapSiteRow) => number;
  adjustedNetAvailable: (site: MapSiteRow) => number;
  expectedRecruitment: (site: MapSiteRow) => number;
}

export const SiteMapContext = createContext<SiteMapState | null>(null);