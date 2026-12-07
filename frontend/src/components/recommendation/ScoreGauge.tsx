import { useId } from "react";
import { useCountUp } from "../../hooks/useCountUp";

export function scoreBand(value: number): "good" | "mid" | "bad" {
  if (value >= 80) return "good";
  if (value >= 60) return "mid";
  return "bad";
}

/**
 * Gradient stops per band. The arc starts with a lighter tint and ends in the
 * band colour, so the ring reads as a finished gradient rather than a flat stroke.
 */
const BAND_GRADIENT: Record<ReturnType<typeof scoreBand>, [string, string]> = {
  good: ["#4ade80", "#16a34a"],
  mid: ["#fcd34d", "#f59e0b"],
  bad: ["#f87171", "#dc2626"],
};

const ANIMATION_MS = 900;

export default function ScoreGauge({ score, size = 128 }: { score: number; size?: number }) {
  const stroke = 12;
  const radius = (size - stroke) / 2;
  const circumference = 2 * Math.PI * radius;
  const clamped = Math.max(0, Math.min(100, score));
  // One eased value drives both the arc and the centre number, so they stay in step.
  const shown = useCountUp(clamped, ANIMATION_MS);
  const offset = circumference * (1 - shown / 100);
  const [from, to] = BAND_GRADIENT[scoreBand(clamped)];
  const gradientId = `score-gauge-grad-${useId().replace(/:/g, "")}`;

  return (
    <svg
      width={size}
      height={size}
      viewBox={`0 0 ${size} ${size}`}
      className="score-gauge"
      role="img"
      aria-label={`Score ${Math.round(clamped)} out of 100`}
    >
      <defs>
        <linearGradient id={gradientId} x1="0%" y1="0%" x2="100%" y2="100%">
          <stop offset="0%" stopColor={from} />
          <stop offset="100%" stopColor={to} />
        </linearGradient>
      </defs>
      <circle
        cx={size / 2}
        cy={size / 2}
        r={radius}
        fill="none"
        stroke="var(--border)"
        strokeWidth={stroke}
      />
      <circle
        cx={size / 2}
        cy={size / 2}
        r={radius}
        fill="none"
        stroke={`url(#${gradientId})`}
        strokeWidth={stroke}
        strokeLinecap={shown >= 0.5 ? "round" : "butt"}
        strokeDasharray={circumference}
        strokeDashoffset={offset}
        transform={`rotate(-90 ${size / 2} ${size / 2})`}
      />
      <text
        x="50%"
        y="47%"
        textAnchor="middle"
        dominantBaseline="middle"
        className="score-gauge-value"
      >
        {Math.round(shown)}
      </text>
      <text
        x="50%"
        y="65%"
        textAnchor="middle"
        dominantBaseline="middle"
        className="score-gauge-label"
      >
        OUT OF 100
      </text>
    </svg>
  );
}