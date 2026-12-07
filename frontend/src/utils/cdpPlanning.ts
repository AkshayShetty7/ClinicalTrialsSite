/**
 * Client-side CDP planning math (enrollment forecast + milestones).
 * Runs in the browser so the planner updates instantly as users edit inputs.
 *
 * All rates are planning ASSUMPTIONS (phase rule-of-thumb site rates, scaled
 * by each country's recruitment-feasibility score) and are labelled as such
 * in the UI. They are not a substitute for a formal feasibility survey.
 */
import { PHASE_SITE_RATE } from "../constants/cdp";
import type {
  CdpData,
  CountryEnrollmentPlan,
  CountryRecommendation,
  EnrollmentPlanInputs,
  EnrollmentPlanResult,
  EvidenceGapAssessment,
  GoNoGo,
  Milestone,
  MilestoneStatus,
} from "../types/cdp";

const RAMP_MONTHS = 3;
const MAX_HORIZON = 60;
const DEFAULT_REG_WEEKS = 20;

const clamp = (n: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, n));

export function effectiveSiteRate(cdp: CdpData, inputs: EnrollmentPlanInputs): number {
  const override = Number(inputs.siteRate);
  if (override > 0) return override;
  return PHASE_SITE_RATE[cdp.profile.phase] ?? 0.6;
}

export function computeEnrollmentPlan(
  cdp: CdpData,
  countries: CountryRecommendation[],
  inputs: EnrollmentPlanInputs,
): EnrollmentPlanResult | null {
  const target = Number(cdp.enrollment.targetEnrollment) || 0;
  if (target <= 0 || countries.length === 0) return null;

  const recruitmentMonths = Number(cdp.enrollment.recruitmentDurationMonths) || 12;
  const siteRate = effectiveSiteRate(cdp, inputs);
  const plannedSites =
    Number(cdp.enrollment.numberOfSites) || Math.ceil((target / (siteRate * recruitmentMonths)) * 1.2);

  const weights = countries.map((c) =>
    Math.max(5, 0.6 * c.recruitmentFeasibility.score + 0.4 * c.populationMatch.score),
  );
  const wSum = weights.reduce((a, b) => a + b, 0);

  const base = countries.map((c, i) => {
    const sites = Math.max(1, inputs.siteOverrides[c.country] ?? Math.round((plannedSites * weights[i]) / wSum));
    const monthlyRate = siteRate * (0.7 + 0.6 * (c.recruitmentFeasibility.score / 100));
    const activationMonth = Math.ceil((c.regulatoryWeeks ?? DEFAULT_REG_WEEKS) / 4.345) + 1;
    return { c, sites, monthlyRate, activationMonth };
  });

  const firstActivation = Math.min(...base.map((b) => b.activationMonth));
  const windowEnd = firstActivation + recruitmentMonths;

  const monthly = (b: (typeof base)[number], t: number) => {
    if (t < b.activationMonth) return 0;
    const ramp = Math.min(1, (t - b.activationMonth + 1) / RAMP_MONTHS);
    return b.sites * b.monthlyRate * ramp;
  };

  const capacities = base.map((b) => {
    let cap = 0;
    for (let t = 1; t <= windowEnd; t++) cap += monthly(b, t);
    return Math.round(cap);
  });
  const capSum = capacities.reduce((a, b) => a + b, 0) || 1;

  const perCountry: CountryEnrollmentPlan[] = base.map((b, i) => {
    const patients = Math.max(0, Math.round(inputs.allocationOverrides[b.c.country] ?? (target * capacities[i]) / capSum));
    return {
      country: b.c.country,
      sites: b.sites,
      patients,
      capacity: capacities[i],
      activationMonth: b.activationMonth,
      monthlyRate: Number(b.monthlyRate.toFixed(2)),
      utilization: capacities[i] > 0 ? patients / capacities[i] : Infinity,
    };
  });

  // Cumulative forecast curve (uncapped capacity, then capped at target for display).
  const curve: EnrollmentPlanResult["curve"] = [];
  let cum = 0;
  let monthsToTarget: number | null = null;
  const horizon = Math.min(MAX_HORIZON, Math.max(windowEnd + 4, 12));
  for (let t = 0; t <= MAX_HORIZON; t++) {
    const add = t === 0 ? 0 : base.reduce((a, b) => a + monthly(b, t), 0);
    cum += add;
    if (monthsToTarget === null && cum >= target) monthsToTarget = t;
    const planned =
      t < firstActivation ? 0 : Math.min(target, ((t - firstActivation) / recruitmentMonths) * target);
    if (t <= Math.max(horizon, (monthsToTarget ?? 0) + 2)) {
      curve.push({ month: t, cumulative: Math.round(Math.min(cum, target * 1.25)), planned: Math.round(planned) });
    }
    if (monthsToTarget !== null && t >= Math.max(horizon, monthsToTarget + 2)) break;
  }

  const projectedTotal = capacities.reduce((a, b) => a + b, 0);
  const ratio = projectedTotal / target;
  const overAllocated = perCountry.some((p) => p.utilization > 1.05);
  let probability = clamp(Math.round(50 + (ratio - 1) * 120), 5, 95);
  if (overAllocated) probability = Math.max(5, probability - 10);

  return {
    target,
    recruitmentMonths,
    siteRate,
    perCountry,
    totalSites: perCountry.reduce((a, p) => a + p.sites, 0),
    totalCapacity: projectedTotal,
    projectedTotal,
    achievable: ratio >= 1 && !overAllocated,
    monthsToTarget,
    curve,
    probability,
  };
}

