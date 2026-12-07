import { useEffect, useRef, useState, type CSSProperties } from "react";
import type {
  MapSiteRow,
  SiteCombinationResponse,
  SiteCombinationStrategyResult,
} from "../../types";
import { countryMatches } from "../../utils/region";
import { fetchSiteCombination } from "../../services/siteCombination.service";
import { formatRiskScore } from "../../utils/siteMapFormat";
import WizardNextLink from "../ui/WizardNextLink";
import { usePipelineSelect } from "../../hooks/usePipeline";
import StageLoader from "../ui/StageLoader";
import CardSkeleton from "../ui/CardSkeleton";
import Select from "../ui/Select";
import Tooltip from "../ui/Tooltip";
import ErrorBanner from "../ui/ErrorBanner";

const STRATEGY_SHORT_LABEL: Record<
  SiteCombinationStrategyResult["strategy"],
  string
> = {
  "lowest-risk-first": "Least-risky sites",
  "lowest-cost-first": "Cheapest sites",
  "highest-capacity-first": "Highest-capacity sites",
  balanced: "Balanced",
};

const STRATEGY_ACCENT: Record<SiteCombinationStrategyResult["strategy"], string> = {
  "lowest-risk-first": "var(--success)",
  "lowest-cost-first": "var(--info)",
  "highest-capacity-first": "var(--warning)",
  balanced: "var(--primary)",
};

const STRATEGY_BG: Record<SiteCombinationStrategyResult["strategy"], string> = {
  "lowest-risk-first": "var(--success-light)",
  "lowest-cost-first": "color-mix(in srgb, var(--info) 8%, transparent)",
  "highest-capacity-first": "var(--warning-light)",
  balanced: "var(--primary-light)",
};

const STRATEGY_BORDER: Record<SiteCombinationStrategyResult["strategy"], string> = {
  "lowest-risk-first": "color-mix(in srgb, var(--success) 25%, var(--card))",
  "lowest-cost-first": "color-mix(in srgb, var(--info) 25%, var(--card))",
  "highest-capacity-first": "color-mix(in srgb, var(--warning) 30%, var(--card))",
  balanced: "color-mix(in srgb, var(--primary) 20%, var(--card))",
};

