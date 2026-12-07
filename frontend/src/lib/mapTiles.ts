import type * as Leaflet from "leaflet";

const env = import.meta.env;

const DEFAULT_STYLE_URL = "https://tiles.openfreemap.org/styles/liberty";
const OPENFREEMAP_ATTRIBUTION =
  '<a href="https://openfreemap.org" target="_blank" rel="noreferrer">OpenFreeMap</a> ' +
  '<a href="https://www.openmaptiles.org/" target="_blank" rel="noreferrer">&copy; OpenMapTiles</a> ' +
  'Data from <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noreferrer">OpenStreetMap</a>';

const RASTER_URL: string = env.VITE_MAP_TILE_URL || "";
const STYLE_URL: string = env.VITE_MAP_STYLE_URL || DEFAULT_STYLE_URL;

let maplibreReady: Promise<typeof import("@maplibre/maplibre-gl-leaflet")> | null = null;

/** Loads MapLibre + the Leaflet bridge on first use (keeps it out of the main bundle). */
function loadMaplibre() {
  if (!maplibreReady) {
    maplibreReady = (async () => {
      const [{ setWorkerUrl }, workerUrl] = await Promise.all([
        import("maplibre-gl"),
        import("maplibre-gl/dist/maplibre-gl-worker.mjs?worker&url").then((m) => m.default),
        import("maplibre-gl/dist/maplibre-gl.css"),
      ]);
      setWorkerUrl(workerUrl);
      return import("@maplibre/maplibre-gl-leaflet");
    })();
    maplibreReady.catch(() => {
      maplibreReady = null; // allow a retry on the next map mount
    });
  }
  return maplibreReady;
}

/**
 * Adds the configured base map to a Leaflet map. Returns a cleanup function.
 * Pass the `L` instance the caller already uses (lib/leafletGlobal).
 */
export function addBaseLayer(L: typeof Leaflet, map: Leaflet.Map, maxZoom: number): () => void {
  if (RASTER_URL) {
    const subdomains = (env.VITE_MAP_TILE_SUBDOMAINS || "")
      .split(",")
      .map((s: string) => s.trim())
      .filter(Boolean);
    const layer = L.tileLayer(RASTER_URL, {
      maxZoom,
      attribution: env.VITE_MAP_TILE_ATTRIBUTION || "",
      ...(subdomains.length ? { subdomains } : {}),
    }).addTo(map);
    return () => {
      layer.remove();
    };
  }

  // Vector maps need WebGL. Without it, show a visible notice instead of a blank map.
  if (!hasWebGL()) {
    console.error(
      "[map] WebGL is not available in this browser, so the vector base map cannot render. " +
        "Enable hardware acceleration (Chrome/Edge: Settings → System → 'Use graphics acceleration when available'), " +
        "or set VITE_MAP_TILE_URL to a raster tile server.",
    );
    return showMapNotice(map, "Base map unavailable: WebGL is disabled in this browser. Markers are still shown.");
  }

  let layer: Leaflet.Layer | null = null;
  let removeNotice: (() => void) | null = null;
  let cancelled = false;
  map.attributionControl?.addAttribution(OPENFREEMAP_ATTRIBUTION);

  loadMaplibre()
    .then(({ maplibreGL }) => {
      if (cancelled) return;
      const glLayer = maplibreGL({ style: STYLE_URL, maxZoom });
      glLayer.addTo(map);
      layer = glLayer;
      // Surface style/tile download failures (e.g. a network or proxy blocking the map server).
      let reported = false;
      glLayer.getMaplibreMap().on("error", (e) => {
        console.error(`[map] Base map error (style: ${STYLE_URL}):`, e?.error ?? e);
        if (!reported && !cancelled) {
          reported = true;
          removeNotice = showMapNotice(
            map,
            "Base map could not be loaded from the map server. Check your network or proxy. Markers are still shown.",
          );
        }
      });
    })
    .catch((err) => {
      console.error("[map] Could not load the vector map library:", err);
      if (!cancelled) removeNotice = showMapNotice(map, "Base map library failed to load. Markers are still shown.");
    });

  return () => {
    cancelled = true;
    layer?.remove();
    removeNotice?.();
    map.attributionControl?.removeAttribution(OPENFREEMAP_ATTRIBUTION);
  };
}

/** True if the browser can create a WebGL context (required by MapLibre). */
export function hasWebGL(): boolean {
  try {
    const canvas = document.createElement("canvas");
    return !!(canvas.getContext("webgl2") || canvas.getContext("webgl"));
  } catch {
    return false;
  }
}

/** Small overlay message inside the map container; returns a remover. */
function showMapNotice(map: Leaflet.Map, text: string): () => void {
  const el = document.createElement("div");
  el.className = "map-base-notice";
  el.setAttribute("role", "status");
  el.textContent = text;
  Object.assign(el.style, {
    position: "absolute",
    left: "50%",
    bottom: "28px",
    transform: "translateX(-50%)",
    zIndex: "1000",
    // Theme tokens instead of hard-coded colours.
    background: "color-mix(in srgb, var(--card) 95%, transparent)",
    border: "1px solid var(--border)",
    borderRadius: "8px",
    padding: "6px 12px",
    fontSize: "12px",
    color: "var(--text-secondary)",
    boxShadow: "0 1px 4px var(--map-notice-shadow)",
    pointerEvents: "none",
    maxWidth: "90%",
    textAlign: "center",
  } as CSSStyleDeclaration);
  map.getContainer().appendChild(el);
  return () => el.remove();
}