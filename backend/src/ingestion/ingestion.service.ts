import crypto from "node:crypto";
import { fileURLToPath } from "node:url";
import { Worker } from "node:worker_threads";
import { config } from "../config.js";
import { CLAIMS_INDICATION_METRICS } from "../data/claimsIndicationMetrics.js";
import { clearCtgovCache, getFieldTopValues } from "../services/ctgov.client.js";
import { clearOrphadataCache, searchRareDiseasesByName } from "../services/orphadata.client.js";
import { clearWorldPopCache, pingWorldPop } from "../services/worldpop.client.js";
import { getWorldPopApiKey, isDemoKey } from "../runtimeSecrets.js";
import { badRequest, notFoundError } from "../utils/httpError.js";
import { DATASETS, getDataset, type DatasetDef, type DatasetField } from "./datasets.js";

/* --------------------------------- types ---------------------------------- */

export type SourceHealth = "connected" | "degraded" | "not_configured" | "unchecked";

export interface DataSourceStatus {
  id: string;
  name: string;
  kind: "live" | "synthetic";
  description: string;
  feeds: string;
  /** App areas that use this source (user-facing). */
  usedIn: string[];
  health: SourceHealth;
  /** Technical detail for admins (env vars, network errors). */
  detail: string;
  /** Plain-language status for business users. */
  note: string;
  /** What the app falls back to when this source is unavailable. */
  fallback: "synthetic" | "none";
  recordCount: number | null;
  lastCheckedAt: string | null;
  /** Last time the source returned data successfully. */
  lastSyncedAt: string | null;
  /** Set when a user has asked an admin to connect this source. */
  accessRequest: { at: string; by: string } | null;
  /**
   * Dataset id that an upload replaces this source with (UI-010). Missing or null
   * means there is no matching dataset, so the frontend shows no replace action.
   */
  replacedBy?: string | null;
}

export type Severity = "error" | "warning";

export interface IngestionIssue {
  severity: Severity;
  row: number | null; // 1-based spreadsheet row incl. header (null = file/column level)
  column: string | null;
  message: string;
}

/** How a column was matched to a dataset field. */
export type MatchKind = "auto" | "suggested" | "manual";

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

export type JobStatus = "validated" | "ingested" | "discarded";

