import { config } from "../config.js";
import { TtlCache, cacheLimit } from "../utils/ttlCache.js";
import { requirePool } from "../db.js";

const FALLBACK_CACHE_TTL_MS = 5 * 60 * 1000;

export interface LatLng {
  lat: number;
  lng: number;
}

const EARTH_RADIUS_MILES = 3958.8;

export function haversineMiles(a: LatLng, b: LatLng): number {
  const toRad = (d: number) => (d * Math.PI) / 180;
  const dLat = toRad(b.lat - a.lat);
  const dLng = toRad(b.lng - a.lng);
  const lat1 = toRad(a.lat);
  const lat2 = toRad(b.lat);
  const h =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(lat1) * Math.cos(lat2) * Math.sin(dLng / 2) ** 2;
  return 2 * EARTH_RADIUS_MILES * Math.asin(Math.min(1, Math.sqrt(h)));
}

const NOMINATIM_USER_AGENT = `bousch-clinical-trial-site-finder/1.0${
  config.geo.contactEmail ? ` (contact: ${config.geo.contactEmail})` : ""
}`;

const CACHE_TTL_MS = 24 * 60 * 60 * 1000;
// O-08: size-limited, expiring caches.
const geocodeCache = new TtlCache<GeocodeResult>({
  name: "geocode",
  maxEntries: cacheLimit("CACHE_MAX_GEOCODE", 5000),
  defaultTtlMs: CACHE_TTL_MS,
});
const distanceCache = new TtlCache<DistanceResult>({
  name: "distance",
  maxEntries: cacheLimit("CACHE_MAX_DISTANCE", 20000),
  defaultTtlMs: CACHE_TTL_MS,
});

let nominatimQueueTail: Promise<void> = Promise.resolve();
let lastNominatimCallAt = 0;
const NOMINATIM_MIN_INTERVAL_MS = 1100;

// PostgreSQL-backed geocode cache. The in-memory cache remains the fast path;
// this table keeps successful lookups available across backend restarts.
const GEOCODE_TABLE = "geocode_cache";
let geocodeTableReady: Promise<boolean> | null = null;

async function ensureGeocodeTable(): Promise<boolean> {
  if (!geocodeTableReady) {
    geocodeTableReady = (async () => {
      try {
        const pool = requirePool();
        await pool.query(`
          CREATE TABLE IF NOT EXISTS ${GEOCODE_TABLE} (
            address_key TEXT PRIMARY KEY,
            latitude DOUBLE PRECISION NOT NULL,
            longitude DOUBLE PRECISION NOT NULL,
            source TEXT NOT NULL CHECK (source IN ('live-google', 'live-nominatim')),
            updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
          )
        `);
        return true;
      } catch {
        // Geocoding must continue to work when persistence is not configured.
        return false;
      }
    })();
  }
  return geocodeTableReady;
}

async function readPersistentGeocode(
  addressKey: string,
): Promise<GeocodeResult | null> {
  if (!(await ensureGeocodeTable())) return null;
  try {
    const result = await requirePool().query<{
      latitude: number;
      longitude: number;
      source: "live-google" | "live-nominatim";
    }>(
      `SELECT latitude, longitude, source
       FROM ${GEOCODE_TABLE}
       WHERE address_key = $1`,
      [addressKey],
    );
    const row = result.rows[0];
    if (!row) return null;
    return {
      point: { lat: Number(row.latitude), lng: Number(row.longitude) },
      source: row.source,
    };
  } catch {
    return null;
  }
}

async function writePersistentGeocode(
  addressKey: string,
  value: GeocodeResult,
): Promise<void> {
  // Do not persist generated fallback coordinates as if they were geocoded.
  if (value.source === "approximate") return;
  if (!(await ensureGeocodeTable())) return;
  try {
    await requirePool().query(
      `INSERT INTO ${GEOCODE_TABLE}
         (address_key, latitude, longitude, source, updated_at)
       VALUES ($1, $2, $3, $4, NOW())
       ON CONFLICT (address_key) DO UPDATE SET
         latitude = EXCLUDED.latitude,
         longitude = EXCLUDED.longitude,
         source = EXCLUDED.source,
         updated_at = NOW()`,
      [addressKey, value.point.lat, value.point.lng, value.source],
    );
  } catch {
    // The in-memory cache still provides service if the database is unavailable.
  }
}

