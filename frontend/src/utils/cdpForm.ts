import type { RegionOption, TrialForm } from "../types";
import type { CdpData } from "../types/cdp";
import { regionKey } from "./region";
import { MIN_TARGET_ENROLLMENT } from "../constants/trialLimits";

/**
 * Maps CDP outputs onto the existing Analysis Parameters form (CDP_DRIVEN
 * mode only). Fields the CDP does not define keep the user's current value,
 * so this never blanks anything the user already typed.
 */
export function cdpToTrialForm(
  cdp: CdpData,
  countries: string[],
  regionOptions: RegionOption[],
  current: TrialForm,
): { form: TrialForm; applied: string[] } {
  const applied: string[] = [];
  const next: TrialForm = { ...current };

  if (cdp.profile.indication.trim()) {
    next.indication = cdp.profile.indication.trim();
    applied.push("Indication");
  }
  if (cdp.profile.phase) {
    next.phase = cdp.profile.phase;
    applied.push("Phase");
  }
  const target = Number(cdp.enrollment.targetEnrollment);
  if (target >= MIN_TARGET_ENROLLMENT) {
    next.sampleSize = target;
    applied.push("Target Enrollment");
  }
  const duration = Number(cdp.enrollment.studyDurationMonths);
  if (duration > 0) {
    next.durationMonths = duration;
    applied.push("Duration");
  }
  if (cdp.protocol.ageGroups.length > 0) {
    next.ageGroups = [...cdp.protocol.ageGroups];
    applied.push("Age Group");
  }

  const wanted = countries.length > 0 ? countries : cdp.protocol.targetGeography;
  const keys: string[] = [];
  for (const country of wanted) {
    const opt = regionOptions.find((o) => o.country.toLowerCase() === country.toLowerCase());
    if (opt) keys.push(regionKey(opt.region, opt.country));
  }
  if (keys.length > 0) {
    next.regions = [...new Set(keys)];
    applied.push("Region Preferences");
  }

  if (!next.budgetTier) {
    next.budgetTier = cdp.objectives.includes("cost-optimization") ? "Low" : "All";
    applied.push("Budget Tier");
  }
  return { form: next, applied };
}