export interface IngestionJob {
  id: string;
  datasetId: DatasetDef["id"];
  datasetLabel: string;
  fileName: string;
  fileSizeBytes: number;
  status: JobStatus;
  createdAt: string;
  uploadedBy: string;
  ingestedAt: string | null;
  /** Suggested (fuzzy) matches the user still has to confirm. */
  unconfirmedMatches: number;
  /** Required fields with no mapped column. */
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

type Row = Record<string, unknown>;

export interface PublishedDataset {
  datasetId: DatasetDef["id"];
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

/* ------------------------------ in-memory state --------------------------- */

const MAX_FILE_ROWS = 100_000;
const MAX_ISSUES = 200;
const PREVIEW_ROWS = 8;
const MAX_JOBS = 50;
// O-43: an upload nobody has touched for this long is dropped, freeing its memory.
const JOB_EXPIRY_MS = 30 * 60 * 1000;
const jobTouchedAt = new Map<string, number>();

function touchJob(id: string): void {
  jobTouchedAt.set(id, Date.now());
}

function expireStaleJobs(): void {
  const cutoff = Date.now() - JOB_EXPIRY_MS;
  for (const [id, touched] of jobTouchedAt) {
    if (touched >= cutoff) continue;
    jobTouchedAt.delete(id);
    jobs.delete(id);
    stagedRows.delete(id);
    rawFiles.delete(id);
  }
}

const MAX_AUDIT = 300;

const jobs = new Map<string, IngestionJob>();
/** Parsed file contents per job, kept until publish/discard so columns can be re-mapped. */
const rawFiles = new Map<string, { headers: string[]; rows: Row[] }>();
/** Valid rows held until the user confirms (or discards) the job. */
const stagedRows = new Map<string, Record<string, unknown>[]>();
/** Current published version of each dataset, with its rows. */
const published = new Map<DatasetDef["id"], { meta: PublishedDataset; data: Record<string, unknown>[] }>();
const versions = new Map<DatasetDef["id"], number>();
const audit: AuditEvent[] = [];
const sourceChecks = new Map<string, DataSourceStatus>();
const lastSynced = new Map<string, string>();
/** Open "please connect this" requests per source, one per user. */
const accessRequests = new Map<string, { at: string; by: string }[]>();

export function logEvent(user: string, action: AuditEvent["action"], target: string, detail: string): void {
  audit.unshift({ id: crypto.randomUUID(), at: new Date().toISOString(), user, action, target, detail });
  if (audit.length > MAX_AUDIT) audit.length = MAX_AUDIT;
}

/* --------------------------------- parsing -------------------------------- */

const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, "");

function cellToString(v: unknown): string {
  if (v === null || v === undefined) return "";
  if (v instanceof Date) return Number.isNaN(v.getTime()) ? "" : v.toISOString().slice(0, 10);
  return String(v).trim();
}

function parseJson(buf: Buffer): { headers: string[]; rows: Row[] } {
  let data: unknown;
  try {
    data = JSON.parse(buf.toString("utf8"));
  } catch {
    throw badRequest("The file is not valid JSON.");
  }
  // Accept a bare array, or an object wrapping one (records / data / rows / items / studies).
  if (!Array.isArray(data) && data && typeof data === "object") {
    const wrapped = Object.values(data as Record<string, unknown>).find(Array.isArray);
    if (wrapped) data = wrapped;
  }
  if (!Array.isArray(data) || data.length === 0) {
    throw badRequest("JSON must be a non-empty array of records (objects).");
  }
  if (data.length > MAX_FILE_ROWS) {
    throw badRequest(`The file has more than ${MAX_FILE_ROWS.toLocaleString()} records. Split it and upload in parts.`);
  }
  const headerSet = new Set<string>();
  const rows: Row[] = data.map((rec) => {
    if (!rec || typeof rec !== "object" || Array.isArray(rec)) {
      throw badRequest("Every JSON record must be an object with named fields.");
    }
    const o: Row = {};
    for (const [k, v] of Object.entries(rec as Record<string, unknown>)) {
      headerSet.add(k);
      o[k] = v !== null && typeof v === "object" ? JSON.stringify(v) : v;
    }
    return o;
  });
  return { headers: [...headerSet], rows };
}

const SPREADSHEET_WORKER = fileURLToPath(new URL("./spreadsheetWorker.mjs", import.meta.url));

/**
 * O-45: reads the first sheet in a worker thread, so a large spreadsheet does not
 * block the HTTP server while it is parsed. Returns the sheet as a matrix of rows.
 */
function readSheetMatrix(buf: Buffer): Promise<unknown[][]> {
  return new Promise((resolve, reject) => {
    const worker = new Worker(SPREADSHEET_WORKER, { workerData: new Uint8Array(buf) });
    let answered = false;
    worker.once("message", (msg: { matrix?: unknown[][]; error?: string }) => {
      answered = true;
      if (msg.error === "no-sheets") reject(badRequest("The file has no sheets."));
      else if (msg.error) {
        reject(badRequest("The file could not be read. Upload a valid .csv, .xlsx or .xls file."));
      } else resolve(msg.matrix ?? []);
    });
    worker.once("error", (err) => {
      answered = true;
      reject(err);
    });
    worker.once("exit", (code) => {
      if (!answered) reject(new Error(`Spreadsheet parser stopped unexpectedly (code ${code}).`));
    });
  });
}

async function parseWorkbook(buf: Buffer): Promise<{ headers: string[]; rows: Row[] }> {
  const matrix = await readSheetMatrix(buf);
  if (matrix.length === 0) throw badRequest("The file is empty.");

  const headers = (matrix[0] ?? []).map((h) => cellToString(h));
  if (headers.every((h) => !h)) throw badRequest("The first row must contain column headers.");
  if (matrix.length - 1 > MAX_FILE_ROWS) {
    throw badRequest(`The file has more than ${MAX_FILE_ROWS.toLocaleString()} rows. Split it and upload in parts.`);
  }
  const rows: Row[] = matrix.slice(1).map((r) => {
    const o: Row = {};
    headers.forEach((h, i) => {
      if (h) o[h] = (r as unknown[])[i] ?? "";
    });
    return o;
  });
  return { headers: headers.filter(Boolean), rows };
}

/* ------------------------------- validation ------------------------------- */

function inferType(values: string[]): ColumnProfile["inferredType"] {
  if (values.length === 0) return "empty";
  const sample = values.slice(0, 200);
  const numeric = sample.filter((v) => v !== "" && !Number.isNaN(Number(v.replace(/,/g, "")))).length;
  if (numeric / sample.length >= 0.9) return "number";
  const dated = sample.filter((v) => /^\d{4}-\d{2}-\d{2}/.test(v) || !Number.isNaN(Date.parse(v)) && /[-/]/.test(v)).length;
  if (dated / sample.length >= 0.9) return "date";
  return "text";
}

type Mapping = Map<string, { field: DatasetField; match: MatchKind }>;

/**
 * Matches file headers to dataset fields. Exact key/alias matches are "auto";
 * partial matches (one name contains the other) are "suggested" and must be
 * confirmed by the user before publishing.
 */
function autoMap(def: DatasetDef, headers: string[]): Mapping {
  const out: Mapping = new Map();
  const used = new Set<string>();
  for (const h of headers) {
    const n = norm(h);
    const f = def.fields.find((x) => !used.has(x.key) && (norm(x.key) === n || norm(x.label) === n || x.aliases.includes(n)));
    if (f) {
      out.set(h, { field: f, match: "auto" });
      used.add(f.key);
    }
  }
  for (const h of headers) {
    if (out.has(h)) continue;
    const n = norm(h);
    if (n.length < 3) continue;
    const f = def.fields.find(
      (x) =>
        !used.has(x.key) &&
        [norm(x.key), ...x.aliases].some((a) => a.length >= 4 && (n.includes(a) || (a.includes(n) && n.length >= 4))),
    );
    if (f) {
      out.set(h, { field: f, match: "suggested" });
      used.add(f.key);
    }
  }
  return out;
}

function validate(
  def: DatasetDef,
  headers: string[],
  rows: Row[],
  mapping: Mapping,
): Pick<
  IngestionJob,
  | "columns" | "issues" | "issueCounts" | "issuesTruncated" | "validRows"
  | "skippedRows" | "duplicateRows" | "qualityScore" | "blocking"
  | "unconfirmedMatches" | "missingRequired"
> & { accepted: Record<string, unknown>[] } {
  const issues: IngestionIssue[] = [];
  let errors = 0;
  let warnings = 0;
  const push = (i: IngestionIssue) => {
    if (i.severity === "error") errors++;
    else warnings++;
    if (issues.length < MAX_ISSUES) issues.push(i);
  };

  const headerToField = new Map<string, DatasetField>();
  mapping.forEach((m, h) => headerToField.set(h, m.field));
  const used = new Set([...headerToField.values()].map((f) => f.key));

  let blocking = false;
  const missingRequired: string[] = [];
  for (const f of def.fields.filter((x) => x.required)) {
    if (!used.has(f.key)) {
      blocking = true;
      missingRequired.push(f.label);
      push({
        severity: "error",
        row: null,
        column: f.label,
        message: `Required column "${f.label}" isn't mapped. Pick it in the column mapping, or rename a column (accepted: ${[f.key, ...f.aliases].slice(0, 4).join(", ")}).`,
      });
    }
  }
  const unmapped = headers.filter((h) => !headerToField.has(h));
  if (unmapped.length > 0) {
    push({
      severity: "warning",
      row: null,
      column: null,
      message: `${unmapped.length} column${unmapped.length === 1 ? "" : "s"} will be ignored (not part of this dataset): ${unmapped.slice(0, 6).join(", ")}${unmapped.length > 6 ? "…" : ""}.`,
    });
  }

  // Column profiles.
  const columns: ColumnProfile[] = headers.map((h) => {
    const vals = rows.map((r) => cellToString(r[h]));
    const filled = vals.filter((v) => v !== "");
    const f = headerToField.get(h);
    return {
      header: h,
      mappedTo: f?.key ?? null,
      mappedLabel: f?.label ?? null,
      match: mapping.get(h)?.match ?? null,
      filled: filled.length,
      missingPct: rows.length ? Math.round(((rows.length - filled.length) / rows.length) * 1000) / 10 : 0,
      distinct: new Set(filled).size,
      inferredType: inferType(filled),
    };
  });

  const fieldToHeader = new Map<string, string>();
  headerToField.forEach((f, h) => fieldToHeader.set(f.key, h));

  const seen = new Set<string>();
  const badRows = new Set<number>();
  let duplicates = 0;
  const accepted: Record<string, unknown>[] = [];

  rows.forEach((row, idx) => {
    const rowNo = idx + 2; // header is row 1
    let rowHasError = false;
    const out: Record<string, unknown> = {};

    for (const f of def.fields) {
      const h = fieldToHeader.get(f.key);
      if (!h) continue;
      const raw = cellToString(row[h]);
      if (raw === "") {
        if (f.required) {
          rowHasError = true;
          push({ severity: "error", row: rowNo, column: f.label, message: `Missing required value for "${f.label}".` });
        }
        out[f.key] = null;
        continue;
      }
      if (f.type === "number") {
        const n = Number(raw.replace(/,/g, ""));
        if (Number.isNaN(n)) {
          if (f.required) rowHasError = true;
          push({
            severity: f.required ? "error" : "warning",
            row: rowNo,
            column: f.label,
            message: `"${raw}" is not a number.`,
          });
          out[f.key] = null;
        } else if (n < 0) {
          push({ severity: "warning", row: rowNo, column: f.label, message: `Negative value (${n}) in "${f.label}".` });
          out[f.key] = n;
        } else out[f.key] = n;
      } else if (f.type === "date") {
        if (Number.isNaN(Date.parse(raw))) {
          push({ severity: "warning", row: rowNo, column: f.label, message: `"${raw}" is not a recognisable date.` });
          out[f.key] = null;
        } else out[f.key] = raw;
      } else if (f.key === "listType") {
        const v = raw.toLowerCase();
        const t = /exclu|block|avoid|do ?not/.test(v) ? "excluded" : /prefer|priorit|favou?r/.test(v) ? "preferred" : null;
        if (!t) {
          rowHasError = true;
          push({ severity: "error", row: rowNo, column: f.label, message: `"${raw}" should be "excluded" or "preferred".` });
        }
        out[f.key] = t;
      } else out[f.key] = raw;
    }

    const keyParts = def.keyFields.filter((k) => fieldToHeader.has(k)).map((k) => String(out[k] ?? "").toLowerCase());
    if (keyParts.length > 0 && keyParts.some(Boolean)) {
      const key = keyParts.join("|");
      if (seen.has(key)) {
        duplicates++;
        rowHasError = true;
        push({ severity: "warning", row: rowNo, column: null, message: "Duplicate record (same key as an earlier row); skipped." });
      } else seen.add(key);
    }

    if (rowHasError) badRows.add(idx);
    else accepted.push(out);
  });

  const total = rows.length;
  const validRows = accepted.length;
  const unconfirmedMatches = [...mapping.values()].filter((m) => m.match === "suggested").length;
  return {
    unconfirmedMatches,
    missingRequired,
    columns,
    issues,
    issueCounts: { errors, warnings },
    issuesTruncated: errors + warnings > issues.length,
    validRows,
    skippedRows: total - validRows,
    duplicateRows: duplicates,
    qualityScore: total ? Math.round((validRows / total) * 100) : 0,
    blocking: blocking || (total > 0 && validRows === 0) || total === 0,
    accepted,
  };
}

/* --------------------------------- public API ----------------------------- */

export function listDatasets() {
  return DATASETS.map((d) => ({
    ...d,
    published: published.get(d.id)?.meta ?? null,
  }));
}

function applyValidation(job: IngestionJob, def: DatasetDef, mapping: Mapping): void {
  const raw = rawFiles.get(job.id);
  if (!raw) throw badRequest("This upload has expired. Upload the file again.");
  const { accepted, ...stats } = validate(def, raw.headers, raw.rows, mapping);
  Object.assign(job, stats);
  stagedRows.set(job.id, accepted);
}

export async function createJobFromUpload(
  datasetId: string,
  fileName: string,
  buf: Buffer,
  user: string,
): Promise<IngestionJob> {
  const def = getDataset(datasetId);
  if (!def) throw badRequest("Choose a dataset type to import into.");
  if (!buf || buf.length === 0) throw badRequest("The uploaded file is empty.");
  if (!/\.(csv|xlsx|xls|tsv|json)$/i.test(fileName)) {
    throw badRequest("Unsupported file type. Upload a .csv, .xlsx or .json file.");
  }

  const { headers, rows } = /\.json$/i.test(fileName) ? parseJson(buf) : await parseWorkbook(buf);
  const job = {
    id: crypto.randomUUID(),
    datasetId: def.id,
    datasetLabel: def.label,
    fileName,
    fileSizeBytes: buf.length,
    status: "validated",
    createdAt: new Date().toISOString(),
    uploadedBy: user,
    ingestedAt: null,
    totalRows: rows.length,
    previewHeaders: headers,
    previewRows: rows.slice(0, PREVIEW_ROWS).map((r) =>
      Object.fromEntries(headers.map((h) => [h, cellToString(r[h])])),
    ),
  } as unknown as IngestionJob;
  rawFiles.set(job.id, { headers, rows });
  applyValidation(job, def, autoMap(def, headers));
  jobs.set(job.id, job);
  touchJob(job.id);
  expireStaleJobs();
  logEvent(user, "uploaded", def.label, `${fileName} · ${rows.length.toLocaleString()} rows`);

  // Keep memory bounded: drop the oldest jobs.
  if (jobs.size > MAX_JOBS) {
    const oldest = [...jobs.values()].sort((a, b) => a.createdAt.localeCompare(b.createdAt))[0];
    if (oldest) {
      jobs.delete(oldest.id);
      stagedRows.delete(oldest.id);
      rawFiles.delete(oldest.id);
    }
  }
  return job;
}

/**
 * Re-validates a staged upload with the user's column choices.
 * `mapping` is header → field key (or null to ignore the column); every
 * choice is treated as confirmed.
 */
export function remapJob(id: string, mapping: Record<string, string | null>, user: string): IngestionJob {
  const job = getJob(id);
  if (job.status !== "validated") throw badRequest("Only uploads awaiting review can be re-mapped.");
  const def = getDataset(job.datasetId);
  if (!def) throw badRequest("Unknown dataset type.");
  const raw = rawFiles.get(id);
  if (!raw) throw badRequest("This upload has expired. Upload the file again.");

  const next: Mapping = new Map();
  const used = new Set<string>();
  for (const h of raw.headers) {
    const key = mapping[h];
    if (!key) continue;
    const field = def.fields.find((f) => f.key === key);
    if (!field) throw badRequest(`Unknown field "${key}".`);
    if (used.has(key)) throw badRequest(`"${field.label}" is mapped to more than one column.`);
    used.add(key);
    next.set(h, { field, match: "manual" });
  }
  applyValidation(job, def, next);
  logEvent(user, "remapped", def.label, `${job.fileName} · ${next.size} columns mapped`);
  return job;
}

export function listJobs(): IngestionJob[] {
  expireStaleJobs();
  return [...jobs.values()].sort((a, b) => b.createdAt.localeCompare(a.createdAt));
}

export function getJob(id: string): IngestionJob {
  expireStaleJobs();
  const j = jobs.get(id);
  if (!j) throw notFoundError("Upload not found.");
  return j;
}

function coverageOf(def: DatasetDef, data: Record<string, unknown>[]): string {
  const distinct = (k: string) => new Set(data.map((r) => String(r[k] ?? "").toLowerCase()).filter(Boolean)).size;
  const countries = def.fields.some((f) => f.key === "country") ? distinct("country") : 0;
  const n = (count: number, one: string, many: string) => `${count.toLocaleString()} ${count === 1 ? one : many}`;
  const parts: string[] = [];
  if (def.siteField) parts.push(n(distinct(def.siteField), "site", "sites"));
  if (def.id === "claims") parts.push(n(distinct("indication"), "indication", "indications"));
  if (def.id === "performance") parts.push(n(distinct("studyId"), "study", "studies"));
  if (countries) parts.push(n(countries, "country", "countries"));
  return parts.join(" · ");
}

export function commitJob(id: string, opts: { attestNoPhi: boolean; user: string }): IngestionJob {
  const job = getJob(id);
  if (job.status === "ingested") return job;
  if (job.status === "discarded") throw badRequest("This upload was discarded.");
  if (job.blocking) throw badRequest("This file has blocking errors. Fix them and upload again.");
  if (job.unconfirmedMatches > 0) throw badRequest("Confirm the suggested column matches before publishing.");
  if (!opts.attestNoPhi) throw badRequest("Confirm the file contains no patient-identifiable data before publishing.");
  const def = getDataset(job.datasetId);
  if (!def) throw badRequest("Unknown dataset type.");

  const data = stagedRows.get(id) ?? [];
  const at = new Date().toISOString();
  const version = (versions.get(def.id) ?? 0) + 1;
  versions.set(def.id, version);
  const previous = published.get(def.id);
  published.set(def.id, {
    data,
    meta: {
      datasetId: def.id,
      datasetLabel: def.label,
      version,
      jobId: id,
      fileName: job.fileName,
      rows: data.length,
      publishedAt: at,
      publishedBy: opts.user,
      // A new version keeps the previous on/off choice; first publish is on.
      inAnalysis: previous ? previous.meta.inAnalysis : true,
      coverage: coverageOf(def, data),
      warnings: job.issueCounts.warnings,
    },
  });
  stagedRows.delete(id);
  rawFiles.delete(id);
  job.status = "ingested";
  job.ingestedAt = at;
  logEvent(opts.user, "published", def.label, `v${version} · ${job.fileName} · ${data.length.toLocaleString()} rows · no-PHI confirmed`);
  return job;
}

export function discardJob(id: string, user: string): IngestionJob {
  const job = getJob(id);
  if (job.status === "ingested") throw badRequest("This upload is already published.");
  job.status = "discarded";
  stagedRows.delete(id);
  rawFiles.delete(id);
  logEvent(user, "discarded", job.datasetLabel, job.fileName);
  return job;
}

export function setDatasetUsage(datasetId: string, inAnalysis: boolean, user: string): PublishedDataset {
  const def = getDataset(datasetId);
  const p = def ? published.get(def.id) : undefined;
  if (!def || !p) throw notFoundError("No published version of this dataset.");
  p.meta.inAnalysis = inAnalysis;
  logEvent(user, inAnalysis ? "enabled" : "disabled", def.label, `v${p.meta.version} ${inAnalysis ? "included in" : "excluded from"} analysis`);
  return p.meta;
}

export function listAudit(limit = 50): AuditEvent[] {
  return audit.slice(0, Math.max(1, Math.min(limit, MAX_AUDIT)));
}

/**
 * Rows of a dataset's current published version, or null when nothing is
 * published or the user switched it off. For the analysis pipeline to read.
 */
export function getPublishedRows(datasetId: DatasetDef["id"]): Record<string, unknown>[] | null {
  const p = published.get(datasetId);
  return p && p.meta.inAnalysis ? p.data : null;
}

/* ------------------------------ source status ----------------------------- */

function baseSources(): DataSourceStatus[] {
  const wpKey = getWorldPopApiKey();
  const claimsIndications = Object.keys(CLAIMS_INDICATION_METRICS).length;
  const claimsPairs = Object.values(CLAIMS_INDICATION_METRICS).reduce(
    (n, byCountry) => n + Object.keys(byCountry).length,
    0,
  );
  return [
    {
      id: "ctgov",
      name: "ClinicalTrials.gov",
      kind: "live",
      description: "Live trial registry: conditions, facilities, competing trials, eligibility.",
      feeds: "Country prediction, site evaluation, ongoing trials",
      usedIn: ["Competing trials", "Risk assessment", "Site evaluation"],
      health: config.ctgov.enabled ? "unchecked" : "not_configured",
      detail: config.ctgov.enabled ? "Not checked yet." : "Disabled (CTGOV_ENABLED=false).",
      note: config.ctgov.enabled ? "Checking connection…" : "Turned off for this workspace. Ask an admin to connect it.",
      fallback: "none",
      recordCount: null,
      lastCheckedAt: null,
      lastSyncedAt: null,
      accessRequest: null,
    },
    {
      id: "orphanet",
      name: "Orphanet (Orphadata)",
      kind: "live",
      description: "Rare disease nomenclature, prevalence and natural history.",
      feeds: "Rare Disease Lookup",
      usedIn: ["Rare disease lookup"],
      health: "unchecked",
      detail: "Not checked yet.",
      note: "Checking connection…",
      fallback: "none",
      recordCount: null,
      lastCheckedAt: null,
      lastSyncedAt: null,
      accessRequest: null,
    },
    {
      id: "worldpop",
      name: "WorldPop",
      kind: "live",
      description: "Population within a site catchment radius.",
      feeds: "Site map catchment estimates",
      usedIn: ["Site catchment", "Site map"],
      health: wpKey ? "unchecked" : "not_configured",
      detail: wpKey
        ? isDemoKey(wpKey)
          ? "Demo key saved; requests run without a key."
          : "API key configured."
        : "No WORLDPOP_API_KEY set; synthetic population is used.",
      note: wpKey
        ? "Checking connection…"
        : "Using synthetic population estimates. Ask an admin to connect live data.",
      fallback: "synthetic",
      recordCount: null,
      lastCheckedAt: null,
      lastSyncedAt: null,
      accessRequest: null,
    },
    {
      id: "claims",
      name: "Claims indication metrics",
      kind: "synthetic",
      description: "Synthetic prevalence, approval time and cost metrics by indication and country.",
      feeds: "Country ranking and cost scoring",
      usedIn: ["Region metrics", "Country ranking"],
      replacedBy: "claims",
      health: "connected",
      detail: `${claimsIndications} indications across ${claimsPairs} indication–country pairs (bundled).`,
      note: `Demo data: ${claimsIndications} indications, ${claimsPairs.toLocaleString()} indication–country pairs. Upload real-world patient counts to replace it.`,
      fallback: "none",
      recordCount: claimsPairs,
      lastCheckedAt: null,
      lastSyncedAt: null,
      accessRequest: null,
    },
  ];
}

const OFFLINE_NOTE = "Can't reach this source right now. Results that use it may be incomplete. Try again shortly.";

function withState(s: DataSourceStatus): DataSourceStatus {
  return {
    ...s,
    lastSyncedAt: lastSynced.get(s.id) ?? (s.kind === "synthetic" ? null : s.lastSyncedAt),
    accessRequest: accessRequests.get(s.id)?.at(-1) ?? null,
  };
}

export function listSources(): DataSourceStatus[] {
  return baseSources().map((s) => withState(sourceChecks.get(s.id) ?? s));
}

/** Clears the source's cached responses, then checks it again. */
export async function refreshSource(id: string, user: string): Promise<DataSourceStatus> {
  const base = baseSources().find((s) => s.id === id);
  if (!base) throw notFoundError("Unknown data source.");
  if (base.kind !== "live" || base.health === "not_configured") {
    throw badRequest(`${base.name} isn't connected, so there's nothing to refresh.`);
  }
  if (id === "ctgov") clearCtgovCache();
  if (id === "orphanet") clearOrphadataCache();
  if (id === "worldpop") clearWorldPopCache();
  const next = await checkSource(id);
  logEvent(user, "refreshed", next.name, next.health === "connected" ? "Fresh data fetched" : "Refresh failed: source unreachable");
  return next;
}

/** Records a user's request for an admin to connect a source. */
export function requestSourceAccess(id: string, user: string): DataSourceStatus {
  const base = baseSources().find((s) => s.id === id);
  if (!base) throw notFoundError("Unknown data source.");
  if (base.health !== "not_configured") throw badRequest(`${base.name} is already connected.`);
  const list = (accessRequests.get(id) ?? []).filter((r) => r.by !== user);
  list.push({ at: new Date().toISOString(), by: user });
  accessRequests.set(id, list);
  logEvent(user, "requested", base.name, "Asked an admin to connect this source");
  return withState(sourceChecks.get(id) ?? base);
}

export async function checkSource(id: string): Promise<DataSourceStatus> {
  const base = baseSources().find((s) => s.id === id);
  if (!base) throw notFoundError("Unknown data source.");
  const now = new Date().toISOString();
  let next: DataSourceStatus = { ...base, lastCheckedAt: now };

  try {
    if (id === "ctgov") {
      if (!config.ctgov.enabled) {
        next = { ...next, health: "not_configured", detail: "Disabled (CTGOV_ENABLED=false)." };
      } else {
        const values = await getFieldTopValues(["Condition"]);
        const n = values.Condition?.length ?? 0;
        next = n > 0
          ? { ...next, health: "connected", detail: `API reachable; ${n} top conditions retrieved.`, note: "Connected. Live registry data is used.", recordCount: n }
          : { ...next, health: "degraded", detail: "No data returned. Check network/proxy access to clinicaltrials.gov.", note: OFFLINE_NOTE };
      }
    } else if (id === "orphanet") {
      const hits = await searchRareDiseasesByName("marfan");
      next = hits.length > 0
        ? { ...next, health: "connected", detail: "Disease index reachable.", note: "Connected. Live rare-disease data is used.", recordCount: hits.length }
        : { ...next, health: "degraded", detail: "Disease index returned no data. Check network access to Orphadata.", note: OFFLINE_NOTE };
    } else if (id === "worldpop") {
      const key = getWorldPopApiKey();
      if (!key) {
        next = { ...next, health: "not_configured" };
      } else {
        const ping = await pingWorldPop(key);
        const demo = isDemoKey(key);
        next = ping.ok
          ? {
              ...next,
              health: "connected",
              detail: `${ping.message}${demo ? " Demo key: requests run without a key." : ""}`,
              note: demo
                ? "Connected with a demo key. Live population data is used."
                : "Connected. Live population data is used.",
            }
          : { ...next, health: "degraded", detail: ping.message, note: OFFLINE_NOTE };
      }
    }
  } catch (err) {
    next = { ...next, health: "degraded", detail: (err as Error).message, note: OFFLINE_NOTE };
  }
  if (next.health === "connected") lastSynced.set(id, now);
  sourceChecks.set(id, next);
  return withState(next);
}

/* ------------------------- helpers for connections ------------------------ */

export function getAccessRequests(id: string): { at: string; by: string }[] {
  return accessRequests.get(id) ?? [];
}

export function clearAccessRequests(id: string): number {
  const n = accessRequests.get(id)?.length ?? 0;
  accessRequests.delete(id);
  return n;
}

/** Forgets the last check result, so the source shows its configured state again. */
export function resetSourceCheck(id: string): void {
  sourceChecks.delete(id);
  lastSynced.delete(id);
}