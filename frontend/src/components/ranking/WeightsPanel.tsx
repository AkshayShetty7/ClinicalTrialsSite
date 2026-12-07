import { useId } from "react";
import { useScoreWeights } from "../../store/scoreWeightsStore";
import {
  DEFAULT_WEIGHTS,
  isDefaultWeights,
  WEIGHT_KEYS,
  WEIGHT_LABELS,
  WEIGHT_PRESETS,
} from "../../utils/scoring";
import { XIcon } from "../ui/Icons";

/** "Score weights" panel on the Ranking step (UI-050). */
export default function WeightsPanel({ onClose }: { onClose: () => void }) {
  const { weights, setWeight, setWeights, reset } = useScoreWeights();
  const custom = !isDefaultWeights(weights);
  const titleId = useId();
  const presetId = useId();
  const activePreset =
    WEIGHT_PRESETS.find((p) => WEIGHT_KEYS.every((k) => p.weights[k] === weights[k]))?.id ?? "";

  return (
    <section className="weights-panel" aria-labelledby={titleId}>
      <div className="weights-panel-head">
        <h3 id={titleId} className="weights-panel-title">
          Score weights
          {custom && <span className="badge medium weights-custom-badge">Custom</span>}
        </h3>
        <div className="weights-panel-actions">
          <label htmlFor={presetId} className="sr-only">
            Preset
          </label>
          <select
            id={presetId}
            className="weights-preset"
            value={activePreset}
            onChange={(e) => {
              const p = WEIGHT_PRESETS.find((x) => x.id === e.target.value);
              if (p) setWeights(p.weights);
            }}
          >
            {!activePreset && <option value="">Preset: custom mix</option>}
            {WEIGHT_PRESETS.map((p) => (
              <option key={p.id} value={p.id}>
                Preset: {p.label}
              </option>
            ))}
          </select>
          <button type="button" className="save-run-btn" onClick={reset} disabled={!custom}>
            Reset to default
          </button>
          <button type="button" className="cdp-icon-btn" aria-label="Close score weights" onClick={onClose}>
            <XIcon />
          </button>
        </div>
      </div>

      <div className="weights-sliders">
        {WEIGHT_KEYS.map((k) => {
          const id = `weight-${k}`;
          return (
            <div key={k} className="weights-slider-row">
              <label htmlFor={id} className="weights-slider-label">
                {WEIGHT_LABELS[k]}
              </label>
              <input
                id={id}
                type="range"
                min={0}
                max={100}
                step={1}
                value={weights[k]}
                onChange={(e) => setWeight(k, Number(e.target.value))}
                aria-valuetext={`${weights[k]} percent`}
              />
              <span className="weights-slider-value" aria-hidden="true">
                {weights[k]}%
              </span>
            </div>
          );
        })}
      </div>

      <p className="weights-note">
        Total 100%. Moving one slider rebalances the others. Default is{" "}
        {WEIGHT_KEYS.map((k) => DEFAULT_WEIGHTS[k]).join(" / ")}. Sites that meet all protocol requirements stay ranked
        first, and a site's missing scores don't count against it (their weight is shared across its other scores).
      </p>
    </section>
  );
}
