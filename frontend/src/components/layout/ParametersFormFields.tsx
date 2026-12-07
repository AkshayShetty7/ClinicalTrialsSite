import { useId, useState, type FormEvent } from "react";
import { usePipelineSelect, pipelineDerived } from "../../hooks/usePipeline";
import Select from "../ui/Select";
import SearchableSelect from "../ui/SearchableSelect";
import { MIN_TARGET_ENROLLMENT } from "../../constants/trialLimits";
import RegionMultiSelect from "../prediction/RegionMultiSelect";
import { CloseIcon } from "../ui/Icons";
import { searchIndications } from "../../services/indicationSearch.service";
import type { TrialForm } from "../../types";
import { AppIcon } from "../ui/Icons";

async function searchIndicationValues(query: string): Promise<string[]> {
  const res = await searchIndications(query);
  return res.results;
}

const PHASES = ["Phase I", "Phase II", "Phase III", "Phase IV"];
const BUDGETS = ["Low", "Mid", "High", "All"];
const AGE_GROUPS = ["Child (0–17)", "Adult (18–64)", "Older Adult (65+)"];
const PHASE_DURATION_HINT: Record<string, string> = {
  "Phase I": "12–24",
  "Phase II": "18–30",
  "Phase III": "24–48",
  "Phase IV": "12–36",
};

