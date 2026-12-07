import { useEffect, useMemo, useRef, useState } from "react";
import L from "../../lib/leafletGlobal";
import { addBaseLayer } from "../../lib/mapTiles";
import "leaflet.markercluster";
import "leaflet/dist/leaflet.css";
import "leaflet.markercluster/dist/MarkerCluster.css";
import "leaflet.markercluster/dist/MarkerCluster.Default.css";
import type { MapSiteRow } from "../../types";
import { useSiteMap } from "../../context/SiteMapContext";
import { usePipelineSelect, pipelineDerived } from "../../hooks/usePipeline";
import WizardNextLink from "../ui/WizardNextLink";
import StageLoader from "../ui/StageLoader";
import BlockSkeleton from "../ui/BlockSkeleton";
import Select from "../ui/Select";
import EmptyState from "../ui/EmptyState";
import ErrorBanner from "../ui/ErrorBanner";
import { allConfiguredCountries } from "../../utils/region";
import {
  MILES_TO_METERS,
  SITE_MAP_METRIC,
  SITE_MAP_RADIUS_MILES,
  catchmentDistanceLabel,
  coordsSourceLabel,
  escapeHtml,
  formatRiskScore,
  populationSourceLabel,
  riskBadgeClass,
  segmentsLine,
} from "../../utils/siteMapFormat";
import { AppIcon } from "../ui/Icons";

const WORLD_CENTER: [number, number] = [20, 0];
const WORLD_ZOOM = 2;

/**
 * One shared empty list (O-31). Before results arrive the map must always get
 * the same array, never a fresh `[]` per render, or it would treat every parent
 * re-render as "the sites changed" and snap back to the world view.
 */
const EMPTY_SITES: MapSiteRow[] = [];

function formatRiskWithBand(s: MapSiteRow): string {
  const band = s.riskLevel ? `${escapeHtml(s.riskLevel)} Risk` : "Unrated";
  const score = formatRiskScore(s.riskScore);
  return s.riskScore !== null ? `${band} (${score})` : band;
}

function buildPopupHtml(s: MapSiteRow, metric: "gross" | "net"): string {
  const location = [s.city, s.state, s.country]
    .filter((v): v is string => !!v)
    .map(escapeHtml)
    .join(", ");
  const grossLine = `Gross eligible: ${s.grossEligiblePatients.toLocaleString()}`;
  const netLine = `Net available: ${s.netAvailablePatients.toLocaleString()}`;
  const enrolledLine = `Already enrolled elsewhere: ${s.alreadyEnrolledPatients.toLocaleString()}`;
  const expectedRecruitmentLine =
    `Expected recruitment: ${Math.round(s.netAvailablePatients * s.assumedConsentRate).toLocaleString()} ` +
    `(${(Math.round(s.assumedConsentRate * 1000) / 10).toFixed(1)}% assumed consent rate)`;
  const primary = metric === "net" ? netLine : grossLine;
  const secondary = metric === "net" ? grossLine : netLine;
  return `
    <div class="site-popup">
      <strong>${escapeHtml(s.siteName)}</strong>
      <div>${location}</div>
      <div><strong>${primary}</strong></div>
      <div>${secondary}</div>
      <div>${enrolledLine}</div>
      <div>${expectedRecruitmentLine}</div>
      <div><span class="badge ${riskBadgeClass(s.riskScore)}">${formatRiskWithBand(s)}</span></div>
      <div class="site-popup-rationale">${escapeHtml(s.riskRationale)}</div>
      ${s.patientSegments ? `<div class="site-popup-caveat">${escapeHtml(segmentsLine(s))}</div>` : ""}
      <div class="site-popup-caveat">Coordinates: ${coordsSourceLabel(s.coordsSource)} · Radius distance: ${catchmentDistanceLabel(s.catchmentDistanceSource)} · Population: ${populationSourceLabel(s.populationSource)}</div>
    </div>
  `;
}

