import type { ComponentScores } from "../../types";
import ScoreGauge, { scoreBand } from "./ScoreGauge";
import { effectiveWeights, type ScoreWeights } from "../../utils/scoring";
import {
  DEFAULT_COMPONENT_WEIGHTS,
  LIVE_FIELDS_FOR_COMPONENT,
  SCORE_COMPONENTS,
} from "../../constants/score";

export default function ScoreBreakdownDetailed({
  score,
  components,
  liveKpiFields,
  weights,
}: {
  score: number;
  components: ComponentScores;
  liveKpiFields?: string[];
  weights?: ScoreWeights;
}) {
  const baseWeights = weights ?? DEFAULT_COMPONENT_WEIGHTS;
  const redistributed = effectiveWeights(components, baseWeights);

  const rows = SCORE_COMPONENTS.map(({ key, label }) => {
    const raw = components[key];
    const value = raw === null || raw === undefined ? null : Number(raw);
    const isValid = value !== null && !Number.isNaN(value);
    const weight = isValid ? Math.round(redistributed[key] ?? 0) : 0;
    const liveFields = LIVE_FIELDS_FOR_COMPONENT[key];
    const isLive = !!liveFields?.some((f) => liveKpiFields?.includes(f));
    return { key, label, weight, value: isValid ? value : null, isLive };
  });

  const scored = rows.filter(
    (r): r is typeof r & { value: number } => r.value !== null,
  );
  const strongest = scored.length
    ? scored.reduce((a, b) => (b.value > a.value ? b : a))
    : null;
  const weakest = scored.length
    ? scored.reduce((a, b) => (b.value < a.value ? b : a))
    : null;

  return (
    <div className="score-breakdown-detailed">
      <div className="score-breakdown-detailed-body">
        <ScoreGauge score={score} />

        <div className="score-breakdown-rows">
          {rows.map((r) => (
            <div className="score-breakdown-row" key={r.key}>
              <div className="score-breakdown-row-head">
                <span className="score-breakdown-row-label">{r.label}</span>
                <span className="score-breakdown-row-weight">
                  {r.value !== null ? `${r.weight}%` : "0% (excluded)"}
                </span>
                {r.isLive && <span className="chip live-chip">Live</span>}
              </div>
              <div className="score-breakdown-row-track-wrap">
                <span className="score-breakdown-row-track">
                  {r.value !== null && (
                    <span
                      className={`score-breakdown-row-fill score-breakdown-row-fill--${scoreBand(r.value)}`}
                      style={{ width: `${r.value}%` }}
                    />
                  )}
                </span>
                <span className="score-breakdown-row-value">
                  {r.value !== null ? Math.round(r.value) : "—"}
                </span>
              </div>
            </div>
          ))}
        </div>
      </div>

      {(strongest || weakest) && (
        <div className="score-breakdown-chips">
          {strongest && (
            <span className="chip chip--good">Main strength: {strongest.label}</span>
          )}
          {weakest && (
            <span className="chip chip--warn">Main concern: {weakest.label}</span>
          )}
        </div>
      )}
    </div>
  );
}