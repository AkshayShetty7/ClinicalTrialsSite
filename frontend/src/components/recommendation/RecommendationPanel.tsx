import { useEffect, useMemo, useRef, useState } from "react";
import { usePipelineSelect, pipelineDerived } from "../../hooks/usePipeline";
import WhyThisRating from "../risk/WhyThisRating";
import WizardNextLink from "../ui/WizardNextLink";
import BlockSkeleton from "../ui/BlockSkeleton";
import CardSkeleton from "../ui/CardSkeleton";
import EmptyState from "../ui/EmptyState";
import ErrorBanner from "../ui/ErrorBanner";
import SaveRunDialog from "../runs/SaveRunDialog";
import Select from "../ui/Select";
import Tooltip from "../ui/Tooltip";
import { SaveIcon, MailIcon, DownloadIcon, AppIcon } from "../ui/Icons";
import { fetchOutreachDraft } from "../../services/siteCombination.service";
import { fetchRecommendationForStatus } from "../../services/pipeline.service";
import OutreachDraftModal from "../ui/OutreachDraftModal";
import type { FinalResult, OutreachDraft } from "../../types";
import { allConfiguredCountries } from "../../utils/region";
import { deriveWhyNumberOne } from "../../utils/whyNumberOne";
import {
  downloadFinalRecommendationReportPdf,
  downloadFinalRecommendationReportCsv,
} from "../../utils/downloadReport";
import DownloadFormatMenu, { type DownloadFormat } from "../ui/DownloadFormatMenu";
import { useScoreWeights } from "../../store/scoreWeightsStore";
import { isDefaultWeights, topWithWeights } from "../../utils/scoring";
import WhyNumberOne from "./WhyNumberOne";
import ScoreBreakdownDetailed from "./ScoreBreakdownDetailed";
import RunnerUpCard from "./RunnerUpCard";
import { comparableFromFinal, deriveRunnerUps, isCloseCall, CLOSE_CALL_POINTS } from "../../utils/siteDifferences";
import { useRoute } from "../../context/RouteContext";
import CountUp from "../ui/CountUp";
 
type LiveStatusFilter =
  | "RECRUITING"
  | "NOT_YET_RECRUITING"
  | "ACTIVE_NOT_RECRUITING"
  | "ENROLLING_BY_INVITATION"
  | "COMPLETED"
  | "TERMINATED"
  | "WITHDRAWN"
  | "SUSPENDED";
 
const STATUS_OPTIONS: { value: LiveStatusFilter; label: string }[] = [
  { value: "RECRUITING", label: "Recruiting" },
  { value: "NOT_YET_RECRUITING", label: "Not Yet Recruiting" },
  { value: "ACTIVE_NOT_RECRUITING", label: "Active, Not Recruiting" },
  { value: "ENROLLING_BY_INVITATION", label: "Enrolling by Invitation" },
  { value: "COMPLETED", label: "Completed" },
  { value: "TERMINATED", label: "Terminated" },
  { value: "WITHDRAWN", label: "Withdrawn" },
  { value: "SUSPENDED", label: "Suspended" },
];
 
function normalizeStatus(raw: string | null | undefined): LiveStatusFilter | null {
  if (!raw) return null;
  const upper = raw.toUpperCase();
  return STATUS_OPTIONS.some((o) => o.value === upper)
    ? (upper as LiveStatusFilter)
    : null;
}
 
function statusLabel(status: string): string {
  return STATUS_OPTIONS.find((o) => o.value === status)?.label ?? status;
}
 
