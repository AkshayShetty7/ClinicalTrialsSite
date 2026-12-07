import type { DataSourceStatus } from "../../types/ingestion";

/** Badge shown for a data source: Live / Offline / Synthetic / Off / Checking. */
export function sourceBadge(s: DataSourceStatus, checking: boolean): { label: string; cls: string } {
  if (checking || s.health === "unchecked") return { label: "Checking…", cls: "info" };
  if (s.kind === "synthetic") return { label: "Synthetic", cls: "medium" };
  if (s.health === "connected") return { label: "Live", cls: "low" };
  if (s.health === "degraded") return { label: "Offline", cls: "high" };
  return s.fallback === "synthetic"
    ? { label: "Synthetic", cls: "medium" }
    : { label: "Off", cls: "no-data" };
}

export function fmtDate(iso: string | null): string {
  return iso ? new Date(iso).toLocaleDateString(undefined, { day: "2-digit", month: "short", year: "numeric" }) : "—";
}

export function fmtTime(iso: string | null): string {
  return iso
    ? new Date(iso).toLocaleString(undefined, { day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit" })
    : "—";
}
