export type LiveStatusFilter =
  | "ALL"
  | "RECRUITING"
  | "NOT_YET_RECRUITING"
  | "ACTIVE_NOT_RECRUITING"
  | "ENROLLING_BY_INVITATION"
  | "COMPLETED"
  | "TERMINATED"
  | "WITHDRAWN"
  | "SUSPENDED";

export type SpecificTrialStatus = Exclude<LiveStatusFilter, "ALL">;

export const STATUS_OPTIONS: { value: LiveStatusFilter; label: string }[] = [
  { value: "ALL", label: "All statuses" },
  { value: "RECRUITING", label: "Recruiting" },
  { value: "NOT_YET_RECRUITING", label: "Not Yet Recruiting" },
  { value: "ACTIVE_NOT_RECRUITING", label: "Active, Not Recruiting" },
  { value: "ENROLLING_BY_INVITATION", label: "Enrolling by Invitation" },
  { value: "COMPLETED", label: "Completed" },
  { value: "TERMINATED", label: "Terminated" },
  { value: "WITHDRAWN", label: "Withdrawn" },
  { value: "SUSPENDED", label: "Suspended" },
];

export const ACTIVE_TRIAL_STATUSES: readonly SpecificTrialStatus[] = [
  "RECRUITING",
  "NOT_YET_RECRUITING",
  "ACTIVE_NOT_RECRUITING",
  "ENROLLING_BY_INVITATION",
];

export function normalizeStatus(
  raw: string | null | undefined,
): SpecificTrialStatus | null {
  if (!raw) return null;
  const upper = raw.trim().toUpperCase();
  const match = STATUS_OPTIONS.find(
    (o) => o.value !== "ALL" && o.value === upper,
  );
  return match ? (match.value as SpecificTrialStatus) : null;
}

export function statusLabel(status: string | null | undefined): string {
  if (!status) return "Unknown";
  const upper = status.trim().toUpperCase();
  const found = STATUS_OPTIONS.find((o) => o.value === upper);
  if (found) return found.label;
  return status
    .toLowerCase()
    .split("_")
    .map((w) => w[0]?.toUpperCase() + w.slice(1))
    .join(" ");
}

export function statusBand(
  status: string | null | undefined,
): "low" | "medium" | "high" | "info" | "no-data" {
  const s = (status ?? "").trim().toUpperCase();
  if (s === "COMPLETED") return "info";
  if (s === "RECRUITING") return "low";
  if (s === "TERMINATED" || s === "WITHDRAWN" || s === "SUSPENDED") {
    return "high";
  }
  if (
    s === "ACTIVE_NOT_RECRUITING" ||
    s === "NOT_YET_RECRUITING" ||
    s === "ENROLLING_BY_INVITATION"
  ) {
    return "medium";
  }
  return "no-data";
}