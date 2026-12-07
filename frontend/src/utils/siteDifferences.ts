/**
 * Runner-up sites and plain-English differences vs the #1 site (UI-053).
 */
import type { ComponentScores, EnrollmentForecast, FinalResult, RankingRow, RequirementCheck } from "../types";

/** The fields used to compare two sites. */
export interface ComparableSite {
  siteId: string;
  score: number;
  components: ComponentScores;
  riskLevel: "Low" | "Medium" | "High";
  requirementChecks: RequirementCheck[];
  enrollmentForecast: EnrollmentForecast | null;
}

export interface SiteDifference {
  text: string;
  /** From the runner-up's point of view vs #1. */
  tone: "better" | "worse";
  /** Used to order differences, largest first. */
  weight: number;
}

export interface RunnerUp {
  row: RankingRow;
  /** Score points behind #1 (positive = lower than #1). */
  gap: number;
  differences: SiteDifference[];
}

/** Score gap under which #1 and #2 are treated as a close call. */
export const CLOSE_CALL_POINTS = 3;
/** Smallest score-part difference worth mentioning. */
const MIN_PART_DIFF = 5;

const PARTS: { key: keyof ComponentScores; label: string; better: string; worse: string }[] = [
  { key: "recruitment", label: "Recruitment", better: "Better recruitment", worse: "Weaker recruitment" },
  { key: "quality", label: "Quality", better: "Higher quality", worse: "Lower quality" },
  { key: "retention", label: "Retention", better: "Better retention", worse: "Weaker retention" },
  { key: "diversity", label: "Diversity", better: "More diverse population", worse: "Less diverse population" },
  { key: "cost", label: "Cost efficiency", better: "More cost-efficient", worse: "Less cost-efficient" },
];

export const SCORE_PARTS = PARTS.map(({ key, label }) => ({ key, label }));

const RISK_ORDER = { Low: 1, Medium: 2, High: 3 } as const;

const num = (v: number | null | undefined): number | null =>
  v === null || v === undefined || Number.isNaN(Number(v)) ? null : Number(v);

/** The #1 site as a comparable record; forecast comes from its ranking row when available. */
export function comparableFromFinal(top: FinalResult, ranking: RankingRow[] | null): ComparableSite {
  const row = ranking?.find((r) => r.siteId === top.siteId);
  return {
    siteId: top.siteId,
    score: top.score,
    components: top.components,
    riskLevel: top.riskLevel,
    requirementChecks: top.requirementChecks,
    enrollmentForecast: row?.enrollmentForecast ?? null,
  };
}

/** Up to 3 plain-English differences of `other` compared with `top`. */
export function siteDifferences(top: ComparableSite, other: ComparableSite, limit = 3): SiteDifference[] {
  const out: SiteDifference[] = [];

  const failTop = top.requirementChecks.filter((c) => !c.pass).length;
  const failed = other.requirementChecks.filter((c) => !c.pass);
  if (failed.length > failTop) {
    const extra = failed.length - failTop;
    const names = failed.map((c) => c.criterion).slice(0, 2).join(", ");
    out.push({ text: `Misses ${extra} more requirement${extra === 1 ? "" : "s"} (${names})`, tone: "worse", weight: 1000 });
  } else if (failed.length < failTop) {
    out.push({ text: "Meets more protocol requirements", tone: "better", weight: 1000 });
  }

  const rd = RISK_ORDER[other.riskLevel] - RISK_ORDER[top.riskLevel];
  if (rd !== 0) {
    out.push({
      text: rd < 0 ? `Lower risk (${other.riskLevel})` : `Higher risk (${other.riskLevel})`,
      tone: rd < 0 ? "better" : "worse",
      weight: 500 + Math.abs(rd),
    });
  }

  for (const p of PARTS) {
    const a = num(top.components[p.key]);
    const b = num(other.components[p.key]);
    if (a === null && b !== null) {
      out.push({ text: `Has ${p.label.toLowerCase()} data (#1 doesn't)`, tone: "better", weight: 10 });
      continue;
    }
    if (b === null && a !== null) {
      out.push({ text: `No ${p.label.toLowerCase()} data`, tone: "worse", weight: 10 });
      continue;
    }
    if (a === null || b === null) continue;
    const d = Math.round(b - a);
    if (Math.abs(d) >= MIN_PART_DIFF) {
      out.push({ text: `${d > 0 ? p.better : p.worse} (${d > 0 ? "+" : "−"}${Math.abs(d)})`, tone: d > 0 ? "better" : "worse", weight: Math.abs(d) });
    }
  }

  const ma = top.enrollmentForecast?.estimatedMonthsToTarget;
  const mb = other.enrollmentForecast?.estimatedMonthsToTarget;
  if (ma !== undefined && mb !== undefined && ma !== null && mb !== null) {
    const d = Math.round(mb - ma);
    if (Math.abs(d) >= 1) {
      out.push({
        text: d < 0 ? `Faster to target (−${Math.abs(d)} month${Math.abs(d) === 1 ? "" : "s"})` : `Slower to target (+${d} month${d === 1 ? "" : "s"})`,
        tone: d < 0 ? "better" : "worse",
        weight: Math.abs(d) * 4,
      });
    }
  }

  return out.sort((x, y) => y.weight - x.weight).slice(0, limit);
}

/**
 * Next-best sites after the #1 site: same trial status, ranking order
 * (sites meeting all requirements first, then score), #1 excluded.
 */
export function deriveRunnerUps(
  ranking: RankingRow[] | null,
  top: FinalResult,
  status: string | null,
  limit = 3,
): RunnerUp[] {
  if (!ranking?.some((r) => r.siteId === top.siteId)) return [];
  const want = (status ?? "").toUpperCase();
  const topCmp = comparableFromFinal(top, ranking);
  return ranking
    .filter((r) => r.siteId !== top.siteId && (!want || (r.status ?? "").toUpperCase() === want))
    .slice(0, limit)
    .map((row) => ({
      row,
      gap: Math.round((top.score - row.score) * 10) / 10,
      differences: siteDifferences(topCmp, row),
    }));
}

/** "#2 is within 3 points and meets the same requirements". */
export function isCloseCall(top: FinalResult, first: RunnerUp | undefined): boolean {
  if (!first) return false;
  const topFails = top.requirementChecks.filter((c) => !c.pass).length;
  const fails = first.row.requirementChecks.filter((c) => !c.pass).length;
  return Math.abs(first.gap) < CLOSE_CALL_POINTS && fails <= topFails;
}
