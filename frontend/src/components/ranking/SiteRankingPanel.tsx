import { Fragment, useMemo, useState, type ReactNode } from "react";
import { usePipelineSelect, pipelineDerived } from "../../hooks/usePipeline";
import ScoreBreakdown from "./ScoreBreakdown";
import RankingSiteCard from "./RankingSiteCard";
import WizardNextLink from "../ui/WizardNextLink";
import TableSkeleton from "../ui/TableSkeleton";
import CardSkeleton from "../ui/CardSkeleton";
import Select from "../ui/Select";
import Tooltip from "../ui/Tooltip";
import { fetchOutreachDraft } from "../../services/siteCombination.service";
import OutreachDraftModal from "../ui/OutreachDraftModal";
import { MailIcon, CheckIcon, XIcon, ChevronDownIcon, AppIcon } from "../ui/Icons";
import type { OutreachDraft, RankingRow } from "../../types";
import EmptyState from "../ui/EmptyState";
import { allConfiguredCountries } from "../../utils/region";
import ExportResultsButton from "../ui/ExportResultsButton";
import WeightsPanel from "./WeightsPanel";
import RankChange from "./RankChange";
import { useScoreWeights } from "../../store/scoreWeightsStore";
import { isDefaultWeights, rankWithWeights, weightsLabel, type WeightedRow } from "../../utils/scoring";
import { exportRankingPdf, exportRankingXlsx } from "../../utils/exportResults";
import {
  STATUS_OPTIONS,
  statusBand,
  statusLabel,
  type LiveStatusFilter,
} from "../../utils/trialStatus";

type RankingViewMode = "cards" | "table";

/* ------------------------------ sorting (UI-048) ----------------------------- */

type SortKey =
  | "score"
  | "site"
  | "region"
  | "forecast"
  | "monthsToTarget"
  | "probability"
  | "fit"
  | "risk"
  | "status";
type SortDir = "asc" | "desc";

const SORT_OPTIONS: { key: SortKey; label: string; defaultDir: SortDir }[] = [
  { key: "score", label: "Score", defaultDir: "desc" },
  { key: "site", label: "Site name", defaultDir: "asc" },
  { key: "region", label: "Region", defaultDir: "asc" },
  { key: "forecast", label: "Expected enrollment", defaultDir: "desc" },
  { key: "monthsToTarget", label: "Months to target", defaultDir: "asc" },
  { key: "probability", label: "Forecast probability", defaultDir: "desc" },
  { key: "fit", label: "Protocol fit", defaultDir: "desc" },
  { key: "risk", label: "Risk", defaultDir: "asc" },
  { key: "status", label: "Status", defaultDir: "asc" },
];

const RISK_ORDER: Record<RankingRow["riskLevel"], number> = { Low: 1, Medium: 2, High: 3 };

/** Value used for sorting; null = no value (always listed last). */
function sortValue(r: RankingRow, key: SortKey): number | string | null {
  switch (key) {
    case "score":
      return r.score;
    case "site":
      return r.siteName.toLowerCase();
    case "region":
      return (r.region ?? "").toLowerCase() || null;
    case "forecast":
      return r.enrollmentForecast?.expectedEnrollment ?? null;
    case "monthsToTarget":
      return r.enrollmentForecast?.estimatedMonthsToTarget ?? null;
    case "probability":
      return r.enrollmentForecast?.probability ?? null;
    case "fit":
      return r.requirementChecks.filter((c) => c.pass).length;
    case "risk":
      return RISK_ORDER[r.riskLevel] ?? null;
    case "status":
      return statusLabel(r.status).toLowerCase();
  }
}

function compareRows(a: RankingRow, b: RankingRow, key: SortKey, dir: SortDir): number {
  const va = sortValue(a, key);
  const vb = sortValue(b, key);
  if (va === null && vb === null) return a.rank - b.rank;
  if (va === null) return 1; // missing values last, whatever the direction
  if (vb === null) return -1;
  const cmp =
    typeof va === "number" && typeof vb === "number"
      ? va - vb
      : String(va).localeCompare(String(vb));
  if (cmp !== 0) return dir === "asc" ? cmp : -cmp;
  return a.rank - b.rank; // stable tie-break: keep score order
}

function sortLabelFor(key: SortKey, dir: SortDir): string {
  const label = SORT_OPTIONS.find((o) => o.key === key)?.label ?? key;
  return `${label} (${dir === "asc" ? "ascending" : "descending"})`;
}