export default function ParametersFormFields({
  onSubmit,
  title = "Analysis Parameters",
  submitLabel = "Start Analysis",
  onClose,
  draft,
  setDraft,
}: {
  onSubmit: (e: FormEvent) => void;
  title?: string;
  submitLabel?: string;
  onClose?: () => void;
  /** Optional local copy of the form. When passed, edits go here instead of the shared pipeline form. */
  draft?: TrialForm;
  setDraft?: (updater: TrialForm | ((f: TrialForm) => TrialForm)) => void;
}) {
  const store = usePipelineSelect((s) => ({ meta: s.meta, form: s.form, setForm: s.setForm, regionOptions: pipelineDerived.regionOptions(s), running: s.running }));
  const { meta, regionOptions, running } = store;
  const form = draft ?? store.form;
  const setForm = setDraft ?? store.setForm;
  const errId = useId();
  const [submitted, setSubmitted] = useState(false);
  const [touched, setTouched] = useState<Record<string, boolean>>({});
  const [regionsReset, setRegionsReset] = useState<string[] | null>(null);
  const touch = (key: string) =>
    setTouched((prev) => ({ ...prev, [key]: true }));

  // The progress bar only counts a number once it passes the same rules as the
  // validation messages below (UI-038), so an invalid value never reads as "set".
  const sampleSizeValid =
    form.sampleSize !== "" &&
    Number.isInteger(Number(form.sampleSize)) &&
    Number(form.sampleSize) >= MIN_TARGET_ENROLLMENT;
  const durationValid =
    form.durationMonths !== "" &&
    Number.isInteger(Number(form.durationMonths)) &&
    Number(form.durationMonths) >= 1 &&
    Number(form.durationMonths) <= 240;

  // Required: Indication. Everything else is optional, but if filled in it
  // must be valid (UI-038).
  const errors: Record<string, string | null> = {
    indication: form.indication ? null : "Select an indication to continue.",
    sampleSize:
      form.sampleSize === ""
        ? null
        : !Number.isFinite(Number(form.sampleSize)) || Number(form.sampleSize) < MIN_TARGET_ENROLLMENT
          ? `Enter at least ${MIN_TARGET_ENROLLMENT} patients.`
          : !Number.isInteger(Number(form.sampleSize))
            ? "Enter a whole number of patients."
            : null,
    durationMonths:
      form.durationMonths === ""
        ? null
        : !Number.isFinite(Number(form.durationMonths)) ||
            !Number.isInteger(Number(form.durationMonths)) ||
            Number(form.durationMonths) < 1 ||
            Number(form.durationMonths) > 240
          ? "Enter a whole number of months between 1 and 240."
          : null,
  };
  const showError = (k: string) => (submitted || touched[k]) && errors[k] ? errors[k] : null;
  const fieldError = (k: string) => {
    const msg = showError(k);
    return msg ? (
      <span className="field-error" id={`${errId}-${k}`} role="alert">
        {msg}
      </span>
    ) : null;
  };
  const ariaFor = (k: string) =>
    showError(k) ? { "aria-invalid": true as const, "aria-describedby": `${errId}-${k}` } : {};

  function handleFormSubmit(e: FormEvent) {
    setSubmitted(true);
    const firstBad = Object.keys(errors).find((k) => errors[k]);
    if (firstBad) {
      e.preventDefault();
      const el = document.querySelector<HTMLElement>(`[data-field="${firstBad}"] input, [data-field="${firstBad}"] button`);
      el?.focus();
      return;
    }
    onSubmit(e);
  }

  const fieldStatus = [
    { key: "indication", label: "Indication", done: !!form.indication },
    { key: "phase", label: "Phase", done: !!form.phase },
    { key: "ageGroups", label: "Age Group", done: form.ageGroups.length > 0 },
    { key: "sampleSize", label: "Target Enrollment", done: sampleSizeValid },
    { key: "regions", label: "Region / Country", done: form.regions.length > 0 },
    { key: "durationMonths", label: "Duration", done: durationValid },
    { key: "budgetTier", label: "Budget Tier", done: !!form.budgetTier },
  ];
  const doneCount = fieldStatus.filter((f) => f.done).length;
  const totalCount = fieldStatus.length;
  const allSet = doneCount === totalCount;
  // Only the Indication is required. Everything else is optional, so it is listed as "not set", never as "left".
  const optionalNotSet = fieldStatus.filter((f) => f.key !== "indication" && !f.done).map((f) => f.label);

  const durationHint = form.phase ? PHASE_DURATION_HINT[form.phase] : null;

  return (
    <form className="card params-form" onSubmit={handleFormSubmit} noValidate>
      <div className="sidebar-form-title-row">
        <div className="sidebar-form-title">
          <span className="sidebar-form-icon" aria-hidden="true">
            <svg
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.8"
              strokeLinecap="round"
              strokeLinejoin="round"
            >
              <rect x="5" y="3" width="14" height="18" rx="2" />
              <path d="M9 3v2h6V3" />
              <path d="M8 10h8M8 14h8M8 18h5" />
            </svg>
          </span>
          {title}
        </div>
        {onClose && (
          <button
            type="button"
            className="icon-close-btn"
            onClick={onClose}
            aria-label="Close"
          >
            <CloseIcon className="btn-icon" />
          </button>
        )}
      </div>

      <div className="sidebar-progress" data-tooltip={`${doneCount} of ${totalCount} fields set`}>
        <div
          className="sidebar-progress-track"
          role="progressbar"
          aria-label="Parameters set"
          aria-valuemin={0}
          aria-valuemax={totalCount}
          aria-valuenow={doneCount}
          aria-valuetext={`${doneCount} of ${totalCount} fields set`}
        >
          <div
            className="sidebar-progress-fill"
            style={{ width: `${(doneCount / totalCount) * 100}%` }}
          />
        </div>
        <span className="sidebar-progress-count">
          {doneCount} of {totalCount} set
        </span>
      </div>
      <div className="params-form-grid">
        <div className="params-form-col-group">
          <label data-field="indication" className={`field-block${fieldStatus[0].done ? " field-block--done" : ""}`}>
            <span className="field-label">
              Indication <span className="field-required">*</span>
              {fieldStatus[0].done && <span className="field-check-badge" aria-hidden="true"><AppIcon name="check" /></span>}
            </span>
            <SearchableSelect
              fullWidth
              className="indication-select"
              value={form.indication}
              onChange={(v) => {
                // Regions are cleared when the indication changes. Remember what was cleared so the user is told and can undo.
                // A second change with nothing selected drops the old list, so Undo never restores a stale selection.
                if (v !== form.indication) {
                  setRegionsReset(form.regions.length > 0 ? form.regions : null);
                }
                setForm({ ...form, indication: v, regions: v === form.indication ? form.regions : [] });
                touch("indication");
              }}
              disabled={!meta}
              ariaInvalid={showError("indication") ? true : undefined}
              ariaDescribedBy={showError("indication") ? `${errId}-indication` : undefined}
              placeholder="Select or search indication…"
              options={(meta?.indications ?? []).map((ind) => ({
                value: ind,
                label: ind,
              }))}
              onSearch={searchIndicationValues}
            />
            {fieldError("indication")}
          </label>

          <div
            role="group"
            aria-labelledby="age-group-label"
            className={`field-block${fieldStatus[2].done ? " field-block--done" : ""}`}
          >
            <span className="field-label" id="age-group-label">
              Age Group <span className="field-optional">(optional)</span>
              {fieldStatus[2].done && <span className="field-check-badge" aria-hidden="true"><AppIcon name="check" /></span>}
            </span>
            <div className="phase-pills">
              {AGE_GROUPS.map((a) => {
                const active = form.ageGroups.includes(a);
                return (
                  <button
                    key={a}
                    type="button"
                    className={`phase-pill ${active ? "active" : ""}`}
                    aria-pressed={active}
                    onClick={() =>
                      setForm({
                        ...form,
                        ageGroups: active
                          ? form.ageGroups.filter((g) => g !== a)
                          : [...form.ageGroups, a],
                      })
                    }
                  >
                    {active && <span className="phase-pill-check" aria-hidden="true"><AppIcon name="check" /></span>}
                    {a}
                  </button>
                );
              })}
            </div>
          </div>

          <label className={`field-block${fieldStatus[4].done ? " field-block--done" : ""}`}>
            <span className="field-label-row">
              <span className="field-label">
                Region / Country <span className="field-optional">(optional)</span>
                {fieldStatus[4].done && <span className="field-check-badge" aria-hidden="true"><AppIcon name="check" /></span>}
              </span>
              {form.regions.length > 0 && (
                <span className="field-selected-chip">
                  {form.regions.length} selected
                </span>
              )}
            </span>
            <RegionMultiSelect
              options={regionOptions}
              selected={form.regions}
              onChange={(regions) => {
                setRegionsReset(null);
                setForm({ ...form, regions });
              }}
              disabled={!meta}
            />
            {regionsReset && form.regions.length === 0 && (
              <span className="field-note" role="status">
                {regionsReset.length} selected region{regionsReset.length === 1 ? " was" : "s were"} cleared because the indication changed.{" "}
                <button
                  type="button"
                  className="field-undo"
                  onClick={() => {
                    setForm({ ...form, regions: regionsReset });
                    setRegionsReset(null);
                  }}
                >
                  Undo
                </button>
              </span>
            )}
          </label>
        </div>

        <div className="params-form-col-group">
          <div
            role="group"
            aria-labelledby="phase-label"
            className={`field-block${fieldStatus[1].done ? " field-block--done" : ""}`}
          >
            <span className="field-label" id="phase-label">
              Phase <span className="field-optional">(optional)</span>
              {fieldStatus[1].done && <span className="field-check-badge" aria-hidden="true"><AppIcon name="check" /></span>}
            </span>
            <div className="phase-pills">
              {PHASES.map((p) => (
                <button
                  key={p}
                  type="button"
                  className={`phase-pill ${form.phase === p ? "active" : ""}`}
                  aria-pressed={form.phase === p}
                  onClick={() => setForm({ ...form, phase: p })}
                >
                  {form.phase === p && (
                    <span className="phase-pill-check" aria-hidden="true"><AppIcon name="check" /></span>
                  )}
                  {p}
                </button>
              ))}
            </div>
          </div>

          <label data-field="sampleSize" className={`field-block${fieldStatus[3].done ? " field-block--done" : ""}`}>
            <span className="field-label">
              Target Enrollment <span className="field-optional">(optional)</span>
              {fieldStatus[3].done && <span className="field-check-badge" aria-hidden="true"><AppIcon name="check" /></span>}
            </span>
            <input
              type="number"
              min={MIN_TARGET_ENROLLMENT}
              step={1}
              placeholder="e.g. 300"
              onBlur={() => touch("sampleSize")}
              {...ariaFor("sampleSize")}
              value={form.sampleSize}
              onChange={(e) =>
                setForm({
                  ...form,
                  sampleSize:
                    e.target.value === "" ? "" : Number(e.target.value),
                })
              }
            />
            {fieldError("sampleSize")}
          </label>

          <label data-field="durationMonths" className={`field-block${fieldStatus[5].done ? " field-block--done" : ""}`}>
            <span className="field-label">
              Duration (months) <span className="field-optional">(optional)</span>
              {fieldStatus[5].done && <span className="field-check-badge" aria-hidden="true"><AppIcon name="check" /></span>}
            </span>
            <input
              type="number"
              min={1}
              step={1}
              placeholder="e.g. 18"
              onBlur={() => touch("durationMonths")}
              {...ariaFor("durationMonths")}
              value={form.durationMonths}
              onChange={(e) =>
                setForm({
                  ...form,
                  durationMonths:
                    e.target.value === "" ? "" : Number(e.target.value),
                })
              }
            />
            {fieldError("durationMonths")}
            {durationHint && (
              <span className="field-hint">
                Typical {form.phase} trials run {durationHint} months
              </span>
            )}
          </label>

          <label className={`field-block${fieldStatus[6].done ? " field-block--done" : ""}`}>
            <span className="field-label">
              Budget Tier <span className="field-optional">(optional)</span>
              {fieldStatus[6].done && <span className="field-check-badge" aria-hidden="true"><AppIcon name="check" /></span>}
            </span>
            <Select
              fullWidth
              value={form.budgetTier}
              onChange={(v) => setForm({ ...form, budgetTier: v })}
              placeholder="Select budget tier…"
              options={BUDGETS.map((b) => ({
                value: b,
                label: b === "All" ? "All (no budget constraint)" : b,
              }))}
            />
          </label>
        </div>
      </div>

      <div className="params-form-actions">
        {!running && (!form.indication || optionalNotSet.length > 0) && (
          <div className="sidebar-run-hint params-form-hint">
            {!form.indication && <strong>Indication is required. </strong>}
            {optionalNotSet.length > 0 && <>Optional, not set: {optionalNotSet.join(", ")}</>}
          </div>
        )}
        <button
          type="submit"
          className={`btn-primary sidebar-run-btn params-form-submit${allSet ? " sidebar-run-btn--ready" : ""}`}
          disabled={running || !meta}
        >
          <span className="sidebar-run-icon" aria-hidden="true">
            <svg
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="2"
              strokeLinecap="round"
              strokeLinejoin="round"
            >
              <path d="M13 2 3 14h8l-1 8 10-12h-8z" />
            </svg>
          </span>
          {running ? "Running…" : submitLabel}
        </button>
      </div>
    </form>
  );
}