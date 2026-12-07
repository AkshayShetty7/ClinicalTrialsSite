import { useEffect, useMemo, useRef, useState } from "react";
import L from "../../lib/leafletGlobal";
import { addBaseLayer } from "../../lib/mapTiles";
import "leaflet/dist/leaflet.css";
import { useWorkflowStore } from "../../store/workflowStore";
import { fetchCountryStrategy } from "../../services/cdp.service";
import EditableText, { useHasEdits } from "./EditableText";
import { EDIT_GROUPS, editKey } from "../../utils/cdpEdits";
import { COUNTRY_METRICS } from "../../constants/cdp";
import { AiProgress, AiSourceChip, CdpEmpty, CdpSection, KpiStat, ScoreBar } from "./CdpUi";
import type { CountryRecommendation } from "../../types/cdp";
import { AppIcon } from "../ui/Icons";
import { themeColor } from "../../lib/themeColors";import { useAbortable, isAbortError } from "../../hooks/useAbortable";
import ErrorBanner from "../ui/ErrorBanner";
import { useConfirm } from "../../hooks/useConfirm";
import BlockSkeleton, { SkeletonBar } from "../ui/BlockSkeleton";
import CardSkeleton from "../ui/CardSkeleton";

const STEPS = [
  "Loading live competing-trial counts",
  "Pulling prevalence, regulatory and cost data",
  "Scoring population match and feasibility",
  "Checking which countries close evidence gaps",
  "Weighting scores by strategic objectives",
  "Writing the recommendation rationale",
];

function resolveCountryMapPalette() {
  return {
    focusStroke: themeColor("--primary-dark", "#021848"),
    planColor: themeColor("--primary", "#4342d1"),
    idleStroke: themeColor("--neutral-400", "#94a3b8"),
    idleFill: themeColor("--neutral-300", "#cbd5e1"),
  };
}

function markerStyleFor(
  inPlan: boolean,
  isFocus: boolean,
  palette: ReturnType<typeof resolveCountryMapPalette>,
): L.PathOptions {
  return {
    color: isFocus ? palette.focusStroke : inPlan ? palette.planColor : palette.idleStroke,
    weight: isFocus ? 3 : 1.5,
    fillColor: inPlan ? palette.planColor : palette.idleFill,
    fillOpacity: inPlan ? 0.55 : 0.35,
  };
}

