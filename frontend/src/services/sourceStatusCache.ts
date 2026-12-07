import { loadSession } from "./authStorage";
import type { DataSourceStatus } from "../types/ingestion";

/**
 * O-21: remembers each data source's last status check so reopening the Data
 * hub doesn't ping ClinicalTrials.gov, WorldPop, Orphanet, etc. again.
 *
 * Lives at module level (not in component state) so it survives leaving and
 * reopening the page. A source checked within SOURCE_STATUS_TTL_MS is reused;
 * "Refresh" passes force=true and bypasses it.
 */
export const SOURCE_STATUS_TTL_MS = 5 * 60 * 1000;

interface Entry {
  source: DataSourceStatus;
  /** Client time (ms) when this result was obtained. */
  at: number;
}

let owner: string | null = null;
let list: { sources: DataSourceStatus[]; at: number } | null = null;
const entries = new Map<string, Entry>();
/** Checks still running, so a reopened page joins them instead of starting new ones. */
const inflight = new Map<string, Promise<DataSourceStatus>>();

/** Results belong to the signed-in user; drop them if someone else is signed in now. */
function guard(): void {
  const who = loadSession()?.user.username ?? null;
  if (who !== owner) {
    owner = who;
    clearSourceStatusCache();
  }
}

const fresh = (at: number) => Date.now() - at < SOURCE_STATUS_TTL_MS;

export function clearSourceStatusCache(): void {
  list = null;
  entries.clear();
  inflight.clear();
}

/** The source list from the last fetch, if it is still fresh. */
export function getCachedSources(): DataSourceStatus[] | null {
  guard();
  return list && fresh(list.at) ? list.sources : null;
}

/** Stores a freshly fetched list. Source rows carry the server's own last check, so those count as checked at fetch time. */
export function cacheSources(sources: DataSourceStatus[]): void {
  guard();
  const now = Date.now();
  list = { sources, at: now };
  for (const s of sources) {
    if (s.health !== "unchecked") entries.set(s.id, { source: s, at: s.lastCheckedAt ? Date.parse(s.lastCheckedAt) || now : now });
  }
}

/** A cached check result for one source, if it is still fresh. */
export function getCachedCheck(id: string): DataSourceStatus | null {
  guard();
  const e = entries.get(id);
  return e && fresh(e.at) ? e.source : null;
}

export function cacheCheck(source: DataSourceStatus): void {
  guard();
  entries.set(source.id, { source, at: Date.now() });
  if (list) list = { ...list, sources: list.sources.map((s) => (s.id === source.id ? source : s)) };
}

/** Returns the in-flight check for this source, or starts one with `start`. */
export function dedupeCheck(id: string, start: () => Promise<DataSourceStatus>): Promise<DataSourceStatus> {
  const running = inflight.get(id);
  if (running) return running;
  const p = start()
    .then((s) => {
      cacheCheck(s);
      return s;
    })
    .finally(() => inflight.delete(id));
  inflight.set(id, p);
  return p;
}

export function isCheckRunning(id: string): boolean {
  return inflight.has(id);
}