import { Fragment, useEffect, useRef, useState } from "react";
import "../../styles/cdp-ui.css";
import "../../styles/cdp.css";
import TopBar from "../layout/TopBar";
import HistoryModal from "../runs/HistoryModal";
import { CDP_STEPS } from "../../constants/cdp";
import { useWorkflowStore } from "../../store/workflowStore";
import { confirmLeave, useHasUnsavedWork } from "../../hooks/useUnsavedChanges";
import { useConfirm } from "../../hooks/useConfirm";
import CdpPlanEntry from "./CdpPlanEntry";
import CdpFinalReport, { CdpReportHeaderActions } from "./CdpFinalReport";
import CdpGenerationOverlay from "./CdpGenerationOverlay";
import { useCdpGeneration } from "../../hooks/useCdpGeneration";
import EvidenceGapAssessment from "./EvidenceGapAssessment";
import CountryStrategy from "./CountryStrategy";
import EnrollmentPlanner from "./EnrollmentPlanner";
import MilestonesTimeline from "./MilestonesTimeline";
import type { CdpStep } from "../../types/cdp";
import CdpSaveControls from "./CdpSaveControls";
import { useCdpAutosave } from "../../hooks/useCdpSave";
import { AppIcon } from "../ui/Icons";
import ErrorBanner from "../ui/ErrorBanner";
import { MIN_TARGET_ENROLLMENT } from "../../constants/trialLimits";

const SUBTITLES: Record<CdpStep, string> = {
  "cdp-dashboard": "Upload a protocol, enter the study details, or both. Then generate the plan.",
  "cdp-evidence": "Find missing evidence that could put execution or approval at risk.",
  "cdp-country": "AI-ranked countries based on your CDP, objectives and evidence gaps.",
  "cdp-enrollment": "Forecast enrollment across the chosen country mix.",
  "cdp-milestones": "Development timeline with success criteria and Go / No-Go decision points.",
  "cdp-report": "Executive summary of the plan before you continue to site selection.",
};

