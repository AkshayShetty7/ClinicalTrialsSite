import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { usePipelineSelect } from "../../hooks/usePipeline";
import { fetchNctLookup } from "../../services/nctLookup.service";
import { searchRareDiseases } from "../../services/rareDisease.service";
import TopBar from "../layout/TopBar";
import { WORKFLOW_STEPS } from "../../constants/workflow";
import HistoryModal from "../runs/HistoryModal";
import type { NctLookupResponse, RareDiseaseSearchResult, TrialForm } from "../../types";
import { AppIcon } from "../ui/Icons";
import { PRODUCT_TAGLINE } from "../../constants/brand";
import { useListboxNavigation } from "../../hooks/useListboxNavigation";

interface LandingScreenProps {
  onEnterDashboard: () => void;
  onStartManual: () => void;
  /** Opens the Clinical Development Plan workflow (CDP_DRIVEN). */
  onCreateCdp: () => void;
  onOpenRareDisease: (orphaCode: string) => void;
  /** Opens the Data Ingestion page (data sources and dataset uploads). */
  onOpenDataIngestion: () => void;
}

const NCT_ID_PATTERN = /^NCT\d{6,9}$/i;
const RARE_DISEASE_SEARCH_MIN_CHARS = 2;
const RARE_DISEASE_SEARCH_DEBOUNCE_MS = 300;

function SearchIcon() {
  return (
    <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <circle cx="11" cy="11" r="7" />
      <path d="m21 21-4.3-4.3" />
    </svg>
  );
}

function LandingIllustration() {

  return (
    <svg viewBox="0 0 320 200" className="landing-illustration" aria-hidden="true">
      <ellipse cx="160" cy="145" rx="105" ry="42" fill="var(--primary-light)" />
      <circle cx="95" cy="122" r="42" fill="var(--primary-light)" />
      <circle cx="225" cy="125" r="46" fill="var(--primary-light)" />
      <circle cx="160" cy="98" r="48" fill="var(--primary-light)" />
      <circle cx="42" cy="55" r="15" fill="var(--primary-light)" />
      <circle cx="26" cy="82" r="8" fill="var(--primary-light)" />
      <circle cx="278" cy="58" r="13" fill="var(--primary-light)" />
      <circle cx="296" cy="80" r="7" fill="var(--primary-light)" />
      <circle cx="252" cy="172" r="9" fill="var(--primary-light)" />

      <path
        d="M160 40c-24.3 0-44 19.7-44 44 0 33 44 76 44 76s44-43 44-76c0-24.3-19.7-44-44-44Z"
        fill="var(--primary)"
      />
      <circle cx="160" cy="84" r="16" fill="var(--card)" />
    </svg>
  );
}

// UI-009: built from the same list that drives the dashboard's WorkflowNav,
// so the landing card can't drift from the real steps.
const DIRECT_STEPS = WORKFLOW_STEPS.map((step) => step.label);
const CDP_WORKFLOW_STEPS = [
  "Clinical Development Plan",
  "Evidence Gap Assessment",
  "Country Strategy",
  "Enrollment Planning",
  "Milestones",
  "Final CDP Report",
  "Site Selection Analysis",
];

/** Homepage workflow card — Start Analysis and Clinical Development Plan share this exact component and styling. */
function HeroCard({
  icon,
  title,
  description,
  steps,
  cta,
  onClick,
}: {
  icon: ReactNode;
  title: string;
  description: string;
  steps: string[];
  cta: string;
  onClick: () => void;
}) {
  return (
    <div className="landing-hero-card landing-action-card" onClick={onClick}>
      <div className="landing-hero-head">
        <span className="landing-hero-icon" aria-hidden="true">{icon}</span>
        <h2 className="landing-hero-title">{title}</h2>
      </div>
      <p className="landing-hero-desc">{description}</p>
      <ol className="landing-hero-steps">
        <li className="landing-hero-step landing-hero-step--home"><span>Home</span></li>
        {steps.map((st) => (
          <li key={st} className="landing-hero-step"><span>{st}</span></li>
        ))}
      </ol>
      <button
        type="button"
        className="btn-primary landing-hero-btn"
        onClick={(e) => {
          e.stopPropagation();
          onClick();
        }}
      >
        {cta}
      </button>
    </div>
  );
}