/* ---------------- Milestones ---------------- */

export function addMonths(isoDate: string, months: number): string {
  const d = new Date(`${isoDate}T00:00:00Z`);
  if (Number.isNaN(d.getTime())) return isoDate;
  const whole = Math.floor(months);
  const days = Math.round((months - whole) * 30);
  d.setUTCMonth(d.getUTCMonth() + whole);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

export function formatDate(iso: string): string {
  const d = new Date(`${iso}T00:00:00Z`);
  return Number.isNaN(d.getTime())
    ? iso
    : d.toLocaleDateString(undefined, { year: "numeric", month: "short", day: "numeric", timeZone: "UTC" });
}

/** Parses "Week 26" / "Month 12" / "52 weeks" from the endpoint text into months. */
export function endpointMonths(text: string): number {
  const w = /week\s*(\d{1,3})|(\d{1,3})\s*weeks?/i.exec(text);
  if (w) return Math.max(1, Math.round(Number(w[1] ?? w[2]) / 4.345));
  const m = /month\s*(\d{1,3})|(\d{1,3})\s*months?/i.exec(text);
  if (m) return Number(m[1] ?? m[2]);
  return 6;
}

function firstMonthReaching(plan: EnrollmentPlanResult, fraction: number): number | null {
  const needed = plan.target * fraction;
  const pt = plan.curve.find((p) => p.cumulative >= needed && p.month > 0);
  return pt ? pt.month : null;
}

function statusFor(slipMonths: number | null): MilestoneStatus {
  if (slipMonths === null) return "Planned";
  if (slipMonths <= 0.5) return "On Track";
  if (slipMonths <= 2) return "At Risk";
  return "Delayed";
}

export function computeMilestones(
  cdp: CdpData,
  plan: EnrollmentPlanResult | null,
  inputs: EnrollmentPlanInputs,
  gaps: EvidenceGapAssessment | null,
): Milestone[] {
  const start = inputs.startDate;
  const target = Number(cdp.enrollment.targetEnrollment) || 0;
  const rm = Number(cdp.enrollment.recruitmentDurationMonths) || 12;
  const epM = endpointMonths(`${cdp.protocol.primaryEndpoint} ${cdp.tpp.desiredOutcome}`);
  const fpiForecast = plan ? plan.curve.find((p) => p.cumulative > 0)?.month ?? null : null;
  const fpiPlanned = fpiForecast ?? 4;
  const m25 = plan ? firstMonthReaching(plan, 0.25) : null;
  const m50 = plan ? firstMonthReaching(plan, 0.5) : null;
  const m100 = plan?.monthsToTarget ?? null;
  const highSafetyGap = (gaps?.gaps ?? []).some(
    (g) => g.severity === "High" && g.tags.some((t) => t === "safety" || t === "long-term"),
  );

  // Planned dates allow for site ramp-up (half the ramp period) before the
  // linear accrual plan starts, so early milestones aren't flagged just for ramp-up.
  const rampAllowance = RAMP_MONTHS / 2;
  const accrual = Math.max(1, rm - rampAllowance);
  const planned = {
    fpi: fpiPlanned,
    p25: fpiPlanned + rampAllowance + accrual * 0.25,
    p50: fpiPlanned + rampAllowance + accrual * 0.5,
    interim: fpiPlanned + rampAllowance + accrual * 0.5 + epM,
    dbl: fpiPlanned + rm + epM + 2,
    readout: fpiPlanned + rm + epM + 4,
  };
  const forecast = {
    fpi: fpiForecast,
    p25: m25,
    p50: m50,
    interim: m50 !== null ? m50 + epM : null,
    dbl: m100 !== null ? m100 + epM + 2 : null,
    readout: m100 !== null ? m100 + epM + 4 : null,
  };

  const opDecision = (s: MilestoneStatus): { decision: GoNoGo; note: string } =>
    s === "On Track"
      ? { decision: "Go", note: "Enrolment is on or ahead of plan. Continue as planned." }
      : s === "At Risk"
        ? { decision: "Conditional", note: "Slightly behind plan. Get rescue sites ready and review screen failures." }
        : s === "Delayed"
          ? { decision: "No-Go", note: "Materially behind plan. Change the country mix or add sites before continuing." }
          : { decision: "Pending", note: "No forecast yet. Complete the enrollment plan." };

  const mk = (
    id: string,
    label: string,
    key: keyof typeof planned,
    successCriteria: string,
    dataDriven: boolean,
  ): Milestone => {
    const f = forecast[key];
    const p = planned[key];
    const status = statusFor(f === null ? null : f - p);
    let { decision, note } = opDecision(status);
    if (dataDriven) {
      decision = highSafetyGap && id === "interim" ? "Conditional" : "Pending";
      note =
        id === "interim"
          ? highSafetyGap
            ? "A high-severity evidence gap is open. The DSMB should review the safety and durability data."
            : "Decided by the DSMB against the pre-specified futility and efficacy boundaries."
          : id === "dbl"
            ? "Go when all queries are resolved and the SAP is final."
            : "Go/No-Go for the next phase or submission depends on the primary endpoint result.";
    }
    const month = f ?? p;
    return {
      id,
      label,
      date: addMonths(start, month),
      plannedDate: addMonths(start, p),
      successCriteria,
      status,
      decision,
      decisionNote: note,
      month,
    };
  };

  return [
    mk("fpi", "First Patient In", "fpi", "First country approved and first site activated. First patient randomised.", false),
    mk("p25", "25% Enrollment", "p25", `${Math.round(target * 0.25).toLocaleString()} patients randomised. Screen-failure rate within plan.`, false),
    mk("p50", "50% Enrollment", "p50", `${Math.round(target * 0.5).toLocaleString()} patients randomised across ${plan?.perCountry.length ?? "planned"} countries.`, false),
    mk("interim", "Interim Analysis", "interim", `50% of patients reach ${cdp.protocol.primaryEndpoint || "the primary endpoint"}. No futility signal.`, true),
    mk("dbl", "Database Lock", "dbl", "All data cleaned, queries closed, SAP final.", true),
    mk("readout", "Final Readout", "readout", `Primary endpoint met: ${cdp.tpp.desiredOutcome || cdp.protocol.primaryEndpoint || "per protocol"}.`, true),
  ];
}
