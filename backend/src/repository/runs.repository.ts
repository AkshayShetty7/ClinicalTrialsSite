import { requirePool } from "../db.js";
import type { SaveRunInput, SavedRunSummary } from "../types.js";

function toNullableNumber(value: unknown): number | null {
  if (value === null || value === undefined) return null;
  const n = typeof value === "number" ? value : Number(value);
  return Number.isFinite(n) ? n : null;
}

/**
 * O-50: the runs tables are created from backend/schema.sql (not on first use),
 * so only the indexes are ensured here, once per process. Best-effort: if a
 * table is missing or the role can't create indexes, behaviour is unchanged.
 */
let runIndexesEnsured: Promise<void> | null = null;

function ensureRunIndexes(): Promise<void> {
  if (!runIndexesEnsured) {
    runIndexesEnsured = (async () => {
      const db = requirePool();
      // getRun: where run_id = $1 order by rank
      await db.query(`create index if not exists trial_run_sites_run_rank_idx on trial_run_sites (run_id, rank)`);
      // listRuns: order by created_at desc limit n
      await db.query(`create index if not exists trial_runs_created_at_idx on trial_runs (created_at desc)`);
    })().catch(() => {
      runIndexesEnsured = null;
    });
  }
  return runIndexesEnsured;
}

export async function saveRun(input: SaveRunInput): Promise<{ id: string }> {
  const db = requirePool();

  if (!input.indication)
    throw new Error("Cannot save a run with no indication.");
  if (!Array.isArray(input.ranking) || input.ranking.length === 0) {
    throw new Error(
      "Cannot save a run with no ranked sites — run the pipeline first.",
    );
  }

  const f = input.final ?? {};
  const client = await db.connect();

  try {
    await client.query("BEGIN");

    const { rows } = await client.query<{ id: string }>(
      `insert into trial_runs (
         label, indication, phase, sample_size, duration_months, budget_tier,
         region, country, estimated_patients,
         recommended_site_id, recommended_site_name, score, confidence,
         risk_level, high_risk_count, meets_requirements,
         recommendation_text, score_explanation, llm,
         raw_final, raw_requirements
       ) values (
         $1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21
       ) returning id`,
      [
        input.label?.trim() || null,
        input.indication,
        input.phase ?? null,
        toNullableNumber(input.sampleSize),
        toNullableNumber(input.durationMonths),
        input.budgetTier ?? null,
        input.region ?? null,
        input.country ?? null,
        toNullableNumber(input.estimatedPatients),
        f.siteId ?? null,
        f.recommendedSite ?? null,
        toNullableNumber(f.score),
        f.confidence ?? null,
        f.riskLevel ?? null,
        toNullableNumber(f.highRiskCount),
        f.meetsRequirements ?? null,
        f.text ?? null,
        f.scoreExplanation ?? null,
        input.llm ?? null,
        input.final ? JSON.stringify(input.final) : null,
        f.requirementChecks ? JSON.stringify(f.requirementChecks) : null,
      ],
    );

    const runId = rows[0].id;

    // O-49: all ranked sites in one multi-row insert, not one round trip per site.
    const ranking = input.ranking;
    if (ranking.length > 0) {
      const COLUMNS = 18;
      const params: unknown[] = [];
      const tuples = ranking.map((s) => {
        params.push(
          runId,
          toNullableNumber(s.rank),
          s.siteId,
          s.siteName ?? null,
          s.region ?? null,
          toNullableNumber(s.score),
          toNullableNumber(s.components?.recruitment),
          toNullableNumber(s.components?.quality),
          toNullableNumber(s.components?.retention),
          toNullableNumber(s.components?.diversity),
          toNullableNumber(s.components?.cost),
          s.confidence ?? null,
          s.caveats ?? [],
          s.meetsRequirements ?? null,
          s.failedCriteria ?? [],
          toNullableNumber(s.suitabilityScore),
          s.riskLevel ?? null,
          toNullableNumber(s.highRiskCount),
        );
        const base = params.length - COLUMNS;
        const placeholders = Array.from({ length: COLUMNS }, (_, c) => `$${base + c + 1}`);
        return `(${placeholders.join(",")})`;
      });
      await client.query(
        `insert into trial_run_sites (
           run_id, rank, site_id, site_name, region, score,
           recruitment_score, quality_score, retention_score,
           diversity_score, cost_score,
           confidence, caveats, meets_requirements, failed_criteria,
           suitability_score, risk_level, high_risk_count
         ) values ${tuples.join(",")}`,
        params,
      );
    }

    await client.query("COMMIT");
    return { id: runId };
  } catch (err) {
    await client.query("ROLLBACK").catch(() => {});
    throw new Error(`Could not save run: ${(err as Error).message}`);
  } finally {
    client.release();
  }
}

/**
 * Columns each screen needs (see SavedRunSummary / SavedRunDetail in the frontend types).
 * Deliberately not `select *`: trial_runs also holds large raw_final / raw_requirements
 * JSON that no screen shows, and it would be sent on every request.
 */
const RUN_LIST_COLUMNS = `id, created_at, label, indication, phase, region, country,
  recommended_site_name, score, confidence, risk_level, meets_requirements,
  ranked_site_count`;

const RUN_DETAIL_COLUMNS = `id, created_at, label, indication, phase, region, country,
  recommended_site_name, score, confidence, risk_level, meets_requirements,
  sample_size, duration_months, budget_tier, estimated_patients,
  recommendation_text, score_explanation, llm`;

const RUN_SITE_COLUMNS = `rank, site_id, site_name, region, score,
  recruitment_score, quality_score, retention_score, diversity_score, cost_score,
  confidence, caveats, meets_requirements, failed_criteria,
  suitability_score, risk_level, high_risk_count`;

export async function listRuns(limit = 50): Promise<SavedRunSummary[]> {
  const db = requirePool();
  await ensureRunIndexes();
  const { rows } = await db.query<SavedRunSummary>(
    `select ${RUN_LIST_COLUMNS} from trial_runs_summary order by created_at desc limit $1`,
    [limit],
  );
  return rows;
}

export async function getRun(id: string) {
  const db = requirePool();
  await ensureRunIndexes();

  const { rows: runRows } = await db.query(
    `select ${RUN_DETAIL_COLUMNS} from trial_runs where id = $1`,
    [id],
  );
  if (runRows.length === 0) throw new Error(`No saved run with id ${id}.`);

  const { rows: sites } = await db.query(
    `select ${RUN_SITE_COLUMNS} from trial_run_sites where run_id = $1 order by rank asc`,
    [id],
  );

  return { run: runRows[0], sites };
}

export async function deleteRun(id: string): Promise<void> {
  const db = requirePool();
  await db.query(`delete from trial_runs where id = $1`, [id]);
}
