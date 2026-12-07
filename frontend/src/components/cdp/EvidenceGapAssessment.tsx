import { useState } from "react";
import { useWorkflowStore } from "../../store/workflowStore";
import { fetchEvidenceGaps } from "../../services/cdp.service";
import { AiProgress, AiSourceChip, CdpEmpty, CdpSection, EvidenceStatusBadge, KpiStat, SeverityBadge } from "./CdpUi";
import type { EvidenceStatus } from "../../types/cdp";
import EditableText, { useHasEdits } from "./EditableText";
import { EDIT_GROUPS, editKey } from "../../utils/cdpEdits";
import { AppIcon } from "../ui/Icons";
import { useAbortable, isAbortError } from "../../hooks/useAbortable";
import ErrorBanner from "../ui/ErrorBanner";
import BlockSkeleton, { SkeletonBar } from "../ui/BlockSkeleton";
import CardSkeleton from "../ui/CardSkeleton";
import TableSkeleton from "../ui/TableSkeleton";
import { useConfirm } from "../../hooks/useConfirm";

const STEPS = [
  "Reviewing the CDP and TPP",
  "Checking evidence by phase",
  "Assessing population representation",
  "Checking recruitment feasibility",
  "Ranking gaps by severity",
];

const STATUS_ORDER: EvidenceStatus[] = ["missing", "limited", "available"];

