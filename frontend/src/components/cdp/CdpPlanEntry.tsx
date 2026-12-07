import { useMemo, useState, type ReactNode } from "react";
import { useWorkflowStore } from "../../store/workflowStore";
import { hasPlanContent } from "../../hooks/useCdpSave";
import { usePipelineSelect, pipelineDerived } from "../../hooks/usePipeline";
import Select from "../ui/Select";
import SearchableSelect from "../ui/SearchableSelect";
import { searchIndications } from "../../services/indicationSearch.service";
import { allConfiguredCountries } from "../../utils/region";
import {
  CDP_AGE_GROUPS,
  CDP_PHASES,
  STRATEGIC_OBJECTIVES,
  STUDY_TYPES,
  THERAPEUTIC_AREAS,
  sampleCdp,
} from "../../constants/cdp";
import { CdpSection, KpiInputCard, ListEditor } from "./CdpUi";
import ProtocolUploadPanel from "./ProtocolUploadPanel";
import SavedCdpReportsModal from "./SavedCdpReportsModal";
import CdpResumeDraft from "./CdpResumeDraft";
import type { CdpTargetProductProfile } from "../../types/cdp";
import { AppIcon } from "../ui/Icons";
import { useConfirm } from "../../hooks/useConfirm";

async function searchIndicationValues(q: string): Promise<string[]> {
  return (await searchIndications(q)).results;
}

const TPP_CARDS: { key: keyof CdpTargetProductProfile; label: string; icon: ReactNode; placeholder: string }[] = [
  { key: "targetPopulation", label: "Target Patient Population", icon: <AppIcon name="users" />, placeholder: "e.g. Adults with Type 2 Diabetes" },
  { key: "desiredOutcome", label: "Desired Clinical Outcome", icon: <AppIcon name="target" />, placeholder: "e.g. HbA1c reduction" },
  { key: "safetyExpectations", label: "Safety Expectations", icon: <AppIcon name="shield" />, placeholder: "e.g. Low hypoglycemia risk" },
  { key: "competitiveDifferentiator", label: "Competitive Differentiator", icon: <AppIcon name="star" />, placeholder: "e.g. Once-daily oral therapy" },
];

/**
 * Unified Clinical Development Plan entry screen.
 * Option A: upload a protocol / synopsis / study brief (AI extraction runs when
 * "Generate Clinical Development Plan" is clicked). Option B: manual entry.
 * Both can be combined; manual entries override extracted values.
 */
