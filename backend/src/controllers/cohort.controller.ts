import type { Request, Response } from "express";
import {
  buildCohortRules,
  estimateCohortBase,
  suggestRuleRelaxations,
  type CohortRegionInput,
  type CohortRuleInput,
} from "../cohort/cohort.service.js";
import { badRequest, unavailable } from "../utils/httpError.js";

function requireIndication(body: unknown): string {
  const indication =
    typeof (body as { indication?: unknown })?.indication === "string"
      ? (body as { indication: string }).indication.trim()
      : "";
  if (!indication) throw badRequest('"indication" is required.');
  if (indication.length > 200) throw badRequest('"indication" is too long.');
  return indication;
}

/** POST /api/cohort/rules — eligibility rules from the protocol, or from a ClinicalTrials.gov sample. */
export async function postCohortRules(req: Request, res: Response): Promise<void> {
  const indication = requireIndication(req.body);
  const { inclusionCriteria, exclusionCriteria } = req.body ?? {};
  res.json(await buildCohortRules({ indication, inclusionCriteria, exclusionCriteria }));
}

/** POST /api/cohort/base — estimated patients with the indication in the picked regions. */
export async function postCohortBase(req: Request, res: Response): Promise<void> {
  const indication = requireIndication(req.body);
  const rawRegions: unknown = req.body?.regions;
  if (!Array.isArray(rawRegions) || rawRegions.length === 0) {
    throw badRequest('"regions" must be a non-empty array of { region, country }.');
  }
  const regions: CohortRegionInput[] = rawRegions
    .filter(
      (r): r is CohortRegionInput =>
        !!r && typeof r.region === "string" && typeof r.country === "string" && !!r.country.trim(),
    )
    .map((r) => ({ region: r.region.trim().slice(0, 120), country: r.country.trim().slice(0, 120) }));
  if (regions.length === 0) throw badRequest("No valid regions were given.");

  const ageGroups = Array.isArray(req.body?.ageGroups)
    ? (req.body.ageGroups as unknown[]).filter((a): a is string => typeof a === "string").slice(0, 10)
    : [];

  res.json(await estimateCohortBase({ indication, regions, ageGroups }));
}

/** POST /api/cohort/relax — AI suggestions for loosening the most restrictive rules. */
export async function postCohortRelax(req: Request, res: Response): Promise<void> {
  const indication = requireIndication(req.body);
  const rawRules: unknown = req.body?.rules;
  if (!Array.isArray(rawRules) || rawRules.length === 0) {
    throw badRequest('"rules" must be a non-empty array.');
  }
  const rules: CohortRuleInput[] = rawRules
    .filter(
      (r): r is CohortRuleInput =>
        !!r &&
        typeof r.id === "string" &&
        typeof r.label === "string" &&
        Number.isFinite(Number(r.estimatedExcludedPercent)),
    )
    .slice(0, 40)
    .map((r) => ({
      id: r.id.slice(0, 120),
      label: r.label.slice(0, 200),
      detail: typeof r.detail === "string" ? r.detail.slice(0, 600) : undefined,
      type: r.type === "inclusion" ? "inclusion" : "exclusion",
      estimatedExcludedPercent: Math.max(0, Math.min(100, Number(r.estimatedExcludedPercent))),
    }));
  if (rules.length === 0) throw badRequest("No valid rules were given.");
  const phase = typeof req.body?.phase === "string" ? req.body.phase.slice(0, 40) : undefined;

  try {
    res.json(await suggestRuleRelaxations({ indication, phase, rules }));
  } catch (err) {
    throw unavailable(`AI suggestions are unavailable right now (${(err as Error).message}).`);
  }
}
