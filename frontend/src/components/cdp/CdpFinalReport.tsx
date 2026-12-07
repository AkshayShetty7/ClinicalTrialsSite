import { useMemo, useRef, useState, type ReactNode } from "react";
import { usePipelineSelect } from "../../hooks/usePipeline";
import { useCdpPlan } from "../../hooks/useCdpPlan";
import { useWorkflowStore } from "../../store/workflowStore";
import { fetchExecutiveSummary } from "../../services/cdp.service";
import { buildWorkflowContext } from "../../utils/copilotContext";
import { deriveKeyRisks, deriveRecommendations, type KeyRiskCategory } from "../../utils/cdpRisks";
import { exportCdpPdf, exportCdpPptx, preloadPptxGen, type CdpPlanReport } from "../../utils/cdpExports";
import { exportCdpDocx } from "../../utils/cdpDocx";
import { toast } from "../../utils/toast";
import CdpReportToc, { goToSection } from "./CdpReportToc";
import { buildShareLink } from "../../utils/shareLink";
import { copyText } from "../../utils/clipboard";
import CommentThreads from "./CommentThreads";
import { useReportComments, type ReportCommentsApi } from "../../hooks/useReportComments";
import { REPORT_SECTIONS } from "./reportSections";
import { formatDate } from "../../utils/cdpPlanning";
import { COUNTRY_METRICS, STRATEGIC_OBJECTIVES } from "../../constants/cdp";
import { ChevronDownIcon, DownloadIcon, AppIcon } from "../ui/Icons";
import DownloadFormatMenu, { type DownloadFormat, type DownloadFormatOption } from "../ui/DownloadFormatMenu";
import EditableText, { useHasEdits } from "./EditableText";
import { EDIT_GROUPS, editKey } from "../../utils/cdpEdits";
import { AiProgress, AiSourceChip, CdpEmpty, EvidenceStatusBadge, KpiStat, ScoreBar, SeverityBadge } from "./CdpUi";
import { useAbortable, isAbortError } from "../../hooks/useAbortable";
import ErrorBanner from "../ui/ErrorBanner";
import { useConfirm } from "../../hooks/useConfirm";
import BlockSkeleton from "../ui/BlockSkeleton";

const RISK_COLUMNS: { key: KeyRiskCategory; icon: ReactNode }[] = [
  { key: "Recruitment", icon: <AppIcon name="users" /> },
  { key: "Evidence", icon: <AppIcon name="book" /> },
  { key: "Operational", icon: <AppIcon name="settings" /> },
];

/** Report data shared by the Final CDP Report body and its header export buttons. */
export function useCdpPlanReport() {
  const { cdpData: cdp, gaps, strategy, planCountries, plan, milestones } = useCdpPlan();
  const summary = useWorkflowStore((s) => s.executiveSummary);
  const risks = useMemo(() => deriveKeyRisks(cdp, gaps, planCountries, plan, milestones), [cdp, gaps, planCountries, plan, milestones]);
  const recommendations = useMemo(() => deriveRecommendations(summary, risks, planCountries), [summary, risks, planCountries]);
  const report: CdpPlanReport = { cdp, gaps, countries: planCountries, plan, milestones, risks, recommendations, summary };
  return { report, ready: !!gaps || !!strategy };
}

/** Checks whether the plan or upstream analyses changed after the report was generated. */
export function useCdpReportStaleness() {
  const { cdpData: cdp, gaps, strategy } = useCdpPlan();
  const summary = useWorkflowStore((s) => s.executiveSummary);
  const summaryGeneratedAt =
    summary && "generatedAt" in summary && typeof summary.generatedAt === "string"
      ? summary.generatedAt
      : null;

  return useMemo(() => {
    const baseline = summaryGeneratedAt ?? strategy?.generatedAt ?? gaps?.generatedAt ?? null;
    if (!baseline) return { isStale: false, reasons: [] as string[] };
    const reasons: string[] = [];
    if (cdp.updatedAt && cdp.updatedAt > baseline) {
      reasons.push("Clinical Development Plan");
    }
    if (gaps?.generatedAt && strategy?.generatedAt && gaps.generatedAt > strategy.generatedAt) {
      reasons.push("Evidence Gap Assessment");
    } else if (summaryGeneratedAt && gaps?.generatedAt && gaps.generatedAt > summaryGeneratedAt) {
      reasons.push("Evidence Gap Assessment");
    }
    if (summaryGeneratedAt && strategy?.generatedAt && strategy.generatedAt > summaryGeneratedAt) {
      reasons.push("Country Strategy");
    }
    return { isStale: reasons.length > 0, reasons };
  }, [cdp.updatedAt, gaps?.generatedAt, strategy?.generatedAt, summaryGeneratedAt]);
}

