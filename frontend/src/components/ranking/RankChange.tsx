import { AppIcon } from "../ui/Icons";
/** "▲2" / "▼1" movement vs the default-weight ranking (UI-050). Renders nothing when unchanged. */
export default function RankChange({ change }: { change: number }) {
  if (!change) return null;
  const up = change > 0;
  const n = Math.abs(change);
  return (
    <span
      className={`rank-change ${up ? "rank-change--up" : "rank-change--down"}`}
      title={`${up ? "Up" : "Down"} ${n} place${n === 1 ? "" : "s"} vs default weights`}
    >
      <span aria-hidden="true"><AppIcon name={up ? "arrowUp" : "arrowDown"} />{n}</span>
      <span className="sr-only">{`${up ? "up" : "down"} ${n} vs default weights`}</span>
    </span>
  );
}