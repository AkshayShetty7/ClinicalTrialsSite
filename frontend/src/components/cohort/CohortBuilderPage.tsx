import { useEffect, useMemo, useState, type FormEvent } from "react";
import { usePipelineSelect } from "../../hooks/usePipeline";
import { useSiteMap } from "../../context/SiteMapContext";
import { useWorkflowStore } from "../../store/workflowStore";
import { fetchCohortBase, fetchCohortRelax } from "../../services/cohort.service";
import { parseRegionKey } from "../../utils/region";
import type {
  CohortBaseResponse,
  CohortRelaxResponse,
  EligibilityFilterOption,
} from "../../types";
import WizardNextLink from "../ui/WizardNextLink";
import BlockSkeleton from "../ui/BlockSkeleton";
import EmptyState from "../ui/EmptyState";
import "../../styles/cohort.css";

/**
 * Cohort Builder: the trial-design step before site selection.
 *
 *  Protocol criteria → rules → patient funnel → feasibility → where the patients are.
 *
 * The rules are the same ones the Site Map uses (SiteMapContext), so applying
 * or editing a rule here also changes the patient numbers on the map pages.
 * All counts are estimates (see the "How this is estimated" note).
 */

/** Rule sets that already had "apply all" done once, so a user's "clear all" sticks. */
const autoAppliedRuleSets = new Set<string>();

const fmt = (n: number) => Math.round(n).toLocaleString();

function retain(f: EligibilityFilterOption): number {
  return 1 - Math.max(0, Math.min(99, f.estimatedExcludedPercent)) / 100;
}

