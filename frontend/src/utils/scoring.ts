/**
 * Client-side site scoring, used for "what-if" weights (UI-050).
 *
 * Mirrors backend/src/pipeline/scoring.ts (scoreSites) and the ranking order in
 * backend/src/pipeline/runPipeline.ts:
 *   score = Σ(component × weight) / Σ(weights of components that have data)
 *   order = sites meeting all protocol requirements first, then highest score.
 * Keep the two in sync if the backend formula changes.
 */
import type { ComponentScores, RankingRow } from "../types";

export type WeightKey = keyof ComponentScores;
/** Weights in whole percent; always sum to 100. */
export type ScoreWeights = Record<WeightKey, number>;

export const WEIGHT_KEYS: WeightKey[] = ["recruitment", "quality", "retention", "diversity", "cost"];

export const WEIGHT_LABELS: Record<WeightKey, string> = {
  recruitment: "Recruitment",
  quality: "Quality",
  retention: "Retention",
  diversity: "Diversity",
  cost: "Cost",
};

/** Same as DECK_WEIGHTS in the backend (35/25/20/10/10). */
export const DEFAULT_WEIGHTS: ScoreWeights = {
  recruitment: 35,
  quality: 25,
  retention: 20,
  diversity: 10,
  cost: 10,
};

export const WEIGHT_PRESETS: { id: string; label: string; weights: ScoreWeights }[] = [
  { id: "default", label: "Default", weights: DEFAULT_WEIGHTS },
  { id: "recruitment", label: "Recruitment-focused", weights: { recruitment: 50, quality: 20, retention: 15, diversity: 5, cost: 10 } },
  { id: "diversity", label: "Diversity-focused", weights: { recruitment: 30, quality: 20, retention: 15, diversity: 25, cost: 10 } },
  { id: "cost", label: "Cost-focused", weights: { recruitment: 30, quality: 20, retention: 15, diversity: 5, cost: 30 } },
  { id: "quality", label: "Quality-focused", weights: { recruitment: 30, quality: 40, retention: 15, diversity: 5, cost: 10 } },
];

export function isDefaultWeights(w: ScoreWeights): boolean {
  return WEIGHT_KEYS.every((k) => w[k] === DEFAULT_WEIGHTS[k]);
}

export function weightsLabel(w: ScoreWeights): string {
  const parts = WEIGHT_KEYS.map((k) => `${WEIGHT_LABELS[k]} ${w[k]}%`).join(", ");
  return isDefaultWeights(w) ? `${parts} (default)` : `${parts} (custom)`;
}

function present(v: number | null | undefined): v is number {
  return v !== null && v !== undefined && !Number.isNaN(Number(v));
}

/** Weighted average over the components that have data, rounded to 1 decimal. */
export function computeScore(components: ComponentScores, w: ScoreWeights): number {
  let sum = 0;
  let weight = 0;
  for (const k of WEIGHT_KEYS) {
    const v = components[k];
    if (!present(v) || w[k] <= 0) continue;
    // Fractions (0.35) rather than percents, to match the backend's arithmetic exactly.
    const f = w[k] / 100;
    sum += Number(v) * f;
    weight += f;
  }
  return weight === 0 ? 0 : Math.round((sum / weight) * 10) / 10;
}

/**
 * Weight each component actually carries for this site, in percent: weight of
 * components with no data is shared out across the ones that have data.
 */
export function effectiveWeights(components: ComponentScores, w: ScoreWeights): Record<WeightKey, number | null> {
  const available = WEIGHT_KEYS.filter((k) => present(components[k]) && w[k] > 0);
  const total = available.reduce((n, k) => n + w[k], 0);
  const out = {} as Record<WeightKey, number | null>;
  for (const k of WEIGHT_KEYS) {
    out[k] = available.includes(k) && total > 0 ? Math.round((w[k] / total) * 1000) / 10 : null;
  }
  return out;
}

// O-13: a site's requirement checks don't change while weights move, so
// "meets requirements" is worked out once per ranking row and reused.
const meetsCache = new WeakMap<RankingRow, boolean>();
function meetsAll(r: RankingRow): boolean {
  let v = meetsCache.get(r);
  if (v === undefined) {
    v = r.requirementChecks.every((c) => c.pass);
    meetsCache.set(r, v);
  }
  return v;
}

