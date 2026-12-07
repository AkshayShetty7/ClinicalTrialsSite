import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { useCdpPlan } from "../../hooks/useCdpPlan";
import { computeMilestones, formatDate } from "../../utils/cdpPlanning";
import { assignTimelineLanes } from "../../utils/timelineLanes";
import { useWorkflowStore } from "../../store/workflowStore";
import { CdpSection, KpiStat } from "./CdpUi";
import type { GoNoGo, Milestone, MilestoneStatus } from "../../types/cdp";
import { AppIcon } from "../ui/Icons";
import { useConfirm } from "../../hooks/useConfirm";

const STATUS_CLS: Record<MilestoneStatus, string> = {
  "On Track": "low",
  "At Risk": "medium",
  Delayed: "high",
  Planned: "info",
};
const DECISION_META: Record<GoNoGo, { cls: string; icon: string }> = {
  Go: { cls: "go", icon: "●" },
  Conditional: { cls: "conditional", icon: "◐" },
  "No-Go": { cls: "nogo", icon: "■" },
  Pending: { cls: "pending", icon: "○" },
};

const DECISIONS: GoNoGo[] = ["Go", "Conditional", "No-Go", "Pending"];

/** Go / No-Go with the user's override (UI-052): pick a decision, write a note, or revert. */
function DecisionEditor({ milestone, calculated }: { milestone: Milestone; calculated: Milestone | undefined }) {
  const override = useWorkflowStore((s) => s.milestoneOverrides[milestone.id]);
  const setOverride = useWorkflowStore((s) => s.setMilestoneOverride);
  const [editing, setEditing] = useState(false);
  const [decision, setDecision] = useState<GoNoGo>(milestone.decision);
  const [note, setNote] = useState(milestone.decisionNote);
  const confirm = useConfirm();

  useEffect(() => {
    setEditing(false);
  }, [milestone.id]);

  function start() {
    setDecision(milestone.decision);
    setNote(milestone.decisionNote);
    setEditing(true);
  }

  function save() {
    setOverride(milestone.id, {
      decision: calculated && decision === calculated.decision ? undefined : decision,
      decisionNote: calculated && note.trim() === calculated.decisionNote ? undefined : note.trim(),
    });
    setEditing(false);
  }

  if (editing) {
    return (
      <div className="cdp-edit">
        <label className="cdp-kpi-label" htmlFor={`decision-${milestone.id}`}>Go / No-Go decision</label>
        <select
          id={`decision-${milestone.id}`}
          className="weights-preset"
          value={decision}
          onChange={(e) => setDecision(e.target.value as GoNoGo)}
        >
          {DECISIONS.map((d) => (
            <option key={d} value={d}>
              {d}
              {calculated?.decision === d ? " (calculated)" : ""}
            </option>
          ))}
        </select>
        <label className="cdp-kpi-label" htmlFor={`decision-note-${milestone.id}`}>Decision note</label>
        <textarea
          id={`decision-note-${milestone.id}`}
          className="cdp-edit-area"
          rows={3}
          value={note}
          onChange={(e) => setNote(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Escape") {
              e.stopPropagation();
              setEditing(false);
            }
          }}
        />
        <div className="cdp-edit-actions">
          <button type="button" className="btn-primary cdp-edit-save" onClick={save}>Save</button>
          <button type="button" className="btn-secondary" onClick={() => setEditing(false)}>Cancel</button>
        </div>
      </div>
    );
  }

  return (
    <div className="cdp-editable-bar">
      {override && <span className="cdp-edited-tag">Edited by you</span>}
      {override && calculated && (
        <span className="cdp-muted">Calculated: {calculated.decision}</span>
      )}
      <button type="button" className="cdp-link-btn" onClick={start} aria-label={`Edit decision for ${milestone.label}`}>
        <AppIcon name="edit" /> Edit decision
      </button>
      {override && (
        <button
          type="button"
          className="cdp-link-btn"
          onClick={async () => {
            const ok = await confirm({
              title: "Revert to the calculated decision?",
              message: "Your decision and note for this milestone are replaced with the calculated ones.",
              confirmLabel: "Revert",
            });
            if (ok) setOverride(milestone.id, null);
          }}
        >
          Revert to calculated
        </button>
      )}
    </div>
  );
}