const EXPORT_OPTIONS: DownloadFormatOption[] = [
  { format: "pdf", title: "Export as PDF", sub: "Opens print dialog: choose Save as PDF" },
  { format: "docx", title: "Export as Word", sub: "Editable document (.docx)" },
  { format: "pptx", title: "Export as PPT", sub: "PowerPoint slide deck" },
];

/**
 * Report header Export menu. Saving lives in the workspace header on every
 * step (CdpSaveControls), so it isn't repeated here.
 */
export function CdpReportHeaderActions() {
  const { report, ready } = useCdpPlanReport();
  const { isStale, reasons } = useCdpReportStaleness();
  const savedRef = useWorkflowStore((s) => s.savedReport);
  const saveStatus = useWorkflowStore((s) => s.saveStatus);
  const confirm = useConfirm();

  /** UI-057: copies a sign-in-protected, read-only link to the latest saved version. */
  async function share() {
    if (!savedRef || savedRef.isDraft || savedRef.version < 1) {
      toast.info("Save the plan first (Save at the top of the page). A link always points to a saved version.");
      return;
    }
    const ok = await copyText(buildShareLink(savedRef.id, savedRef.version));
    if (!ok) {
      toast.error("Couldn't copy the link. Your browser blocked the clipboard.");
      return;
    }
    toast.success(
      saveStatus === "pending" || saveStatus === "error"
        ? `Link to version ${savedRef.version} copied. Your newer unsaved changes aren't included. Save to share them.`
        : `Link to version ${savedRef.version} copied. Colleagues need to sign in to open it.`,
    );
  }
  const [menuOpen, setMenuOpen] = useState(false);
  const [exporting, setExporting] = useState(false);
  const exportBtnRef = useRef<HTMLButtonElement>(null);

  async function handleExport(format: DownloadFormat) {
    setMenuOpen(false);
    if (isStale) {
      const changedList = reasons.join(", ");
      const proceed = await confirm({
        title: "Report may be out of date",
        message: `The ${changedList} changed after this report was generated. Export anyway, or cancel and regenerate first.`,
        confirmLabel: "Export anyway",
      });
      if (!proceed) return;
    }
    const retry = { label: "Retry", onClick: () => void handleExport(format) };
    if (format === "pdf") {
      try {
        exportCdpPdf(report);
        toast.success("Report opened. Use Save as PDF in the print dialog.");
      } catch (err) {
        toast.error(`PDF export failed: ${(err as Error).message}`, { action: retry });
      }
      return;
    }
    if (format === "docx") {
      try {
        exportCdpDocx(report);
        toast.success("Word document downloaded.");
      } catch (err) {
        toast.error(`Word export failed: ${(err as Error).message}`, { action: retry });
      }
      return;
    }
    setExporting(true);
    try {
      await exportCdpPptx(report);
      toast.success("PowerPoint downloaded.");
    } catch (err) {
      toast.error(`PowerPoint export failed: ${(err as Error).message}`, { action: retry });
    } finally {
      setExporting(false);
    }
  }

  return (
    <div className="cdp-header-actions">
      <button type="button" className="save-run-btn" onClick={share} disabled={!ready}>
        <AppIcon name="link" /> Share
      </button>
      <button
        type="button"
        ref={exportBtnRef}
        className="save-run-btn"
        aria-haspopup="menu"
        aria-expanded={menuOpen}
        onPointerEnter={preloadPptxGen}
        onFocus={preloadPptxGen}
        onClick={() => setMenuOpen((v) => !v)}
        disabled={!ready || exporting}
      >
        {exporting ? <span className="spinner" /> : <DownloadIcon className="btn-icon" />}
        {exporting ? "Exporting…" : "Export"}
        <ChevronDownIcon className="btn-icon cdp-export-chevron" />
      </button>
      <DownloadFormatMenu
        anchorRef={exportBtnRef}
        open={menuOpen}
        onClose={() => setMenuOpen(false)}
        onSelect={handleExport}
        onOpen={preloadPptxGen}
        options={EXPORT_OPTIONS}
        ariaLabel="Choose an export format"
      />
    </div>
  );
}

