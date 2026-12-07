/**
 * O-08: a small in-memory cache with a size limit and expiry.
 *
 * - At most `maxEntries` entries; when full, the least recently used entry is
 *   dropped (a JS Map keeps insertion order, and a read moves the key to the end).
 * - Each entry expires after its TTL. Expired entries are removed when read and
 *   by a background sweep, so keys nobody asks for again don't stay forever.
 * - `ttlMs` of 0/undefined means "no expiry" (the size limit still applies).
 *
 * Every cache registers itself by name so `cacheStats()` can report sizes.
 */

interface Entry<V> {
  value: V;
  expiresAt: number; // Infinity = no expiry
}

export interface TtlCacheOptions {
  /** Shown in cacheStats() and logs. Must be unique. */
  name: string;
  maxEntries: number;
  /** Default TTL for set() when none is passed. */
  defaultTtlMs?: number;
}

const registry = new Map<string, TtlCache<unknown>>();

export class TtlCache<V> {
  readonly name: string;
  readonly maxEntries: number;
  private readonly defaultTtlMs: number | undefined;
  private readonly map = new Map<string, Entry<V>>();
  private readonly pending = new Map<string, Promise<unknown>>();
  private generation = 0;
  private evictions = 0;

  constructor(opts: TtlCacheOptions) {
    this.name = opts.name;
    this.maxEntries = Math.max(1, Math.floor(opts.maxEntries) || 1);
    this.defaultTtlMs = opts.defaultTtlMs;
    registry.set(opts.name, this as TtlCache<unknown>);
    ensureSweeper();
  }

  get(key: string): V | undefined {
    const hit = this.map.get(key);
    if (!hit) return undefined;
    if (Date.now() >= hit.expiresAt) {
      this.map.delete(key);
      return undefined;
    }
    // Mark as recently used.
    this.map.delete(key);
    this.map.set(key, hit);
    return hit.value;
  }

  has(key: string): boolean {
    return this.get(key) !== undefined;
  }

  /**
   * Returns a cached value or shares one in-flight load for the same key.
   * Failed loads are not cached, allowing a later request to retry.
   */
  async getOrLoad<U = V>(
    key: string,
    loader: () => Promise<U>,
    ttlMs: number | undefined = this.defaultTtlMs,
  ): Promise<U> {
    const cached = this.get(key);
    if (cached !== undefined) return cached as U;

    const existing = this.pending.get(key);
    if (existing) return existing as Promise<U>;

    const generation = this.generation;
    const pending = Promise.resolve()
      .then(loader)
      .then((value) => {
        if (this.generation === generation) this.set(key, value as unknown as V, ttlMs);
        return value;
      })
      .finally(() => {
        if (this.pending.get(key) === pending) this.pending.delete(key);
      });

    this.pending.set(key, pending);
    return pending;
  }

  set(key: string, value: V, ttlMs: number | undefined = this.defaultTtlMs): void {
    const expiresAt = ttlMs && ttlMs > 0 ? Date.now() + ttlMs : Infinity;
    this.map.delete(key);
    this.map.set(key, { value, expiresAt });
    while (this.map.size > this.maxEntries) {
      const oldest = this.map.keys().next().value;
      if (oldest === undefined) break;
      this.map.delete(oldest);
      this.evictions++;
    }
  }

  delete(key: string): boolean {
    return this.map.delete(key);
  }

  clear(): void {
    this.map.clear();
    this.generation++;
    this.pending.clear();
  }

  get size(): number {
    return this.map.size;
  }

  /** Removes expired entries; returns how many were removed. */
  sweep(now = Date.now()): number {
    let removed = 0;
    for (const [key, entry] of this.map) {
      if (now >= entry.expiresAt) {
        this.map.delete(key);
        removed++;
      }
    }
    return removed;
  }

  stats(): { size: number; max: number; evictions: number } {
    return { size: this.map.size, max: this.maxEntries, evictions: this.evictions };
  }
}

/** Sizes of every cache, e.g. for /api/health. */
export function cacheStats(): Record<string, { size: number; max: number; evictions: number }> {
  const out: Record<string, { size: number; max: number; evictions: number }> = {};
  for (const [name, cache] of registry) out[name] = cache.stats();
  return out;
}

/** Removes expired entries from every cache now (also runs on a timer). */
export function sweepAllCaches(): number {
  let removed = 0;
  for (const cache of registry.values()) removed += cache.sweep();
  return removed;
}

const SWEEP_INTERVAL_MS = Number(process.env.CACHE_SWEEP_INTERVAL_MS) || 10 * 60 * 1000;
let sweeper: ReturnType<typeof setInterval> | null = null;

function ensureSweeper(): void {
  if (sweeper) return;
  sweeper = setInterval(() => {
    sweepAllCaches();
  }, SWEEP_INTERVAL_MS);
  // Don't keep the process alive just for the sweep (tests, shutdown).
  sweeper.unref?.();
}

/** Reads a positive integer limit from the environment, else the default. */
export function cacheLimit(envName: string, fallback: number): number {
  const n = Number(process.env[envName]);
  return Number.isFinite(n) && n > 0 ? Math.floor(n) : fallback;
}