function buildMarkerTooltipHtml(s: MapSiteRow): string {
  const location = [s.city, s.state, s.country]
    .filter((v): v is string => !!v)
    .map(escapeHtml)
    .join(", ");
  return `
    <div class="site-tooltip">
      <strong>${escapeHtml(s.siteName)}</strong>
      <div>${location}</div>
      <div>Gross eligible: ${s.grossEligiblePatients.toLocaleString()}</div>
      <div>Net available: ${s.netAvailablePatients.toLocaleString()}</div>
      <div><span class="badge ${riskBadgeClass(s.riskScore)}">${formatRiskWithBand(s)}</span></div>
    </div>
  `;
}

function buildClusterTooltipHtml(sites: MapSiteRow[]): string {
  const totalGross = sites.reduce((sum, s) => sum + s.grossEligiblePatients, 0);
  const totalNet = sites.reduce((sum, s) => sum + s.netAvailablePatients, 0);
  const locations = [
    ...new Set(
      sites
        .map((s) =>
          [s.city, s.country].filter((v): v is string => !!v).join(", "),
        )
        .filter(Boolean),
    ),
  ];
  const shown = locations.slice(0, 4).map(escapeHtml).join("<br/>");
  const more =
    locations.length > 4
      ? `<div class="site-popup-caveat">+${locations.length - 4} more location(s)</div>`
      : "";
  return `
    <div class="site-tooltip">
      <strong>${sites.length} sites in this area</strong>
      <div>${shown}</div>
      ${more}
      <div>Combined gross eligible: ${totalGross.toLocaleString()}</div>
      <div>Combined net available: ${totalNet.toLocaleString()}</div>
    </div>
  `;
}

/* Pins are HTML (divIcon), so they can use CSS variables directly: they
   re-colour by themselves when the light / dark theme changes. */
function pinColorsForRisk(riskLevel: string | null | undefined): {
  bg: string;
  border: string;
} {
  const level = (riskLevel ?? "").toLowerCase();
  const token =
    level === "low" ? "--success" : level === "medium" ? "--warning" : level === "high" ? "--danger" : "--text-secondary";
  return {
    bg: `var(${token})`,
    border: `color-mix(in srgb, var(${token}) 45%, black)`,
  };
}

function siteIcon(
  riskLevel: string | null | undefined,
  isSelected = false,
): L.DivIcon {
  const { bg, border } = pinColorsForRisk(riskLevel);
  const size = isSelected ? 22 : 16;
  const anchor = size / 2;
  const ringBorder = isSelected
    ? "2.5px solid var(--primary)"
    : `2px solid ${border}`;
  const shadow = isSelected
    ? "0 0 0 4px var(--accent-soft), 0 2px 6px var(--map-pin-shadow)"
    : "0 1px 3px var(--map-pin-shadow)";

  return L.divIcon({
    className: isSelected ? "site-pin-icon selected-pin" : "site-pin-icon",
    html:
      `<div style="width:${size}px;height:${size}px;border-radius:50%;` +
      `background:${bg};border:${ringBorder};` +
      `box-shadow:${shadow};transition:all 0.15s ease;"></div>`,
    iconSize: [size, size],
    iconAnchor: [anchor, anchor],
    popupAnchor: [0, -anchor],
  });
}

/**
 * One shared DivIcon per risk level + selected state, instead of one per marker.
 * (Each siteIcon() call reads computed styles, which is slow when repeated per site.)
 */
function cachedSiteIcon(
  cache: Map<string, L.DivIcon>,
  riskLevel: string | null | undefined,
  isSelected: boolean,
): L.DivIcon {
  const key = `${(riskLevel ?? "").toLowerCase()}|${isSelected ? 1 : 0}`;
  let icon = cache.get(key);
  if (!icon) {
    icon = siteIcon(riskLevel, isSelected);
    cache.set(key, icon);
  }
  return icon;
}