// Common clinical-trial city centres. These are deliberately labelled
// approximate: they avoid a Nominatim request but are not facility coordinates.
const PRELOADED_CITY_COORDINATES: Record<string, LatLng> = {
  "boston|massachusetts|united states": { lat: 42.3601, lng: -71.0589 },
  "new york|new york|united states": { lat: 40.7128, lng: -74.006 },
  "philadelphia|pennsylvania|united states": { lat: 39.9526, lng: -75.1652 },
  "chicago|illinois|united states": { lat: 41.8781, lng: -87.6298 },
  "houston|texas|united states": { lat: 29.7604, lng: -95.3698 },
  "los angeles|california|united states": { lat: 34.0522, lng: -118.2437 },
  "san francisco|california|united states": { lat: 37.7749, lng: -122.4194 },
  "toronto|ontario|canada": { lat: 43.6532, lng: -79.3832 },
  "montreal|quebec|canada": { lat: 45.5017, lng: -73.5673 },
  "london||united kingdom": { lat: 51.5072, lng: -0.1276 },
  "manchester||united kingdom": { lat: 53.4808, lng: -2.2426 },
  "paris||france": { lat: 48.8566, lng: 2.3522 },
  "berlin||germany": { lat: 52.52, lng: 13.405 },
  "munich|bavaria|germany": { lat: 48.1351, lng: 11.582 },
  "madrid||spain": { lat: 40.4168, lng: -3.7038 },
  "rome||italy": { lat: 41.9028, lng: 12.4964 },
  "amsterdam||netherlands": { lat: 52.3676, lng: 4.9041 },
  "tokyo||japan": { lat: 35.6762, lng: 139.6503 },
  "seoul||south korea": { lat: 37.5665, lng: 126.978 },
  "singapore||singapore": { lat: 1.3521, lng: 103.8198 },
  "mumbai|maharashtra|india": { lat: 19.076, lng: 72.8777 },
  "delhi|delhi|india": { lat: 28.6139, lng: 77.209 },
  "hyderabad|telangana|india": { lat: 17.385, lng: 78.4867 },
  "bengaluru|karnataka|india": { lat: 12.9716, lng: 77.5946 },
  "chennai|tamil nadu|india": { lat: 13.0827, lng: 80.2707 },
  "pune|maharashtra|india": { lat: 18.5204, lng: 73.8567 },
};
function scheduleOnNominatimQueue<T>(fn: () => Promise<T>): Promise<T> {
  const run = nominatimQueueTail.then(async () => {
    const wait = lastNominatimCallAt + NOMINATIM_MIN_INTERVAL_MS - Date.now();
    if (wait > 0) await new Promise((r) => setTimeout(r, wait));
    lastNominatimCallAt = Date.now();
    return fn();
  });

  nominatimQueueTail = run.then(
    () => undefined,
    () => undefined,
  );
  return run;
}

export interface DistanceResult {
  miles: number;
  source: "live-google" | "live-osrm" | "approximate-haversine";
}

function distanceCacheKey(origin: LatLng, destination: LatLng): string {
  const r = (n: number) => n.toFixed(3);
  return `${r(origin.lat)},${r(origin.lng)}|${r(destination.lat)},${r(destination.lng)}`;
}

export async function getDistanceMiles(
  origin: LatLng,
  destination: LatLng,
): Promise<DistanceResult> {
  const cacheKey = distanceCacheKey(origin, destination);
  const cached = distanceCache.get(cacheKey);
  if (cached) return cached;

  const cacheAndReturn = (value: DistanceResult): DistanceResult => {
    // O-44: estimated distances are kept briefly, so a short outage doesn't stick for a day.
    const fallback = value.source === "approximate-haversine";
    distanceCache.set(cacheKey, value, fallback ? FALLBACK_CACHE_TTL_MS : undefined);
    return value;
  };

  if (config.google.mapsApiKey) {
    try {
      const url = new URL(
        "https://maps.googleapis.com/maps/api/distancematrix/json",
      );
      url.searchParams.set("origins", `${origin.lat},${origin.lng}`);
      url.searchParams.set(
        "destinations",
        `${destination.lat},${destination.lng}`,
      );
      url.searchParams.set("units", "imperial");
      url.searchParams.set("key", config.google.mapsApiKey);
      const res = await fetch(url.toString());
      const body = (await res.json()) as {
        rows?: {
          elements?: { status: string; distance?: { value: number } }[];
        }[];
      };
      const element = body.rows?.[0]?.elements?.[0];
      if (element?.status === "OK" && typeof element.distance?.value === "number") {
        return cacheAndReturn({
          miles: element.distance.value / 1609.34,
          source: "live-google",
        });
      }
    } catch {
    }
  }

  try {
    const url =
      `https://router.project-osrm.org/route/v1/driving/` +
      `${origin.lng},${origin.lat};${destination.lng},${destination.lat}` +
      `?overview=false`;
    const res = await fetch(url);
    const body = (await res.json()) as {
      code: string;
      routes?: { distance: number }[];
    };
    if (body.code === "Ok" && typeof body.routes?.[0]?.distance === "number") {
      return cacheAndReturn({
        miles: body.routes[0].distance / 1609.34,
        source: "live-osrm",
      });
    }
  } catch {
  }

  return cacheAndReturn({
    miles: haversineMiles(origin, destination) * 1.2,
    source: "approximate-haversine",
  });
}

