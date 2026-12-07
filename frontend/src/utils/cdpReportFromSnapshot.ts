/**
 * Builds the Final CDP Report data from a saved snapshot, without touching
 * the plan on screen (UI-057 shared read-only view). Mirrors useCdpPlan +
 * useCdpPlanReport.
 */
import type { CdpReportSnapshot } from "../types/cdp";
import type { CdpPlanReport } from "./cdpExports";
import { computeEnrollmentPlan, computeMilestones } from "./cdpPlanning";
import { deriveKeyRisks, deriveRecommendations } from "./cdpRisks";
import { applyMilestoneOverrides } from "../hooks/useCdpPlan";
import { defaultEnrollmentInputs } from "../store/workflowStore";

export function reportFromSnapshot(snap: CdpReportSnapshot): CdpPlanReport {
  const selected = snap.selectedStrategyCountries ?? [];
  const inputs = snap.enrollmentInputs ?? defaultEnrollmentInputs();
  const countries = (snap.countryStrategyData?.countries ?? []).filter((c) => selected.includes(c.country));
  const plan = computeEnrollmentPlan(snap.cdpData, countries, inputs);
  const milestones = applyMilestoneOverrides(
    computeMilestones(snap.cdpData, plan, inputs, snap.evidenceGapData),
    snap.milestoneOverrides,
  );
  const risks = deriveKeyRisks(snap.cdpData, snap.evidenceGapData, countries, plan, milestones);
  const recommendations = deriveRecommendations(snap.executiveSummary, risks, countries);
  return {
    cdp: snap.cdpData,
    gaps: snap.evidenceGapData,
    countries,
    plan,
    milestones,
    risks,
    recommendations,
    summary: snap.executiveSummary,
  };
}
