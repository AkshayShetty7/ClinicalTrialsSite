import { useMemo, useState } from "react";
import { usePipelineSelect, pipelineDerived } from "../../hooks/usePipeline";
import RiskAssessmentAccordion from "./RiskAssessmentAccordion";
import WizardNextLink from "../ui/WizardNextLink";
import BlockSkeleton from "../ui/BlockSkeleton";
import Select from "../ui/Select";
import EmptyState from "../ui/EmptyState";
import { allConfiguredCountries } from "../../utils/region";
import ExportResultsButton from "../ui/ExportResultsButton";
import { exportRiskPdf, exportRiskXlsx } from "../../utils/exportResults";
import {
  STATUS_OPTIONS,
  statusLabel,
  type LiveStatusFilter,
} from "../../utils/trialStatus";

export default function RiskAssessmentPanel() {
  const {
    form,
    running,
    analyzing,
    selectedCountries,
    regionOptions,
    prefetchingCountries,
    countryErrors,
    analysisCountry: pageCountry,
    setAnalysisCountry: setPageCountry,
    riskAssessment,
    finalResult,
    nctScope,
  } = usePipelineSelect((s) => ({ form: s.form, running: s.running, analyzing: s.analyzing, selectedCountries: s.selectedCountries, regionOptions: pipelineDerived.regionOptions(s), prefetchingCountries: s.prefetchingCountries, countryErrors: s.countryErrors, analysisCountry: s.analysisCountry, setAnalysisCountry: s.setAnalysisCountry, riskAssessment: s.riskAssessment, finalResult: s.finalResult, nctScope: s.nctScope }));

  const countryOptions =
    selectedCountries.length > 0
      ? selectedCountries
      : allConfiguredCountries(regionOptions);

  const [statusFilter, setStatusFilter] = useState<LiveStatusFilter>(() =>
    nctScope ? "ALL" : "RECRUITING",
  );

  const recommendedSiteId = finalResult?.siteId;
  const pageLoading =
    !!pageCountry &&
    !riskAssessment &&
    (running || analyzing || prefetchingCountries.has(pageCountry));

  const filteredRows = useMemo(() => {
    if (!riskAssessment) return [];
    if (statusFilter === "ALL") return riskAssessment;
    return riskAssessment.filter(
      (r) => (r.status ?? "").trim().toUpperCase() === statusFilter,
    );
  }, [riskAssessment, statusFilter]);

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

  if (!riskAssessment) {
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
          <div className="card-scroll-body">
            {/* Accordion-shaped: one row per site with a risk badge, name and score. */}
            <BlockSkeleton variant="list" count={8} label="Loading risk register…" />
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
                : "No risk data yet"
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

  return (
    <div className="card">
      <div className="predict-head">
        <div className="predict-head-top map-controls map-controls--flush">
          {countryPicker}
          <div className="predict-head-actions" style={{ marginLeft: "auto" }}>
            <Select
              className="status-filter-select"
              value={statusFilter}
              onChange={(v) => setStatusFilter(v as LiveStatusFilter)}
              data-tooltip="Filter sites by trial status"
              options={STATUS_OPTIONS}
            />
            <span className="map-table-count">
              {filteredRows.length.toLocaleString()} of{" "}
              {riskAssessment.length.toLocaleString()} site(s)
            </span>
            <ExportResultsButton
              disabled={filteredRows.length === 0}
              onExport={(format) => {
                const input = {
                  rows: filteredRows,
                  recommendedSiteId,
                  ctx: {
                    form,
                    country: pageCountry,
                    statusFilterLabel: statusLabel(statusFilter),
                    shown: filteredRows.length,
                    total: riskAssessment.length,
                  },
                };
                if (format === "pdf") exportRiskPdf(input);
                else exportRiskXlsx(input);
              }}
            />
          </div>
        </div>
      </div>
      <div className="card-scroll-body">
        <RiskAssessmentAccordion
          rows={filteredRows}
          recommendedSiteId={recommendedSiteId}
        />
      </div>
      <WizardNextLink />
    </div>
  );
}