export default function SiteCombinationPlanner({
  indication,
  country,
  selectedCountries,
  onCountryChange,
  countrySearchLoading,
  sites,
  defaultTargetEnrollment,
}: {
  indication: string;
  country: string;
  selectedCountries?: string[];
  onCountryChange?: (country: string) => void;
  countrySearchLoading?: boolean;
  phase?: string;
  sites: MapSiteRow[];
  defaultTargetEnrollment?: number;
}) {
  const [target, setTarget] = useState<number | "">(
    defaultTargetEnrollment ?? "",
  );
  const [result, setResult] = useState<SiteCombinationResponse | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const userEditedTargetRef = useRef(false);
  // Auto-run is keyed by country + target, so a country change re-runs it.
  const lastAutoRunForRef = useRef<string | null>(null);
  // Id of the latest request. Responses from older requests are ignored, so a
  // slow result for the previous country can't overwrite the current one.
  const latestRunRef = useRef(0);

  const sitesBelongToCountry =
    sites.length > 0 && sites.every((s) => countryMatches(s.country, country));

  async function run(overrideTarget?: number) {
    const effectiveTarget = overrideTarget ?? target;
    if (!effectiveTarget || effectiveTarget <= 0) {
      setError("Enter a target enrollment greater than 0.");
      return;
    }
    const runId = ++latestRunRef.current;
    setLoading(true);
    setError(null);
    try {
      const res = await fetchSiteCombination({
        indication,
        country,
        targetEnrollment: Number(effectiveTarget),
        sites: sites.map((s) => ({
          siteId: s.siteId,
          siteName: s.siteName,
          city: s.city,
          country: s.country,
          recruitablePatients: s.recruitablePatients,
          riskScore: s.riskScore,
          baseCostUsd: s.siteCost.baseCostUsd,
          perPatientCostUsd: s.siteCost.perPatientCostUsd,
        })),
      });
      if (runId !== latestRunRef.current) return;
      setResult(res);
    } catch (err) {
      if (runId !== latestRunRef.current) return;
      setError((err as Error).message);
      setResult(null);
    } finally {
      if (runId === latestRunRef.current) setLoading(false);
    }
  }

  // UI-006: when the country changes, drop the previous country's result and
  // ignore any request still running for it.
  useEffect(() => {
    latestRunRef.current += 1;
    setResult(null);
    setError(null);
    setLoading(false);
  }, [country]);

  useEffect(() => {
    if (userEditedTargetRef.current) return;
    if (typeof defaultTargetEnrollment === "number" && defaultTargetEnrollment > 0) {
      setTarget(defaultTargetEnrollment);
    }
  }, [defaultTargetEnrollment]);

  useEffect(() => {
    if (userEditedTargetRef.current) return;
    if (typeof defaultTargetEnrollment !== "number" || defaultTargetEnrollment <= 0) {
      return;
    }
    // Wait until the selected country's sites have loaded, so we don't run
    // the new country against the previous country's sites.
    if (!country || countrySearchLoading) return;
    if (sites.length === 0) return;
    // The planner's effects run before the page's loader starts, so right
    // after a country switch `sites` still holds the PREVIOUS country's rows
    // (and loading is still false). Never run against those.
    if (!sitesBelongToCountry) return;
    const key = `${country}|${defaultTargetEnrollment}`;
    if (lastAutoRunForRef.current === key) return;
    lastAutoRunForRef.current = key;
    run(defaultTargetEnrollment);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [country, defaultTargetEnrollment, sites, countrySearchLoading, sitesBelongToCountry]);

  const { running, analyzing } = usePipelineSelect((st) => ({ running: st.running, analyzing: st.analyzing }));
  const showLoadingOverlay = loading || !!countrySearchLoading || running || analyzing;

  return (
    // Layout: the header (country + target + button) stays fixed at the top;
    // only the results area below it scrolls.
    <div className="card planner-card">
      <div className="map-controls">
        {selectedCountries && selectedCountries.length > 0 ? (
          <label className="map-field" style={{ marginTop: 20 }}>
            <Select
              value={country}
              onChange={(v) => onCountryChange?.(v)}
              disabled={!!countrySearchLoading}
              options={selectedCountries.map((c) => ({ value: c, label: c }))}
            />
          </label>
        ) : (
          <span className="map-field-note">
            No region selected yet — pick one in Step 1 (or apply an AI
            prediction) to choose a country here.
          </span>
        )}

        <label className="map-field" style={{ marginLeft: "auto" }}>
          <span>Target enrollment</span>
          <input
            type="number"
            min={1}
            placeholder="e.g. 300"
            value={target}
            onChange={(e) => {
              userEditedTargetRef.current = true;
              setTarget(e.target.value === "" ? "" : Number(e.target.value));
            }}
          />
        </label>
        <Tooltip
          as="button"
          type="button"
          className="predict-btn map-search-btn"
          onClick={() => run()}
          disabled={loading || !target || !country || !sitesBelongToCountry}
          text={!country ? "Select a country above first" : undefined}
        >
          Find combination
        </Tooltip>
      </div>

      {/* The overlay sits OUTSIDE the scrolling element: an absolute child of
          a scroller only covers its first screenful and scrolls away with the
          content, leaving the lower cards half-faded. */}
      <div className="scroll-body-frame">
        {/* Refreshing existing results: keep them visible under the loader.
            First load is handled by the strategy-card skeleton below. */}
        {showLoadingOverlay && result && (
          <div className="table-loading-overlay">
            <StageLoader
              label={countrySearchLoading ? "Loading sites…" : "Finding site combinations…"}
            />
          </div>
        )}
      <div className="card-scroll-body planner-results">
        {error && (
          <ErrorBanner
            message={error}
            onRetry={target && country && sitesBelongToCountry ? () => void run() : undefined}
            onDismiss={() => setError(null)}
          />
        )}

        {showLoadingOverlay && !result && (
          // Same grid and parts as the strategy cards: title, four facts, site rows.
          <div style={{ marginTop: 10 }}>
            <CardSkeleton
              count={4}
              subtitle={false}
              facts={4}
              lines={3}
              gridClassName="skeleton-card-grid skeleton-card-grid--narrow"
              label={countrySearchLoading ? "Loading sites…" : "Finding site combinations…"}
            />
          </div>
        )}

        {result && (
          <>
            {result.warnings.map((w, i) => (
              <p key={i} className="warning-text">
                {w}
              </p>
            ))}

            <div
              style={{
                display: "grid",
                gridTemplateColumns: "repeat(auto-fit, minmax(240px, 1fr))",
                gap: 12,
                marginTop: 10,
                alignItems: "start",
              }}
            >
              {[...result.strategies]
                .sort((a, b) => {
                  const aBalanced = a.strategy === "balanced" ? 1 : 0;
                  const bBalanced = b.strategy === "balanced" ? 1 : 0;
                  return aBalanced - bBalanced;
                })
                .map((s) => (
                  <div
                    key={s.strategy}
                    className="card combo-strategy-card"
                    style={
                      {
                        minHeight: 220,
                        "--strategy-accent": STRATEGY_ACCENT[s.strategy] ?? "var(--accent)",
                        "--strategy-bg": STRATEGY_BG[s.strategy] ?? "var(--card)",
                        "--strategy-border": STRATEGY_BORDER[s.strategy] ?? "var(--line)",
                      } as CSSProperties
                    }
                  >
                    <div className="combo-strategy-card-head">
                      <span className="combo-strategy-card-title">
                        {STRATEGY_SHORT_LABEL[s.strategy] ?? s.label}
                      </span>
                      {s.strategy === "balanced" && (
                        <span className="badge accent">Recommended</span>
                      )}
                    </div>
                    <div className="final-grid" style={{ marginTop: 12 }}>
                      <div className="item">
                        <div className="k">Sites needed</div>
                        <div className="v">{s.sites.length}</div>
                      </div>
                      <div className="item">
                        <div className="k">Total patients</div>
                        <div className="v">
                          {s.totalPatients.toLocaleString()}
                          {!s.meetsTarget && (
                            <span className="badge medium" style={{ marginLeft: 6 }}>
                              short of target
                            </span>
                          )}
                        </div>
                      </div>
                      <div className="item">
                        <div className="k">Est. total cost</div>
                        <div className="v">
                          {s.totalEstimatedCostUsd !== null
                            ? `$${s.totalEstimatedCostUsd.toLocaleString()}`
                            : "N/A (cost data unavailable)"}
                        </div>
                      </div>
                      <div className="item">
                        <div className="k">Average</div>
                        <div className="v">{formatRiskScore(s.averageRiskScore)}</div>
                      </div>
                    </div>
                    <div className="combo-strategy-section-label">Site</div>
                    <div className="combo-strategy-site-list">
                      {s.sites.map((site) => (
                        <div key={site.siteId} className="combo-strategy-site-row">
                          <Tooltip
                            as="div"
                            text={site.siteName}
                            className="combo-strategy-site-name"
                          >
                            {site.siteName}
                          </Tooltip>
                          <div className="combo-strategy-site-stats">
                            <span>
                              Available: {site.recruitablePatientsAvailable.toLocaleString()}
                            </span>
                            <span>Taken: {site.patientsTaken.toLocaleString()}</span>
                            <span>{formatRiskScore(site.riskScore)}</span>
                            <span>
                              Cost:{" "}
                              {site.estimatedCostUsd !== null
                                ? `$${site.estimatedCostUsd.toLocaleString()}`
                                : "N/A"}
                            </span>
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>
                ))}
            </div>
          </>
        )}
      </div>
      </div>
      <WizardNextLink />
    </div>
  );
}