export default function EvidenceGapAssessment() {
  const cdp = useWorkflowStore((s) => s.cdpData);
  const data = useWorkflowStore((s) => s.evidenceGapData);
  const setData = useWorkflowStore((s) => s.setEvidenceGapData);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [expanded, setExpanded] = useState<string | null>(null);
  const { begin, cancel } = useAbortable();
  const confirm = useConfirm();

  const stale = !!data && !!cdp.updatedAt && cdp.updatedAt > data.generatedAt;
  const hasEdits = useHasEdits(EDIT_GROUPS.evidence);
  const canRun = !!cdp.profile.indication && !!cdp.profile.phase;

  async function run() {
    if (
      hasEdits &&
      !(await confirm({
        title: "Replace your edits?",
        message: "You edited text in this assessment. Re-running replaces your edits with new AI text.",
        confirmLabel: "Re-run",
        danger: true,
      }))
    ) {
      return;
    }
    const signal = begin();
    setLoading(true);
    setError(null);
    try {
      setData(await fetchEvidenceGaps(cdp, signal));
    } catch (err) {
      // Cancelling keeps the previous assessment and shows no error.
      if (!isAbortError(err)) setError((err as Error).message);
    } finally {
      setLoading(false);
    }
  }

  const runBtn = (
    <button type="button" className="btn-primary" onClick={run} disabled={loading || !canRun}>
      <AppIcon name="sparkle" />
      {loading ? "Assessing…" : data ? "Re-run Assessment" : "Run Evidence Gap Assessment"}
    </button>
  );

  if (!data) {
    return (
      <div className="cdp-screen">
        {loading ? (
          <>
            <AiProgress title="AI is assessing evidence readiness" steps={STEPS} active onCancel={cancel} />
            {/* Preview of the result layout: KPI row, evidence cards, gaps table. */}
            <BlockSkeleton variant="kpis" count={5} />
            <div className="skeleton-section">
              <SkeletonBar width="28%" height={14} />
              <CardSkeleton count={6} subtitle={false} badges={1} lines={2} gridClassName="cdp-evidence-grid" />
            </div>
            <div className="skeleton-section">
              <SkeletonBar width="24%" height={14} />
              <TableSkeleton columns={5} rows={4} decorative />
            </div>
          </>
        ) : (
          <CdpEmpty
            title="No evidence assessment yet"
            detail={canRun ? "Find the evidence needed for this study to succeed." : "Set the Indication and Trial Phase on the CDP screen first."}
            action={runBtn}
          />
        )}
        {error && <ErrorBanner message={error} onRetry={run} onDismiss={() => setError(null)} />}
      </div>
    );
  }

  const counts = STATUS_ORDER.map((s) => data.evidence.filter((e) => e.status === s).length);
  const high = data.gaps.filter((g) => g.severity === "High").length;
  const readiness = Math.round(
    (data.evidence.reduce((a, e) => a + (e.status === "available" ? 1 : e.status === "limited" ? 0.5 : 0), 0) /
      Math.max(1, data.evidence.length)) *
      100,
  );

  return (
    <div className="cdp-screen">
      <div className="cdp-screen-toolbar">
        <div className="cdp-toolbar-meta">
          <AiSourceChip llm={data.method === "llm" ? data.llm : "heuristic"} />
          {stale && <span className="badge medium">The CDP has changed since this ran. Re-run to refresh.</span>}
        </div>
        <div className="cdp-toolbar-actions">{runBtn}</div>
      </div>
      {loading && <AiProgress title="Re-assessing evidence" steps={STEPS} active onCancel={cancel} />}
      {error && <ErrorBanner message={error} onRetry={run} onDismiss={() => setError(null)} />}

      <div className="cdp-kpi-grid">
        <KpiStat label="Evidence Readiness Score" value={readiness} unit="/100" tone={readiness >= 67 ? "good" : readiness >= 40 ? "warn" : "bad"} />
        <KpiStat label="Missing" value={counts[0]} tone={counts[0] ? "bad" : "good"} hint="evidence areas" />
        <KpiStat label="Limited" value={counts[1]} tone={counts[1] ? "warn" : "good"} hint="evidence areas" />
        <KpiStat label="Available" value={counts[2]} tone="good" hint="evidence areas" />
        <KpiStat label="High-Severity Gaps" value={high} tone={high ? "bad" : "good"} hint={`${data.gaps.length} gaps total`} />
      </div>

      <CdpSection title="Existing Evidence" subtitle="What evidence the program already has" icon={<AppIcon name="book" />}>
        <div className="cdp-evidence-grid">
          {data.evidence.map((e) => (
            <div key={e.id} className={`cdp-evidence-card cdp-evidence-card--${e.status}`}>
              <div className="cdp-evidence-head">
                <span className="cdp-evidence-label">{e.label}</span>
                <EvidenceStatusBadge status={e.status} />
              </div>
              <p className="cdp-evidence-rationale">{e.rationale}</p>
            </div>
          ))}
        </div>
      </CdpSection>

      <CdpSection title="AI Evidence Gap Summary" icon={<AppIcon name="search" />}>
        <EditableText editKey={editKey.gapsSummary()} value={data.summary} className="cdp-muted cdp-gap-summary" label="gap summary" />
        <div className="cdp-gap-grid">
          {data.gaps.map((g) => {
            const open = expanded === g.id;
            return (
              <article key={g.id} className={`cdp-gap-card cdp-gap-card--${g.severity.toLowerCase()}`}>
                <div className="cdp-gap-head">
                  <span className="cdp-gap-category">{g.category}</span>
                  <SeverityBadge severity={g.severity} />
                </div>
                <h4 className="cdp-gap-title">{g.title}</h4>
                <p className="cdp-gap-detail">{g.detail}</p>
                {open && (
                  <div className="cdp-gap-reco">
                    <strong>Recommended action:</strong>
                    <EditableText
                      editKey={editKey.gapRecommendation(g.id)}
                      value={g.recommendation}
                      as="span"
                      label={`recommended action for "${g.title}"`}
                    />
                  </div>
                )}
                <div className="cdp-gap-foot">
                  <div className="cdp-tag-row">
                    {g.tags.map((t) => (
                      <span key={t} className="cdp-tag">{t}</span>
                    ))}
                  </div>
                  <button type="button" className="cdp-link-btn" onClick={() => setExpanded(open ? null : g.id)}>
                    {open ? "Hide action" : "Show action"}
                  </button>
                </div>
              </article>
            );
          })}
        </div>
      </CdpSection>
    </div>
  );
}