function CountryMap({
  countries,
  selected,
  focused,
  onFocus,
}: {
  countries: CountryRecommendation[];
  selected: string[];
  focused: string | null;
  onFocus: (c: string) => void;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const mapRef = useRef<L.Map | null>(null);
  const layerRef = useRef<L.LayerGroup | null>(null);
  const markerByCountryRef = useRef(new Map<string, L.CircleMarker>());
  const appliedStateRef = useRef(new Map<string, { inPlan: boolean; isFocus: boolean }>());
  const onFocusRef = useRef(onFocus);
  onFocusRef.current = onFocus;
  const selectedSetRef = useRef(new Set(selected));
  selectedSetRef.current = new Set(selected);
  const focusedRef = useRef(focused);
  focusedRef.current = focused;

  useEffect(() => {
    if (!ref.current || mapRef.current) return;
    const map = L.map(ref.current, { center: [20, 10], zoom: 1.5, minZoom: 1, worldCopyJump: true, zoomSnap: 0.5 });
    const removeBaseLayer = addBaseLayer(L, map, 8);
    layerRef.current = L.layerGroup().addTo(map);
    mapRef.current = map;
    const ro = new ResizeObserver(() => map.invalidateSize());
    ro.observe(ref.current);
    return () => {
      ro.disconnect();
      removeBaseLayer();
      map.remove();
      mapRef.current = null;
      layerRef.current = null;
      markerByCountryRef.current.clear();
      appliedStateRef.current.clear();
    };
  }, []);

  // O-33: build markers only when the country list itself changes.
  useEffect(() => {
    const layer = layerRef.current;
    if (!layer) return;
    layer.clearLayers();
    markerByCountryRef.current.clear();
    appliedStateRef.current.clear();

    const palette = resolveCountryMapPalette();
    const currentSelected = selectedSetRef.current;
    const currentFocused = focusedRef.current;

    for (const c of countries) {
      const inPlan = currentSelected.has(c.country);
      const isFocus = currentFocused === c.country;
      const marker = L.circleMarker([c.lat, c.lng], {
        radius: 6 + c.overallScore / 9,
        ...markerStyleFor(inPlan, isFocus, palette),
      });
      marker.bindTooltip(
        () =>
          `<strong>${c.country}</strong><br/>#${c.rank} · ${c.overallScore}/100${
            selectedSetRef.current.has(c.country) ? " · in plan" : ""
          }`,
        { direction: "top" },
      );
      marker.on("click", () => onFocusRef.current(c.country));
      marker.addTo(layer);
      markerByCountryRef.current.set(c.country, marker);
      appliedStateRef.current.set(c.country, { inPlan, isFocus });
    }
  }, [countries]);

  // O-33: on selection or focus change, update only the markers whose state changed.
  useEffect(() => {
    if (markerByCountryRef.current.size === 0) return;
    const palette = resolveCountryMapPalette();
    const selectedSet = new Set(selected);

    markerByCountryRef.current.forEach((marker, country) => {
      const inPlan = selectedSet.has(country);
      const isFocus = focused === country;
      const prev = appliedStateRef.current.get(country);
      if (prev && prev.inPlan === inPlan && prev.isFocus === isFocus) return;
      marker.setStyle(markerStyleFor(inPlan, isFocus, palette));
      appliedStateRef.current.set(country, { inPlan, isFocus });
    });
  }, [selected, focused]);
  return <div ref={ref} className="cdp-country-map" aria-label="Country strategy map" />;
}

export default function CountryStrategy() {
  const cdp = useWorkflowStore((s) => s.cdpData);
  const gaps = useWorkflowStore((s) => s.evidenceGapData);
  const data = useWorkflowStore((s) => s.countryStrategyData);
  const setData = useWorkflowStore((s) => s.setCountryStrategyData);
  const selected = useWorkflowStore((s) => s.selectedStrategyCountries);
  const toggle = useWorkflowStore((s) => s.toggleStrategyCountry);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [showAll, setShowAll] = useState(false);
  const [focused, setFocused] = useState<string | null>(null);
  const [view, setView] = useState<"cards" | "table">("cards");
  const cardRefs = useRef<Record<string, HTMLElement | null>>({});

  const cdpChanged = !!data && !!cdp.updatedAt && cdp.updatedAt > data.generatedAt;
  const gapsChanged = !!data && !!gaps?.generatedAt && gaps.generatedAt > data.generatedAt;
  const stale = cdpChanged || gapsChanged;
  const staleMessage =
    cdpChanged && gapsChanged
      ? "The CDP and evidence gaps have changed since this ran. Regenerate to refresh."
      : gapsChanged
        ? "Evidence gaps were re-run since this strategy was generated. Regenerate to refresh."
        : "The CDP has changed since this ran. Regenerate to refresh.";

  const hasEdits = useHasEdits(EDIT_GROUPS.countries);
  const { begin, cancel } = useAbortable();
  const confirm = useConfirm();

  async function run() {
    if (
      hasEdits &&
      !(await confirm({
        title: "Replace your edits?",
        message:
          "You edited country rationale text. Regenerating replaces those edits with new AI text. Your country choices are kept.",
        confirmLabel: "Regenerate",
        danger: true,
      }))
    ) {
      return;
    }
    const signal = begin();
    setLoading(true);
    setError(null);
    try {
      setData(await fetchCountryStrategy(cdp, gaps, signal), { keepChoices: true });
    } catch (err) {
      if (!isAbortError(err)) setError((err as Error).message);
    } finally {
      setLoading(false);
    }
  }

  const visible = useMemo(() => {
    if (!data) return [];
    return showAll ? data.countries : data.countries.filter((c) => c.recommended || selected.includes(c.country));
  }, [data, showAll, selected]);

  function focus(country: string) {
    setFocused(country);
    if (!visible.some((c) => c.country === country)) setShowAll(true);
    setTimeout(() => cardRefs.current[country]?.scrollIntoView({ behavior: "smooth", block: "nearest" }), 60);
  }

  // Explicit reset (UI-014): back to the AI picks and default split.
  async function resetChoices() {
    if (!data) return;
    const ok = await confirm({
      title: "Reset to the AI picks?",
      message:
        "Your country choices and enrollment splits go back to the AI picks. Edits to country rationale text are also replaced.",
      confirmLabel: "Reset",
      danger: true,
    });
    if (!ok) return;
    // Read the latest strategy: it may have changed while the dialog was open.
    const latest = useWorkflowStore.getState().countryStrategyData;
    if (latest) setData(latest);
  }

  const runBtn = (
    <>
      <button type="button" className="btn-primary" onClick={run} disabled={loading || !cdp.profile.indication}>
        <AppIcon name="sparkle" />
        {loading ? "Generating…" : data ? "Regenerate Strategy" : "Generate Country Strategy"}
      </button>
      {data && (
        <button type="button" className="btn-secondary" onClick={resetChoices} disabled={loading}>
          Reset my choices
        </button>
      )}
    </>
  );

  if (!data) {
    return (
      <div className="cdp-screen">
        {loading ? (
          <>
            <AiProgress title="AI is building the country strategy" steps={STEPS} active onCancel={cancel} />
            {/* Preview of the result layout: KPI row, map + weighting, country cards. */}
            <BlockSkeleton variant="kpis" count={4} />
            <div className="cdp-grid cdp-grid--map">
              <div className="skeleton-section">
                <SkeletonBar width="32%" height={14} />
                <BlockSkeleton variant="map" height={300} />
              </div>
              <div className="skeleton-section">
                <SkeletonBar width="44%" height={14} />
                <BlockSkeleton variant="bars" count={6} />
              </div>
            </div>
            <CardSkeleton count={6} rank score badges={2} bars={3} lines={1} gridClassName="cdp-country-grid" />
          </>
        ) : (
          <CdpEmpty
            title="No country strategy yet"
            detail={
              !cdp.profile.indication
                ? "Set the Indication on the CDP screen first."
                : gaps
                  ? "Uses your CDP, strategic objectives and evidence gaps to rank countries."
                  : "Tip: run the Evidence Gap Assessment first so countries are scored on gap coverage."
            }
            action={runBtn}
          />
        )}
        {error && <ErrorBanner message={error} onRetry={run} onDismiss={() => setError(null)} />}
      </div>
    );
  }

  const planCountries = data.countries.filter((c) => selected.includes(c.country));
  const avgScore = planCountries.length ? Math.round(planCountries.reduce((a, c) => a + c.overallScore, 0) / planCountries.length) : 0;
  const avgGap = planCountries.length ? Math.round(planCountries.reduce((a, c) => a + c.evidenceGapCoverage.score, 0) / planCountries.length) : 0;
  const gapTagsCovered = new Set(planCountries.flatMap((c) => c.coveredGapTags));

  return (
    <div className="cdp-screen">
      <div className="cdp-screen-toolbar">
        <div className="cdp-toolbar-meta">
          <AiSourceChip llm={data.llm === "llm" ? "AI" : "heuristic"} />
          {stale && <span className="badge medium">{staleMessage}</span>}
        </div>
        <div className="cdp-toolbar-actions">
          <div className="view-toggle" role="group" aria-label="Results view">
            <button type="button" className={`view-toggle-btn${view === "cards" ? " active" : ""}`} aria-pressed={view === "cards"} onClick={() => setView("cards")}>Cards</button>
            <button type="button" className={`view-toggle-btn${view === "table" ? " active" : ""}`} aria-pressed={view === "table"} onClick={() => setView("table")}>Table</button>
          </div>
          <label className="cdp-switch">
            <input type="checkbox" checked={showAll} onChange={(e) => setShowAll(e.target.checked)} />
            Show all {data.countries.length} countries
          </label>
          {runBtn}
        </div>
      </div>
      {loading && <AiProgress title="Regenerating country strategy" steps={STEPS} active onCancel={cancel} />}
      {error && <ErrorBanner message={error} onRetry={run} onDismiss={() => setError(null)} />}
      {data.warnings.map((w) => (
        <p key={w} className="warning-text"><AppIcon name="alert" /> {w}</p>
      ))}

      <div className="cdp-kpi-grid">
        <KpiStat label="Countries in Plan" value={planCountries.length} tone="accent" hint={`target ${cdp.enrollment.numberOfCountries || "—"}`} />
        <KpiStat label="Avg Strategy Score" value={avgScore} unit="/100" tone={avgScore >= 60 ? "good" : "warn"} />
        <KpiStat label="Avg Gap Coverage" value={avgGap} unit="/100" tone={avgGap >= 60 ? "good" : "warn"} />
        <KpiStat label="Gap Themes Covered" value={gapTagsCovered.size} hint={[...gapTagsCovered].join(", ") || "none"} />
      </div>

      <div className="cdp-grid cdp-grid--map">
        <CdpSection title="Strategy Map" subtitle="Click a bubble to open its card. Bubble size shows the score" icon={<AppIcon name="map" />} className="cdp-map-section">
          <CountryMap countries={data.countries} selected={selected} focused={focused} onFocus={focus} />
          <p className="cdp-strategy-narrative">{data.narrative}</p>
        </CdpSection>
        <CdpSection title="Objective Weighting" subtitle="How your strategic objectives weight each metric" icon={<AppIcon name="scale" />}>
          <div className="cdp-weight-list">
            {COUNTRY_METRICS.map((m) => {
              const w = Math.round((data.weights[m.key] ?? 0) * 100);
              return (
                <div key={m.key} className="cdp-weight-row" title={m.hint}>
                  <span className="cdp-weight-label">{m.label}{m.inverted ? " ↓" : ""}</span>
                  <span className="cdp-weight-track"><span style={{ width: `${w * 3}%` }} /></span>
                  <span className="cdp-weight-value">{w}%</span>
                </div>
              );
            })}
          </div>
          <p className="cdp-muted" style={{ marginTop: 8 }}>↓ lower is better (the inverse is used in the overall score).</p>
        </CdpSection>
      </div>

      {view === "cards" ? (
        <div className="cdp-country-grid">
          {visible.map((c) => {
            const inPlan = selected.includes(c.country);
            const isFocused = focused === c.country;
            return (
              <article
                key={c.country}
                ref={(el) => {
                  cardRefs.current[c.country] = el;
                }}
                tabIndex={0}
                aria-label={`${c.country}, rank ${c.rank}, score ${c.overallScore} out of 100`}
                className={`cdp-country-card${inPlan ? " cdp-country-card--selected" : ""}${isFocused ? " cdp-country-card--focused" : ""}`}
                onMouseEnter={() => setFocused(c.country)}
                onFocus={() => setFocused(c.country)}
                onKeyDown={(e) => {
                  if (e.target !== e.currentTarget) return;
                  if (e.key === "Enter" || e.key === " ") {
                    e.preventDefault();
                    setFocused(c.country);
                  }
                }}
              >
                <header className="cdp-country-head">
                  <span className="ranking-rank-badge">#{c.rank}</span>
                  <div className="cdp-country-id">
                    <div className="cdp-country-name">{c.country}</div>
                    <div className="cdp-muted">{c.region}{c.recommended ? " · AI recommended" : ""}</div>
                  </div>
                  <div className="cdp-country-score">
                    {c.overallScore}
                    <span>/100</span>
                  </div>
                </header>
                <div className="cdp-country-body">
                  {COUNTRY_METRICS.map((m) => (
                    <ScoreBar
                      key={m.key}
                      label={`${m.label}${m.inverted ? " ↓" : ""}`}
                      value={c[m.key].score}
                      inverted={m.inverted}
                      caption={c[m.key].label}
                      title={`${m.hint} · source: ${c[m.key].source}`}
                    />
                  ))}
                  <EditableText
                    editKey={editKey.countryRationale(c.country)}
                    value={c.rationale}
                    className="cdp-country-rationale"
                    label={`rationale for ${c.country}`}
                  />
                </div>
                <footer className="cdp-country-foot">
                  <div className="cdp-tag-row">
                    {c.coveredGapTags.slice(0, 4).map((t) => (
                      <span key={t} className="cdp-tag">{t}</span>
                    ))}
                  </div>
                  <button
                    type="button"
                    className={inPlan ? "btn-primary cdp-plan-toggle" : "save-run-btn cdp-plan-toggle"}
                    onClick={() => toggle(c.country)}
                    aria-pressed={inPlan}
                  >
                    {inPlan ? <><AppIcon name="check" /> In plan</> : "+ Add to plan"}
                  </button>
                </footer>
              </article>
            );
          })}
        </div>
      ) : (
        <CdpSection title="Country Comparison" icon={<AppIcon name="chart" />}>
          <div className="table-scroll">
            <table className="cdp-table">
              <thead>
                <tr>
                  <th>#</th>
                  <th>Country</th>
                  <th>Overall</th>
                  {COUNTRY_METRICS.map((m) => (
                    <th key={m.key} title={m.hint}>{m.label}{m.inverted ? " ↓" : ""}</th>
                  ))}
                  <th>Plan</th>
                </tr>
              </thead>
              <tbody>
                {visible.map((c) => (
                  <tr key={c.country} className={selected.includes(c.country) ? "cdp-row-selected" : ""}>
                    <td>{c.rank}</td>
                    <td><strong>{c.country}</strong></td>
                    <td><strong>{c.overallScore}</strong></td>
                    {COUNTRY_METRICS.map((m) => (
                      <td key={m.key} title={c[m.key].label}>
                        <span className={`cdp-cell-score cdp-tone-text-${(m.inverted ? 100 - c[m.key].score : c[m.key].score) >= 67 ? "good" : (m.inverted ? 100 - c[m.key].score : c[m.key].score) >= 40 ? "warn" : "bad"}`}>
                          {c[m.key].score}
                        </span>
                      </td>
                    ))}
                    <td>
                      <input type="checkbox" checked={selected.includes(c.country)} onChange={() => toggle(c.country)} aria-label={`Include ${c.country}`} />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </CdpSection>
      )}
    </div>
  );
}