function compareForRanking(a: { meets: boolean; score: number; base: number }, b: { meets: boolean; score: number; base: number }) {
  if (a.meets !== b.meets) return a.meets ? -1 : 1;
  if (b.score !== a.score) return b.score - a.score;
  return a.base - b.base; // ties keep the default order
}

export interface WeightedRow extends RankingRow {
  /** Score with the default weights (as returned by the backend). */
  defaultScore: number;
  /** Position (0-based) in the default ranking. */
  defaultPosition: number;
  /** Positions moved vs the default ranking: positive = moved up. */
  rankChange: number;
}

/**
 * Re-scores and re-orders the ranking with the given weights. With default
 * weights the backend's scores and order are kept exactly.
 */
export function rankWithWeights(ranking: RankingRow[], w: ScoreWeights): WeightedRow[] {
  if (isDefaultWeights(w)) {
    return ranking.map((r, i) => ({ ...r, defaultScore: r.score, defaultPosition: i, rankChange: 0 }));
  }
  const scored = ranking.map((r, base) => ({
    row: r,
    base,
    meets: meetsAll(r),
    score: computeScore(r.components, w),
  }));
  scored.sort(compareForRanking);
  return scored.map((s, i) => ({
    ...s.row,
    score: s.score,
    defaultScore: s.row.score,
    defaultPosition: s.base,
    rankChange: s.base - i,
  }));
}

/**
 * The site that would rank first with these weights: same result as
 * rankWithWeights(ranking, w)[0], in one pass without sorting (O-13).
 */
export function topWithWeights(ranking: RankingRow[], w: ScoreWeights): RankingRow | null {
  if (ranking.length === 0) return null;
  if (isDefaultWeights(w)) return ranking[0];
  let best: { row: RankingRow; base: number; meets: boolean; score: number } | null = null;
  ranking.forEach((r, base) => {
    const cand = { row: r, base, meets: meetsAll(r), score: computeScore(r.components, w) };
    if (!best || compareForRanking(cand, best) < 0) best = cand;
  });
  return best ? (best as { row: RankingRow }).row : null;
}

/**
 * Rank shown and movement vs the default order, measured within `list` (the
 * rows the user sees, already in weighted order). Same numbers as counting,
 * for each row, the rows with a smaller default position, but in one sort
 * instead of a scan per row (O-13).
 */
export function withRankMovement<T extends { defaultPosition: number }>(
  list: T[],
): (T & { rank: number; rankChange: number })[] {
  const byDefault = list.map((r) => r.defaultPosition).sort((a, b) => a - b);
  const defaultRankOf = new Map<number, number>();
  byDefault.forEach((pos, i) => defaultRankOf.set(pos, i + 1));
  return list.map((r, i) => ({
    ...r,
    rank: i + 1,
    rankChange: (defaultRankOf.get(r.defaultPosition) ?? i + 1) - (i + 1),
  }));
}

/**
 * Sets one weight and rebalances the others proportionally so the total stays
 * 100 (whole numbers, largest-remainder rounding).
 */
export function rebalance(w: ScoreWeights, key: WeightKey, value: number): ScoreWeights {
  const v = Math.max(0, Math.min(100, Math.round(value)));
  const others = WEIGHT_KEYS.filter((k) => k !== key);
  const remaining = 100 - v;
  const otherTotal = others.reduce((n, k) => n + w[k], 0);
  const raw = others.map((k) => ({
    k,
    exact: otherTotal > 0 ? (w[k] / otherTotal) * remaining : remaining / others.length,
  }));
  const floors = raw.map((r) => ({ ...r, val: Math.floor(r.exact), frac: r.exact - Math.floor(r.exact) }));
  let left = remaining - floors.reduce((n, r) => n + r.val, 0);
  floors.sort((a, b) => b.frac - a.frac);
  for (const r of floors) {
    if (left <= 0) break;
    r.val += 1;
    left -= 1;
  }
  const next = { ...w, [key]: v } as ScoreWeights;
  for (const r of floors) next[r.k] = r.val;
  return next;
}
