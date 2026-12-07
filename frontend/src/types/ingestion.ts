export type DatasetId = "performance" | "sites" | "feasibility" | "claims" | "exclusions";
export type SourceHealth = "connected" | "degraded" | "not_configured" | "unchecked";
export type JobStatus = "validated" | "ingested" | "discarded";
export type MatchKind = "auto" | "suggested" | "manual";

export interface DatasetField {
  key: string;
  label: string;
  required: boolean;
  type: "text" | "number" | "date";
}

export interface PublishedDataset {
  datasetId: DatasetId;
  datasetLabel: string;
  version: number;
  jobId: string;
  fileName: string;
  rows: number;
  publishedAt: string;
  publishedBy: string;
  inAnalysis: boolean;
  coverage: string;
  warnings: number;
}

export interface IngestionDataset {
  id: DatasetId;
  label: string;
  description: string;
  hint: string;
  feeds: string[];
  fields: DatasetField[];
  published: PublishedDataset | null;
}

export interface DataSourceStatus {
  id: string;
  name: string;
  kind: "live" | "synthetic";
  description: string;
  feeds: string;
  usedIn: string[];
  health: SourceHealth;
  /** Technical detail for admins. */
  detail: string;
  /** Plain-language status. */
  note: string;
  fallback: "synthetic" | "none";
  recordCount: number | null;
  lastCheckedAt: string | null;
  /** Last time the source returned data successfully. */
  lastSyncedAt: string | null;
  /** Set when a user has asked an admin to connect this source. */
  accessRequest: { at: string; by: string } | null;
  /**
   * Dataset this source is replaced with by an upload (UI-010). Null or
   * missing means there is no matching dataset, so no replace action is shown.
   */
  replacedBy?: DatasetId | null;
}

export interface IngestionIssue {
  severity: "error" | "warning";
  row: number | null;
  column: string | null;
  message: string;
}

export interface ColumnProfile {
  header: string;
  mappedTo: string | null;
  mappedLabel: string | null;
  match: MatchKind | null;
  filled: number;
  missingPct: number;
  distinct: number;
  inferredType: "number" | "date" | "text" | "empty";
}

export interface IngestionJob {
  id: string;
  datasetId: DatasetId;
  datasetLabel: string;
  fileName: string;
  fileSizeBytes: number;
  status: JobStatus;
  createdAt: string;
  uploadedBy: string;
  ingestedAt: string | null;
  unconfirmedMatches: number;
  missingRequired: string[];
  totalRows: number;
  validRows: number;
  skippedRows: number;
  duplicateRows: number;
  qualityScore: number;
  blocking: boolean;
  columns: ColumnProfile[];
  issues: IngestionIssue[];
  issueCounts: { errors: number; warnings: number };
  issuesTruncated: boolean;
  previewHeaders: string[];
  previewRows: Record<string, string>[];
}

export interface AuditEvent {
  id: string;
  at: string;
  user: string;
  action:
    | "uploaded" | "remapped" | "published" | "discarded" | "enabled" | "disabled"
    | "refreshed" | "requested" | "connected" | "disconnected" | "tested" | "scheduled";
  target: string;
  detail: string;
}

export type Schedule = "daily" | "weekly" | "manual";

export interface TestResult {
  at: string;
  ok: boolean;
  ms: number;
  message: string;
}

export interface Connection {
  source: DataSourceStatus;
  access: "Public" | "Licensed" | "Bundled";
  auth: "none" | "api_key" | "bundled";
  authLabel: string;
  schedule: Schedule;
  nextSyncAt: string | null;
  connectedAt: string | null;
  connectedBy: string | null;
  /** Masked, e.g. "••••a1b2". The key itself is never sent to the browser. */
  keyHint: string | null;
  demoKey: boolean;
  lastTest: TestResult | null;
  accessRequests: { at: string; by: string }[];
  can: { test: boolean; sync: boolean; connect: boolean; disconnect: boolean; schedule: boolean };
}

export interface CatalogItem {
  id: string;
  name: string;
  description: string;
  access: "Public" | "Licensed";
  improves: string;
  /** "registry" = clinical trial registries; "data" = other data providers. */
  group: "registry" | "data";
  /** Country or region a registry covers. */
  region?: string;
  requested: { at: string; by: string } | null;
}