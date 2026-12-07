import { useId, useState } from "react";
import type { RunnerUp, ComparableSite } from "../../utils/siteDifferences";
import { CLOSE_CALL_POINTS, SCORE_PARTS } from "../../utils/siteDifferences";
import { MailIcon, AppIcon } from "../ui/Icons";

const RISK_ORDER = { Low: 1, Medium: 2, High: 3 } as const;

function statusText(s: string | null): string {
  if (!s) return "Unknown status";
  if (s.toUpperCase() === "NOT_YET_RECRUITING") return "Recruiting not yet started";
  return s
    .toLowerCase()
    .split("_")
    .map((w) => (w[0]?.toUpperCase() ?? "") + w.slice(1))
    .join(" ");
}

/** "✓" marks the better value; equal values get no mark. Lower is better when `lowerBetter`. */
function Cell({ value, other, lowerBetter = false, suffix = "" }: { value: number | null; other: number | null; lowerBetter?: boolean; suffix?: string }) {
  if (value === null) return <td className="ef-muted">No data</td>;
  const better = other !== null && (lowerBetter ? value < other : value > other);
  return (
    <td className={better ? "runner-better" : undefined}>
      {Math.round(value * 10) / 10}
      {suffix}
      {better && (
        <>
          {" "}
          <span aria-hidden="true"><AppIcon name="check" /></span>
          <span className="sr-only">(better)</span>
        </>
      )}
    </td>
  );
}

/** One next-best site, with the main differences vs #1 and an expandable side-by-side comparison. */
export default function RunnerUpCard({
  runner,
  position,
  top,
  topName,
  onDraft,
  draftLabel,
  draftLoading,
  onViewRanking,
}: {
  runner: RunnerUp;
  /** 2, 3, 4… position among the recommendation and its alternates. */
  position: number;
  top: ComparableSite;
  topName: string;
  onDraft: () => void;
  draftLabel: string;
  draftLoading: boolean;
  onViewRanking: () => void;
}) {
  const { row, gap, differences } = runner;
  const [open, setOpen] = useState(false);
  const panelId = useId();
  const met = row.requirementChecks.filter((c) => c.pass).length;
  const total = row.requirementChecks.length;
  const failed = row.requirementChecks.filter((c) => !c.pass).map((c) => c.criterion);
  const f = row.enrollmentForecast;
  const tf = top.enrollmentForecast;
  const close = Math.abs(gap) < CLOSE_CALL_POINTS;
  const topMet = top.requirementChecks.filter((c) => c.pass).length;

  return (
    <article className="runner-card" aria-labelledby={`${panelId}-name`}>
      <header className="runner-head">
        <span className="ranking-rank-badge">#{position}</span>
        <div className="runner-id">
          <div className="runner-name" id={`${panelId}-name`}>{row.siteName}</div>
          <div className="ef-muted">
            {row.region} · {statusText(row.status)}
          </div>
        </div>
        <div className="runner-score">
          {row.score}
          <span className="ranking-card-score-max">/100</span>
          <div className={`runner-gap${close ? " runner-gap--close" : ""}`}>
            {gap === 0 ? "Same score as #1" : gap > 0 ? `−${gap} vs #1` : `+${Math.abs(gap)} vs #1`}
            {close && gap !== 0 && " · very close"}
          </div>
        </div>
      </header>

      <div className="runner-facts">
        <span className={`badge ${met === total ? "low" : "medium"}`}>
          {met}/{total} requirements{failed.length ? ` · misses ${failed.slice(0, 2).join(", ")}` : ""}
        </span>
        <span className={`badge ${row.riskLevel.toLowerCase()}`}>{row.riskLevel} risk</span>
        <span className="ef-muted">
          {f ? `Expected ${f.expectedEnrollment} / ${f.targetSampleSize} · ~${f.estimatedMonthsToTarget} mo to target` : "No enrollment forecast"}
        </span>
      </div>

      {differences.length > 0 ? (
        <ul className="runner-diffs" aria-label={`How ${row.siteName} differs from #1`}>
          {differences.map((d) => (
            <li key={d.text} className={`runner-diff runner-diff--${d.tone}`}>
              <span aria-hidden="true"><AppIcon name={d.tone === "better" ? "arrowUp" : "arrowDown"} /></span> {d.text}
              <span className="sr-only">{d.tone === "better" ? " (better than #1)" : " (worse than #1)"}</span>
            </li>
          ))}
        </ul>
      ) : (
        <p className="ef-muted runner-diffs-none">Very similar to #1 on every measure.</p>
      )}

      <div className="runner-actions">
        <button type="button" className="hub-link" aria-expanded={open} aria-controls={panelId} onClick={() => setOpen((v) => !v)}>
          {open ? "Hide comparison" : "Compare with #1"}
        </button>
        <button type="button" className="save-run-btn" onClick={onDraft} disabled={draftLoading}>
          {draftLoading ? <span className="spinner" /> : <MailIcon className="btn-icon" />}
          {draftLabel}
        </button>
        <button type="button" className="hub-link hub-link--muted" onClick={onViewRanking}>
          View in Ranking
        </button>
      </div>

      {open && (
        <div id={panelId} className="table-scroll runner-compare">
          <table className="cdp-table">
            <caption className="sr-only">
              {row.siteName} compared with {topName}. A check mark shows the better value.
            </caption>
            <thead>
              <tr>
                <th>Measure</th>
                <th>#1 {topName}</th>
                <th>
                  #{position} {row.siteName}
                </th>
              </tr>
            </thead>
            <tbody>
              <tr>
                <td>Overall score</td>
                <Cell value={top.score} other={row.score} />
                <Cell value={row.score} other={top.score} />
              </tr>
              {SCORE_PARTS.map((p) => {
                const a = top.components[p.key];
                const b = row.components[p.key];
                return (
                  <tr key={p.key}>
                    <td>{p.label}</td>
                    <Cell value={a ?? null} other={b ?? null} />
                    <Cell value={b ?? null} other={a ?? null} />
                  </tr>
                );
              })}
              <tr>
                <td>Requirements met</td>
                <Cell value={topMet} other={met} suffix={`/${top.requirementChecks.length}`} />
                <Cell value={met} other={topMet} suffix={`/${total}`} />
              </tr>
              <tr>
                <td>Months to target</td>
                <Cell value={tf?.estimatedMonthsToTarget ?? null} other={f?.estimatedMonthsToTarget ?? null} lowerBetter />
                <Cell value={f?.estimatedMonthsToTarget ?? null} other={tf?.estimatedMonthsToTarget ?? null} lowerBetter />
              </tr>
              <tr>
                <td>Risk level</td>
                <td className={RISK_ORDER[top.riskLevel] < RISK_ORDER[row.riskLevel] ? "runner-better" : undefined}>
                  {top.riskLevel}
                  {RISK_ORDER[top.riskLevel] < RISK_ORDER[row.riskLevel] && <> <span aria-hidden="true"><AppIcon name="check" /></span><span className="sr-only">(better)</span></>}
                </td>
                <td className={RISK_ORDER[row.riskLevel] < RISK_ORDER[top.riskLevel] ? "runner-better" : undefined}>
                  {row.riskLevel}
                  {RISK_ORDER[row.riskLevel] < RISK_ORDER[top.riskLevel] && <> <span aria-hidden="true"><AppIcon name="check" /></span><span className="sr-only">(better)</span></>}
                </td>
              </tr>
            </tbody>
          </table>
        </div>
      )}
    </article>
  );
}