/** One numbered, full-width report section, with its review comments (UI-057). */
function ReportSection({
  n,
  title,
  icon,
  subtitle,
  actions,
  comments,
  children,
}: {
  n: number;
  title: string;
  icon: ReactNode;
  subtitle?: string;
  actions?: ReactNode;
  comments: ReportCommentsApi;
  children: ReactNode;
}) {
  const [showComments, setShowComments] = useState(false);
  const key = REPORT_SECTIONS.find((s) => s.n === n)?.key ?? String(n);
  const count = comments.enabled ? comments.openCount(key) : 0;
  return (
    <section className="cdp-report-block" id={`cdp-report-${n}`} aria-labelledby={`cdp-report-${n}-title`}>
      <header className="cdp-report-block-head">
        <span className="cdp-report-block-num">{n}</span>
        <span className="cdp-report-block-icon" aria-hidden="true">{icon}</span>
        <div className="cdp-report-block-titles">
          <h3 id={`cdp-report-${n}-title`} tabIndex={-1}>{title}</h3>
          {subtitle && <p className="cdp-muted">{subtitle}</p>}
        </div>
        <div className="cdp-report-block-actions">
          {actions}
          <button
            type="button"
            className={`cdp-link-btn cdp-comment-btn${count ? " cdp-comment-btn--has" : ""}`}
            aria-expanded={comments.enabled ? showComments : undefined}
            onClick={() => {
              if (!comments.enabled) {
                toast.info("Save the plan first (Save at the top of the page). Comments are attached to a saved version.");
                return;
              }
              setShowComments((v) => !v);
            }}
            title={comments.enabled ? undefined : "Save the plan to add comments"}
          >
            <AppIcon name="message" /> {count ? `${count} comment${count === 1 ? "" : "s"}` : "Comment"}
          </button>
        </div>
      </header>
      {showComments && comments.enabled && <CommentThreads section={key} api={comments} />}
      <div className="cdp-report-block-body">{children}</div>
      <div className="cdp-report-block-foot">
        <button type="button" className="hub-link hub-link--muted" onClick={() => goToSection(1)}>
          <AppIcon name="arrowUp" /> Back to contents
        </button>
      </div>
    </section>
  );
}

/**
 * Final CDP Report — executive summary of the planning exercise, shown before
 * the user continues into the shared site-selection engine.
 */
