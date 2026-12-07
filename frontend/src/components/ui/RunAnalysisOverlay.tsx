import { useEffect, useRef, useState } from "react";
import { usePipelineSelect, pipelineDerived } from "../../hooks/usePipeline";

/** Minimum time each stage name stays on screen, so fast stages don't flicker. */
const MIN_LABEL_MS = 300;

/**
 * Shows the latest value, but holds each one on screen for at least `minMs`.
 * Only the label is paced: the overlay itself closes as soon as the run ends,
 * so results are never held back (O-03).
 */
function usePacedLabel(value: string | null, minMs: number): string | null {
  const [shown, setShown] = useState(value);
  const shownAt = useRef(Date.now());

  useEffect(() => {
    if (value === shown) return;
    const wait = minMs - (Date.now() - shownAt.current);
    const apply = () => {
      shownAt.current = Date.now();
      setShown(value);
    };
    if (wait <= 0) {
      apply();
      return;
    }
    const t = setTimeout(apply, wait);
    return () => clearTimeout(t);
  }, [value, shown, minMs]);

  return shown;
}

export default function RunAnalysisOverlay() {
  const { running, runningStageLabel, cancelRun } = usePipelineSelect((s) => ({ running: s.running, runningStageLabel: pipelineDerived.runningStageLabel(s), cancelRun: s.cancelRun }));
  const label = usePacedLabel(runningStageLabel, MIN_LABEL_MS);
  if (!running) return null;

  return (
    <div className="run-loading-overlay" role="status" aria-live="polite">
      <div className="run-loading-card">
        <span className="run-loading-spinner" aria-hidden="true" />
        <div className="run-loading-title">Running analysis…</div>
        <div className="run-loading-stage">{label}</div>
        <button
          type="button"
          className="btn-secondary run-loading-cancel"
          onClick={cancelRun}
        >
          Cancel
        </button>
      </div>
    </div>
  );
}
