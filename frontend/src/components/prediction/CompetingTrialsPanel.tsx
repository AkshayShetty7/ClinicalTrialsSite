import { useDeferredValue, useEffect, useMemo, useRef, useState } from "react";
import type { LiveFacilityRow, LiveTrialLandscapeResponse } from "../../types";
import { fetchLiveTrialLandscape, peekLiveTrialLandscape } from "../../services/liveTrials.service";
import { usePipelineSelect } from "../../hooks/usePipeline";
import { countryMatches } from "../../utils/region";
import {
  ACTIVE_TRIAL_STATUSES,
  STATUS_OPTIONS,
  normalizeStatus,
  statusBand,
  statusLabel,
  type LiveStatusFilter,
} from "../../utils/trialStatus";
import WizardNextLink from "../ui/WizardNextLink";
import TableSkeleton from "../ui/TableSkeleton";
import StageLoader from "../ui/StageLoader";
import Select from "../ui/Select";
import Tooltip from "../ui/Tooltip";
import ErrorBanner from "../ui/ErrorBanner";

/** O-14: rows shown at first and added per "Show more" (lists can reach thousands). */
const PAGE_SIZE = 50;

/** Stable empty list, so "no data yet" doesn't count as a change on every render. */
const EMPTY_FACILITIES: LiveFacilityRow[] = [];

type DateWindowFilter = "3y" | "1y" | "all" | "unknown";

const DATE_WINDOW_OPTIONS: { value: DateWindowFilter; label: string }[] = [
  { value: "3y", label: "Updated in last 3 years" },
  { value: "1y", label: "Updated in last 1 year" },
  { value: "all", label: "All dates (incl. unknown)" },
  { value: "unknown", label: "Unknown update date" },
];

/** Extracts the trial's own condition(s) from the API row, falling back to the query indication. */
function trialDiseaseLabel(row: LiveFacilityRow, fallbackIndication: string): string {
  const r = row as LiveFacilityRow & {
    conditions?: string[] | string | null;
    condition?: string | null;
    disease?: string | null;
  };
  if (Array.isArray(r.conditions) && r.conditions.length > 0) {
    return r.conditions.filter(Boolean).join(", ");
  }
  if (typeof r.conditions === "string" && r.conditions.trim()) {
    return r.conditions.trim();
  }
  if (typeof r.condition === "string" && r.condition.trim()) {
    return r.condition.trim();
  }
  if (typeof r.disease === "string" && r.disease.trim()) {
    return r.disease.trim();
  }
  return fallbackIndication || "—";
}

/** Identity of a site list by content, used to skip writes that change nothing. */
function facilitiesKey(list: LiveFacilityRow[] | null | undefined): string {
  return (list ?? [])
    .map((f) => [f.nctId, f.facility, f.city, f.state, f.country, f.status, f.lastUpdatePostDate].join("|"))
    .join(";");
}