export default function LandingScreen({
  onEnterDashboard,
  onStartManual,
  onCreateCdp,
  onOpenRareDisease,
  onOpenDataIngestion,
}: LandingScreenProps) {
  const [historyOpen, setHistoryOpen] = useState(false);
  const {
    runAnalysisFromNct,
  } = usePipelineSelect((s) => ({
    runAnalysisFromNct: s.runAnalysisFromNct,
  }));
  const [nctInput, setNctInput] = useState("");
  const [searching, setSearching] = useState(false);
  const [searchError, setSearchError] = useState<string | null>(null);
  const [lookupResult, setLookupResult] = useState<NctLookupResponse | null>(null);
  const [rareQuery, setRareQuery] = useState("");
  const [rareOpen, setRareOpen] = useState(false);
  const [rareResults, setRareResults] = useState<RareDiseaseSearchResult[]>([]);
  const [rareLoading, setRareLoading] = useState(false);
  const [rareError, setRareError] = useState<string | null>(null);
  const [rareMenuFlip, setRareMenuFlip] = useState(false);
  const rareWrapRef = useRef<HTMLDivElement>(null);
  const rareInputWrapRef = useRef<HTMLDivElement>(null);
  const rareInputRef = useRef<HTMLInputElement>(null);
  const rareRequestIdRef = useRef(0);

  const rareMenuVisible =
    rareOpen && rareQuery.trim().length >= RARE_DISEASE_SEARCH_MIN_CHARS;

  const handleSelectRareDisease = useCallback(
    (result: RareDiseaseSearchResult) => {
      setRareOpen(false);
      setRareQuery("");
      onOpenRareDisease(result.orphaCode);
    },
    [onOpenRareDisease],
  );

  const rareNavItems = useMemo(
    () => rareResults.map((r) => ({ id: r.orphaCode, result: r })),
    [rareResults],
  );

  const {
    listboxId: rareListboxId,
    activeIndex: rareActiveIndex,
    setActiveIndex: setRareActiveIndex,
    activeDescendantId: rareActiveDescendantId,
    getOptionId: getRareOptionId,
    handleKeyDown: handleRareKeyDown,
  } = useListboxNavigation({
    items: rareNavItems,
    open: rareMenuVisible && !rareLoading && !rareError,
    onOpen: () => setRareOpen(true),
    onClose: () => {
      setRareOpen(false);
      rareInputRef.current?.focus();
    },
    onSelect: (item) => handleSelectRareDisease(item.result),
  });

  useEffect(() => {
    const el = rareInputWrapRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    const spaceBelow = window.innerHeight - rect.bottom;
    const spaceAbove = rect.top;
    setRareMenuFlip(spaceBelow < 260 && spaceAbove > spaceBelow);
  }, [rareOpen]);

  useEffect(() => {
    const trimmed = rareQuery.trim();
    if (trimmed.length < RARE_DISEASE_SEARCH_MIN_CHARS) {
      setRareResults([]);
      setRareLoading(false);
      setRareError(null);
      return;
    }
    setRareLoading(true);
    setRareError(null);
    const myRequestId = ++rareRequestIdRef.current;
    const timer = setTimeout(() => {
      searchRareDiseases(trimmed)
        .then(({ results }) => {
          if (rareRequestIdRef.current !== myRequestId) return;
          setRareResults(results);
          setRareLoading(false);
        })
        .catch((err) => {
          if (rareRequestIdRef.current !== myRequestId) return;
          setRareResults([]);
          setRareLoading(false);
          setRareError((err as Error).message);
        });
    }, RARE_DISEASE_SEARCH_DEBOUNCE_MS);
    return () => clearTimeout(timer);
  }, [rareQuery]);

  useEffect(() => {
    if (!rareOpen) return;
    function handleClickOutside(e: MouseEvent) {
      if (rareWrapRef.current && !rareWrapRef.current.contains(e.target as Node)) {
        setRareOpen(false);
      }
    }
    document.addEventListener("mousedown", handleClickOutside);
    return () => document.removeEventListener("mousedown", handleClickOutside);
  }, [rareOpen]);

  async function handleSearch() {
    const id = nctInput.trim();
    if (!id) {
      setSearchError("Enter an NCT number first.");
      return;
    }
    if (!NCT_ID_PATTERN.test(id)) {
      setSearchError(`"${id}" doesn't look like a valid NCT number (expected e.g. NCT01234567).`);
      return;
    }
    setSearching(true);
    setSearchError(null);
    try {
      const result = await fetchNctLookup(id);
      setLookupResult(result);
    } catch (err) {
      setSearchError((err as Error).message);
    } finally {
      setSearching(false);
    }
  }

  function handleTryAnother() {
    setLookupResult(null);
    setSearchError(null);
  }

  function handleConfirmRun() {
    if (!lookupResult || !lookupResult.indication) return;
    const newForm: TrialForm = {
      indication: lookupResult.indication,
      phase: lookupResult.phase ?? "",
      sampleSize: lookupResult.enrollmentCount ?? "",
      durationMonths: lookupResult.durationMonths ?? "",
      budgetTier: "All",
      regions: [],
      ageGroups: lookupResult.ageGroups,
    };
    onEnterDashboard();
    runAnalysisFromNct(lookupResult, newForm);
  }

  return (
    <div className="landing-page">
      <TopBar
        onOpenHistory={() => setHistoryOpen(true)}
        onEditParameters={() => {}}
        showEditParameters={false}
        onOpenDataIngestion={onOpenDataIngestion}
      />
    <div className="landing-screen">
      <div className="landing-card">
        <div className="landing-left">
          <LandingIllustration />
          <h1 className="landing-title">
             {PRODUCT_TAGLINE}
          </h1>
          <p className="landing-subtitle">
            Plan your clinical development strategy and find the best
            countries and sites for your clinical study, using real-world data and AI.
          </p>
        </div>

        <div className="landing-right">
          {!lookupResult ? (
            <>
              <div className="landing-hero-grid">
                <HeroCard
                  icon={<AppIcon name="rocket" />}
                  title="Site Selection Analysis"
                  description="Run AI-powered site selection directly using study parameters."
                  steps={DIRECT_STEPS}
                  cta="Start Analysis"
                  onClick={onStartManual}
                />
                <HeroCard
                  icon={<AppIcon name="clipboard" />}
                  title="Clinical Development Plan"
                  description="Build a strategic Clinical Development Plan and use it to drive AI-assisted country strategy, enrollment planning, feasibility analysis, and site selection."
                  steps={CDP_WORKFLOW_STEPS}
                  cta="Create CDP"
                  onClick={onCreateCdp}
                />
              </div>

              <div className="landing-divider">
                <span>OR</span>
              </div>

              <div className="landing-secondary-grid">
              <div className="landing-panel landing-action-card">
                <h2 className="landing-panel-title">Search by NCT Number</h2>
                <label className="landing-field-label" htmlFor="nct-input">
                  Enter NCT number
                </label>
                <input
                  id="nct-input"
                  className="landing-input"
                  type="text"
                  placeholder="NCT01234567"
                  value={nctInput}
                  disabled={searching}
                  onChange={(e) => setNctInput(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") handleSearch();
                  }}
                />
                <button
                  type="button"
                  className="btn-primary landing-search-btn"
                  onClick={handleSearch}
                  disabled={searching}
                >
                  <SearchIcon />
                  {searching ? "Searching…" : "Search"}
                </button>
                {searchError && <p className="landing-error">{searchError}</p>}
              </div>

              <div className="landing-panel landing-action-card" ref={rareWrapRef}>
                <h2 className="landing-panel-title">Rare Disease Lookup</h2>
                <p className="landing-panel-hint">
                  Real Orphanet data — prevalence, incidence, inheritance, age of onset
                </p>
                <label className="landing-field-label" htmlFor="rare-disease-input">
                  Search a disease name
                </label>
                <div className="landing-rare-search-wrap" ref={rareInputWrapRef}>
                  <input
                    id="rare-disease-input"
                    ref={rareInputRef}
                    role="combobox"
                    className="landing-input"
                    type="text"
                    placeholder="e.g. Marfan syndrome"
                    value={rareQuery}
                    aria-autocomplete="list"
                    aria-haspopup="listbox"
                    aria-expanded={rareMenuVisible}
                    aria-controls={rareMenuVisible ? rareListboxId : undefined}
                    aria-activedescendant={rareActiveDescendantId}
                    onChange={(e) => {
                      setRareQuery(e.target.value);
                      setRareOpen(true);
                    }}
                    onFocus={() => setRareOpen(true)}
                    onKeyDown={handleRareKeyDown}
                    autoComplete="off"
                  />
                  {rareMenuVisible && (
                    <ul
                      id={rareListboxId}
                      role="listbox"
                      aria-label="Rare disease suggestions"
                      className={`landing-rare-menu${rareMenuFlip ? " landing-rare-menu--up" : ""}`}
                    >
                      {rareLoading && <li className="ui-select-status" role="status">Searching Orphanet…</li>}
                      {!rareLoading && rareError && (
                        <li className="ui-select-status" role="status">{rareError}</li>
                      )}
                      {!rareLoading && !rareError && rareResults.length === 0 && (
                        <li className="ui-select-status" role="status">No matching rare disease found.</li>
                      )}
                      {!rareLoading &&
                        !rareError &&
                        rareResults.map((r, idx) => {
                          const isActive = idx === rareActiveIndex;
                          return (
                            <li
                              key={r.orphaCode}
                              id={getRareOptionId(idx)}
                              role="option"
                              aria-selected={isActive}
                            >
                              <button
                                type="button"
                                tabIndex={-1}
                                className="ui-select-option"
                                style={isActive ? { background: "var(--bg)" } : undefined}
                                onMouseEnter={() => setRareActiveIndex(idx)}
                                onMouseDown={(e) => e.preventDefault()}
                                onClick={() => handleSelectRareDisease(r)}
                              >
                                {r.name}
                                <span className="landing-rare-orphacode">ORPHA:{r.orphaCode}</span>
                              </button>
                            </li>
                          );
                        })}
                    </ul>
                  )}
                </div>
              </div>
              </div>
            </>
          ) : (
            <div className="landing-panel landing-confirm">
              <h2 className="landing-panel-title">
                Found: {lookupResult.nctId}
              </h2>
              <p className="landing-confirm-brief-title">
                {lookupResult.briefTitle ?? lookupResult.officialTitle ?? "Untitled study"}
              </p>

              <dl className="landing-confirm-grid">
                <dt>Indication</dt>
                <dd>{lookupResult.indication ?? "Not disclosed"}</dd>

                <dt>Phase</dt>
                <dd>{lookupResult.phase ?? "Not disclosed"}</dd>

                <dt>Status</dt>
                <dd>{lookupResult.overallStatus ?? "Unknown"}</dd>

                <dt>Age Group</dt>
                <dd>
                  {lookupResult.ageGroups.length > 0
                    ? lookupResult.ageGroups.join(", ")
                    : "All ages"}
                </dd>

                <dt>Target Enrollment</dt>
                <dd>
                  {lookupResult.enrollmentCount != null
                    ? lookupResult.enrollmentCount.toLocaleString()
                    : "Not disclosed"}
                </dd>

                <dt>Duration</dt>
                <dd>
                  {lookupResult.durationMonths != null
                    ? `${lookupResult.durationMonths} months`
                    : "Not disclosed"}
                </dd>

                <dt>Disclosed Trial Sites</dt>
                <dd>
                  {lookupResult.siteCount > 0
                    ? `${lookupResult.siteCount} location(s) in ${lookupResult.countries.join(", ") || "unknown countries"}`
                    : "None disclosed"}
                </dd>

                <dt>Region / Budget</dt>
                <dd>Searching globally · All budget levels (no cost constraint)</dd>
              </dl>

              {!lookupResult.indication && (
                <p className="landing-error">
                  This study doesn't disclose a condition, so an analysis
                  can't be auto-run from it — try Start Analysis
                  instead.
                </p>
              )}

              <div className="landing-confirm-actions">
                <button
                  type="button"
                  className="btn-primary landing-run-btn"
                  onClick={handleConfirmRun}
                  disabled={!lookupResult.indication}
                >
                  Run Analysis
                </button>
                <button
                  type="button"
                  className="btn-secondary"
                  onClick={handleTryAnother}
                >
                  Try a Different NCT Number
                </button>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
      {historyOpen && <HistoryModal onClose={() => setHistoryOpen(false)} />}
    </div>
  );
}