/**
 * Small presentational primitives shared by the CDP screens. They build on
 * the app's existing tokens/classes (.card, .badge, .chip, .phase-pill…) so
 * the CDP module inherits the current design language.
 */
import {  useRef, useState, type ReactNode } from "react";
import type { EvidenceStatus, Severity } from "../../types/cdp";
import { AppIcon } from "../ui/Icons";

export function CdpSection({
  title,
  subtitle,
  icon,
  actions,
  children,
  className = "",
}: {
  title: string;
  subtitle?: string;
  icon?: ReactNode;
  actions?: ReactNode;
  children: ReactNode;
  className?: string;
}) {
  return (
    <section className={`cdp-section ${className}`}>
      <header className="cdp-section-head">
        <div className="cdp-section-title-wrap">
          {icon && <span className="cdp-section-icon" aria-hidden="true">{icon}</span>}
          <div>
            <h3 className="cdp-section-title">{title}</h3>
            {subtitle && <p className="cdp-section-subtitle">{subtitle}</p>}
          </div>
        </div>
        {actions && <div className="cdp-section-actions">{actions}</div>}
      </header>
      {children}
    </section>
  );
}

export function KpiInputCard({
  label,
  value,
  unit,
  hint,
  min = 0,
  onChange,
}: {
  label: string;
  value: number | "";
  unit?: string;
  hint?: string;
  min?: number;
  onChange: (v: number | "") => void;
}) {
  return (
    <label className="cdp-kpi cdp-kpi--input">
      <span className="cdp-kpi-label">{label}</span>
      <span className="cdp-kpi-value-row">
        <input
          type="number"
          min={min}
          className="cdp-kpi-input"
          value={value}
          placeholder="—"
          onChange={(e) => onChange(e.target.value === "" ? "" : Math.max(min, Number(e.target.value)))}
        />
        {unit && <span className="cdp-kpi-unit">{unit}</span>}
      </span>
      {hint && <span className="cdp-kpi-hint">{hint}</span>}
    </label>
  );
}

export function KpiStat({
  label,
  value,
  unit,
  hint,
  tone = "neutral",
}: {
  label: string;
  value: ReactNode;
  unit?: string;
  hint?: ReactNode;
  tone?: "neutral" | "good" | "warn" | "bad" | "accent";
}) {
  return (
    <div className={`cdp-kpi cdp-kpi--${tone}`}>
      <span className="cdp-kpi-label">{label}</span>
      <span className="cdp-kpi-value-row">
        <span className="cdp-kpi-value">{value}</span>
        {unit && <span className="cdp-kpi-unit">{unit}</span>}
      </span>
      {hint && <span className="cdp-kpi-hint">{hint}</span>}
    </div>
  );
}

export function scoreTone(score: number, inverted = false): "good" | "warn" | "bad" {
  const s = inverted ? 100 - score : score;
  return s >= 67 ? "good" : s >= 40 ? "warn" : "bad";
}

export function ScoreBar({
  label,
  value,
  inverted = false,
  caption,
  title,
}: {
  label: string;
  value: number | null;
  inverted?: boolean;
  caption?: string;
  title?: string;
}) {
  const tone = value === null ? "none" : scoreTone(value, inverted);
  return (
    <div className="cdp-scorebar" title={title}>
      <div className="cdp-scorebar-head">
        <span className="cdp-scorebar-label">{label}</span>
        <span className="cdp-scorebar-value">{value === null ? "—" : Math.round(value)}</span>
      </div>
      <div className="cdp-scorebar-track">
        {value !== null && (
          <span className={`cdp-scorebar-fill cdp-tone-${tone}`} style={{ width: `${Math.max(2, value)}%` }} />
        )}
      </div>
      {caption && <div className="cdp-scorebar-caption">{caption}</div>}
    </div>
  );
}

const EVIDENCE_META: Record<EvidenceStatus, { icon: ReactNode; label: string; cls: string }> = {
  available: { icon: <AppIcon name="check" />, label: "Available", cls: "low" },
  limited: { icon: <AppIcon name="alert" />, label: "Limited", cls: "medium" },
  missing: { icon: <AppIcon name="x" />, label: "Missing", cls: "high" },
};