export default function CompetingTrialsPanel({
  indication,
  selectedCountries = [],
  ageGroups = [],
}: {
  indication: string;
  selectedCountries?: string[];
  ageGroups?: string[];
}) {
  const [country, setCountry] = useState("");
  const [data, setData] = useState<LiveTrialLandscapeResponse | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // UI-037: the banner can be dismissed; the table area then explains why it is empty.
  const [errorDismissed, setErrorDismissed] = useState(false);
  const [search, setSearch] = useState("");
  const { setOngoingTrialSites, ongoingTrialSites, nctScope, nctScopeFacilities } = usePipelineSelect((s) => ({ setOngoingTrialSites: s.setOngoingTrialSites, ongoingTrialSites: s.ongoingTrialSites, nctScope: s.nctScope, nctScopeFacilities: s.nctScopeFacilities }));
  const [statusFilter, setStatusFilter] = useState<LiveStatusFilter>(() =>
    nctScope ? "ALL" : "RECRUITING",
  );
  const [dateWindow, setDateWindow] = useState<DateWindowFilter>(() =>
    nctScope ? "all" : "3y",
  );

  useEffect(() => {
    if (selectedCountries.length === 0) {
      if (country) setCountry("");
    } else if (!selectedCountries.includes(country)) {
      setCountry(selectedCountries[0]);
    }
  }, [selectedCountries]);

  const countryResolved = selectedCountries.length === 0 || country !== "";

  // Only the latest request may update the table (a slow earlier country can't overwrite it).
  const requestIdRef = useRef(0);

  async function runSearch(forCountry: string) {
    if (!indication) return;
    const params = { indication, country: forCountry || undefined, ageGroups };
    const requestId = ++requestIdRef.current;
    setError(null);
    setErrorDismissed(false);
    // O-18: the analysis usually loaded this already; show it straight away.
    const cached = peekLiveTrialLandscape(params);
    if (cached) {
      setData(cached);
      setLoading(false);
      return;
    }
    setData(null);
    setLoading(true);
    try {
      const res = await fetchLiveTrialLandscape(params);
      if (requestId !== requestIdRef.current) return;
      setData(res);
    } catch (err) {
      if (requestId !== requestIdRef.current) return;
      setError((err as Error).message);
      setData(null);
    } finally {
      if (requestId === requestIdRef.current) setLoading(false);
    }
  }

  const ageGroupsKey = ageGroups.join("|");
  useEffect(() => {
    if (nctScope) return;
    if (!indication || !countryResolved) return;
    void runSearch(country);
  }, [indication, country, countryResolved, nctScope, ageGroupsKey]);

  // Memoised: a new filtered list on every render made the effect below write
  // shared state on every render, which re-rendered the app endlessly (O-01).
  const facilities = useMemo(
    () =>
      nctScope
        ? nctScopeFacilities.filter((f) => countryMatches(f.country, country))
        : (data?.facilities ?? EMPTY_FACILITIES),
    [nctScope, nctScopeFacilities, country, data],
  );

  const dateFilteredFacilities = useMemo(() => {
    if (dateWindow === "all") return facilities;
    if (dateWindow === "unknown") {
      return facilities.filter((f) => {
        if (!f.lastUpdatePostDate) return true;
        const d = new Date(f.lastUpdatePostDate);
        return isNaN(d.getTime());
      });
    }
    const years = dateWindow === "1y" ? 1 : 3;
    const cutoff = new Date();
    cutoff.setFullYear(cutoff.getFullYear() - years);
    return facilities.filter((f) => {
      if (!f.lastUpdatePostDate) return false;
      const d = new Date(f.lastUpdatePostDate);
      return !isNaN(d.getTime()) && d >= cutoff;
    });
  }, [facilities, dateWindow]);

  // Only share the sites when they actually differ from what's already shared.
  // Comparing with the shared value (not a local "last sent") also re-sends
  // after a new run clears it while this step is open.
  useEffect(() => {
    if (dateFilteredFacilities.length === 0) return;
    if (facilitiesKey(dateFilteredFacilities) === facilitiesKey(ongoingTrialSites)) return;
    setOngoingTrialSites(dateFilteredFacilities);
  }, [dateFilteredFacilities, ongoingTrialSites, setOngoingTrialSites]);

  const activeCompetingSites = useMemo(
    () =>
      dateFilteredFacilities.filter((f) => {
        const normalized = normalizeStatus(f.status);
        return normalized !== null && ACTIVE_TRIAL_STATUSES.includes(normalized);
      }).length,
    [dateFilteredFacilities],
  );

  const statusFiltered = useMemo(
    () =>
      statusFilter === "ALL"
        ? dateFilteredFacilities
        : dateFilteredFacilities.filter(
            (f) => (f.status ?? "").trim().toUpperCase() === statusFilter,
          ),
    [dateFilteredFacilities, statusFilter],
  );

  // O-14: the search box updates at once; filtering (over every row, not just
  // the visible page) follows right after, so typing never lags.
  const deferredSearch = useDeferredValue(search);
  const searchQuery = deferredSearch.trim().toLowerCase();
  // O-48: each row's searchable text is lower-cased once per list, not on every keystroke.
  const searchableText = useMemo(
    () =>
      new Map(
        statusFiltered.map((f) => [
          f,
          [
            f.nctId,
            f.briefTitle,
            f.facility,
            f.city,
            f.state,
            f.country,
            trialDiseaseLabel(f, indication),
          ]
            .filter(Boolean)
            .join("\u0000")
            .toLowerCase(),
        ] as const),
      ),
    [statusFiltered, indication],
  );
  const filtered = useMemo(
    () =>
      searchQuery
        ? statusFiltered.filter((f) => (searchableText.get(f) ?? "").includes(searchQuery))
        : statusFiltered,
    [statusFiltered, searchQuery, searchableText],
  );

  // O-14: render the first PAGE_SIZE matching rows; "Show more" adds the next batch.
  // A new search, status filter, date window or country starts again from the top.
  const [visibleCount, setVisibleCount] = useState(PAGE_SIZE);
  useEffect(() => {
    setVisibleCount(PAGE_SIZE);
  }, [searchQuery, statusFilter, dateWindow, country, data]);
  const visibleRows = useMemo(
    () => filtered.slice(0, visibleCount),
    [filtered, visibleCount],
  );
  const remaining = filtered.length - visibleRows.length;

  function statusFilterDotColor(filter: LiveStatusFilter): string {
    if (filter === "ALL") return "var(--sub)";
    const band = statusBand(filter);
    if (band === "low") return "var(--low)";
    if (band === "medium") return "var(--med)";
    if (band === "info") return "var(--info)";
    if (band === "high") return "var(--high)";
    return "var(--sub)";
  }

  const rowsStatLabel =
    dateWindow === "3y"
      ? "Trial / Site Rows (Last 3 yrs)"
      : dateWindow === "1y"
        ? "Trial / Site Rows (Last 1 yr)"
        : dateWindow === "unknown"
          ? "Trial / Site Rows (Unknown Date)"
          : nctScope
            ? "Disclosed Site Rows"
            : "Trial / Site Rows (All Dates)";

  return (
    <div className="card">
      {/* First load shows the table skeleton below; the floating loader is only for refreshes. */}
      {loading && data && <StageLoader label="Loading ongoing trials…" />}
      <div className="predict-head">
        <div className="predict-head-top">
          <div className="predict-head-actions">
            {selectedCountries.length > 0 && (
              <Select
                value={country}
                onChange={setCountry}
                disabled={loading}
                options={selectedCountries.map((c) => ({ value: c, label: c }))}
              />
            )}
          </div>
        </div>
      </div>

      <div className="card-scroll-body">
        {error && !errorDismissed && (
          <ErrorBanner
            message={error}
            onRetry={indication ? () => void runSearch(country) : undefined}
            onDismiss={() => setErrorDismissed(true)}
          />
        )}

        {/* After the error is dismissed there is nothing to show, so offer a way forward instead of a blank card. */}
        {error && errorDismissed && !data && !loading && (
          <p className="predict-placeholder">
            Ongoing trials aren't loaded.{" "}
            <button type="button" className="hub-link" onClick={() => void runSearch(country)}>
              Try again
            </button>
          </p>
        )}

        {loading && !data && (
          <TableSkeleton columns={5} rows={7} label="Loading ongoing trials…" />
        )}

        {data?.warnings.map((w, i) => (
          <p key={i} className="warning-text">
            {w}
          </p>
        ))}

        {(nctScope || data) && (
          <>
            <div className="ct-toolbar">
              <div className="ct-stat-item ct-stat-item--inline">
                <div className="ct-stat-icon">
                  <svg
                    viewBox="0 0 24 24"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="2"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                  >
                    <rect x="3" y="3" width="7" height="7" rx="1.5" />
                    <rect x="14" y="3" width="7" height="7" rx="1.5" />
                    <rect x="3" y="14" width="7" height="7" rx="1.5" />
                    <rect x="14" y="14" width="7" height="7" rx="1.5" />
                  </svg>
                </div>
                <div className="ct-stat-text">
                  <div className="k">Active / Competing Sites</div>
                  <div className="v">
                    {activeCompetingSites.toLocaleString()}
                  </div>
                </div>
              </div>
              <div className="ct-divider" />
              <div className="ct-stat-item ct-stat-item--inline">
                <div className="ct-stat-icon green">
                  <svg
                    viewBox="0 0 24 24"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="2"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                  >
                    <path d="M3 3v18h18" />
                    <path d="m19 9-5 5-4-4-3 3" />
                  </svg>
                </div>
                <div className="ct-stat-text">
                  <div className="k">{rowsStatLabel}</div>
                  <div className="v">
                    {dateFilteredFacilities.length.toLocaleString()}
                  </div>
                </div>
              </div>
              <div className="ct-divider" />
              <div className="ct-search-wrap">
                <svg
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="2"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                >
                  <circle cx="11" cy="11" r="7" />
                  <path d="m21 21-4.3-4.3" />
                </svg>
                <input
                  type="search"
                  placeholder="Search trial, site, city, or disease…"
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                />
              </div>
              <div className="ct-divider" />
              <div className="ct-status-wrap">
                <span
                  className="ct-status-dot"
                  style={{ background: statusFilterDotColor(statusFilter) }}
                />
                <Select
                  className="ct-status-select"
                  value={statusFilter}
                  onChange={(v) => setStatusFilter(v as LiveStatusFilter)}
                  data-tooltip="Filter rows by trial status"
                  options={STATUS_OPTIONS}
                />
              </div>
              <div className="ct-divider" />
              <div className="ct-status-wrap">
                <Select
                  className="ct-status-select"
                  value={dateWindow}
                  onChange={(v) => setDateWindow(v as DateWindowFilter)}
                  data-tooltip="Filter rows by last update date"
                  options={DATE_WINDOW_OPTIONS}
                />
              </div>
              <div className="ct-divider" />
              <span className="ct-count-chip">
                {filtered.length.toLocaleString()} of{" "}
                {facilities.length.toLocaleString()} row(s)
              </span>
            </div>

            <div className="table-scroll">
              <table className="competing-trials-table">
                <colgroup>
                  <col style={{ width: "32%" }} />
                  <col style={{ width: "12%" }} />
                  <col style={{ width: "13%" }} />
                  <col style={{ width: "24%" }} />
                  <col style={{ width: "19%" }} />
                </colgroup>
                <thead>
                  <tr>
                    <th>Trial</th>
                    <th>Status</th>
                    <th>Last Updated</th>
                    <th>Site</th>
                    <th>Disease</th>
                  </tr>
                </thead>
                <tbody>
                  {visibleRows.map((f, i) => {
                    const location = [f.city, f.state, f.country]
                      .filter(Boolean)
                      .join(", ");
                    const disease = trialDiseaseLabel(f, indication);
                    return (
                      <tr key={`${f.nctId}-${i}`}>
                        <Tooltip
                          as="td"
                          text={f.briefTitle ?? undefined}
                          style={{
                            overflow: "hidden",
                            textOverflow: "ellipsis",
                            whiteSpace: "nowrap",
                          }}
                        >
                          <a
                            href={`https://clinicaltrials.gov/study/${f.nctId}`}
                            target="_blank"
                            rel="noreferrer"
                          >
                            {f.briefTitle || f.nctId || "—"}
                          </a>
                          {f.briefTitle && f.nctId && (
                            <div className="site-id">{f.nctId}</div>
                          )}
                        </Tooltip>
                        <td>
                          <span className={`badge ${statusBand(f.status)}`}>
                            {statusLabel(f.status)}
                          </span>
                        </td>
                        <td>{f.lastUpdatePostDate || "Unknown"}</td>
                        <td
                          style={{
                            overflow: "hidden",
                            textOverflow: "ellipsis",
                            whiteSpace: "nowrap",
                          }}
                        >
                          {f.facility || location || "—"}
                        </td>
                        <Tooltip
                          as="td"
                          text={disease !== "—" ? disease : undefined}
                          style={{
                            overflow: "hidden",
                            textOverflow: "ellipsis",
                            whiteSpace: "nowrap",
                          }}
                        >
                          {disease}
                        </Tooltip>
                      </tr>
                    );
                  })}
                  {filtered.length === 0 && (
                    <tr>
                      <td colSpan={5} className="predict-placeholder">
                        {facilities.length === 0
                          ? nctScope
                            ? `${nctScope} doesn't disclose any sites in ${country || "this selection"}.`
                            : "No trials found on ClinicalTrials.gov for this indication."
                          : searchQuery
                            ? `No rows match "${deferredSearch.trim()}".`
                            : "No rows match the selected status and date filters."}
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
            {remaining > 0 && (
              <div className="ct-show-more">
                <span className="ct-show-more-count">
                  Showing {visibleRows.length.toLocaleString()} of{" "}
                  {filtered.length.toLocaleString()}
                </span>
                <button
                  type="button"
                  className="save-run-btn"
                  onClick={() => setVisibleCount((n) => n + PAGE_SIZE)}
                >
                  Show {Math.min(PAGE_SIZE, remaining).toLocaleString()} more
                </button>
                {remaining > PAGE_SIZE && (
                  <button
                    type="button"
                    className="hub-link"
                    onClick={() => setVisibleCount(filtered.length)}
                  >
                    Show all
                  </button>
                )}
              </div>
            )}
          </>
        )}
      </div>
      <WizardNextLink />
    </div>
  );
}