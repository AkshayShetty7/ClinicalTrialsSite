import { useCallback, useEffect, useState } from "react";
import {
  DEFAULT_WORKFLOW_STEP,
  hashForWorkflowStep,
  workflowStepFromHash,
} from "../constants/workflow";

/** Screens outside the dashboard. `cdp-share` opens from a pending share link and has no URL. */
export type EntryMode =
  | "landing"
  | "form"
  | "dashboard"
  | "rare-disease"
  | "cdp"
  | "ingestion"
  | "connections"
  | "cdp-share";

export interface EntryRoute {
  mode: EntryMode;
  /** Rare-disease screen only: the Orphanet code shown on it. */
  param: string | null;
}

/** URL for each screen outside the dashboard. Dashboard steps keep the hashes in WORKFLOW_STEPS. */
const FIXED_HASH: Partial<Record<EntryMode, string>> = {
  landing: "#/",
  form: "#/analysis/new",
  cdp: "#/cdp",
  ingestion: "#/data-hub",
  connections: "#/data-hub/connections",
};
const RARE_DISEASE_PREFIX = "#/rare-disease/";

/** Which screen a URL hash shows, or null if the hash isn't one of ours. */
export function entryRouteFromHash(hash: string): EntryRoute | null {
  if (workflowStepFromHash(hash)) return { mode: "dashboard", param: null };
  if (hash === "" || hash === "#") return { mode: "landing", param: null };
  if (hash.startsWith(RARE_DISEASE_PREFIX)) {
    try {
      const code = decodeURIComponent(hash.slice(RARE_DISEASE_PREFIX.length));
      return code ? { mode: "rare-disease", param: code } : null;
    } catch {
      return null;
    }
  }
  const fixed = Object.entries(FIXED_HASH).find(([, h]) => h === hash);
  return fixed ? { mode: fixed[0] as EntryMode, param: null } : null;
}

function hashForEntry(mode: EntryMode, param: string | null): string | null {
  if (mode === "cdp-share") return null;
  if (mode === "dashboard") return hashForWorkflowStep(DEFAULT_WORKFLOW_STEP);
  if (mode === "rare-disease") {
    return param ? RARE_DISEASE_PREFIX + encodeURIComponent(param) : null;
  }
  return FIXED_HASH[mode] ?? null;
}

/**
 * Keeps the current screen in the URL (UI-013). Browser Back/Forward, reloads
 * and pasted links all move between screens. `go` replaces the old setEntryMode.
 */
export function useEntryRoute(initial: () => EntryRoute): {
  mode: EntryMode;
  param: string | null;
  go: (mode: EntryMode, param?: string | null) => void;
} {
  const [route, setRoute] = useState<EntryRoute>(initial);

  // Show the URL that matches the screen on first load (e.g. a stored screen
  // with an empty hash). replaceState doesn't fire hashchange.
  useEffect(() => {
    const hash = hashForEntry(route.mode, route.param);
    const onDashboardStep =
      route.mode === "dashboard" && !!workflowStepFromHash(window.location.hash);
    if (hash && !onDashboardStep && window.location.hash !== hash) {
      window.history.replaceState(null, "", hash);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    function onHashChange() {
      const next = entryRouteFromHash(window.location.hash);
      if (next) setRoute(next);
    }
    window.addEventListener("hashchange", onHashChange);
    return () => window.removeEventListener("hashchange", onHashChange);
  }, []);

  const go = useCallback((mode: EntryMode, param: string | null = null) => {
    setRoute({ mode, param });
    const hash = hashForEntry(mode, param);
    if (!hash) return;
    // Already on a dashboard step: keep it rather than jumping to the first one.
    if (mode === "dashboard" && workflowStepFromHash(window.location.hash)) return;
    if (window.location.hash !== hash) window.location.hash = hash;
  }, []);

  return { mode: route.mode, param: route.param, go };
}