const GOOGLE_BATCH_DESTINATIONS = 25;

export async function getDistancesMilesBatch(
  origin: LatLng,
  destinations: LatLng[],
): Promise<DistanceResult[]> {
  const results: (DistanceResult | undefined)[] = new Array(
    destinations.length,
  );

  const pending: { index: number; dest: LatLng }[] = [];
  destinations.forEach((dest, index) => {
    const cached = distanceCache.get(distanceCacheKey(origin, dest));
    if (cached) {
      results[index] = cached;
    } else {
      pending.push({ index, dest });
    }
  });

  const remember = (dest: LatLng, value: DistanceResult) => {
    distanceCache.set(distanceCacheKey(origin, dest), value);
  };

  if (pending.length > 0 && config.google.mapsApiKey) {
    for (let i = 0; i < pending.length; i += GOOGLE_BATCH_DESTINATIONS) {
      const chunk = pending.slice(i, i + GOOGLE_BATCH_DESTINATIONS);
      try {
        const url = new URL(
          "https://maps.googleapis.com/maps/api/distancematrix/json",
        );
        url.searchParams.set("origins", `${origin.lat},${origin.lng}`);
        url.searchParams.set(
          "destinations",
          chunk.map((c) => `${c.dest.lat},${c.dest.lng}`).join("|"),
        );
        url.searchParams.set("units", "imperial");
        url.searchParams.set("key", config.google.mapsApiKey);
        const res = await fetch(url.toString());
        const body = (await res.json()) as {
          rows?: {
            elements?: { status: string; distance?: { value: number } }[];
          }[];
        };
        const elements = body.rows?.[0]?.elements ?? [];
        chunk.forEach((c, j) => {
          const el = elements[j];
          if (el?.status === "OK" && typeof el.distance?.value === "number") {
            const value: DistanceResult = {
              miles: el.distance.value / 1609.34,
              source: "live-google",
            };
            results[c.index] = value;
            remember(c.dest, value);
          }
        });
      } catch {
      }
    }
  }

  const stillPending = pending.filter((p) => !results[p.index]);
  if (stillPending.length > 0) {
    try {
      const coordList = [origin, ...stillPending.map((p) => p.dest)]
        .map((p) => `${p.lng},${p.lat}`)
        .join(";");
      const destIndexes = stillPending.map((_, j) => j + 1).join(";");
      const url =
        `https://router.project-osrm.org/table/v1/driving/${coordList}` +
        `?sources=0&destinations=${destIndexes}&annotations=distance`;
      const res = await fetch(url);
      const body = (await res.json()) as {
        code: string;
        distances?: (number | null)[][];
      };
      if (body.code === "Ok" && body.distances?.[0]) {
        const row = body.distances[0];
        stillPending.forEach((p, j) => {
          const meters = row[j];
          if (typeof meters === "number") {
            const value: DistanceResult = {
              miles: meters / 1609.34,
              source: "live-osrm",
            };
            results[p.index] = value;
            remember(p.dest, value);
          }
        });
      }
    } catch {
    }
  }

  return destinations.map((dest, index) => {
    const existing = results[index];
    if (existing) return existing;
    const value: DistanceResult = {
      miles: haversineMiles(origin, dest) * 1.2,
      source: "approximate-haversine",
    };
    remember(dest, value);
    return value;
  });
}

export interface GeocodeResult {
  point: LatLng;
  source: "live-google" | "live-nominatim" | "approximate";
}

const COUNTRY_CENTROIDS: Record<string, LatLng> = {
  "united states": { lat: 39.8, lng: -98.6 },
  canada: { lat: 56.1, lng: -106.3 },
  "united kingdom": { lat: 54.0, lng: -2.5 },
  france: { lat: 46.6, lng: 2.5 },
  germany: { lat: 51.2, lng: 10.5 },
  spain: { lat: 40.0, lng: -3.7 },
  italy: { lat: 42.8, lng: 12.6 },
  netherlands: { lat: 52.1, lng: 5.3 },
  sweden: { lat: 60.1, lng: 18.6 },
  poland: { lat: 51.9, lng: 19.1 },
  "czech republic": { lat: 49.8, lng: 15.5 },
  romania: { lat: 45.9, lng: 24.9 },
  india: { lat: 22.9, lng: 79.0 },
  egypt: { lat: 26.8, lng: 30.8 },
  nigeria: { lat: 9.1, lng: 8.7 },
  kenya: { lat: -0.02, lng: 37.9 },
  "south africa": { lat: -30.6, lng: 22.9 },
  philippines: { lat: 12.9, lng: 121.8 },
  vietnam: { lat: 14.1, lng: 108.3 },
  indonesia: { lat: -0.8, lng: 113.9 },
  "south korea": { lat: 35.9, lng: 127.8 },
  japan: { lat: 36.2, lng: 138.3 },
  china: { lat: 35.9, lng: 104.2 },
  taiwan: { lat: 23.7, lng: 121.0 },
  colombia: { lat: 4.6, lng: -74.3 },
  peru: { lat: -9.2, lng: -75.0 },
  argentina: { lat: -38.4, lng: -63.6 },
  chile: { lat: -35.7, lng: -71.5 },
  israel: { lat: 31.0, lng: 34.9 },
  "united arab emirates": { lat: 23.4, lng: 53.8 },
  "saudi arabia": { lat: 23.9, lng: 45.1 },
  bangladesh: { lat: 23.7, lng: 90.4 },
  "sri lanka": { lat: 7.9, lng: 80.8 },
  pakistan: { lat: 30.4, lng: 69.3 },
  australia: { lat: -25.3, lng: 133.8 },
};

