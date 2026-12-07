import { useWorkflowStore } from "../../store/workflowStore";
import { useCdpPlan } from "../../hooks/useCdpPlan";
import { effectiveSiteRate } from "../../utils/cdpPlanning";
import { CdpEmpty, CdpSection, KpiInputCard, KpiStat, LineChart } from "./CdpUi";
import { AppIcon } from "../ui/Icons";
import { themeColor } from "../../lib/themeColors";

export default function EnrollmentPlanner() {
  const { cdpData: cdp, plan, planCountries, inputs } = useCdpPlan();
  const updateEnrollment = useWorkflowStore((s) => s.updateEnrollment);
  const setInputs = useWorkflowStore((s) => s.setEnrollmentInputs);
  const setStep = useWorkflowStore((s) => s.setCdpStep);

  const e = cdp.enrollment;
  const defaultRate = effectiveSiteRate(cdp, { ...inputs, siteRate: "" });

  const inputsSection = (
    <CdpSection title="Planner Inputs" subtitle="Changes update the forecast straight away" icon={<AppIcon name="sliders" />}>
      <div className="cdp-kpi-grid">
        <KpiInputCard label="Enrollment Target" unit="patients" value={e.targetEnrollment} onChange={(v) => updateEnrollment({ targetEnrollment: v })} />
        <KpiInputCard label="Recruitment Timeline" unit="months" value={e.recruitmentDurationMonths} onChange={(v) => updateEnrollment({ recruitmentDurationMonths: v })} />
        <KpiInputCard label="Total Sites" unit="sites" value={e.numberOfSites} onChange={(v) => updateEnrollment({ numberOfSites: v })} hint="Blank means auto-sized with a 20% buffer" />
        <KpiInputCard
          label="Site Rate"
          unit="pts/site/mo"
          value={inputs.siteRate}
          onChange={(v) => setInputs({ siteRate: v })}
          hint={`Blank uses the ${cdp.profile.phase || "default"} assumption of ${defaultRate}`}
        />
        <label className="cdp-kpi cdp-kpi--input">
          <span className="cdp-kpi-label">Planned Study Start</span>
          <input type="date" className="cdp-kpi-input cdp-kpi-date" value={inputs.startDate} onChange={(ev) => setInputs({ startDate: ev.target.value })} />
          <span className="cdp-kpi-hint">Used for the milestone dates</span>
        </label>
      </div>
    </CdpSection>
  );

  if (!plan) {
    return (
      <div className="cdp-screen">
        {inputsSection}
        <CdpEmpty
          title="The forecast needs a target and a country mix"
          detail={
            !Number(e.targetEnrollment)
              ? "Set an Enrollment Target above."
              : "Choose countries in Country Strategy to build the country mix."
          }
          action={
            planCountries.length === 0 ? (
              <button type="button" className="btn-primary" onClick={() => setStep("cdp-country")}>
                Go to Country Strategy →
              </button>
            ) : undefined
          }
        />
      </div>
    );
  }

  const pctOfTarget = Math.round((plan.projectedTotal / plan.target) * 100);
  const fpi = plan.curve.find((p) => p.cumulative > 0)?.month ?? 0;

  return (
    <div className="cdp-screen">
      <div className={`cdp-verdict cdp-verdict--${plan.achievable ? "good" : "bad"}`}>
        <span className="cdp-verdict-icon" aria-hidden="true">{plan.achievable ? <AppIcon name="check" /> : <AppIcon name="alert" />}</span>
        <div>
          <strong>{plan.achievable ? "The enrollment goal is achievable" : "The enrollment goal is at risk"}</strong>
          <div className="cdp-muted">
            Projected {plan.projectedTotal.toLocaleString()} of {plan.target.toLocaleString()} patients ({pctOfTarget}%) within the{" "}
            {plan.recruitmentMonths}-month recruitment window.
            {plan.monthsToTarget !== null ? ` Target reached around month ${plan.monthsToTarget} after study start.` : " Target not reached within 60 months."}
          </div>
        </div>
        <div className="cdp-verdict-prob" title="Planning heuristic based on capacity headroom, not a statistical simulation">
          {plan.probability}%<span>confidence</span>
        </div>
      </div>

      {inputsSection}

      <div className="cdp-kpi-grid">
        <KpiStat label="Projected Enrollment" value={plan.projectedTotal.toLocaleString()} tone={plan.achievable ? "good" : "bad"} hint={`${pctOfTarget}% of target`} />
        <KpiStat label="Sites Across Mix" value={plan.totalSites} tone="accent" hint={`${plan.perCountry.length} countries`} />
        <KpiStat label="Effective Site Rate" value={plan.siteRate} unit="pts/site/mo" hint="Scaled per country by feasibility" />
        <KpiStat label="Time to Target" value={plan.monthsToTarget ?? "> 60"} unit="months" tone={plan.monthsToTarget !== null && plan.monthsToTarget <= fpi + plan.recruitmentMonths ? "good" : "warn"} />
      </div>

      <div className="cdp-grid cdp-grid--2">
        <CdpSection title="Country Allocation & Capacity" subtitle="Edit patients or sites per country" icon={<AppIcon name="globe" />}>
          <div className="cdp-alloc-list">
            {plan.perCountry.map((p) => {
              const util = Number.isFinite(p.utilization) ? p.utilization : 9.99;
              const tone = util <= 0.85 ? "good" : util <= 1.05 ? "warn" : "bad";
              return (
                <div key={p.country} className="cdp-alloc-row">
                  <div className="cdp-alloc-head">
                    <strong>{p.country}</strong>
                    <span className="cdp-alloc-arrow">→</span>
                    <input
                      type="number"
                      min={0}
                      className="cdp-inline-num"
                      value={p.patients}
                      aria-label={`${p.country} patients`}
                      onChange={(ev) =>
                        setInputs({ allocationOverrides: { ...inputs.allocationOverrides, [p.country]: Math.max(0, Number(ev.target.value)) } })
                      }
                    />
                    <span className="cdp-muted">patients</span>
                    <input
                      type="number"
                      min={1}
                      className="cdp-inline-num cdp-inline-num--sm"
                      value={p.sites}
                      aria-label={`${p.country} sites`}
                      onChange={(ev) => setInputs({ siteOverrides: { ...inputs.siteOverrides, [p.country]: Math.max(1, Number(ev.target.value)) } })}
                    />
                    <span className="cdp-muted">sites</span>
                  </div>
                  <div className="cdp-capacity-track" title={`Capacity ${p.capacity} · utilisation ${Math.round(util * 100)}%`}>
                    <span className="cdp-capacity-cap" />
                    <span className={`cdp-capacity-fill cdp-tone-${tone}`} style={{ width: `${Math.min(100, util * 100)}%` }} />
                  </div>
                  <div className="cdp-alloc-meta">
                    <span>Capacity {p.capacity.toLocaleString()}</span>
                    <span className={`cdp-tone-text-${tone}`}>{Math.round(util * 100)}% utilised</span>
                    <span>Activates about month {p.activationMonth}</span>
                    <span>{p.monthlyRate} pts/site/mo</span>
                  </div>
                </div>
              );
            })}
          </div>
          {(Object.keys(inputs.allocationOverrides).length > 0 || Object.keys(inputs.siteOverrides).length > 0) && (
            <button type="button" className="cdp-link-btn" onClick={() => setInputs({ allocationOverrides: {}, siteOverrides: {} })}>
              Reset to AI allocation
            </button>
          )}
        </CdpSection>

        <CdpSection title="Enrollment Forecast Curve" subtitle="Forecast cumulative enrollment against the linear plan" icon={<AppIcon name="trendDown" />}>
          <LineChart
            series={[
              { name: "Plan", color: themeColor("--neutral-400", "#94a3b8"), dashed: true, points: plan.curve.map((c) => ({ x: c.month, y: c.planned })) },
              { name: "Forecast", color: themeColor("--primary", "#4342d1"), points: plan.curve.map((c) => ({ x: c.month, y: c.cumulative })) },
            ]}
            targetLine={{ y: plan.target, label: `Target ${plan.target.toLocaleString()}` }}
            markers={[{ x: fpi, label: "FPI" }, { x: fpi + plan.recruitmentMonths, label: "Window end" }]}
            xLabel="months from start"
          />
          <div className="cdp-legend">
            <span><i style={{ background: "var(--primary)" }} /> Forecast</span>
            <span><i className="cdp-legend-dash" /> Linear plan</span>
            <span><i style={{ background: "var(--danger)" }} /> Target</span>
          </div>
          <div className="cdp-bars">
            {plan.perCountry.map((p) => (
              <div key={p.country} className="cdp-bar-row">
                <span className="cdp-bar-label">{p.country}</span>
                <span className="cdp-bar-track">
                  <span className="cdp-bar-fill" style={{ width: `${(p.patients / plan.target) * 100}%` }} />
                </span>
                <span className="cdp-bar-value">{Math.round((p.patients / plan.target) * 100)}%</span>
              </div>
            ))}
          </div>
        </CdpSection>
      </div>
      <p className="cdp-muted cdp-footnote">
        Planning assumptions: phase rule-of-thumb site rates, scaled 0.7× to 1.3× by each country's recruitment feasibility, a 3-month site ramp-up and
        activation after the country's approval time. Confirm with a site feasibility survey before committing budget.
      </p>
    </div>
  );
}