export default function CohortBuilderPage() {
  const { form } = usePipelineSelect((s) => ({ form: s.form }));
  const cdpTarget = useWorkflowStore((s) =>
    s.workflowMode === "CDP_DRIVEN" ? s.cdpData.enrollment.targetEnrollment : "",
  );
  const {
    eligFilters,
    eligFiltersLoading,
    eligFiltersError,
    selectedFilterIds,
    toggleEligFilter,
    wantEligFilters,
    updateEligFilter,
    addEligFilter,
    removeEligFilter,
    selectAllEligFilters,
    clearEligFilters,
  } = useSiteMap();

  // Load the rules while this page is open.
  useEffect(() => wantEligFilters(), [wantEligFilters]);

  // First time a rule set arrives, apply all of it: the protocol's rules are the cohort.
  useEffect(() => {
    if (!eligFilters || eligFilters.filters.length === 0) return;
    const key = `${eligFilters.indication}\u0000${eligFilters.criteriaText ?? ""}`;
    if (autoAppliedRuleSets.has(key)) return;
    autoAppliedRuleSets.add(key);
    if (selectedFilterIds.size === 0) selectAllEligFilters();
  }, [eligFilters, selectedFilterIds.size, selectAllEligFilters]);

  /* ----------------------------- base patient pool ---------------------------- */

  const regions = useMemo(
    () => form.regions.map(parseRegionKey).filter((r) => !!r.country),
    [form.regions],
  );
  const baseKey = JSON.stringify([form.indication, regions, form.ageGroups]);
  const [base, setBase] = useState<CohortBaseResponse | null>(null);
  const [baseLoading, setBaseLoading] = useState(false);
  const [baseError, setBaseError] = useState<string | null>(null);

  useEffect(() => {
    if (!form.indication.trim() || regions.length === 0) {
      setBase(null);
      return;
    }
    const ctrl = new AbortController();
    setBaseLoading(true);
    setBaseError(null);
    fetchCohortBase(
      { indication: form.indication, regions, ageGroups: form.ageGroups },
      ctrl.signal,
    )
      .then(setBase)
      .catch((err: Error) => {
        if (err.name !== "AbortError") setBaseError(err.message);
      })
      .finally(() => {
        if (!ctrl.signal.aborted) setBaseLoading(false);
      });
    return () => ctrl.abort();
    // eslint-disable-next-line react-hooks/exhaustive-deps -- baseKey covers the inputs
  }, [baseKey]);

  /* ---------------------------------- funnel ---------------------------------- */

  const rules = eligFilters?.filters ?? [];
  const applied = useMemo(
    () => rules.filter((f) => selectedFilterIds.has(f.id)),
    [rules, selectedFilterIds],
  );
  const retainAll = applied.reduce((acc, f) => acc * retain(f), 1);

  const funnel = useMemo(() => {
    if (!base) return [];
    const steps: { label: string; count: number; note?: string }[] = [
      { label: `People with ${form.indication}`, count: base.totalPatientsWithCondition, note: "in the selected regions" },
    ];
    if (form.ageGroups.length > 0) {
      steps.push({ label: "In the trial's age groups", count: base.totalAgeEligible, note: form.ageGroups.join(", ") });
    }
    // Biggest cuts first, so the chart shows which rules matter most.
    let count = base.totalAgeEligible;
    for (const f of [...applied].sort((a, b) => b.estimatedExcludedPercent - a.estimatedExcludedPercent)) {
      count *= retain(f);
      steps.push({
        label: `${f.type === "inclusion" ? "Meets" : "Not excluded by"}: ${f.label}`,
        count,
        note: `−${Math.round(f.estimatedExcludedPercent)}%`,
      });
    }
    return steps;
  }, [base, applied, form.indication, form.ageGroups]);

  const eligible = base ? base.totalAgeEligible * retainAll : 0;

  /* -------------------------------- feasibility ------------------------------- */

  const target = Number(form.sampleSize || cdpTarget || 0);
  const consentRate = base?.assumedConsentRate ?? 0.1;
  const recruitable = eligible * consentRate;
  const ratio = target > 0 ? recruitable / target : null;
  const feasibility =
    ratio == null
      ? null
      : ratio >= 3
        ? { tone: "low", label: "Feasible", text: "The eligible pool comfortably covers the target." }
        : ratio >= 1
          ? { tone: "medium", label: "Tight", text: "Enough patients on paper, but little room for screen failures or slow sites." }
          : { tone: "high", label: "At risk", text: "Too few eligible patients for the target. Relax a rule or add regions." };

  /* ---------------------------------- what-if --------------------------------- */

  const whatIf = useMemo(
    () =>
      applied
        .map((f) => ({ rule: f, gain: eligible / retain(f) - eligible }))
        .filter((x) => x.gain >= 1)
        .sort((a, b) => b.gain - a.gain)
        .slice(0, 3),
    [applied, eligible],
  );

  const [relax, setRelax] = useState<CohortRelaxResponse | null>(null);
  const [relaxLoading, setRelaxLoading] = useState(false);
  const [relaxError, setRelaxError] = useState<string | null>(null);
  const [appliedSuggestions, setAppliedSuggestions] = useState<Set<string>>(new Set());
  useEffect(() => {
    setRelax(null);
    setRelaxError(null);
    setAppliedSuggestions(new Set());
  }, [form.indication]);

  async function askAi() {
    setRelaxLoading(true);
    setRelaxError(null);
    try {
      setRelax(await fetchCohortRelax({ indication: form.indication, phase: form.phase, rules: applied }));
      setAppliedSuggestions(new Set());
    } catch (err) {
      setRelaxError((err as Error).message);
    } finally {
      setRelaxLoading(false);
    }
  }

  /* ------------------------------- add a rule -------------------------------- */

  const [newLabel, setNewLabel] = useState("");
  const [newType, setNewType] = useState<"inclusion" | "exclusion">("exclusion");
  const [newPct, setNewPct] = useState("10");
  function submitNewRule(e: FormEvent) {
    e.preventDefault();
    const pct = Number(newPct);
    if (!newLabel.trim() || !Number.isFinite(pct)) return;
    addEligFilter({ label: newLabel, type: newType, estimatedExcludedPercent: pct });
    setNewLabel("");
  }

  /* ---------------------------------- render ---------------------------------- */

  if (!form.indication.trim()) {
    return (
      <div className="card">
        <EmptyState title="No indication yet" detail="Set an indication in Edit Parameters to build a cohort." />
      </div>
    );
  }

  const fromProtocol = eligFilters?.filtersSource === "protocol-llm";
  const maxFunnel = funnel[0]?.count || 1;
  const maxCountry = Math.max(1, ...(base?.countries.map((c) => c.ageEligiblePatients * retainAll) ?? [0]));

  return (
    <div className="card cohort-page">
      <div className="card-scroll-body">
        <header className="cohort-head">
          <div>
            <h2>Cohort Builder</h2>
            <p className="muted">
              Who can join the trial, how many of them there are, and where they are. Rules you apply
              here also adjust patient numbers on the Site Map pages.
            </p>
          </div>
          <div className="cohort-kpis">
            <div className="cohort-kpi">
              <span className="cohort-kpi-label">Eligible patients (est.)</span>
              <span className="cohort-kpi-value">{base ? fmt(eligible) : "—"}</span>
            </div>
            <div className="cohort-kpi">
              <span className="cohort-kpi-label">Rules applied</span>
              <span className="cohort-kpi-value">{applied.length} / {rules.length}</span>
            </div>
            {feasibility && (
              <div className={`cohort-kpi cohort-kpi--${feasibility.tone}`}>
                <span className="cohort-kpi-label">Feasibility</span>
                <span className="cohort-kpi-value">{feasibility.label}</span>
              </div>
            )}
          </div>
        </header>

        <div className="cohort-grid">
          {/* ------------------------------ 1. Rules ------------------------------ */}
          <section className="cohort-section">
            <div className="cohort-section-head">
              <h3>1. Eligibility rules</h3>
              {rules.length > 0 && (
                <div className="cohort-inline-actions">
                  <button type="button" className="btn-link" onClick={selectAllEligFilters}>Apply all</button>
                  <button type="button" className="btn-link" onClick={clearEligFilters}>Clear</button>
                </div>
              )}
            </div>
            {eligFilters && (
              <p className="cohort-source">
                {fromProtocol ? (
                  <>Extracted by AI from <strong>your protocol</strong>.</>
                ) : eligFilters.sourceNctId ? (
                  <>
                    No protocol criteria, so these come from a real trial for this indication:{" "}
                    <a href={`https://clinicaltrials.gov/study/${eligFilters.sourceNctId}`} target="_blank" rel="noreferrer">
                      {eligFilters.sourceNctId}
                    </a>
                    .
                  </>
                ) : null}{" "}
                Each % is the AI's estimate of how many patients that rule alone excludes. You can edit it.
              </p>
            )}
            {eligFiltersLoading && <BlockSkeleton variant="list" count={5} label="Reading eligibility criteria…" />}
            {eligFiltersError && <p className="cohort-warning">{eligFiltersError}</p>}
            {eligFilters?.warning && <p className="cohort-warning">{eligFilters.warning}</p>}

            {rules.length > 0 && (
              <ul className="cohort-rules">
                {rules.map((f) => {
                  const on = selectedFilterIds.has(f.id);
                  const edited =
                    f.originalExcludedPercent != null && f.originalExcludedPercent !== f.estimatedExcludedPercent;
                  return (
                    <li key={f.id} className={`cohort-rule ${on ? "is-on" : ""}`}>
                      <label className="cohort-rule-main" title={f.detail}>
                        <input type="checkbox" checked={on} onChange={() => toggleEligFilter(f.id)} />
                        <span className={`cohort-type cohort-type--${f.type}`}>
                          {f.type === "inclusion" ? "Include" : "Exclude"}
                        </span>
                        <span className="cohort-rule-label">
                          {f.label}
                          {f.custom && <span className="cohort-tag">custom</span>}
                        </span>
                      </label>
                      <span className="cohort-rule-pct">
                        <span className="sr-only">Estimated % of patients excluded</span>−
                        <input
                          type="number"
                          min={0}
                          max={99}
                          value={Math.round(f.estimatedExcludedPercent)}
                          onChange={(e) => updateEligFilter(f.id, { estimatedExcludedPercent: Number(e.target.value) })}
                          aria-label={`Estimated % excluded by ${f.label}`}
                        />
                        %
                      </span>
                      {edited && (
                        <button
                          type="button"
                          className="btn-link cohort-reset"
                          title={`AI estimate was ${Math.round(f.originalExcludedPercent!)}%`}
                          onClick={() => updateEligFilter(f.id, { estimatedExcludedPercent: f.originalExcludedPercent! })}
                        >
                          reset
                        </button>
                      )}
                      {f.custom && (
                        <button
                          type="button"
                          className="btn-link cohort-reset"
                          aria-label={`Remove ${f.label}`}
                          onClick={() => removeEligFilter(f.id)}
                        >
                          remove
                        </button>
                      )}
                    </li>
                  );
                })}
              </ul>
            )}

            {eligFilters && (
              <form className="cohort-add" onSubmit={submitNewRule}>
                <input
                  type="text"
                  placeholder="Add a rule, e.g. eGFR below 30"
                  value={newLabel}
                  maxLength={60}
                  onChange={(e) => setNewLabel(e.target.value)}
                  aria-label="New rule"
                />
                <select value={newType} onChange={(e) => setNewType(e.target.value as "inclusion" | "exclusion")} aria-label="Rule type">
                  <option value="exclusion">Exclude</option>
                  <option value="inclusion">Include</option>
                </select>
                <input
                  type="number"
                  min={0}
                  max={99}
                  value={newPct}
                  onChange={(e) => setNewPct(e.target.value)}
                  aria-label="Estimated % excluded"
                  className="cohort-add-pct"
                />
                <button type="submit" className="btn-secondary" disabled={!newLabel.trim()}>Add</button>
              </form>
            )}
          </section>

          {/* ------------------------------ 2. Funnel ----------------------------- */}
          <section className="cohort-section">
            <h3>2. Patient funnel</h3>
            {regions.length === 0 && (
              <p className="cohort-warning">Pick at least one region in Edit Parameters to estimate patient numbers.</p>
            )}
            {baseLoading && <BlockSkeleton variant="list" count={4} label="Estimating the patient pool…" />}
            {baseError && <p className="cohort-warning">{baseError}</p>}
            {base && !baseLoading && (
              <>
                <ol className="cohort-funnel">
                  {funnel.map((s, i) => (
                    <li key={i} className={i === funnel.length - 1 ? "is-final" : ""}>
                      <div className="cohort-funnel-text">
                        <span>{s.label}</span>
                        <span className="cohort-funnel-count">
                          {fmt(s.count)}
                          {s.note && <small> {s.note}</small>}
                        </span>
                      </div>
                      <div className="cohort-bar">
                        <span style={{ width: `${Math.max(1.5, (s.count / maxFunnel) * 100)}%` }} />
                      </div>
                    </li>
                  ))}
                </ol>

                {/* ------------------------- 3. Feasibility ------------------------- */}
                <h3>3. Feasibility</h3>
                {target > 0 && feasibility ? (
                  <div className={`cohort-feasibility cohort-feasibility--${feasibility.tone}`}>
                    <strong>{feasibility.label}.</strong> {feasibility.text}
                    <div className="cohort-feasibility-math">
                      {fmt(eligible)} eligible × {Math.round(consentRate * 100)}% expected to enrol ≈{" "}
                      <strong>{fmt(recruitable)}</strong> vs. target of <strong>{fmt(target)}</strong>
                      {ratio != null && <> ({ratio.toFixed(1)}×)</>}
                    </div>
                  </div>
                ) : (
                  <p className="muted">Set a sample size in Edit Parameters to check feasibility.</p>
                )}
              </>
            )}
          </section>

          {/* ------------------------------ 4. What-if ---------------------------- */}
          <section className="cohort-section">
            <div className="cohort-section-head">
              <h3>4. What if we relax a rule?</h3>
              <button
                type="button"
                className="btn-secondary"
                onClick={askAi}
                disabled={relaxLoading || applied.length === 0}
              >
                {relaxLoading ? "Asking AI…" : relax ? "Ask AI again" : "Ask AI for suggestions"}
              </button>
            </div>
            {base && whatIf.length > 0 && (
              <ul className="cohort-whatif">
                {whatIf.map(({ rule, gain }) => (
                  <li key={rule.id}>
                    Dropping <strong>{rule.label}</strong> would add about <strong>+{fmt(gain)}</strong> patients.
                  </li>
                ))}
              </ul>
            )}
            {applied.length === 0 && <p className="muted">Apply some rules to see their impact.</p>}
            {relaxError && <p className="cohort-warning">{relaxError}</p>}
            {relax && (
              <div className="cohort-relax">
                {relax.summary && <p className="muted">{relax.summary}</p>}
                {relax.suggestions.length === 0 && <p className="muted">The AI found no safe way to relax these rules.</p>}
                {relax.suggestions.map((s) => {
                  const rule = rules.find((r) => r.id === s.ruleId);
                  if (!rule) return null;
                  const done = appliedSuggestions.has(s.ruleId);
                  const before = retain(rule);
                  const after = 1 - s.newEstimatedExcludedPercent / 100;
                  const gain = done || !selectedFilterIds.has(rule.id) ? 0 : eligible * (after / before) - eligible;
                  return (
                    <div key={s.ruleId} className="cohort-relax-item">
                      <div className="cohort-relax-top">
                        <span className={`badge ${s.scientificRisk}`}>{s.scientificRisk} scientific risk</span>
                        {gain >= 1 && <span className="cohort-gain">+{fmt(gain)} patients</span>}
                      </div>
                      <div>
                        <s className="muted">{rule.label}</s> → <strong>{s.suggestion}</strong>
                      </div>
                      {s.rationale && <div className="muted cohort-small">{s.rationale}</div>}
                      <button
                        type="button"
                        className="btn-link"
                        disabled={done}
                        onClick={() => {
                          updateEligFilter(rule.id, {
                            label: s.suggestion.slice(0, 60),
                            detail: s.suggestion,
                            estimatedExcludedPercent: s.newEstimatedExcludedPercent,
                          });
                          setAppliedSuggestions((p) => new Set(p).add(s.ruleId));
                        }}
                      >
                        {done ? "Applied" : "Apply this change"}
                      </button>
                    </div>
                  );
                })}
              </div>
            )}
          </section>

          {/* --------------------------- 5. Where they are ------------------------ */}
          <section className="cohort-section">
            <h3>5. Where the eligible patients are</h3>
            {base && base.countries.length > 0 ? (
              <table className="cohort-table">
                <thead>
                  <tr>
                    <th>Country</th>
                    <th className="num">With condition</th>
                    <th className="num">Eligible (est.)</th>
                    <th aria-label="Share" />
                  </tr>
                </thead>
                <tbody>
                  {base.countries.map((c) => {
                    const n = c.ageEligiblePatients * retainAll;
                    return (
                      <tr key={c.country}>
                        <td>
                          {c.country}
                          {c.regionShare < 1 && <div className="muted cohort-small">{c.regions.join(", ")}</div>}
                        </td>
                        <td className="num">{fmt(c.patientsWithCondition)}</td>
                        <td className="num"><strong>{fmt(n)}</strong></td>
                        <td className="cohort-table-bar">
                          <div className="cohort-bar"><span style={{ width: `${(n / maxCountry) * 100}%` }} /></div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            ) : (
              !baseLoading && <p className="muted">No patient estimate yet.</p>
            )}
            <p className="muted cohort-small">Next, the Site Map shows which sites are closest to these patients.</p>
          </section>
        </div>

        <details className="cohort-method">
          <summary>How this is estimated</summary>
          <p>{base?.method ?? "Population × prevalence × age share, then each applied rule removes its estimated %."}</p>
          <p>
            These are planning estimates, not counts from patient records. For real numbers, run the same rules on a
            real-world data source (EHR or claims).
          </p>
          {base && base.warnings.length > 0 && (
            <ul>
              {base.warnings.map((w) => <li key={w}>{w}</li>)}
            </ul>
          )}
        </details>
      </div>
      <WizardNextLink />
    </div>
  );
}
