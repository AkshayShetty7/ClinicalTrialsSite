import { useMemo } from "react";
import { usePipelineSelect, pipelineDerived } from "../../hooks/usePipeline";
import { useWorkflowStore } from "../../store/workflowStore";
import { cdpToTrialForm } from "../../utils/cdpForm";
import { AppIcon } from "../ui/Icons";

/**
 * Shown above Analysis Parameters only when the user arrived from the CDP
 * workflow. The form is already pre-filled on handoff; this banner lists the
 * fields that came from the CDP and offers "Back to CDP" and a re-apply.
 */
export default function CdpParamsBanner({ onBackToCdp }: { onBackToCdp: () => void }) {
  const {
    form,
    setForm,
    regionOptions,
    meta,
  } = usePipelineSelect((s) => ({
    form: s.form,
    setForm: s.setForm,
    regionOptions: pipelineDerived.regionOptions(s),
    meta: s.meta,
  }));
  const cdp = useWorkflowStore((s) => s.cdpData);
  const selected = useWorkflowStore((s) => s.selectedStrategyCountries);

  const applied = useMemo(
    () => cdpToTrialForm(cdp, selected, regionOptions, form).applied,
    // Field list depends on what the CDP defines, not on later form edits.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [cdp, selected, regionOptions],
  );

  function reapply() {
    setForm(cdpToTrialForm(cdp, selected, regionOptions, form).form);
  }

  return (
    <div className="cdp-params-banner" role="status">
      <div className="cdp-params-banner-main">
        <span className="cdp-params-banner-icon" aria-hidden="true"><AppIcon name="clipboard" /></span>
        <div>
          <strong>Auto-filled from your Clinical Development Plan</strong>
          <div className="cdp-muted">You can change any value before running the analysis.</div>
          {applied.length > 0 && (
            <div className="cdp-tag-row" style={{ marginTop: 6 }}>
              {applied.map((a) => (
                <span key={a} className="cdp-tag cdp-tag--accent"><AppIcon name="check" /> {a}</span>
              ))}
            </div>
          )}
        </div>
      </div>
      <div className="cdp-params-banner-actions">
        <button type="button" className="save-run-btn" onClick={reapply} disabled={!meta}>
          Re-apply CDP values
        </button>
        <button type="button" className="btn-secondary" onClick={onBackToCdp}>
          ← Back to CDP
        </button>
      </div>
    </div>
  );
}
