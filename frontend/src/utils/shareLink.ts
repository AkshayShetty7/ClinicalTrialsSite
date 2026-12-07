/**
 * Share links for saved CDP plan versions (UI-057).
 *
 * Link format: <app>/?cdpShare=<planId>&v=<version>. A query parameter is used
 * (not the #hash) because the hash drives the analysis workflow. The target is
 * captured once at start-up into sessionStorage so it survives the sign-in
 * step (including SSO, which returns to "/"), then removed from the address
 * bar. Viewers must be signed in; the backend serves the data.
 */
const KEY = "cdp-share-pending";
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export interface ShareTarget {
  reportId: string;
  version: number;
}

export function buildShareLink(reportId: string, version: number): string {
  const { origin, pathname } = window.location;
  return `${origin}${pathname}?cdpShare=${encodeURIComponent(reportId)}&v=${version}`;
}

/** Reads a share link from the address bar (once, at start-up). */
export function capturePendingShare(): void {
  if (typeof window === "undefined") return;
  const params = new URLSearchParams(window.location.search);
  const id = params.get("cdpShare");
  const v = Number(params.get("v"));
  if (!id) return;
  if (UUID_RE.test(id) && Number.isInteger(v) && v > 0) {
    try {
      window.sessionStorage.setItem(KEY, JSON.stringify({ reportId: id, version: v }));
    } catch {
      /* storage blocked: the link just won't survive sign-in */
    }
  }
  params.delete("cdpShare");
  params.delete("v");
  const qs = params.toString();
  window.history.replaceState(null, "", `${window.location.pathname}${qs ? `?${qs}` : ""}${window.location.hash}`);
}

export function getPendingShare(): ShareTarget | null {
  try {
    const raw = window.sessionStorage.getItem(KEY);
    if (!raw) return null;
    const t = JSON.parse(raw) as ShareTarget;
    return UUID_RE.test(t.reportId) && Number.isInteger(t.version) && t.version > 0 ? t : null;
  } catch {
    return null;
  }
}

export function setPendingShare(t: ShareTarget): void {
  try {
    window.sessionStorage.setItem(KEY, JSON.stringify(t));
  } catch {
    /* ignore */
  }
}

export function clearPendingShare(): void {
  try {
    window.sessionStorage.removeItem(KEY);
  } catch {
    /* ignore */
  }
}