function seededUnit(seed: string): number {
  let h = 2166136261;
  for (let i = 0; i < seed.length; i++) {
    h = Math.imul(h ^ seed.charCodeAt(i), 16777619);
  }
  return ((h >>> 0) % 100000) / 100000;
}

export async function geocodeApprox(
  city: string | null,
  state: string | null,
  country: string,
): Promise<GeocodeResult> {
  const address = [city, state, country].filter(Boolean).join(", ");
  const cacheKey = address.toLowerCase().replace(/\s+/g, " ").trim();
  const cached = geocodeCache.get(cacheKey);
  if (cached) return cached;

  const cacheAndReturn = async (value: GeocodeResult): Promise<GeocodeResult> => {
    // O-44: estimated (fallback) geocodes are kept briefly, real ones for the full TTL.
    const fallback = value.source === "approximate";
    geocodeCache.set(cacheKey, value, fallback ? FALLBACK_CACHE_TTL_MS : undefined);
    await writePersistentGeocode(cacheKey, value);
    return value;
  };

  // Check the durable cache before calling either external geocoder.
  const persistent = await readPersistentGeocode(cacheKey);
  if (persistent) {
    geocodeCache.set(cacheKey, persistent);
    return persistent;
  }

  // Known city centres avoid Nominatim calls for frequently used trial hubs.
  const cityKey = [
    (city ?? "").trim().toLowerCase(),
    (state ?? "").trim().toLowerCase(),
    country.trim().toLowerCase(),
  ].join("|");
  const preloaded = PRELOADED_CITY_COORDINATES[cityKey];
  if (preloaded) {
    const value: GeocodeResult = {
      point: preloaded,
      source: "approximate",
    };
    geocodeCache.set(cacheKey, value);
    return value;
  }

  if (config.google.mapsApiKey) {
    try {
      const url = new URL("https://maps.googleapis.com/maps/api/geocode/json");
      url.searchParams.set("address", address);
      url.searchParams.set("key", config.google.mapsApiKey);
      const res = await fetch(url.toString());
      const body = (await res.json()) as {
        status: string;
        results?: { geometry?: { location?: { lat: number; lng: number } } }[];
      };
      const loc = body.results?.[0]?.geometry?.location;
      if (body.status === "OK" && loc) {
        return await cacheAndReturn({
          point: { lat: loc.lat, lng: loc.lng },
          source: "live-google",
        });
      }
    } catch {
    }
  }

  try {
    const result = await scheduleOnNominatimQueue(async () => {
      const url = new URL("https://nominatim.openstreetmap.org/search");
      url.searchParams.set("q", address);
      url.searchParams.set("format", "json");
      url.searchParams.set("limit", "1");
      const res = await fetch(url.toString(), {
        headers: { "User-Agent": NOMINATIM_USER_AGENT },
      });
      const body = (await res.json()) as { lat: string; lon: string }[];
      const hit = Array.isArray(body) ? body[0] : undefined;
      if (!hit) return null;
      const lat = parseFloat(hit.lat);
      const lng = parseFloat(hit.lon);
      if (!Number.isFinite(lat) || !Number.isFinite(lng)) return null;
      return { point: { lat, lng }, source: "live-nominatim" as const };
    });
    if (result) return await cacheAndReturn(result);
  } catch {
  }

  const centroid =
    COUNTRY_CENTROIDS[country.trim().toLowerCase()] ?? { lat: 20, lng: 0 };
  const seed = `${city ?? ""}|${state ?? ""}|${country}`;
  const jitterLat = (seededUnit(`${seed}|lat`) - 0.5) * 6; // +/- ~3 degrees
  const jitterLng = (seededUnit(`${seed}|lng`) - 0.5) * 6;
  return await cacheAndReturn({
    point: { lat: centroid.lat + jitterLat, lng: centroid.lng + jitterLng },
    source: "approximate",
  });
}