export function EvidenceStatusBadge({ status }: { status: EvidenceStatus }) {
  const m = EVIDENCE_META[status];
  return (
    <span className={`badge ${m.cls} cdp-status-badge`}>
      <span aria-hidden="true">{m.icon}</span> {m.label}
    </span>
  );
}

export function SeverityBadge({ severity }: { severity: Severity }) {
  return <span className={`badge ${severity.toLowerCase()}`}>{severity}</span>;
}

export function AiSourceChip({ llm }: { llm: string | undefined }) {
  if (!llm) return null;
  const isAi = llm !== "heuristic" && llm !== "mock";
  return (
    <span
      className={`cdp-source-chip${isAi ? " cdp-source-chip--ai" : ""}`}
      title={isAi ? `Generated with ${llm}` : "Rule-based engine (no LLM configured or LLM unavailable)"}
    >
      {isAi ? <><AppIcon name="sparkle" /> AI-generated</> : "Rule-based"}
    </span>
  );
}

/**
 * AI processing loader. Progress is indeterminate on purpose: the server does
 * not report stages, so we never show an invented percentage or fake step
 * ticks (UI-034). `steps` lists what the action covers; `stage` (optional)
 * names the step that is really running. Pass `onCancel` to show a Cancel
 * button (UI-035).
 */
export function AiProgress({
  title,
  steps,
  active,
  stage,
  onCancel,
}: {
  title: string;
  steps?: string[];
  active: boolean;
  stage?: string | null;
  onCancel?: () => void;
}) {
  if (!active) return null;
  return (
    <div className="cdp-ai-progress" role="status" aria-live="polite">
      <div className="cdp-ai-progress-head">
        <span className="cdp-ai-orb" aria-hidden="true" />
        <span className="cdp-ai-progress-title">{title}</span>
        {onCancel && (
          <button type="button" className="btn-secondary cdp-ai-cancel" onClick={onCancel}>
            Cancel
          </button>
        )}
      </div>
      <div className="cdp-ai-progress-track cdp-ai-progress-track--indeterminate" aria-hidden="true">
        <span className="cdp-ai-progress-fill" />
      </div>
      {stage && <p className="cdp-ai-stage">{stage}</p>}
      {steps && steps.length > 0 && (
        <p className="cdp-ai-includes">This covers: {steps.join(" · ")}</p>
      )}
    </div>
  );
}

let listKeyCounter = 0;
const newListKey = () => `list-item-${++listKeyCounter}`;

export function ListEditor({
  items,
  onChange,
  placeholder,
  emptyLabel = "None yet",
}: {
  items: string[];
  onChange: (items: string[]) => void;
  placeholder: string;
  emptyLabel?: string;
}) {
  const [draft, setDraft] = useState("");
  // One stable key per row. Keys are not derived from the text, so typing in a
  // row doesn't change its key and React keeps the same input (focus is kept).
  const keysRef = useRef<string[]>([]);
  if (keysRef.current.length !== items.length) {
    // Rows were replaced from outside (e.g. sample load or reset): give them new keys.
    keysRef.current = items.map(() => newListKey());
  }
  function add() {
    const v = draft.trim();
    if (!v) return;
    keysRef.current = [...keysRef.current, newListKey()];
    onChange([...items, v]);
    setDraft("");
  }
  function removeAt(i: number) {
    keysRef.current = keysRef.current.filter((_, j) => j !== i);
    onChange(items.filter((_, j) => j !== i));
  }
  return (
    <div className="cdp-list-editor">
      {items.length === 0 ? (
        <p className="cdp-muted">{emptyLabel}</p>
      ) : (
        <ul className="cdp-list">
          {items.map((it, i) => (
            <li key={keysRef.current[i]} className="cdp-list-item">
              <input
                className="cdp-inline-input"
                value={it}
                onChange={(e) => onChange(items.map((x, j) => (j === i ? e.target.value : x)))}
                aria-label={`Item ${i + 1}`}
              />
              <button
                type="button"
                className="cdp-icon-btn"
                aria-label="Remove"
                onClick={() => removeAt(i)}
              >
                ×
              </button>
            </li>
          ))}
        </ul>
      )}
      <div className="cdp-list-add">
        <input
          className="cdp-inline-input"
          value={draft}
          placeholder={placeholder}
          onChange={(e) => setDraft(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter") {
              e.preventDefault();
              add();
            }
          }}
        />
        <button type="button" className="save-run-btn" onClick={add} disabled={!draft.trim()}>
          + Add
        </button>
      </div>
    </div>
  );
}