/** Sortable column header: a button inside the <th>, with aria-sort. */
function SortTh({
  k,
  children,
  tooltip,
  className,
  sortKey,
  sortDir,
  onSort,
}: {
  k: SortKey;
  children: ReactNode;
  tooltip?: string;
  className?: string;
  sortKey: SortKey;
  sortDir: SortDir;
  onSort: (k: SortKey) => void;
}) {
  const active = sortKey === k;
  const ariaSort = active ? (sortDir === "asc" ? "ascending" : "descending") : "none";
  const label = SORT_OPTIONS.find((o) => o.key === k)?.label ?? k;
  const button = (
    <button
      type="button"
      className={`sort-th-btn${active ? " sort-th-btn--active" : ""}`}
      onClick={() => onSort(k)}
      aria-label={`Sort by ${label}`}
    >
      {children}
      <span className="sort-th-icon" aria-hidden="true">
        {active ? <AppIcon name={sortDir === "asc" ? "arrowUp" : "arrowDown"} /> : <AppIcon name="sort" />}
      </span>
    </button>
  );
  return tooltip ? (
    <Tooltip as="th" text={tooltip} aria-sort={ariaSort} className={className}>
      {button}
    </Tooltip>
  ) : (
    <th aria-sort={ariaSort} className={className}>
      {button}
    </th>
  );
}