export default function CdpWorkspace({
  onGoToLanding,
  onContinueToParameters,
  onOpenDataIngestion,
}: {
  onGoToLanding: () => void;
  onOpenDataIngestion?: () => void;
  onContinueToParameters: () => void;
}) {
  const hasUnsaved = useHasUnsavedWork(); // UI-012
  const step = useWorkflowStore((s) => s.cdpStep);
  const setStep = useWorkflowStore((s) => s.setCdpStep);
  const evidence = useWorkflowStore((s) => s.evidenceGapData);
  const generatedAt = useWorkflowStore((s) => s.generatedAt);
  const generation = useCdpGeneration();
  const [warningsDismissed, setWarningsDismissed] = useState<string | null>(null);
  // O-12: only the few facts the shell needs, so typing in a field doesn't
  // re-render the whole workspace or recompute the plan here.
  const strategy = useWorkflowStore((s) => s.countryStrategyData);
  const hasPlan = useWorkflowStore(
    (s) =>
      (Number(s.cdpData.enrollment.targetEnrollment) || 0) >= MIN_TARGET_ENROLLMENT &&
      !!s.countryStrategyData?.countries.some((c) => s.selectedStrategyCountries.includes(c.country)),
  );
  const stale = useWorkflowStore(
    (s) => !!s.generatedAt && !!s.cdpData.updatedAt && s.cdpData.updatedAt > s.generatedAt,
  );
  const hasIndication = useWorkflowStore((s) => !!s.cdpData.profile.indication);
  const hasSourceDocument = useWorkflowStore((s) => !!s.sourceDocument);
  const [historyOpen, setHistoryOpen] = useState(false);
  const [visited, setVisited] = useState<Set<CdpStep>>(() => new Set([step]));
  // On narrow screens the step list scrolls sideways; keep the current step in view.
  const navListRef = useRef<HTMLOListElement>(null);
  useEffect(() => {
    navListRef.current
      ?.querySelector<HTMLElement>('[aria-current="step"]')
      ?.scrollIntoView?.({ inline: "center", block: "nearest", behavior: "smooth" });
  }, [step]);
  useCdpAutosave();
  const editCount = useWorkflowStore((s) => Object.keys(s.aiOriginals).length);
  const confirm = useConfirm();

  /** Regenerating replaces AI text, so confirm when the user has edited any of it. */
  async function generate() {
    if (
      editCount > 0 &&
      !(await confirm({
        title: "Replace your edits?",
        message: `You edited ${editCount} AI-written section${editCount === 1 ? "" : "s"}. Regenerating the plan replaces ${editCount === 1 ? "it" : "them"} with new AI text.`,
        confirmLabel: "Regenerate",
        danger: true,
      }))
    ) {
      return;
    }
    void generation.generate();
  }

  const idx = CDP_STEPS.findIndex((s) => s.key === step);
  const go = (k: CdpStep) => {
    setStep(k);
    setVisited((v) => new Set(v).add(k));
  };

  const complete: Record<CdpStep, boolean> = {
    "cdp-dashboard": !!generatedAt,
    "cdp-evidence": !!evidence,
    "cdp-country": !!strategy,
    "cdp-enrollment": hasPlan,
    "cdp-milestones": visited.has("cdp-milestones") && hasPlan,
    "cdp-report": visited.has("cdp-report") && !!generatedAt,
  };

  // Result steps unlock once the plan has been generated.
  const generated = !!generatedAt || !!evidence;
  const canContinue = generated && hasIndication;
  const showWarnings = generation.warnings.length > 0 && warningsDismissed !== generatedAt && step !== "cdp-dashboard";

  return (
    <div className="app-shell cdp-shell">
      <TopBar
        onOpenHistory={() => setHistoryOpen(true)}
        onEditParameters={() => {}}
        showEditParameters={false}
        onGoToLanding={onGoToLanding}
        onOpenDataIngestion={onOpenDataIngestion}
      />
      <div className="dashboard-body">
        <main className="main-panel">
          <nav className="workflow-nav cdp-workflow-nav" aria-label="Clinical Development Plan workflow">
            <ol className="workflow-nav-list" ref={navListRef}>
              {CDP_STEPS.map((s, i) => {
                const active = s.key === step;
                const done = complete[s.key] && !active;
                const locked = s.key !== "cdp-dashboard" && !generated;
                return (
                  <Fragment key={s.key}>
                    <li className="workflow-nav-item-wrap">
                      <button
                        type="button"
                        className={`workflow-nav-item ${active ? "active" : ""} ${done ? "complete" : ""}`}
                        onClick={() => !locked && go(s.key)}
                        disabled={locked}
                        title={locked ? "Generate the Clinical Development Plan first" : undefined}
                        aria-current={active ? "step" : undefined}
                      >
                        <span className="workflow-nav-index" aria-hidden="true">{done ? <AppIcon name="check" /> : i + 1}</span>
                        {done && <span className="sr-only">Completed: </span>}
                        <span className="workflow-nav-label">{s.label}</span>
                      </button>
                    </li>
                    <li className="workflow-nav-connector" aria-hidden="true" />
                  </Fragment>
                );
              })}
              <li className="workflow-nav-item-wrap">
                <button
                  type="button"
                  className="workflow-nav-item workflow-nav-item--predict"
                  onClick={onContinueToParameters}
                  disabled={!canContinue}
                  title={canContinue ? "Optional: continue to site selection with Analysis Parameters pre-filled from this CDP" : "Generate the Clinical Development Plan first"}
                >
                  <span className="workflow-nav-index" aria-hidden="true">→</span>
                  <span className="workflow-nav-label">Site Selection Analysis</span>
                </button>
              </li>
            </ol>
          </nav>

          <div className="wizard-panel">
            <div className="card cdp-card" key={step}>
              <div className="pipeline-card-head cdp-card-head">
                <div>
                  <span className="tag">
                    CDP · Step {idx + 1} of {CDP_STEPS.length}
                  </span>
                  <h2>{step === "cdp-report" ? "Clinical Development Plan Report" : CDP_STEPS[idx]?.label}</h2>
                  <p className="section-hint" style={{ margin: 0 }}>{SUBTITLES[step]}</p>
                </div>
                <div className="cdp-card-head-actions">
                  <CdpSaveControls />
                  {step === "cdp-report" && <CdpReportHeaderActions />}
                </div>
              </div>
              {showWarnings && (
                <div className="shell-notice cdp-gen-notice">
                  <div className="notice-text">
                    <strong>Plan generated with notes:</strong>
                    <ul>
                      {generation.warnings.map((w) => (
                        <li key={w}>{w}</li>
                      ))}
                    </ul>
                  </div>
                  <button type="button" className="notice-dismiss" aria-label="Dismiss" onClick={() => setWarningsDismissed(generatedAt)}>
                    ×
                  </button>
                </div>
              )}
              <div className="card-scroll-body cdp-scroll-body">
                {step === "cdp-dashboard" && <CdpPlanEntry />}
                {step === "cdp-evidence" && <EvidenceGapAssessment />}
                {step === "cdp-country" && <CountryStrategy />}
                {step === "cdp-enrollment" && <EnrollmentPlanner />}
                {step === "cdp-milestones" && <MilestonesTimeline />}
                {step === "cdp-report" && <CdpFinalReport onContinue={onContinueToParameters} />}
              </div>
              {step === "cdp-dashboard" && generation.error && (
                // UI-037: dismissable, and retryable once there is something to generate from.
                <ErrorBanner
                  className="cdp-gen-error"
                  message={generation.error}
                  onRetry={hasIndication || hasSourceDocument ? generate : undefined}
                  retryLabel="Try again"
                  onDismiss={generation.clearError}
                />
              )}
              <div className="wizard-next-row">
                {idx > 0 ? (
                  <button type="button" className="btn-secondary" onClick={() => go(CDP_STEPS[idx - 1].key)}>
                    ← {CDP_STEPS[idx - 1].label}
                  </button>
                ) : (
                  <button
                    type="button"
                    className="btn-secondary"
                    onClick={async () => {
                      if (await confirmLeave(hasUnsaved, confirm)) onGoToLanding();
                    }}
                  >
                    ← Home
                  </button>
                )}
                {step === "cdp-dashboard" ? (
                  <div className="cdp-generate-row">
                    {generated && !stale && (
                      <button type="button" className="btn-secondary" onClick={() => go("cdp-evidence")}>
                        View generated plan →
                      </button>
                    )}
                    <button
                      type="button"
                      className="btn-primary cdp-generate-cta"
                      onClick={generate}
                      disabled={generation.running}
                    >
                      <span aria-hidden="true"><AppIcon name="sparkle" /></span>
                      {generated ? "Regenerate Clinical Development Plan" : "Generate Clinical Development Plan"}
                    </button>
                  </div>
                ) : idx < CDP_STEPS.length - 1 ? (
                  <button type="button" className="btn-primary wizard-next-btn" onClick={() => go(CDP_STEPS[idx + 1].key)}>
                    {CDP_STEPS[idx + 1].label} →
                  </button>
                ) : (
                  <button type="button" className="btn-primary wizard-next-btn" onClick={onContinueToParameters} disabled={!canContinue}>
                    Continue to Site Selection Analysis →
                  </button>
                )}
              </div>
            </div>
          </div>
        </main>
      </div>
      <CdpGenerationOverlay running={generation.running} stageIndex={generation.stageIndex} onCancel={generation.cancel} />
      {historyOpen && <HistoryModal onClose={() => setHistoryOpen(false)} />}
    </div>
  );
}