export default function SiteMapGlobalPage({
  visible = true,
}: {
  /**
   * O-32: the step stays mounted (hidden) after its first visit so the map and
   * its WebGL context are never rebuilt. False = hidden: no data loading, and
   * no fitting/zooming (a hidden map has no size to measure).
   */
  visible?: boolean;
}) {
  const {
    selectedCountries,
    country,
    setCountry,
    data,
    loading,
    error,
    allSites: contextSites,
    selectedSiteId,
    setSelectedSiteId,
    activate,
    runSearch,
  } = useSiteMap();
  const radiusMiles = SITE_MAP_RADIUS_MILES;
  // UI-037: remember which error was dismissed, so a new failure shows again.
  const [dismissedError, setDismissedError] = useState<string | null>(null);

  // Like useActiveSiteMap(), but only while this step is actually on screen,
  // so a hidden (kept-alive) map doesn't keep the live site data loading.
  useEffect(() => {
    if (!visible) return;
    return activate();
  }, [visible, activate]);

  // Stable identity for "no sites yet", and a key that changes only when the
  // set of sites really changes (not on every new array with the same sites).
  const sites = contextSites.length > 0 ? contextSites : EMPTY_SITES;
  const sitesKey = useMemo(() => sites.map((s) => s.siteId).join("|"), [sites]);

  const {
    regionOptions,
    running,
  } = usePipelineSelect((s) => ({
    regionOptions: pipelineDerived.regionOptions(s),
    running: s.running,
  }));
  const fallbackCountryOptions = allConfiguredCountries(regionOptions);

  useEffect(() => {
    if (selectedSiteId && !sites.some((s) => s.siteId === selectedSiteId)) {
      setSelectedSiteId(null);
    }
  }, [sites, selectedSiteId, setSelectedSiteId]);

  const selectedSite = selectedSiteId
    ? (sites.find((s) => s.siteId === selectedSiteId) ?? null)
    : null;

  function closePreview() {
    const marker = selectedSiteId ? markerByIdRef.current.get(selectedSiteId) : null;
    marker?.closePopup();
    if (radiusCircleRef.current) {
      radiusCircleRef.current.remove();
      radiusCircleRef.current = null;
    }
    setSelectedSiteId(null);
  }

  const mapContainerRef = useRef<HTMLDivElement | null>(null);
  const mapInstanceRef = useRef(null as L.Map | null);
  const clusterGroupRef = useRef<any>(null);
  const radiusCircleRef = useRef(null as L.Circle | null);
  const markerByIdRef = useRef(new Map<string, L.Marker>());
  const iconCacheRef = useRef(new Map<string, L.DivIcon>());
  /** Which site's pin currently has the "selected" icon. */
  const appliedSelectionRef = useRef(null as string | null);
  /** Selected site whose marker was still loading when we tried to open it. */
  const pendingFocusRef = useRef(null as string | null);
  // Latest values for code that runs outside React's render (map callbacks, effects).
  const visibleRef = useRef(visible);
  visibleRef.current = visible;
  const sitesRef = useRef(sites);
  sitesRef.current = sites;
  const sitesKeyRef = useRef(sitesKey);
  sitesKeyRef.current = sitesKey;
  const selectedIdRef = useRef(selectedSiteId);
  selectedIdRef.current = selectedSiteId;
  /** The site list the view was last fitted to; null until the first fit. */
  const fittedKeyRef = useRef(null as string | null);
  /** A fit / focus that had to wait because the map was hidden. */
  const fitPendingRef = useRef(false);
  const focusPendingRef = useRef(false);

  /** Re-fit the view to the current sites (or the world view when there are none). */
  function fitToSites() {
    const map = mapInstanceRef.current;
    if (!map) return;
    const current = sitesRef.current;
    map.invalidateSize();
    if (current.length > 0) {
      map.fitBounds(
        L.latLngBounds(current.map((s) => [s.lat, s.lng] as [number, number])),
        { padding: [40, 40], maxZoom: 10 },
      );
    } else {
      map.setView(WORLD_CENTER, WORLD_ZOOM);
    }
    fittedKeyRef.current = sitesKeyRef.current;
  }

  /** Zoom to a site's pin and open its popup (once the pin has finished loading). */
  function focusMarker(id: string) {
    const group = clusterGroupRef.current;
    const marker = markerByIdRef.current.get(id);
    if (!group || !marker) return;
    if (!group.hasLayer(marker)) {
      pendingFocusRef.current = id;
      return;
    }
    group.zoomToShowLayer(marker, () => marker.openPopup());
  }

  function showRadiusRing(site: MapSiteRow) {
    const map = mapInstanceRef.current;
    if (!map) return;
    if (radiusCircleRef.current) {
      radiusCircleRef.current.remove();
      radiusCircleRef.current = null;
    }
    const ringColor = pinColorsForRisk(site.riskLevel).bg;
    radiusCircleRef.current = L.circle([site.lat, site.lng], {
      radius: radiusMiles * MILES_TO_METERS,
      color: ringColor,
      weight: 1.5,
      dashArray: "6 6",
      fillColor: ringColor,
      fillOpacity: 0.1,
    }).addTo(map);
  }

  useEffect(() => {
    if (!mapContainerRef.current || mapInstanceRef.current) return;
    const map = L.map(mapContainerRef.current, {
      center: WORLD_CENTER,
      zoom: WORLD_ZOOM,
      minZoom: 2,
      maxZoom: 18,
      worldCopyJump: true,
    });
    const removeBaseLayer = addBaseLayer(L, map, 19);
    const clusterGroup = (L as any).markerClusterGroup({
      maxClusterRadius: 50,
      // Add markers in time-sliced chunks so a large site list never blocks the page.
      chunkedLoading: true,
      chunkProgress: (processed: number, total: number) => {
        if (processed !== total) return;
        // The plugin finishes drawing right after this callback, so wait a tick.
        window.setTimeout(() => {
          const id = pendingFocusRef.current;
          pendingFocusRef.current = null;
          const group = clusterGroupRef.current;
          const marker = id ? markerByIdRef.current.get(id) : null;
          if (!group || !marker || !group.hasLayer(marker)) return;
          if (!visibleRef.current) {
            focusPendingRef.current = true; // zoom when the step is shown again
            return;
          }
          group.zoomToShowLayer(marker, () => marker.openPopup());
        }, 0);
      },
    });
    clusterGroup.addTo(map);

    // O-33: build and bind the tooltip once per cluster instead of rebuilding on every hover.
    clusterGroup.on("clustermouseover", (e: any) => {
      const cluster = e.layer;
      const childCount = cluster.getChildCount?.() ?? 0;
      if (cluster.getTooltip() && cluster.__tooltipChildCount === childCount) {
        return;
      }
      const sites: MapSiteRow[] = cluster
        .getAllChildMarkers()
        .map((m: any) => m.__siteData)
        .filter(Boolean);
      if (sites.length === 0) return;
      cluster.__tooltipChildCount = childCount;
      cluster.bindTooltip(buildClusterTooltipHtml(sites), {
        direction: "top",
        offset: [0, -10],
      });
      cluster.openTooltip();
    });
    mapInstanceRef.current = map;
    clusterGroupRef.current = clusterGroup;
    return () => {
      removeBaseLayer();
      map.remove();
      mapInstanceRef.current = null;
      clusterGroupRef.current = null;
      radiusCircleRef.current = null;
      markerByIdRef.current.clear();
    };
  }, []);

  useEffect(() => {
    const map = mapInstanceRef.current;
    const clusterGroup = clusterGroupRef.current;
    if (!map || !clusterGroup) return;
    clusterGroup.clearLayers();
    markerByIdRef.current.clear();
    if (radiusCircleRef.current) {
      radiusCircleRef.current.remove();
      radiusCircleRef.current = null;
    }
    iconCacheRef.current = new Map();
    appliedSelectionRef.current = selectedSiteId;
    pendingFocusRef.current = null;
    const markers: L.Marker[] = [];
    for (const s of sites) {
      const marker = L.marker([s.lat, s.lng], {
        icon: cachedSiteIcon(iconCacheRef.current, s.riskLevel, s.siteId === selectedSiteId),
      });
      // Content is built on demand (when the popup/tooltip opens), not for every site up front.
      marker.bindPopup(() => buildPopupHtml(s, SITE_MAP_METRIC), { maxWidth: 280 });
      marker.bindTooltip(() => buildMarkerTooltipHtml(s), {
        direction: "top",
        offset: [0, -10],
      });
      (marker as any).__siteData = s;
      marker.on("click", () => setSelectedSiteId(s.siteId));
      markers.push(marker);
      markerByIdRef.current.set(s.siteId, marker);
    }
    clusterGroup.addLayers(markers);
    // O-31: re-fit only when the set of sites really changed. Re-running with
    // the same (or the same empty) list must not move a map the user zoomed.
    if (sitesKey !== fittedKeyRef.current) {
      if (visibleRef.current) fitToSites();
      else fitPendingRef.current = true; // a hidden map can't be measured
    }
  }, [sites]);

  useEffect(() => {
    // Only the previously and newly selected pins change icon, not every marker.
    const prevId = appliedSelectionRef.current;
    appliedSelectionRef.current = selectedSiteId;
    pendingFocusRef.current = null;
    const restyle = (id: string, isSelected: boolean) => {
      const m = markerByIdRef.current.get(id);
      const site = (m as any)?.__siteData as MapSiteRow | undefined;
      if (m && site) m.setIcon(cachedSiteIcon(iconCacheRef.current, site.riskLevel, isSelected));
    };
    if (prevId && prevId !== selectedSiteId) restyle(prevId, false);
    if (selectedSiteId) restyle(selectedSiteId, true);

    if (!selectedSiteId) {
      if (radiusCircleRef.current) {
        radiusCircleRef.current.remove();
        radiusCircleRef.current = null;
      }
      focusPendingRef.current = false;
      // Selection cleared elsewhere (e.g. a new search): don't leave a stale popup open.
      if (prevId) mapInstanceRef.current?.closePopup();
      return;
    }
    const clusterGroup = clusterGroupRef.current;
    const marker = markerByIdRef.current.get(selectedSiteId);
    const site = sites.find((s) => s.siteId === selectedSiteId);
    if (!clusterGroup || !marker || !site) return;
    showRadiusRing(site);
    if (!visibleRef.current) {
      // Selected while this step is hidden (e.g. from the Details table):
      // zoom to it when the step is shown, not on a map with no size.
      focusPendingRef.current = true;
      return;
    }
    focusMarker(selectedSiteId);
  }, [selectedSiteId, sites]);

  // O-32: when the kept-alive map is shown again, give Leaflet its size back
  // and do any fit / zoom that had to wait. The view itself is left as it was.
  useEffect(() => {
    if (!visible) return;
    const map = mapInstanceRef.current;
    if (!map) return;
    map.invalidateSize();
    if (fitPendingRef.current) {
      fitPendingRef.current = false;
      fitToSites();
    }
    if (focusPendingRef.current && selectedIdRef.current) {
      focusPendingRef.current = false;
      focusMarker(selectedIdRef.current);
    }
  }, [visible]);

  return (
    <div className="card" style={visible ? undefined : { display: "none" }}>
      <div className="map-controls map-controls--flush">
        <label className="map-field">
          {selectedCountries.length > 0 ? (
            <Select
              value={country}
              onChange={setCountry}
              options={selectedCountries.map((c) => ({ value: c, label: c }))}
            />
          ) : (
            <>
              <Select
                value={country}
                onChange={setCountry}
                disabled={loading}
                options={[
                  { value: "", label: "All countries" },
                  ...fallbackCountryOptions.map((c) => ({ value: c, label: c })),
                ]}
              />
              <span className="map-field-note">
                No region selected in Step 1 — showing sites across every
                region. Pick a country above to narrow it.
              </span>
            </>
          )}
        </label>

        {!data && !loading && !error && !running && (
          <span className="map-no-search-note">
            Pick a country to see candidate sites.
          </span>
        )}
      </div>

      <div className="card-scroll-body">
        {error && error !== dismissedError && (
          <ErrorBanner
            message={error}
            onRetry={() => {
              setDismissedError(null);
              void runSearch({ force: true });
            }}
            onDismiss={() => setDismissedError(error)}
          />
        )}

        <div style={{ marginTop: 14, position: "relative" }}>
          {(loading || running) &&
            (data ? (
              // Refreshing: keep the current map visible under the loader.
              <div className="map-loading-overlay">
                <StageLoader label="Loading site map…" />
              </div>
            ) : (
              // First load: a map-shaped placeholder instead of an empty frame.
              <div className="map-loading-overlay map-loading-overlay--skeleton">
                <BlockSkeleton variant="map" height={480} caption="Loading site map…" label="Loading site map…" />
              </div>
            ))}
          <div
            ref={mapContainerRef}
            style={{
              width: "100%",
              height: 480,
              borderRadius: 10,
              border: "1px solid var(--border)",
            }}
          />

          <div className="map-legend">
            <span>
              <i
                style={{
                  background: "var(--success)",
                  width: 10,
                  height: 10,
                  borderRadius: "50%",
                  display: "inline-block",
                }}
              />{" "}
              Low risk
            </span>
            <span>
              <i
                style={{
                  background: "var(--warning)",
                  width: 10,
                  height: 10,
                  borderRadius: "50%",
                  display: "inline-block",
                }}
              />{" "}
              Medium risk
            </span>
            <span>
              <i
                style={{
                  background: "var(--danger)",
                  width: 10,
                  height: 10,
                  borderRadius: "50%",
                  display: "inline-block",
                }}
              />{" "}
              High risk
            </span>
            <span>
              <i
                style={{
                  background: "var(--text-secondary)",
                  width: 10,
                  height: 10,
                  borderRadius: "50%",
                  display: "inline-block",
                }}
              />{" "}
              Unrated
            </span>
            <span>
              <i
                style={{
                  background: "var(--card)",
                  width: 13,
                  height: 13,
                  borderRadius: "50%",
                  border: "2.5px solid var(--primary)",
                  boxShadow: "0 0 0 3px var(--accent-soft)",
                  display: "inline-block",
                }}
              />{" "}
              Selected site
            </span>
            <span>
              <i
                style={{
                  background: "var(--map-cluster-small)",
                  width: 12,
                  height: 12,
                  borderRadius: "50%",
                  border: "2px solid var(--card)",
                  boxShadow: "0 0 0 1px var(--map-cluster-small-ring)",
                  display: "inline-block",
                }}
              />{" "}
              Small cluster (&lt;10)
            </span>
            <span>
              <i
                style={{
                  background: "var(--map-cluster-medium)",
                  width: 12,
                  height: 12,
                  borderRadius: "50%",
                  border: "2px solid var(--card)",
                  boxShadow: "0 0 0 1px var(--map-cluster-medium-ring)",
                  display: "inline-block",
                }}
              />{" "}
              Medium cluster (10+)
            </span>
            <span>
              <i
                style={{
                  display: "inline-block",
                  width: 10,
                  height: 10,
                  borderRadius: "50%",
                  border: "1.5px dashed var(--primary)",
                  background: "color-mix(in srgb, var(--primary) 8%, transparent)",
                }}
              />{" "}
              {radiusMiles}-mile catchment
            </span>
          </div>
        </div>
        {selectedSite && (
          <div className="site-preview-card">
            <div className="site-preview-card-head">
              <div>
                <div className="site-preview-card-name">{selectedSite.siteName}</div>
                <div className="site-preview-card-location">
                  {[selectedSite.city, selectedSite.state, selectedSite.country]
                    .filter(Boolean)
                    .join(", ")}
                </div>
              </div>
              <button
                type="button"
                className="site-preview-card-close"
                onClick={closePreview}
                aria-label="Close site preview"
              >
                ×
              </button>
            </div>
            <div className="site-preview-card-stats">
              <div>
                <div className="site-preview-card-stat-k">Net Available</div>
                <div className="site-preview-card-stat-v">
                  {selectedSite.netAvailablePatients.toLocaleString()}
                </div>
              </div>
              <div>
                <div className="site-preview-card-stat-k">Gross Eligible</div>
                <div className="site-preview-card-stat-v">
                  {selectedSite.grossEligiblePatients.toLocaleString()}
                </div>
              </div>
              <div>
                <div className="site-preview-card-stat-k">Risk</div>
                <div className="site-preview-card-stat-v">
                  <span className={`badge ${riskBadgeClass(selectedSite.riskScore)}`}>
                    {formatRiskWithBand(selectedSite)}
                  </span>
                </div>
              </div>
              <div>
                <div className="site-preview-card-stat-k">Status</div>
                <div className="site-preview-card-stat-v">
                  {selectedSite.status ?? "Unknown"}
                </div>
              </div>
            </div>
          </div>
        )}

        {data && sites.length === 0 && !error && (
          <EmptyState icon={<AppIcon name="search" />} title="No live sites found" detail="Try a different country or adjust your search." />
        )}
      </div>
      <WizardNextLink />
    </div>
  );
}