export default function SiteRankingPanel() {
  const {
    form,
    running,
    analyzing,
    selectedCountries,
    regionOptions,
    prefetchingCountries,
    countryErrors,
    pageCountry,
    setPageCountry,
    ranking,
    riskAssessment,
    nctScope,
  } = usePipelineSelect((s) => ({
    form: s.form,
    running: s.running,
    analyzing: s.analyzing,
    selectedCountries: s.selectedCountries,
    regionOptions: pipelineDerived.regionOptions(s),
    prefetchingCountries: s.prefetchingCountries,
    countryErrors: s.countryErrors,
    pageCountry: s.analysisCountry,
    setPageCountry: s.setAnalysisCountry,
    ranking: s.ranking,
    riskAssessment: s.riskAssessment,
    nctScope: s.nctScope,
  }));

  const countryOptions =
    selectedCountries.length > 0
      ? selectedCountries
      : allConfiguredCountries(regionOptions);
  const [statusFilter, setStatusFilter] = useState<LiveStatusFilter>(() =>
    nctScope ? "ALL" : "RECRUITING",
  );
  const [viewMode, setViewMode] = useState<RankingViewMode>("table");

  const pageLoading =
    !!pageCountry &&
    !ranking &&
    (running || analyzing || prefetchingCountries.has(pageCountry));

  const [sortKey, setSortKey] = useState<SortKey>("score");
  const [sortDir, setSortDir] = useState<SortDir>("desc");
  const [search, setSearch] = useState("");

  // What-if weights (UI-050): re-score and re-order before anything else.
  const weights = useScoreWeights((st) => st.weights);
  const customWeights = !isDefaultWeights(weights);
  const [weightsOpen, setWeightsOpen] = useState(false);
  const weighted = useMemo<WeightedRow[]>(
    () => (ranking ? rankWithWeights(ranking, weights) : []),
    [ranking, weights],
  );

  // Overall rank (UI-005): the row's position in the full list under the
  // current weights. It is set once here, so the status filter, search and
  // sort never change the number a site shows. rankChange is already measured
  // against the full list (rankWithWeights), so it stays consistent too.
  const ranked = useMemo<WeightedRow[]>(
    () => weighted.map((r, i) => ({ ...r, rank: i + 1 })),
    [weighted],
  );

  // The status filter only hides rows; it does not renumber them.
  const statusFiltered = useMemo(() => {
    if (!ranking) return [];
    return ranked.filter(
      (r) =>
        statusFilter === "ALL" ||
        (r.status ?? "").trim().toUpperCase() === statusFilter,
    );
  }, [ranking, ranked, statusFilter]);

  const query = search.trim().toLowerCase();
  const filteredRanking = useMemo(() => {
    const searched = query
      ? statusFiltered.filter((r) =>
          [r.siteName, r.siteId, r.region].some((v) =>
            (v ?? "").toLowerCase().includes(query),
          ),
        )
      : statusFiltered;
    return [...searched].sort((a, b) => compareRows(a, b, sortKey, sortDir));
  }, [statusFiltered, query, sortKey, sortDir]);

  function sortBy(key: SortKey) {
    if (key === sortKey) {
      setSortDir((d) => (d === "asc" ? "desc" : "asc"));
    } else {
      setSortKey(key);
      setSortDir(SORT_OPTIONS.find((o) => o.key === key)?.defaultDir ?? "desc");
    }
  }

  const [expandedChecklistSiteId, setExpandedChecklistSiteId] = useState<
    string | null
  >(null);

  const [openDraftSiteId, setOpenDraftSiteId] = useState<string | null>(null);
  const [draftLoadingSiteId, setDraftLoadingSiteId] = useState<string | null>(
    null,
  );
  const [drafts, setDrafts] = useState<Record<string, OutreachDraft>>({});
  const [draftError, setDraftError] = useState<string | null>(null);

  async function draftOutreachFor(row: RankingRow) {
    if (openDraftSiteId === row.siteId) {
      setOpenDraftSiteId(null);
      return;
    }
    if (drafts[row.siteId]) {
      setOpenDraftSiteId(row.siteId);
      return;
    }
    setDraftLoadingSiteId(row.siteId);
    setDraftError(null);
    try {
      const res = await fetchOutreachDraft({
        indication: form.indication,
        phase: form.phase || undefined,
        sites: [{ siteId: row.siteId, siteName: row.siteName }],
      });
      if (res.drafts[0]) {
        setDrafts((prev) => ({ ...prev, [row.siteId]: res.drafts[0] }));
        setOpenDraftSiteId(row.siteId);
      } else {
        setDraftError("Could not generate a draft for this site.");
      }
    } catch (err) {
      setDraftError((err as Error).message);
    } finally {
      setDraftLoadingSiteId(null);
    }
  }

  const countryPicker = countryOptions.length > 0 && (
    <div className="predict-head-actions">
      <Select
        className="country-select-wide"
        value={pageCountry}
        onChange={setPageCountry}
        placeholder="Select country to analyze…"
        options={countryOptions.map((c) => ({ value: c, label: c }))}
      />
    </div>
  );

  if (!ranking) {
    if (pageLoading) {
      return (
        <div className="card">
          <div className="predict-head">
            <div className="predict-head-top map-controls map-controls--flush">
              {countryPicker}
              <div
                className="predict-head-actions"
                style={{ marginLeft: "auto" }}
              >
                <Select
                  className="status-filter-select"
                  value={statusFilter}
                  onChange={(v) => setStatusFilter(v as LiveStatusFilter)}
                  data-tooltip="Filter sites by trial status"
                  options={STATUS_OPTIONS}
                />
              </div>
            </div>
          </div>
          <div className="card-scroll-body ranking-scroll-body">
            {/* Matches the view the ranking will open in. */}
            {viewMode === "cards" ? (
              <CardSkeleton
                count={7}
                hero
                rank
                score
                badges={3}
                lines={1}
                bars={3}
                actions={2}
                gridClassName="ranking-card-grid"
                label="Loading site ranking…"
              />
            ) : (
              <TableSkeleton columns={7} rows={8} label="Loading site ranking…" />
            )}
          </div>
          <WizardNextLink />
        </div>
      );
    }
    return (
      <div className="card">
        {countryPicker && (
          <div className="map-controls map-controls--flush">
            {countryPicker}
          </div>
        )}
        <div
          style={{
            display: "flex",
            alignItems: "center",
            justifyContent: "center",
            flex: 1,
            minHeight: 200,
          }}
        >
          <EmptyState
            title={
              countryErrors[pageCountry]
                ? "No live sites found"
                : "No ranking yet"
            }
            detail={
              countryErrors[pageCountry]
                ? countryErrors[pageCountry]
                : countryOptions.length > 0
                  ? "Pick a country above to fetch its live sites and run Risk Register/Ranking."
                  : "Pick a region/country in Step 1, then select a country above to populate this."
            }
          />
        </div>
      </div>
    );
  }

  const noMatchDetail = query
    ? `No sites match "${search.trim()}"${statusFilter !== "ALL" ? " with the selected status" : ""}.`
    : "No sites match the selected status filter.";

  function draftLabelFor(row: RankingRow): string {
    if (draftLoadingSiteId === row.siteId) return "Drafting…";
    if (openDraftSiteId === row.siteId) return "Hide draft";
    if (drafts[row.siteId]) return "View draft";
    return "Draft email";
  }

  return (
    <div className="card">
      <div className="predict-head">
        <div className="predict-head-top map-controls map-controls--flush">
          {countryPicker}
          <div
            className="view-toggle"
            role="group"
            aria-label="Results view"
            style={{ marginLeft: "auto" }}
          >
            <button
              type="button"
              aria-pressed={viewMode === "cards"}
              className={`view-toggle-btn${viewMode === "cards" ? " active" : ""}`}
              onClick={() => setViewMode("cards")}
            >
              Cards
            </button>
            <button
              type="button"
              aria-pressed={viewMode === "table"}
              className={`view-toggle-btn${viewMode === "table" ? " active" : ""}`}
              onClick={() => setViewMode("table")}
            >
              Table
            </button>
          </div>
          <div className="predict-head-actions">
            <Select
              className="status-filter-select"
              value={statusFilter}
              onChange={(v) => setStatusFilter(v as LiveStatusFilter)}
              data-tooltip="Filter sites by trial status"
              options={STATUS_OPTIONS}
            />
            <button
              type="button"
              className={`save-run-btn${customWeights ? " weights-btn--custom" : ""}`}
              aria-expanded={weightsOpen}
              onClick={() => setWeightsOpen((v) => !v)}
            >
              <AppIcon name="scale" /> Adjust weights{customWeights ? " (custom)" : ""}
            </button>
            <div className="ranking-search">
              <input
                type="search"
                className="ranking-search-input"
                placeholder="Search site name, ID or region"
                aria-label="Search sites by name, ID or region"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
              />
            </div>
            {viewMode === "cards" && (
              <Select
                className="ranking-sort-select"
                value={`${sortKey}:${sortDir}`}
                onChange={(v) => {
                  const [k, d] = v.split(":") as [SortKey, SortDir];
                  setSortKey(k);
                  setSortDir(d);
                }}
                data-tooltip="Sort sites"
                options={SORT_OPTIONS.flatMap((o) => [
                  { value: `${o.key}:${o.defaultDir}`, label: `Sort: ${sortLabelFor(o.key, o.defaultDir)}` },
                  {
                    value: `${o.key}:${o.defaultDir === "asc" ? "desc" : "asc"}`,
                    label: `Sort: ${sortLabelFor(o.key, o.defaultDir === "asc" ? "desc" : "asc")}`,
                  },
                ])}
              />
            )}
            <span className="map-table-count" aria-live="polite">
              {filteredRanking.length.toLocaleString()} of{" "}
              {ranking.length.toLocaleString()} site(s)
            </span>
            <ExportResultsButton
              disabled={filteredRanking.length === 0}
              onExport={(format) => {
                const input = {
                  rows: filteredRanking,
                  all: weighted,
                  risk: riskAssessment,
                  ctx: {
                    form,
                    country: pageCountry,
                    statusFilterLabel: statusLabel(statusFilter),
                    shown: filteredRanking.length,
                    total: ranking.length,
                    sortLabel: sortLabelFor(sortKey, sortDir),
                    search: search.trim(),
                    weightsLabel: weightsLabel(weights),
                  },
                };
                if (format === "pdf") exportRankingPdf(input);
                else exportRankingXlsx(input);
              }}
            />
          </div>
        </div>
      </div>
      {weightsOpen && <WeightsPanel onClose={() => setWeightsOpen(false)} />}
      {draftError && <p className="error-text">{draftError}</p>}
      <div className="card-scroll-body ranking-scroll-body">
        {viewMode === "cards" && filteredRanking.length === 0 && (
          <div
            style={{
              display: "flex",
              alignItems: "center",
              justifyContent: "center",
              flex: 1,
              minHeight: 200,
            }}
          >
            <div style={{ textAlign: "center" }}>
              <EmptyState title="No sites match" detail={noMatchDetail} />
              {query && (
                <button type="button" className="save-run-btn" onClick={() => setSearch("")}>
                  Clear search
                </button>
              )}
            </div>
          </div>
        )}
        {viewMode === "cards" && filteredRanking.length > 0 && (
          <div className="ranking-cards">
            {filteredRanking[0] && (
              <RankingSiteCard
                row={filteredRanking[0]}
                rankChange={filteredRanking[0].rankChange}
                weights={weights}
                hero
                statusLabel={statusLabel}
                statusBand={statusBand}
                expanded={expandedChecklistSiteId === filteredRanking[0].siteId}
                onToggleExpand={() =>
                  setExpandedChecklistSiteId((prev) =>
                    prev === filteredRanking[0].siteId ? null : filteredRanking[0].siteId,
                  )
                }
                draftLabel={draftLabelFor(filteredRanking[0])}
                draftLoading={draftLoadingSiteId === filteredRanking[0].siteId}
                onDraftClick={() => draftOutreachFor(filteredRanking[0])}
              />
            )}
            {filteredRanking.length > 1 && (
              <div className="ranking-card-grid">
                {filteredRanking.slice(1).map((r) => (
                  <RankingSiteCard
                    key={r.siteId}
                    row={r}
                    rankChange={r.rankChange}
                    weights={weights}
                    statusLabel={statusLabel}
                    statusBand={statusBand}
                    expanded={expandedChecklistSiteId === r.siteId}
                    onToggleExpand={() =>
                      setExpandedChecklistSiteId((prev) =>
                        prev === r.siteId ? null : r.siteId,
                      )
                    }
                    draftLabel={draftLabelFor(r)}
                    draftLoading={draftLoadingSiteId === r.siteId}
                    onDraftClick={() => draftOutreachFor(r)}
                  />
                ))}
              </div>
            )}
          </div>
        )}

        {viewMode === "table" && (
        <div className="table-scroll">
          <table className="ranking-table">
            <colgroup>
              <col style={{ width: "4%" }} />
              <col style={{ width: "20%" }} />
              <col style={{ width: "8%" }} />
              <col style={{ width: "10%" }} />
              <col style={{ width: "13%" }} />
              <col style={{ width: "15%" }} />
              <col style={{ width: "9%" }} />
              <col style={{ width: "7%" }} />
              <col style={{ width: "8%" }} />
              <col style={{ width: "6%" }} />
            </colgroup>
            <thead>
              <tr>
                <th>Rank</th>
                <SortTh sortKey={sortKey} sortDir={sortDir} onSort={sortBy} k="site" className="ranking-site-col">Site</SortTh>
                <SortTh sortKey={sortKey} sortDir={sortDir} onSort={sortBy} k="region">Region</SortTh>
                <SortTh sortKey={sortKey} sortDir={sortDir} onSort={sortBy} k="score">Score</SortTh>
                <th>Breakdown</th>
                <SortTh sortKey={sortKey} sortDir={sortDir} onSort={sortBy}
                  k="forecast"
                  tooltip="Real-arithmetic projection from this site's enrollment rate — probability shown only when this site has 2+ of its own real completed trials to bootstrap from. Sorts by expected enrollment."
                >
                  Enrollment forecast
                </SortTh>
                <SortTh sortKey={sortKey} sortDir={sortDir} onSort={sortBy} k="fit">Protocol fit</SortTh>
                <SortTh sortKey={sortKey} sortDir={sortDir} onSort={sortBy} k="risk">Risk</SortTh>
                <SortTh sortKey={sortKey} sortDir={sortDir} onSort={sortBy} k="status" tooltip="Live ClinicalTrials.gov status for this site.">
                  Status
                </SortTh>
                <Tooltip
                  as="th"
                  style={{ textAlign: "center" }}
                  text="Draft-only outreach text — no real contact email exists for these sites, and this app never actually sends anything."
                >
                  Outreach
                </Tooltip>
              </tr>
            </thead>
            <tbody>
              {filteredRanking.length === 0 && (
                <tr>
                  <td colSpan={10} className="predict-placeholder">
                    {noMatchDetail}{" "}
                    {query && (
                      <button type="button" className="hub-link" onClick={() => setSearch("")}>
                        Clear search
                      </button>
                    )}
                  </td>
                </tr>
              )}
              {filteredRanking.map((r) => (
                <Fragment key={r.siteId}>
                  <tr>
                    <td>
                      {r.rank}
                      <RankChange change={r.rankChange} />
                    </td>
                    <td className="ranking-site-col">
                      {r.siteName}
                      <div className="site-id">{r.siteId}</div>
                    </td>
                    <td>{r.region}</td>
                    <td>
                      {r.score}/100
                      {/* {customWeights && r.defaultScore !== r.score && (
                        <div className="ef-muted" title="Score with default weights">
                          default {r.defaultScore}
                        </div>
                      )} */}
                      {r.confidence !== "High" && (
                        <div className="score-confidence-block" style={{ marginTop: 3 }}>
                          <div className="score-confidence">
                            {r.confidence.toLowerCase()} confidence
                          </div>
                        </div>
                      )}
                    </td>
                    <td>
                      <ScoreBreakdown
                        weights={weights}
                        components={r.components}
                        liveKpiFields={r.liveKpiFields}
                        liveKpiSourceNctId={r.liveKpiSourceNctId}
                        raceBreakdown={r.raceBreakdown}
                      />
                    </td>
                    <td>
                      {r.enrollmentForecast ? (
                        <div className="enrollment-forecast-cell">
                          <div>
                            Expected {r.enrollmentForecast.expectedEnrollment}{" "}
                            <span className="ef-muted">
                              / {r.enrollmentForecast.targetSampleSize} target
                            </span>
                          </div>
                          <div className="ef-muted">
                            ~{r.enrollmentForecast.estimatedMonthsToTarget} mo
                            to reach target
                          </div>
                          <div
                            className={`ef-rate-flag ef-rate-${r.enrollmentForecast.rateSource}`}
                          >
                            {r.enrollmentForecast.rateSource === "real"
                              ? "Based on this site's real enrollment history"
                              : "AI-estimated rate — no enrollment history on file"}
                          </div>
                          {r.enrollmentForecast.probability !== null ? (
                            <span
                              className={`badge ef-probability ${
                                r.enrollmentForecast.probability >= 70
                                  ? "low"
                                  : r.enrollmentForecast.probability >= 40
                                    ? "medium"
                                    : "high"
                              }`}
                            >
                              {r.enrollmentForecast.probability}% probability
                            </span>
                          ) : (
                            <span className="badge no-data ef-probability">
                              Not enough data
                            </span>
                          )}
                        </div>
                      ) : (
                        <span className="ef-muted">Not available</span>
                      )}
                    </td>
                    <td>
                      <button
                        type="button"
                        className={`protocol-fit-toggle badge ${r.meetsRequirements ? "low" : "medium"}`}
                        aria-expanded={expandedChecklistSiteId === r.siteId}
                        onClick={() =>
                          setExpandedChecklistSiteId((prev) =>
                            prev === r.siteId ? null : r.siteId,
                          )
                        }
                      >
                        {r.requirementChecks.filter((c) => c.pass).length}/
                        {r.requirementChecks.length} met
                        <ChevronDownIcon />
                      </button>
                    </td>
                    <td>
                      <span className={`badge ${r.riskLevel.toLowerCase()}`}>
                        {r.riskLevel}
                      </span>
                    </td>
                    <td>
                      <span className={`badge ${statusBand(r.status)}`}>
                        {statusLabel(r.status)}
                      </span>
                    </td>
                    <td style={{ textAlign: "center" }}>
                      <Tooltip
                        as="button"
                        type="button"
                        className="predict-btn predict-btn-icon"
                        aria-label={`${
                          drafts[r.siteId] ? "View" : "Draft"
                        } outreach email for ${r.siteName ?? r.siteId}`}
                        onClick={() => draftOutreachFor(r)}
                        disabled={draftLoadingSiteId === r.siteId}
                        text={
                          draftLoadingSiteId === r.siteId
                            ? "Drafting…"
                            : openDraftSiteId === r.siteId
                              ? "Hide draft"
                              : drafts[r.siteId]
                                ? "View draft"
                                : "Draft email"
                        }
                      >
                        {draftLoadingSiteId === r.siteId ? (
                          <span className="spinner" />
                        ) : (
                          <MailIcon className="btn-icon" />
                        )}
                      </Tooltip>
                    </td>
                  </tr>
                  {expandedChecklistSiteId === r.siteId && (
                    <tr className="requirement-checklist-row">
                      <td colSpan={10}>
                        <table className="requirement-checklist">
                          <thead>
                            <tr>
                              <th>Criterion</th>
                              <th>Required</th>
                              <th>This site</th>
                            </tr>
                          </thead>
                          <tbody>
                            {r.requirementChecks.map((c) => (
                              <tr key={c.criterion}>
                                <td>
                                  <span
                                    className={`req-criterion ${c.pass ? "req-pass" : "req-fail"}`}
                                  >
                                    {c.pass ? <CheckIcon /> : <XIcon />}
                                    {c.criterion}
                                    {c.actualIsLive && (
                                      <span
                                        className="live-data-dot"
                                        title="This site's own value is real, disclosed data (not an LLM estimate)"
                                      />
                                    )}
                                  </span>
                                </td>
                                <td>{c.required}</td>
                                <td>{c.actual}</td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </td>
                    </tr>
                  )}
                </Fragment>
              ))}
            </tbody>
          </table>
        </div>
        )}
      </div>
      <WizardNextLink />

      {openDraftSiteId && drafts[openDraftSiteId] && (
        <OutreachDraftModal
          draft={drafts[openDraftSiteId]}
          onClose={() => setOpenDraftSiteId(null)}
        />
      )}
    </div>
  );
}