export default function CdpFinalReport({ onContinue }: { onContinue: () => void }) {
  const {
    form,
  } = usePipelineSelect((s) => ({
    form: s.form,
  }));
  const { cdpData: cdp, gaps, strategy, planCountries, plan, milestones } = useCdpPlan();
  const selected = useWorkflowStore((s) => s.selectedStrategyCountries);
  const summary = useWorkflowStore((s) => s.executiveSummary);
  const setSummary = useWorkflowStore((s) => s.setExecutiveSummary);
  const [summaryLoading, setSummaryLoading] = useState(false);
  const { begin: beginSummary, cancel: cancelSummary } = useAbortable();
  const [error, setError] = useState<string | null>(null);
  const { report } = useCdpPlanReport();
  const { isStale, reasons } = useCdpReportStaleness();
  const { risks, recommendations } = report;
  const summaryEdited = useHasEdits(EDIT_GROUPS.summary);
  const confirm = useConfirm();
  const savedRef = useWorkflowStore((s) => s.savedReport);
  const comments = useReportComments(
    savedRef && !savedRef.isDraft ? savedRef.id : null,
    savedRef && !savedRef.isDraft ? savedRef.version : null,
  );

  if (!gaps && !strategy) {
    return (
      <div className="cdp-screen">
        <CdpEmpty
          title="No plan generated yet"
          detail="Go back to Clinical Development Plan and click Generate Clinical Development Plan."
        />
      </div>
    );
  }

  const objectives = cdp.objectives.map((o) => STRATEGIC_OBJECTIVES.find((x) => x.value === o)?.label ?? o);
  const highRisks = risks.filter((r) => r.severity === "High").length;
  const readout = milestones.find((m) => m.id === "readout");

  async function regenerateSummary() {
    if (
      summaryEdited &&
      !(await confirm({
        title: "Replace your edits?",
        message: "You edited the executive summary. Regenerating replaces your edits with new AI text.",
        confirmLabel: "Regenerate",
        danger: true,
      }))
    ) {
      return;
    }
    const signal = beginSummary();
    setSummaryLoading(true);
    setError(null);
    try {
      const context = buildWorkflowContext({
        workflowMode: "CDP_DRIVEN",
        cdpData: cdp,
        gaps,
        strategy,
        selectedCountries: selected,
        plan,
        milestones,
        ranking: null,
        form,
        analysisCountry: "",
        finalResult: null,
      });
      setSummary(await fetchExecutiveSummary(context, signal));
    } catch (err) {
      // Cancelling keeps the existing summary and is not an error.
      if (!isAbortError(err)) setError((err as Error).message);
    } finally {
      setSummaryLoading(false);
    }
  }

  return (
    <div className="cdp-screen">
      {error && <ErrorBanner message={error} onRetry={regenerateSummary} onDismiss={() => setError(null)} />}

      {isStale && (
        <div
          className="shell-notice map-data-notice--warn"
          role="status"
          style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 12 }}
        >
          <div className="notice-text">
            <AppIcon name="alert" /> <strong>Plan changed since this report was generated</strong>
            {reasons.length > 0 ? ` (${reasons.join(", ")} updated).` : "."}
          </div>
          <button
            type="button"
            className="save-run-btn"
            onClick={regenerateSummary}
            disabled={summaryLoading}
          >
            <AppIcon name="sparkle" /> {summaryLoading ? "Regenerating…" : "Regenerate"}
          </button>
        </div>
      )}

      <CdpReportToc comments={comments} highRisks={risks.filter((r) => r.severity === "High").length} />
      {comments.enabled && (
        <p className="cdp-muted cdp-comments-note">
          Comments are on version {savedRef!.version}. Open comments from earlier versions carry over.
        </p>
      )}

      <div className="cdp-kpi-grid">
        <KpiStat label="Indication" value={cdp.profile.indication || "—"} hint={cdp.profile.phase || undefined} tone="accent" />
        <KpiStat label="Target Enrollment" value={cdp.enrollment.targetEnrollment || "—"} unit="pts" />
        <KpiStat label="Countries" value={planCountries.length} hint={planCountries.map((c) => c.country).join(", ") || undefined} />
        <KpiStat
          label="Enrollment Outlook"
          value={plan ? `${plan.probability}%` : "—"}
          hint={plan ? (plan.achievable ? "Achievable" : "At risk") : "No forecast"}
          tone={plan ? (plan.achievable ? "good" : "bad") : "neutral"}
        />
        <KpiStat label="Final Readout" value={readout ? formatDate(readout.date) : "—"} />
        <KpiStat label="High Risks" value={highRisks} tone={highRisks ? "bad" : "good"} hint={`${risks.length} risks total`} />
      </div>

      {/* 1 */}
      <ReportSection comments={comments} n={1} title="Executive Summary" icon={<AppIcon name="sparkle" />}
        actions={
          <>
            {summary && <AiSourceChip llm={summary.llm === "llm" ? "AI" : "heuristic"} />}
            <button type="button" className="cdp-link-btn" onClick={regenerateSummary} disabled={summaryLoading}>
              <AppIcon name="sparkle" /> {summary ? "Regenerate" : "Generate"}
            </button>
          </>
        }
      >
        <AiProgress title="Writing the executive summary" steps={["Collecting CDP outputs", "Weighing risks", "Drafting summary"]} active={summaryLoading} onCancel={cancelSummary} />
        {/* The current summary stays visible while regenerating; cancelling leaves it untouched. */}
        {summary ? (
          <EditableText editKey={editKey.summary()} value={summary.summary} className="cdp-report-lead" label="executive summary" />
        ) : summaryLoading ? (
          // Paragraph-shaped placeholder where the first summary will appear.
          <BlockSkeleton variant="text" lines={5} className="cdp-report-lead" />
        ) : (
          <p className="cdp-report-lead">No executive summary yet. Click Generate.</p>
        )}
      </ReportSection>

      {/* 2 */}
      <ReportSection comments={comments} n={2} title="Evidence Gap Summary" icon={<AppIcon name="search" />} subtitle={gaps?.summary}>
        {gaps ? (
          <>
            <div className="cdp-report-evidence">
              {gaps.evidence.map((e) => (
                <div key={e.id} className="cdp-report-evidence-item">
                  {e.label} <EvidenceStatusBadge status={e.status} />
                </div>
              ))}
            </div>
            <div className="table-scroll">
              <table className="cdp-table">
                <thead>
                  <tr><th>Gap</th><th>Category</th><th>Severity</th><th>Recommended action</th></tr>
                </thead>
                <tbody>
                  {gaps.gaps.map((g) => (
                    <tr key={g.id}>
                      <td><strong>{g.title}</strong></td>
                      <td>{g.category}</td>
                      <td><SeverityBadge severity={g.severity} /></td>
                      <td>{g.recommendation}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </>
        ) : (
          <p className="cdp-muted">Not assessed.</p>
        )}
      </ReportSection>

      {/* 3 */}
      <ReportSection comments={comments} n={3} title="Study Summary" icon={<AppIcon name="flask" />}>
        <dl className="cdp-dl cdp-dl--wide">
          <dt>Study</dt><dd>{cdp.profile.studyName || "—"}</dd>
          <dt>Sponsor</dt><dd>{cdp.profile.sponsor || "—"}</dd>
          <dt>Indication</dt><dd>{cdp.profile.indication || "—"}</dd>
          <dt>Phase</dt><dd>{cdp.profile.phase || "—"}</dd>
          <dt>Population</dt><dd>{cdp.tpp.targetPopulation || cdp.protocol.ageGroups.join(", ") || "—"}</dd>
          <dt>Primary endpoint</dt><dd>{cdp.protocol.primaryEndpoint || "—"}</dd>
          <dt>Duration</dt><dd>{cdp.enrollment.studyDurationMonths ? `${cdp.enrollment.studyDurationMonths} months` : "—"}</dd>
        </dl>
      </ReportSection>

      {/* 4 */}
      <ReportSection comments={comments} n={4} title="Strategic Objectives" icon={<AppIcon name="compass" />}>
        <div className="phase-pills">
          {objectives.length === 0 && <span className="cdp-muted">Balanced (none selected)</span>}
          {objectives.map((o) => (
            <span key={o} className="phase-pill active">{o}</span>
          ))}
        </div>
        <p className="cdp-muted" style={{ marginTop: 10 }}>These objectives set the weights used in the country strategy.</p>
      </ReportSection>

      {/* 5 */}
      <ReportSection comments={comments} n={5} title="Country Strategy" icon={<AppIcon name="globe" />} subtitle="Recommended countries and rationale">
        {planCountries.length === 0 ? (
          <p className="cdp-muted">No countries selected.</p>
        ) : (
          <div className="cdp-report-country-grid">
            {planCountries.map((c) => (
              <div key={c.country} className="cdp-report-country-row">
                <div className="cdp-report-country-head">
                  <strong>{c.country}</strong>
                  <span className="cdp-strategic-score">{c.overallScore}</span>
                </div>
                <div className="cdp-mini-bars">
                  {COUNTRY_METRICS.slice(0, 6).map((m) => (
                    <ScoreBar key={m.key} label={m.label} value={c[m.key].score} inverted={m.inverted} />
                  ))}
                </div>
                <EditableText
                  editKey={editKey.countryRationale(c.country)}
                  value={c.rationale}
                  className="cdp-country-rationale"
                  label={`rationale for ${c.country}`}
                />
              </div>
            ))}
          </div>
        )}
      </ReportSection>

      {/* 6 */}
      <ReportSection comments={comments} n={6} title="Enrollment Forecast" icon={<AppIcon name="trend" />} subtitle="Expected recruitment distribution">
        {!plan ? (
          <p className="cdp-muted">No enrollment plan.</p>
        ) : (
          <>
            <div className={`cdp-verdict cdp-verdict--${plan.achievable ? "good" : "bad"}`}>
              <span className="cdp-verdict-icon">{plan.achievable ? <AppIcon name="check" /> : <AppIcon name="alert" />}</span>
              <div>
                <strong>{plan.achievable ? "Achievable" : "At risk"}</strong>
                <div className="cdp-muted">
                  {plan.projectedTotal.toLocaleString()} of {plan.target.toLocaleString()} patients projected
                </div>
              </div>
              <div className="cdp-verdict-prob">{plan.probability}%<span>confidence</span></div>
            </div>
            <div className="cdp-bars" style={{ marginTop: 12 }}>
              {plan.perCountry.map((p) => (
                <div key={p.country} className="cdp-bar-row">
                  <span className="cdp-bar-label">{p.country}</span>
                  <span className="cdp-bar-track">
                    <span className="cdp-bar-fill" style={{ width: `${(p.patients / plan.target) * 100}%` }} />
                  </span>
                  <span className="cdp-bar-value">{p.patients} pts</span>
                </div>
              ))}
            </div>
          </>
        )}
      </ReportSection>

      {/* 7 */}
      <ReportSection comments={comments} n={7} title="Milestones & Decision Points" icon={<AppIcon name="calendar" />} subtitle="Timeline overview">
        <ol className="cdp-report-timeline">
          {milestones.map((m) => (
            <li key={m.id} className={`cdp-report-timeline-item cdp-report-timeline-item--${m.status === "On Track" ? "good" : m.status === "Planned" ? "info" : m.status === "At Risk" ? "warn" : "bad"}`}>
              <span className="cdp-report-timeline-dot" aria-hidden="true" />
              <div className="cdp-report-timeline-main">
                <strong>{m.label}</strong>
                <span className="cdp-muted">{formatDate(m.date)} · {m.status} · {m.successCriteria}</span>
              </div>
              <span className={`cdp-decision cdp-decision--${m.decision === "Go" ? "go" : m.decision === "No-Go" ? "nogo" : m.decision === "Conditional" ? "conditional" : "pending"}`}>
                {m.decision}
              </span>
            </li>
          ))}
        </ol>
      </ReportSection>

      {/* 8 */}
      <ReportSection comments={comments} n={8} title="Key Risks" icon={<AppIcon name="alert" />} subtitle="Recruitment, evidence and operational risks from the plan">
        <div className="cdp-risk-columns">
          {RISK_COLUMNS.map((col) => {
            const items = risks.filter((r) => r.category === col.key);
            return (
              <div key={col.key} className="cdp-risk-column">
                <div className="cdp-risk-column-head">
                  <span aria-hidden="true">{col.icon}</span> {col.key} Risks
                  <span className="cdp-risk-count">{items.length}</span>
                </div>
                <div className="cdp-risk-column-body">
                  {items.length === 0 ? (
                    <p className="cdp-muted">No material {col.key.toLowerCase()} risks.</p>
                  ) : (
                    items.map((r) => (
                      <article key={r.title} className={`cdp-gap-card cdp-gap-card--${r.severity.toLowerCase()} cdp-risk-card`}>
                        <div className="cdp-gap-head">
                          <h4 className="cdp-gap-title">{r.title}</h4>
                          <SeverityBadge severity={r.severity} />
                        </div>
                        <p className="cdp-gap-detail">{r.detail}</p>
                        <div className="cdp-gap-reco"><strong>Mitigation:</strong> {r.mitigation}</div>
                      </article>
                    ))
                  )}
                </div>
              </div>
            );
          })}
        </div>
      </ReportSection>

      {/* 9 */}
      <ReportSection comments={comments} n={9} title="AI Recommendations" icon={<AppIcon name="target" />} subtitle="Executive recommendations">
        <ol className="cdp-reco-list">
          {recommendations.map((r) => (
            <li key={r}>{r}</li>
          ))}
        </ol>
      </ReportSection>

      <div className="cdp-report-cta">
        <div>
          <strong>Ready for site selection?</strong>
          <div className="cdp-muted">
            Analysis Parameters will be filled in with the indication, phase, enrollment, age groups, duration and recommended countries. You can edit them before running.
          </div>
        </div>
        <button type="button" className="btn-primary" onClick={onContinue}>
          Continue to Site Selection Analysis →
        </button>
      </div>
    </div>
  );
}
