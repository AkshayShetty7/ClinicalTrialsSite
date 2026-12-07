import { Fragment, useEffect, useRef } from "react";
import { WORKFLOW_STEPS } from "../../constants/workflow";
import { useRoute } from "../../context/RouteContext";
import { usePipelineSelect, pipelineDerived } from "../../hooks/usePipeline";
import { AppIcon } from "../ui/Icons";

export default function WorkflowNav({
  onOpenCdp,
}: {
  /** Passed only when the run came from the CDP workflow: adds a "Clinical Development Plan" step to go back. */
  onOpenCdp?: () => void;
} = {}) {
  const offset = onOpenCdp ? 1 : 0;
  const { route, setRoute, visited } = useRoute();
  const {
    workflowStepAvailable,
    riskAssessment,
    ranking,
    finalResult,
  } = usePipelineSelect((s) => ({
    workflowStepAvailable: s.workflowStepAvailable,
    riskAssessment: s.riskAssessment,
    ranking: s.ranking,
    finalResult: s.finalResult,
    stepAvailabilityKey: pipelineDerived.stepAvailabilityKey(s),
  }));

  // On narrow screens the list scrolls horizontally; keep the current step visible (UI-042).
  const listRef = useRef<HTMLOListElement>(null);
  useEffect(() => {
    const el = listRef.current?.querySelector<HTMLElement>('[aria-current="step"]');
    el?.scrollIntoView?.({ inline: "center", block: "nearest", behavior: "smooth" });
  }, [route]);

  function isComplete(stepKey: (typeof WORKFLOW_STEPS)[number]["key"]): boolean {
    if (stepKey === "risk") return !!riskAssessment;
    if (stepKey === "ranking") return !!ranking;
    if (stepKey === "recommendation") return !!finalResult;
    return visited.has(stepKey);
  }

  // Progress bar (UI improvement plan, item 11). It shows where the user is in
  // the workflow: filled up to and including the current step, so it grows
  // going forward and shrinks going back. (The check marks still show which
  // steps already have results.)
  const total = WORKFLOW_STEPS.length;
  const position = Math.max(0, WORKFLOW_STEPS.findIndex((s) => s.key === route)) + 1;

  return (
    <nav className="workflow-nav" aria-label="Guided workflow">
      <ol className="workflow-nav-list" ref={listRef}>
        {onOpenCdp && (
          <>
            <li className="workflow-nav-item-wrap">
              <button
                type="button"
                className="workflow-nav-item complete cdp-nav-item"
                onClick={onOpenCdp}
                title="Back to the Clinical Development Plan"
              >
                <span className="workflow-nav-index"><AppIcon name="clipboard" /></span>
                <span className="workflow-nav-label">Clinical Development Plan</span>
              </button>
            </li>
            <li className="workflow-nav-connector" aria-hidden="true" />
          </>
        )}
        {WORKFLOW_STEPS.map((step, i) => {
          const available = workflowStepAvailable(step.key);
          const active = route === step.key;
          const complete = isComplete(step.key) && !active;
          return (
            <Fragment key={step.key}>
              <li className="workflow-nav-item-wrap">
                <button
                  type="button"
                  className={`workflow-nav-item ${active ? "active" : ""} ${
                    complete ? "complete" : ""
                  }`}
                  disabled={!available}
                  aria-current={active ? "step" : undefined}
                  onClick={() => available && setRoute(step.key)}
                >
                  <span className="workflow-nav-index" aria-hidden="true">
                    {complete ? <AppIcon name="check" /> : i + 1 + offset}
                  </span>
                  {complete && <span className="sr-only">Completed: </span>}
                  <span className="workflow-nav-label">{step.label}</span>
                </button>
              </li>
              {i < WORKFLOW_STEPS.length - 1 && (
                <li className="workflow-nav-connector" aria-hidden="true" />
              )}
            </Fragment>
          );
        })}
      </ol>
      <div
        className="workflow-nav-progress"
        role="progressbar"
        aria-label="Workflow progress"
        aria-valuemin={1}
        aria-valuemax={total}
        aria-valuenow={position}
        aria-valuetext={`Step ${position} of ${total}`}
      >
        {/* scaleX rather than width, so the fill animates on the GPU without re-layout. */}
        <span className="workflow-nav-progress-fill" style={{ transform: `scaleX(${position / total})` }} />
      </div>
    </nav>
  );
}