export default function RecommendationPanel() {
  const {
    llmInfo,
    canSave,
    saveLabel,
    setSaveLabel,
    saving,
    saveMessage,
    handleSave,
    form,
    running,
    analyzing,
    selectedCountries,
    regionOptions,
    prefetchingCountries,
    analysisCountry: pageCountry,
    setAnalysisCountry: setPageCountry,
    finalResult: baseFinalResult,
    ranking,
  } = usePipelineSelect((s) => ({ llmInfo: s.llmInfo, canSave: pipelineDerived.canSave(s), saveLabel: s.saveLabel, setSaveLabel: s.setSaveLabel, saving: s.saving, saveMessage: s.saveMessage, handleSave: s.handleSave, form: s.form, running: s.running, analyzing: s.analyzing, selectedCountries: s.selectedCountries, regionOptions: pipelineDerived.regionOptions(s), prefetchingCountries: s.prefetchingCountries, analysisCountry: s.analysisCountry, setAnalysisCountry: s.setAnalysisCountry, finalResult: s.finalResult, ranking: s.ranking }));
  const weights = useScoreWeights((st) => st.weights);
  // O-13: #1 under the user's custom weights, worked out once per change (one pass, no sort).
  const customTop = useMemo(
    () => (ranking && !isDefaultWeights(weights) ? topWithWeights(ranking, weights) : null),
    [ranking, weights],
  );
  const [saveDialogOpen, setSaveDialogOpen] = useState(false);
  const countryOptions =
    selectedCountries.length > 0
      ? selectedCountries
      : allConfiguredCountries(regionOptions);
 
  const pageLoading =
    !!pageCountry &&
    !baseFinalResult &&
    (running || analyzing || prefetchingCountries.has(pageCountry));
 
  const [statusFilter, setStatusFilter] = useState<LiveStatusFilter | "">("");
  const [recoByStatus, setRecoByStatus] = useState<Record<string, FinalResult>>({});
  const [statusLoading, setStatusLoading] = useState(false);
  const [statusError, setStatusError] = useState<string | null>(null);
  // UI-037: bumped by "Retry" so the status-load effect below runs again.
  const [statusRetry, setStatusRetry] = useState(0);
 
  useEffect(() => {
    setStatusFilter("");
    setStatusError(null);
  }, [pageCountry]);
 
  useEffect(() => {
    if (!pageCountry || !baseFinalResult) return;
    const s = normalizeStatus(baseFinalResult.status);
    if (!s) return;
    const key = `${baseFinalResult.analysisId ?? pageCountry}::${s}`;
    setRecoByStatus((prev) => (prev[key] ? prev : { ...prev, [key]: baseFinalResult }));
  }, [pageCountry, baseFinalResult]);
 
  useEffect(() => {
    if (statusFilter) return;
    if (!baseFinalResult) return;
    setStatusFilter(normalizeStatus(baseFinalResult.status) ?? "RECRUITING");
  }, [statusFilter, baseFinalResult]);
 
  useEffect(() => {
    if (!pageCountry || !statusFilter) return;
    const analysisId = baseFinalResult?.analysisId;
    const key = `${analysisId ?? pageCountry}::${statusFilter}`;
    if (recoByStatus[key]) return;
    if (!analysisId) {
      setStatusError(
        "Switching status isn't available for this result — try re-selecting the country.",
      );
      return;
    }
    let cancelled = false;
    setStatusLoading(true);
    setStatusError(null);
    fetchRecommendationForStatus(analysisId, statusFilter)
      .then((res) => {
        if (cancelled) return;
        setRecoByStatus((prev) => ({ ...prev, [key]: res }));
      })
      .catch((err) => {
        if (cancelled) return;
        setStatusError((err as Error).message);
      })
      .finally(() => {
        if (!cancelled) setStatusLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [pageCountry, statusFilter, baseFinalResult?.analysisId, recoByStatus, statusRetry]);
 
  const finalResult =
    pageCountry && statusFilter
      ? recoByStatus[`${baseFinalResult?.analysisId ?? pageCountry}::${statusFilter}`] ?? null
      : null;
 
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
 
  const statusPicker = pageCountry && (
    <div className="predict-head-actions">
      <Select
        className="status-filter-select"
        value={statusFilter}
        onChange={(v) => setStatusFilter(v as LiveStatusFilter)}
        placeholder="Best of…"
        disabled={statusLoading}
        options={STATUS_OPTIONS.map((opt) => ({
          value: opt.value,
          label: opt.label,
        }))}
      />
    </div>
  );
 
  const [draftOpen, setDraftOpen] = useState(false);
  const [draftLoading, setDraftLoading] = useState(false);
  const [draft, setDraft] = useState<OutreachDraft | null>(null);
  const [draftError, setDraftError] = useState<string | null>(null);
  const [downloadMenuOpen, setDownloadMenuOpen] = useState(false);
  const downloadBtnRef = useRef<HTMLButtonElement>(null);
 
  // UI-053: next-best sites (same status as the recommendation, ranking order).
  const { setRoute } = useRoute();
  const runnerUps = useMemo(
    () => (finalResult ? deriveRunnerUps(ranking, finalResult, statusFilter || finalResult.status || null) : []),
    [ranking, finalResult, statusFilter],
  );
  const [runnerDrafts, setRunnerDrafts] = useState<Record<string, OutreachDraft>>({});
  const [runnerDraftLoading, setRunnerDraftLoading] = useState<string | null>(null);
  const [runnerDraftOpen, setRunnerDraftOpen] = useState<string | null>(null);
  const [runnerDraftError, setRunnerDraftError] = useState<string | null>(null);
  const [lastRunnerDraft, setLastRunnerDraft] = useState<{ siteId: string; siteName: string } | null>(null);
 
  async function draftForRunner(siteId: string, siteName: string) {
    if (runnerDrafts[siteId]) {
      setRunnerDraftOpen(siteId);
      return;
    }
    setRunnerDraftLoading(siteId);
    setRunnerDraftError(null);
    setLastRunnerDraft({ siteId, siteName });
    try {
      const res = await fetchOutreachDraft({
        indication: form.indication,
        phase: form.phase || undefined,
        sites: [{ siteId, siteName }],
      });
      if (res.drafts[0]) {
        setRunnerDrafts((d) => ({ ...d, [siteId]: res.drafts[0] }));
        setRunnerDraftOpen(siteId);
      } else {
        setRunnerDraftError("Could not generate a draft for this site.");
      }
    } catch (err) {
      setRunnerDraftError((err as Error).message);
    } finally {
      setRunnerDraftLoading(null);
    }
  }
 
  if (!finalResult) {
    if (pageLoading || statusLoading) {
      return (
        <div className="card">
          <div className="pipeline-card-head map-controls map-controls--flush">
            {countryPicker}
            {statusPicker}
          </div>
          <div style={{ height: "16px" }} />
          {/* Shaped like the loaded recommendation: facts row, score breakdown, the two "why" texts, next-best cards. */}
          <div
            className="card-scroll-body skeleton-stack"
            role="status"
            aria-busy="true"
            aria-label={
              statusLoading && statusFilter
                ? `Loading best ${statusLabel(statusFilter)} site…`
                : "Loading final recommendation…"
            }
          >
            <BlockSkeleton variant="kpis" count={5} />
            <div className="skeleton-section">
              <BlockSkeleton variant="bars" count={5} heading />
            </div>
            <BlockSkeleton variant="text" heading lines={3} />
            <BlockSkeleton variant="text" heading lines={4} />
            <CardSkeleton count={3} rank score badges={2} lines={2} actions={2} gridClassName="runner-grid" />
          </div>
        </div>
      );
    }
    return (
      <div className="card">
        <div className="pipeline-card-head map-controls map-controls--flush">
          {countryPicker}
          {statusPicker}
        </div>
        {statusError && (
          <ErrorBanner
            message={statusError}
            // "Switching status isn't available" can't be fixed by retrying.
            onRetry={baseFinalResult?.analysisId ? () => setStatusRetry((n) => n + 1) : undefined}
            onDismiss={() => setStatusError(null)}
          />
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
            title="No recommendation yet"
            detail={
              countryOptions.length > 0
                ? "Pick a country above to see the recommended site."
                : "Pick a region/country in Step 1 to populate this."
            }
          />
        </div>
      </div>
    );
  }
  const site = finalResult;
  const why = deriveWhyNumberOne(site);
 
  function handleSelectDownloadFormat(format: DownloadFormat) {
    setDownloadMenuOpen(false);
    if (format === "pdf") {
      downloadFinalRecommendationReportPdf(site, form, why, runnerUps);
    } else {
      downloadFinalRecommendationReportCsv(site, form, why, runnerUps);
    }
  }
 
  async function draftOutreach() {
    if (draftOpen) {
      setDraftOpen(false);
      return;
    }
    if (draft) {
      setDraftOpen(true);
      return;
    }
    setDraftLoading(true);
    setDraftError(null);
    try {
      const res = await fetchOutreachDraft({
        indication: form.indication,
        phase: form.phase || undefined,
        sites: [
          {
            siteId: site.siteId,
            siteName: site.recommendedSite,
            country: site.country,
          },
        ],
      });
      if (res.drafts[0]) {
        setDraft(res.drafts[0]);
        setDraftOpen(true);
      } else {
        setDraftError("Could not generate a draft for this site.");
      }
    } catch (err) {
      setDraftError((err as Error).message);
    } finally {
      setDraftLoading(false);
    }
  }
 
  return (
    <div className="card">
      <div className="pipeline-card-head map-controls map-controls--flush">
        {countryPicker}
        {statusPicker}
        <div style={{ display: "flex", gap: 8, marginLeft: "auto" }}>
          <button
            type="button"
            ref={downloadBtnRef}
            className="save-run-btn"
            aria-haspopup="menu"
            aria-expanded={downloadMenuOpen}
            onClick={() => setDownloadMenuOpen((v) => !v)}
          >
            <DownloadIcon className="btn-icon" />
            Download Report
          </button>
          <DownloadFormatMenu
            anchorRef={downloadBtnRef}
            open={downloadMenuOpen}
            onClose={() => setDownloadMenuOpen(false)}
            onSelect={handleSelectDownloadFormat}
          />
          <button
            type="button"
            className="save-run-btn"
            onClick={draftOutreach}
            disabled={draftLoading}
          >
            {draftLoading ? (
              <span className="spinner" />
            ) : (
              <MailIcon className="btn-icon" />
            )}
            {draftLoading
              ? "Drafting…"
              : draftOpen
                ? "Hide draft"
                : draft
                  ? "View draft"
                  : "Draft email"}
          </button>
          {canSave && (
            <button
              type="button"
              className="save-run-btn"
              onClick={() => setSaveDialogOpen(true)}
            >
              <SaveIcon className="btn-icon" />
              Save
            </button>
          )}
        </div>
      </div>
      {draftError && (
        <ErrorBanner
          message={draftError}
          onRetry={draftLoading ? undefined : draftOutreach}
          onDismiss={() => setDraftError(null)}
        />
      )}
      {(() => {
        // UI-050: tell the user when their custom weights would pick a different #1.
        if (isDefaultWeights(weights) || !ranking?.some((r) => r.siteId === finalResult.siteId)) return null;
        const top = customTop;
        if (!top || top.siteId === finalResult.siteId) return null;
        return (
          <div className="shell-notice" role="status" style={{ marginTop: 10 }}>
            <p className="notice-text">
              This recommendation uses the default score weights. With your custom weights (set on the Ranking step),{" "}
              <strong>{top.siteName}</strong> would rank first.
            </p>
          </div>
        );
      })()}
      <div style={{ height: "16px" }} />
      <div className="card-scroll-body">
        {isCloseCall(finalResult, runnerUps[0]) && (
          <div className="shell-notice runner-close-call" role="status">
            <p className="notice-text">
              <strong>Close call:</strong> #1 and #2 ({runnerUps[0].row.siteName}) are within {CLOSE_CALL_POINTS} points
              and meet the same protocol requirements. Review both before deciding. See Next best options below.
            </p>
          </div>
        )}
 
        <div className="reco-top-pick">
          <div className="reco-top-head">
            <span className="top-pick-badge"><AppIcon name="award" />Top pick</span>
            <h3 className="reco-top-name">{finalResult.recommendedSite}</h3>
            <div className="reco-top-sub">{finalResult.region}, {finalResult.country}</div>
          </div>
        <div className="final-grid final-grid--reco">
          <div className="item">
            <div className="k">Region</div>
            <div className="v">
              {finalResult.region}, {finalResult.country}
            </div>
          </div>
          <div className="item">
            <div className="k">Estimated Patient Population</div>
            <div className="v">
              {finalResult.estimatedPatients != null && <CountUp value={finalResult.estimatedPatients} />}
            </div>
          </div>
          <div className="item">
            <div className="k">Recommended Site</div>
            <div className="v">{finalResult.recommendedSite}</div>
          </div>
          <div className="item">
            <div className="k">Site Score</div>
            <Tooltip as="div" className="v" text={finalResult.scoreExplanation}>
              <CountUp value={finalResult.score} />/100
              {finalResult.confidence !== "High" && (
                <span className="score-confidence">
                  {" "}
                  ({finalResult.confidence.toLowerCase()} confidence)
                </span>
              )}
            </Tooltip>
          </div>
          <div className="item">
            <div className="k">Risk Level</div>
            <div className="v">{finalResult.riskLevel} Risk</div>
          </div>
        </div>
 
        </div>

        <div className="final-why final-why--boxed">
          <div className="final-why-title">Score Breakdown</div>
          <ScoreBreakdownDetailed
            score={site.score}
            components={site.components}
            liveKpiFields={site.liveKpiFields}
          />
        </div>
 
        {finalResult.riskExplanation && (
          <div className="final-why">
            <div className="final-why-title">
              Why this site is rated {finalResult.riskLevel}
            </div>
            <WhyThisRating explanation={finalResult.riskExplanation} />
          </div>
        )}
 
        <div className="final-why">
          <div className="final-why-title">Why this is the #1 site</div>
          <WhyNumberOne data={why} llmInfo={llmInfo} />
        </div>
 
        <section className="final-why runner-section" aria-labelledby="runner-title">
          <div className="final-why-title" id="runner-title">Next best options</div>
          <p className="ef-muted runner-intro">
            The next sites with the same trial status ({statusFilter ? statusLabel(statusFilter) : "all statuses"}), in
            ranking order: sites meeting all requirements first, then by score.
            {!isDefaultWeights(weights) && " Uses the default score weights, like the recommendation above."}
          </p>
          {runnerDraftError && (
            <ErrorBanner
              message={runnerDraftError}
              onRetry={
                lastRunnerDraft && !runnerDraftLoading
                  ? () => void draftForRunner(lastRunnerDraft.siteId, lastRunnerDraft.siteName)
                  : undefined
              }
              onDismiss={() => setRunnerDraftError(null)}
            />
          )}
          {runnerUps.length === 0 ? (
            <p className="ef-muted">
              {ranking?.some((r) => r.siteId === finalResult.siteId)
                ? "No other sites with this status."
                : "Alternatives aren't available for this result. Re-select the country to load its ranking."}
            </p>
          ) : (
            <div className="runner-grid">
              {runnerUps.map((ru, i) => (
                <RunnerUpCard
                  key={ru.row.siteId}
                  runner={ru}
                  position={i + 2}
                  top={comparableFromFinal(finalResult, ranking)}
                  topName={finalResult.recommendedSite}
                  onDraft={() => draftForRunner(ru.row.siteId, ru.row.siteName)}
                  draftLabel={
                    runnerDraftLoading === ru.row.siteId ? "Drafting…" : runnerDrafts[ru.row.siteId] ? "View draft" : "Draft email"
                  }
                  draftLoading={runnerDraftLoading === ru.row.siteId}
                  onViewRanking={() => setRoute("ranking")}
                />
              ))}
            </div>
          )}
        </section>
      </div>
 
      <WizardNextLink />
 
      {draftOpen && draft && (
        <OutreachDraftModal draft={draft} onClose={() => setDraftOpen(false)} />
      )}
      {runnerDraftOpen && runnerDrafts[runnerDraftOpen] && (
        <OutreachDraftModal draft={runnerDrafts[runnerDraftOpen]} onClose={() => setRunnerDraftOpen(null)} />
      )}
 
      {saveDialogOpen && (
        <SaveRunDialog
          label={saveLabel}
          onLabelChange={setSaveLabel}
          saving={saving}
          message={saveMessage}
          onSave={handleSave}
          onClose={() => setSaveDialogOpen(false)}
        />
      )}
    </div>
  );
}