export default function CdpPlanEntry() {
  const {
    meta,
    regionOptions,
  } = usePipelineSelect((s) => ({
    meta: s.meta,
    regionOptions: pipelineDerived.regionOptions(s),
  }));
  const cdp = useWorkflowStore((s) => s.cdpData);
  const updateProfile = useWorkflowStore((s) => s.updateProfile);
  const updateTpp = useWorkflowStore((s) => s.updateTpp);
  const updateEnrollment = useWorkflowStore((s) => s.updateEnrollment);
  const updateProtocol = useWorkflowStore((s) => s.updateProtocol);
  const toggleObjective = useWorkflowStore((s) => s.toggleObjective);
  const setCdpData = useWorkflowStore((s) => s.setCdpData);
  const resetCdp = useWorkflowStore((s) => s.resetCdp);
  const generatedAt = useWorkflowStore((s) => s.generatedAt);
  const manualCount = useWorkflowStore((s) => s.manualFields.length);
  const [geoQuery, setGeoQuery] = useState("");
  const [savedOpen, setSavedOpen] = useState(false);
  const confirm = useConfirm();

  const countries = useMemo(() => allConfiguredCountries(regionOptions), [regionOptions]);
  const geoMatches = countries
    .filter((c) => !cdp.protocol.targetGeography.includes(c))
    .filter((c) => c.toLowerCase().includes(geoQuery.trim().toLowerCase()))
    .slice(0, 8);

  const p = cdp.profile;
  const e = cdp.enrollment;
  const profileDone = [p.studyName, p.indication, p.phase, p.therapeuticArea].filter(Boolean).length;

  return (
    <div className="cdp-screen">
      <CdpResumeDraft onShowAll={() => setSavedOpen(true)} />
      <div className="cdp-screen-toolbar">
        <div className="cdp-completeness" title="Core study profile fields completed">
          <span className="cdp-completeness-ring" style={{ ["--pct" as string]: `${(profileDone / 4) * 100}%` }}>
            {profileDone}/4
          </span>
          <span className="cdp-muted">Core profile fields</span>
          {generatedAt && (
            cdp.updatedAt && cdp.updatedAt > generatedAt ? (
              <span className="badge medium">Plan edited since last generation. Generate again to refresh the results.</span>
            ) : (
              <span className="badge low"><AppIcon name="check" /> Plan generated · {new Date(generatedAt).toLocaleString()}</span>
            )
          )}
        </div>
        <div className="cdp-toolbar-actions">
          <button type="button" className="save-run-btn" onClick={() => setSavedOpen(true)} title="Reopen a Final CDP Report you saved earlier">
            <AppIcon name="folder" /> Saved CDP Reports
          </button>
          <button
            type="button"
            className="save-run-btn"
            onClick={async () => {
              // UI-014: loading the sample replaces the plan on screen.
              if (
                hasPlanContent(useWorkflowStore.getState()) &&
                !(await confirm({
                  title: "Replace with the sample plan?",
                  message: "The plan on screen is replaced with the sample plan. Your current entries will be lost.",
                  confirmLabel: "Replace",
                  danger: true,
                }))
              ) {
                return;
              }
              setCdpData(sampleCdp());
            }}
            title="Fill the plan with an illustrative Type 2 Diabetes example (sample data)"
          >
            Load sample plan
          </button>
          <button
            type="button"
            className="save-run-btn"
            onClick={async () => {
              const ok = await confirm({
                title: "Clear the whole plan?",
                message: "Every entry in the Clinical Development Plan is cleared.",
                confirmLabel: "Clear plan",
                danger: true,
              });
              if (ok) resetCdp();
            }}
          >
            Reset
          </button>
        </div>
      </div>

      <ProtocolUploadPanel />

      <div className="cdp-or-divider" role="separator">
        <span>AND / OR</span>
      </div>

      <div className="cdp-option-head">
        <span className="cdp-option-badge">Option B</span>
        <div>
          <strong>Manual CDP Creation</strong>
          <div className="cdp-muted">
            Enter or adjust the study details.{" "}
            {manualCount > 0 ? `${manualCount} manually entered field(s) will override document values.` : "Values extracted from an uploaded document will fill empty fields."}
          </div>
        </div>
      </div>

      <div className="cdp-grid cdp-grid--2">
        <CdpSection title="Study Profile" subtitle="Core identity of the clinical study" icon={<AppIcon name="flask" />}>
          <div className="cdp-form-grid">
            <label className="field-block">
              <span className="field-label">Study Name</span>
              <input value={p.studyName} placeholder="e.g. ABC-301" onChange={(ev) => updateProfile({ studyName: ev.target.value })} />
            </label>
            <label className="field-block">
              <span className="field-label">Sponsor</span>
              <input value={p.sponsor} placeholder="Sponsor organisation" onChange={(ev) => updateProfile({ sponsor: ev.target.value })} />
            </label>
            <label className="field-block">
              <span className="field-label">Therapeutic Area</span>
              <Select
                fullWidth
                value={p.therapeuticArea}
                onChange={(v) => updateProfile({ therapeuticArea: v })}
                placeholder="Select area…"
                options={[...new Set([...THERAPEUTIC_AREAS, ...(p.therapeuticArea ? [p.therapeuticArea] : [])])].map((a) => ({ value: a, label: a }))}
              />
            </label>
            <label className="field-block">
              <span className="field-label">
                Indication <span className="field-required">*</span>
              </span>
              <SearchableSelect
                fullWidth
                value={p.indication}
                onChange={(v) => updateProfile({ indication: v })}
                disabled={!meta}
                placeholder="Select or search indication…"
                options={[...new Set([...(meta?.indications ?? []), ...(p.indication ? [p.indication] : [])])].map((i) => ({ value: i, label: i }))}
                onSearch={searchIndicationValues}
              />
            </label>
            <div className="field-block cdp-span-2">
              <span className="field-label" id="cdp-phase-label">Trial Phase</span>
              <div className="phase-pills" role="group" aria-labelledby="cdp-phase-label">
                {CDP_PHASES.map((ph) => (
                  <button
                    key={ph}
                    type="button"
                    className={`phase-pill ${p.phase === ph ? "active" : ""}`}
                    aria-pressed={p.phase === ph}
                    onClick={() => updateProfile({ phase: ph })}
                  >
                    {p.phase === ph && <span className="phase-pill-check" aria-hidden="true"><AppIcon name="check" /></span>}
                    {ph}
                  </button>
                ))}
              </div>
            </div>
            <label className="field-block cdp-span-2">
              <span className="field-label">Study Type</span>
              <Select
                fullWidth
                value={p.studyType}
                onChange={(v) => updateProfile({ studyType: v })}
                placeholder="Select study type…"
                options={[...new Set([...STUDY_TYPES, ...(p.studyType ? [p.studyType] : [])])].map((t) => ({ value: t, label: t }))}
              />
            </label>
          </div>
        </CdpSection>

        <CdpSection title="Target Product Profile (TPP)" subtitle="What success looks like for this asset" icon={<AppIcon name="pill" />}>
          <div className="cdp-tpp-grid">
            {TPP_CARDS.map((c) => (
              <label key={c.key} className="cdp-tpp-card">
                <span className="cdp-tpp-head">
                  <span className="cdp-tpp-icon" aria-hidden="true">{c.icon}</span>
                  {c.label}
                </span>
                <textarea
                  rows={2}
                  className="cdp-textarea"
                  placeholder={c.placeholder}
                  value={cdp.tpp[c.key]}
                  onChange={(ev) => updateTpp({ [c.key]: ev.target.value })}
                />
              </label>
            ))}
          </div>
        </CdpSection>
      </div>

      <CdpSection title="Enrollment Strategy" subtitle="High-level operational targets" icon={<AppIcon name="trend" />}>
        <div className="cdp-kpi-grid">
          <KpiInputCard label="Target Enrollment" unit="patients" value={e.targetEnrollment} onChange={(v) => updateEnrollment({ targetEnrollment: v })} />
          <KpiInputCard label="Number of Countries" unit="countries" value={e.numberOfCountries} min={1} onChange={(v) => updateEnrollment({ numberOfCountries: v })} />
          <KpiInputCard label="Number of Sites" unit="sites" value={e.numberOfSites} onChange={(v) => updateEnrollment({ numberOfSites: v })} />
          <KpiInputCard label="Recruitment Duration" unit="months" value={e.recruitmentDurationMonths} onChange={(v) => updateEnrollment({ recruitmentDurationMonths: v })} />
          <KpiInputCard label="Estimated Study Duration" unit="months" value={e.studyDurationMonths} onChange={(v) => updateEnrollment({ studyDurationMonths: v })} />
        </div>
      </CdpSection>

      <div className="cdp-grid cdp-grid--2">
        <CdpSection
          title="Strategic Objectives"
          subtitle="These weight the country strategy and the site ranking later on"
          icon={<AppIcon name="compass" />}
        >
          <div className="phase-pills cdp-objective-pills" role="group" aria-label="Strategic objectives">
            {STRATEGIC_OBJECTIVES.map((o) => {
              const active = cdp.objectives.includes(o.value);
              return (
                <button
                  key={o.value}
                  type="button"
                  className={`phase-pill cdp-objective-pill ${active ? "active" : ""}`}
                  onClick={() => toggleObjective(o.value)}
                  title={o.hint}
                  aria-pressed={active}
                >
                  {active && <span className="phase-pill-check" aria-hidden="true"><AppIcon name="check" /></span>}
                  {o.label}
                </button>
              );
            })}
          </div>
          <p className="cdp-muted" style={{ marginTop: 10 }}>
            {cdp.objectives.length === 0
              ? "No objectives selected. Balanced weighting will be used."
              : `${cdp.objectives.length} objective(s) selected. Hover a pill to see how it affects the recommendations.`}
          </p>
        </CdpSection>

        <CdpSection title="Population & Geography" subtitle="Used for evidence gaps and auto-filling the analysis" icon={<AppIcon name="globe" />}>
          <div className="field-block">
            <span className="field-label" id="cdp-age-label">Age Groups</span>
            <div className="phase-pills" role="group" aria-labelledby="cdp-age-label">
              {CDP_AGE_GROUPS.map((a) => {
                const active = cdp.protocol.ageGroups.includes(a);
                return (
                  <button
                    key={a}
                    type="button"
                    className={`phase-pill ${active ? "active" : ""}`}
                    aria-pressed={active}
                    onClick={() =>
                      updateProtocol({
                        ageGroups: active ? cdp.protocol.ageGroups.filter((g) => g !== a) : [...cdp.protocol.ageGroups, a],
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
          <div className="field-block">
            <span className="field-label">Preferred Geography (optional)</span>
            {cdp.protocol.targetGeography.length > 0 && (
              <div className="region-chip-row">
                {cdp.protocol.targetGeography.map((c) => (
                  <span key={c} className="region-chip">
                    {c}
                    <button
                      type="button"
                      aria-label={`Remove ${c}`}
                      onClick={() => updateProtocol({ targetGeography: cdp.protocol.targetGeography.filter((x) => x !== c) })}
                    >
                      ×
                    </button>
                  </span>
                ))}
              </div>
            )}
            <input
              className="region-search"
              placeholder="Add a country…"
              value={geoQuery}
              onChange={(ev) => setGeoQuery(ev.target.value)}
            />
            {geoQuery.trim() && (
              <div className="cdp-geo-suggest">
                {geoMatches.length === 0 ? (
                  <span className="cdp-muted">No matching configured country.</span>
                ) : (
                  geoMatches.map((c) => (
                    <button
                      key={c}
                      type="button"
                      className="chip cdp-chip-btn"
                      onClick={() => {
                        updateProtocol({ targetGeography: [...cdp.protocol.targetGeography, c] });
                        setGeoQuery("");
                      }}
                    >
                      + {c}
                    </button>
                  ))
                )}
              </div>
            )}
          </div>
          <label className="field-block">
            <span className="field-label">Primary Endpoint</span>
            <input
              value={cdp.protocol.primaryEndpoint}
              placeholder="e.g. Change from baseline in HbA1c at Week 26"
              onChange={(ev) => updateProtocol({ primaryEndpoint: ev.target.value })}
            />
          </label>
        </CdpSection>
      </div>
      <CdpSection
        title="Protocol Details"
        subtitle="Filled from the uploaded document when available, and editable"
        icon={<AppIcon name="dna" />}
      >
        <div className="cdp-grid cdp-grid--4">
          <div className="cdp-fixed-card cdp-mini-card">
            <span className="field-label">Inclusion Criteria</span>
            <ListEditor items={cdp.protocol.inclusionCriteria} onChange={(v) => updateProtocol({ inclusionCriteria: v })} placeholder="Add criterion" />
          </div>
          <div className="cdp-fixed-card cdp-mini-card">
            <span className="field-label">Exclusion Criteria</span>
            <ListEditor items={cdp.protocol.exclusionCriteria} onChange={(v) => updateProtocol({ exclusionCriteria: v })} placeholder="Add criterion" />
          </div>
          <div className="cdp-fixed-card cdp-mini-card">
            <span className="field-label">Secondary Endpoints</span>
            <ListEditor items={cdp.protocol.secondaryEndpoints} onChange={(v) => updateProtocol({ secondaryEndpoints: v })} placeholder="Add endpoint" />
          </div>
          <div className="cdp-fixed-card cdp-mini-card">
            <span className="field-label">Study Objectives</span>
            <ListEditor items={cdp.protocol.studyObjectives} onChange={(v) => updateProtocol({ studyObjectives: v })} placeholder="Add objective" />
          </div>
        </div>
      </CdpSection>
      {savedOpen && <SavedCdpReportsModal onClose={() => setSavedOpen(false)} />}
    </div>
  );
}