export default function MilestonesTimeline() {
  const { milestones, plan, cdpData, inputs, gaps } = useCdpPlan();
  const calculated = useMemo(() => computeMilestones(cdpData, plan, inputs, gaps), [cdpData, plan, inputs, gaps]);
  const [active, setActive] = useState<string>(milestones[0]?.id ?? "fpi");
  const maxMonth = Math.max(1, ...milestones.map((m) => m.month));
  // Label collision (UI-042): measure the timeline so the lane check works in real
  // pixels, then give each label the first free lane on its side of the track.
  const timelineRef = useRef<HTMLDivElement>(null);
  const [timelineWidth, setTimelineWidth] = useState(900);
  useLayoutEffect(() => {
    const el = timelineRef.current;
    if (!el) return;
    const update = () => setTimelineWidth(el.clientWidth || 900);
    update();
    if (typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(update);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  const lanes = useMemo(
    () =>
      assignTimelineLanes(
        // Same position formula as the node's `left` style below: 4% + 92% of the width.
        milestones.map((m) => timelineWidth * (0.04 + 0.92 * (m.month / maxMonth))),
        milestones.map((_, i) => (i % 2 === 1 ? "above" : "below")),
      ),
    [milestones, maxMonth, timelineWidth],
  );
  // The timeline has room for 2 lanes per side; more than that makes it taller.
  const extraLanes = Math.max(0, Math.max(0, ...lanes) - 1);
  const selected = milestones.find((m) => m.id === active) ?? milestones[0];
  const readout = milestones.find((m) => m.id === "readout");
  const studyDur = Number(cdpData.enrollment.studyDurationMonths) || null;
  const atRisk = milestones.filter((m) => m.status === "At Risk" || m.status === "Delayed").length;

  return (
    <div className="cdp-screen">
      {!plan && (
        <p className="warning-text">
          <AppIcon name="alert" /> No enrollment forecast yet, so the dates below come from CDP defaults. Complete the Enrollment Feasibility step for forecast dates.
        </p>
      )}
      <div className="cdp-kpi-grid">
        <KpiStat label="First Patient In" value={formatDate(milestones[0].date)} tone="accent" />
        <KpiStat label="Final Readout" value={readout ? formatDate(readout.date) : "—"} hint={readout ? `Month ${Math.round(readout.month)}` : undefined} />
        <KpiStat
          label="Vs Study Duration"
          value={studyDur && readout ? `${Math.round(readout.month)} / ${studyDur}` : "—"}
          unit="months"
          tone={studyDur && readout ? (readout.month <= studyDur ? "good" : "warn") : "neutral"}
        />
        <KpiStat label="Milestones at Risk" value={atRisk} tone={atRisk ? "warn" : "good"} hint={`of ${milestones.length}`} />
      </div>

      <CdpSection title="Clinical Development Timeline" subtitle="Click a milestone for its success criteria and decision" icon={<AppIcon name="calendar" />}>
        <div
          ref={timelineRef}
          className="cdp-timeline"
          role="list"
          style={{ ["--lane-extra" as string]: extraLanes }}
        >
          <div className="cdp-timeline-track" aria-hidden="true" />
          {milestones.map((m, i) => {
            const left = (m.month / maxMonth) * 100;
            const side = i % 2 === 1 ? "above" : "below";
            const lane = lanes[i];
            const isActive = active === m.id;
            return (
              <div key={m.id} role="listitem" style={{ display: "contents" }}>
                <button
                  type="button"
                  aria-pressed={isActive}
                  className={`cdp-timeline-node cdp-timeline-node--${STATUS_CLS[m.status]} cdp-timeline-node--${side}${isActive ? " active" : ""}`}
                  style={{ left: `calc(${left}% * 0.92 + 4%)`, ["--lane" as string]: lane }}
                  onClick={() => setActive(m.id)}
                  title={`${m.label}: ${formatDate(m.date)}`}
                >
                  <span className="cdp-timeline-dot" />
                  <span className="cdp-timeline-label">{m.label}</span>
                  <span className="cdp-timeline-date">{formatDate(m.date)}</span>
                </button>
              </div>
            );
          })}
        </div>
      </CdpSection>

      <div className="cdp-grid cdp-grid--milestones">
        <CdpSection title="Milestone Register" icon={<AppIcon name="clipboard" />}>
          <div className="cdp-milestone-list">
            {milestones.map((m, i) => {
              const d = DECISION_META[m.decision];
              const isActive = active === m.id;
              return (
                <div
                  key={m.id}
                  className={`cdp-milestone-row${isActive ? " active" : ""}`}
                  onClick={() => setActive(m.id)}
                  role="button"
                  tabIndex={0}
                  aria-pressed={isActive}
                  onKeyDown={(e) => {
                    if (e.key === "Enter" || e.key === " ") {
                      e.preventDefault();
                      setActive(m.id);
                    }
                  }}
                >
                  <span className="cdp-milestone-index">{i + 1}</span>
                  <div className="cdp-milestone-main">
                    <div className="cdp-milestone-title">{m.label}</div>
                    <div className="cdp-muted">
                      Forecast {formatDate(m.date)} · Plan {formatDate(m.plannedDate)}
                    </div>
                  </div>
                  <span className={`badge ${STATUS_CLS[m.status]}`}>{m.status}</span>
                  <span className={`cdp-decision cdp-decision--${d.cls}`}>
                    <span aria-hidden="true">{d.icon}</span> {m.decision}
                  </span>
                </div>
              );
            })}
          </div>
        </CdpSection>

        {selected && (
          <CdpSection title={selected.label} subtitle="Decision point detail" icon={<AppIcon name="flag" />}>
            <div className="cdp-decision-detail">
              <div className="cdp-decision-dates">
                <div>
                  <span className="cdp-kpi-label">Forecast date</span>
                  <strong>{formatDate(selected.date)}</strong>
                </div>
                <div>
                  <span className="cdp-kpi-label">Planned date</span>
                  <strong>{formatDate(selected.plannedDate)}</strong>
                </div>
                <div>
                  <span className="cdp-kpi-label">Status</span>
                  <span className={`badge ${STATUS_CLS[selected.status]}`}>{selected.status}</span>
                </div>
              </div>
              <div className="cdp-decision-block">
                <span className="cdp-kpi-label">Success criteria</span>
                <p>{selected.successCriteria}</p>
              </div>
              <div className={`cdp-gonogo cdp-gonogo--${DECISION_META[selected.decision].cls}`}>
                <div className="cdp-gonogo-light" aria-hidden="true">
                  <span className="r" />
                  <span className="y" />
                  <span className="g" />
                </div>
                <div>
                  <strong>Go / No-Go: {selected.decision}</strong>
                  <p>{selected.decisionNote}</p>
                </div>
              </div>
              <DecisionEditor milestone={selected} calculated={calculated.find((m) => m.id === selected.id)} />
            </div>
          </CdpSection>
        )}
      </div>
    </div>
  );
}