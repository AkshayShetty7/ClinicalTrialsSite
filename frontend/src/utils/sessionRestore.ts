/**
 * Session restore (UI-011): keeps the current screen and the last analysis
 * results in sessionStorage so a page refresh doesn't lose them. The data
 * lives only in this tab and is cleared on sign-out.
 */
export const PIPELINE_SESSION_KEY = "ctss-pipeline-results";
export const ENTRY_MODE_SESSION_KEY = "ctss-entry-mode";

/** Screens that come back after a refresh. Others fall back to the landing page. */
export const RESTORABLE_ENTRY_MODES = [
  "landing",
  "form",
  "dashboard",
  "cdp",
  "ingestion",
] as const;
export type RestorableEntryMode = (typeof RESTORABLE_ENTRY_MODES)[number];

function isRestorable(value: string | null): value is RestorableEntryMode {
  return (RESTORABLE_ENTRY_MODES as readonly string[]).includes(value ?? "");
}

export function readStoredEntryMode(): RestorableEntryMode | null {
  try {
    const value = window.sessionStorage.getItem(ENTRY_MODE_SESSION_KEY);
    return isRestorable(value) ? value : null;
  } catch {
    return null;
  }
}

export function writeStoredEntryMode(mode: string): void {
  if (!isRestorable(mode)) return;
  try {
    window.sessionStorage.setItem(ENTRY_MODE_SESSION_KEY, mode);
  } catch {
    /* storage unavailable: the screen just won't survive a refresh */
  }
}

/** True when this tab has a saved analysis to restore (UI-011). */
export function hadStoredSession(): boolean {
  try {
    return !!window.sessionStorage.getItem(PIPELINE_SESSION_KEY);
  } catch {
    return false;
  }
}

/**
 * Called on sign-out so the next user in this tab doesn't see the previous
 * session: removes the saved results and screen, and returns the URL to the landing page.
 */
export function clearSessionRestore(): void {
  try {
    window.sessionStorage.removeItem(PIPELINE_SESSION_KEY);
    window.sessionStorage.removeItem(ENTRY_MODE_SESSION_KEY);
  } catch {
    /* ignore */
  }
  window.history.replaceState(null, "", `${window.location.pathname}#/`);
}