/** Minimal responsive SVG line chart (no chart library dependency). */
export function LineChart({
  series,
  xLabel,
  yMax,
  targetLine,
  height = 220,
  markers = [],
}: {
  series: { name: string; color: string; dashed?: boolean; points: { x: number; y: number }[] }[];
  xLabel?: string;
  yMax?: number;
  targetLine?: { y: number; label: string };
  height?: number;
  markers?: { x: number; label: string }[];
}) {
  const W = 640;
  const H = height;
  const pad = { l: 44, r: 16, t: 14, b: 30 };
  const all = series.flatMap((s) => s.points);
  const xMax = Math.max(1, ...all.map((p) => p.x));
  const yTop = Math.max(1, yMax ?? 0, targetLine?.y ?? 0, ...all.map((p) => p.y)) * 1.08;
  const sx = (x: number) => pad.l + (x / xMax) * (W - pad.l - pad.r);
  const sy = (y: number) => H - pad.b - (y / yTop) * (H - pad.t - pad.b);
  const yTicks = [0, 0.25, 0.5, 0.75, 1].map((f) => Math.round(yTop * f));
  const xStep = Math.max(1, Math.ceil(xMax / 8));

  return (
    <svg viewBox={`0 0 ${W} ${H}`} className="cdp-linechart" role="img" aria-label="Enrollment forecast chart">
      {yTicks.map((t) => (
        <g key={t}>
          <line x1={pad.l} x2={W - pad.r} y1={sy(t)} y2={sy(t)} className="cdp-chart-grid" />
          <text x={pad.l - 6} y={sy(t) + 4} className="cdp-chart-axis" textAnchor="end">
            {t.toLocaleString()}
          </text>
        </g>
      ))}
      {Array.from({ length: Math.floor(xMax / xStep) + 1 }, (_, i) => i * xStep).map((x) => (
        <text key={x} x={sx(x)} y={H - 10} className="cdp-chart-axis" textAnchor="middle">
          {x}
        </text>
      ))}
      {xLabel && (
        <text x={W - pad.r} y={H - 10} className="cdp-chart-axis" textAnchor="end" dx={0} dy={-12}>
          {xLabel}
        </text>
      )}
      {targetLine && (
        <g>
          <line x1={pad.l} x2={W - pad.r} y1={sy(targetLine.y)} y2={sy(targetLine.y)} className="cdp-chart-target" />
          <text x={pad.l + 6} y={sy(targetLine.y) - 6} className="cdp-chart-target-label">
            {targetLine.label}
          </text>
        </g>
      )}
      {markers.map((m) => (
        <g key={m.label}>
          <line x1={sx(m.x)} x2={sx(m.x)} y1={pad.t} y2={H - pad.b} className="cdp-chart-marker" />
          <text x={sx(m.x) + 4} y={pad.t + 10} className="cdp-chart-marker-label">
            {m.label}
          </text>
        </g>
      ))}
      {series.map((s) => (
        <polyline
          key={s.name}
          fill="none"
          stroke={s.color}
          strokeWidth={2.5}
          strokeDasharray={s.dashed ? "6 5" : undefined}
          strokeLinejoin="round"
          points={s.points.map((p) => `${sx(p.x)},${sy(p.y)}`).join(" ")}
        />
      ))}
    </svg>
  );
}

export function CdpEmpty({ title, detail, action }: { title: string; detail?: string; action?: ReactNode }) {
  return (
    <div className="cdp-empty">
      <div className="empty-state-icon" aria-hidden="true"><AppIcon name="sparkle" /></div>
      <div className="empty-state-title">{title}</div>
      {detail && <div className="empty-state-detail">{detail}</div>}
      {action && <div style={{ marginTop: 14 }}>{action}</div>}
    </div>
  );
}