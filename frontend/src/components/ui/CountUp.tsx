import { useCountUp } from "../../hooks/useCountUp";

/**
 * Whole-number count-up for KPI values. It animates once when it mounts and
 * eases to the new value if `value` changes later. Reduced motion shows the
 * final number immediately.
 */
export default function CountUp({
  value,
  duration,
  className,
}: {
  value: number;
  duration?: number;
  className?: string;
}) {
  const shown = useCountUp(value, duration);
  return <span className={className}>{Math.round(shown).toLocaleString()}</span>;
}