import { CDP_GENERATION_STAGES } from "../../constants/cdp";
import { AppIcon } from "../ui/Icons";

/**
 * Loader for "Generate Clinical Development Plan". Uses the same overlay,
 * card, title/stage text and Cancel button as the site-selection Run Analysis
 * loader (RunAnalysisOverlay / .run-loading-*), plus a compact stage
 * checklist whose active row carries the only spinner.
 */
export default function CdpGenerationOverlay({
  running,
  stageIndex,
  onCancel,
}: {
  running: boolean;
  stageIndex: number;
  onCancel: () => void;
}) {
  if (!running) return null;
  const total = CDP_GENERATION_STAGES.length;

  return (
    <div className="run-loading-overlay" role="status" aria-live="polite">
      <div className="run-loading-card cdp-gen-card">
        {/* No top spinner: the active stage below already shows the spinning indicator. */}
        <div className="run-loading-title">Generating Clinical Development Plan…</div>
        <div className="run-loading-stage">
          Stage {stageIndex + 1} of {total}: {CDP_GENERATION_STAGES[stageIndex]}
        </div>
        {/* Indeterminate on purpose: the server reports no progress, so no invented percentage is shown. */}
        <div
          className="cdp-ai-progress-track cdp-ai-progress-track--indeterminate cdp-gen-track"
          aria-hidden="true"
        >
          <span className="cdp-ai-progress-fill" />
        </div>
        <ol className="cdp-gen-stages">
          {CDP_GENERATION_STAGES.map((label, i) => (
            <li key={label} className={i < stageIndex ? "done" : i === stageIndex ? "active" : ""}>
              <span className="cdp-gen-dot" aria-hidden="true">{i < stageIndex ? <AppIcon name="check" /> : ""}</span>
              {label}
            </li>
          ))}
        </ol>
        <button type="button" className="btn-secondary run-loading-cancel" onClick={onCancel}>
          Cancel
        </button>
      </div>
    </div>
  );
}