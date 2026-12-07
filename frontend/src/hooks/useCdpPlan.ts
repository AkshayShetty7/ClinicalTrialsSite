import { useMemo } from "react";
import { useWorkflowStore } from "../store/workflowStore";
import { computeEnrollmentPlan, computeMilestones } from "../utils/cdpPlanning";
import type { CountryRecommendation, Milestone, MilestoneOverride } from "../types/cdp";

export function applyMilestoneOverrides(
  milestones: Milestone[],
  overrides: Record<string, MilestoneOverride> | undefined,
): Milestone[] {
  if (!overrides || Object.keys(overrides).length === 0) return milestones;
  return milestones.map((m) => {
    const o = overrides[m.id];
    return o ? { ...m, decision: o.decision ?? m.decision, decisionNote: o.decisionNote ?? m.decisionNote } : m;
  });
}

/** Derived CDP planning outputs, memoised from the Zustand store. */
export function useCdpPlan() {
  const cdpData = useWorkflowStore((s) => s.cdpData);
  const strategy = useWorkflowStore((s) => s.countryStrategyData);
  const selected = useWorkflowStore((s) => s.selectedStrategyCountries);
  const inputs = useWorkflowStore((s) => s.enrollmentInputs);
  const gaps = useWorkflowStore((s) => s.evidenceGapData);
  const overrides = useWorkflowStore((s) => s.milestoneOverrides);

  const planCountries: CountryRecommendation[] = useMemo(() => {
    if (!strategy) return [];
    return strategy.countries.filter((c) => selected.includes(c.country));
  }, [strategy, selected]);

  const plan = useMemo(
    () => computeEnrollmentPlan(cdpData, planCountries, inputs),
    [cdpData, planCountries, inputs],
  );
  // User decisions (UI-052) replace the computed Go / No-Go and note.
  const milestones = useMemo(
    () => applyMilestoneOverrides(computeMilestones(cdpData, plan, inputs, gaps), overrides),
    [cdpData, plan, inputs, gaps, overrides],
  );

  return { cdpData, strategy, planCountries, plan, milestones, gaps, inputs };
}
