import { apiFetch, apiJson } from "./api";
import { loadSession } from "./authStorage";
import { cacheCheck, clearSourceStatusCache } from "./sourceStatusCache";
import type {
  AuditEvent,
  CatalogItem,
  Connection,
  Schedule,
  DataSourceStatus,
  DatasetId,
  IngestionDataset,
  IngestionJob,
  PublishedDataset,
} from "../types/ingestion";

export const MAX_UPLOAD_BYTES = 15 * 1024 * 1024;

/** Display name for "uploaded by" and the audit trail (used when the session token isn't server-signed). */
function userHeaders(): Record<string, string> {
  const u = loadSession()?.user;
  const name = u?.name || u?.username;
  return name ? { "X-User-Name": encodeURIComponent(name) } : {};
}

function postBody(body: unknown, fallbackError: string) {
  return {
    method: "POST",
    headers: { "Content-Type": "application/json", ...userHeaders() },
    body: JSON.stringify(body ?? {}),
    fallbackError,
  };
}

export async function fetchDatasets(): Promise<IngestionDataset[]> {
  const r = await apiJson<{ datasets: IngestionDataset[] }>("/api/ingestion/datasets");
  return r.datasets;
}

export async function fetchSources(): Promise<DataSourceStatus[]> {
  const r = await apiJson<{ sources: DataSourceStatus[] }>("/api/ingestion/sources");
  return r.sources;
}

export async function checkSource(id: string): Promise<DataSourceStatus> {
  const r = await apiJson<{ source: DataSourceStatus }>(
    `/api/ingestion/sources/${encodeURIComponent(id)}/check`,
    { method: "POST", fallbackError: "Connection check failed." },
  );
  return r.source;
}

/** Clears cached responses for a live source and fetches fresh data. */
export async function refreshSource(id: string): Promise<DataSourceStatus> {
  const r = await apiJson<{ source: DataSourceStatus }>(
    `/api/ingestion/sources/${encodeURIComponent(id)}/refresh`,
    postBody({}, "Could not refresh this source."),
  );
  cacheCheck(r.source);
  return r.source;
}

/** Asks a workspace admin to connect a source that isn't set up. */
export async function requestSourceAccess(id: string): Promise<DataSourceStatus> {
  const r = await apiJson<{ source: DataSourceStatus }>(
    `/api/ingestion/sources/${encodeURIComponent(id)}/request-access`,
    postBody({}, "Could not send the access request."),
  );
  cacheCheck(r.source);
  return r.source;
}

export async function fetchJobs(): Promise<IngestionJob[]> {
  const r = await apiJson<{ jobs: IngestionJob[] }>("/api/ingestion/jobs");
  return r.jobs;
}

export async function fetchAudit(limit = 30): Promise<AuditEvent[]> {
  const r = await apiJson<{ events: AuditEvent[] }>(`/api/ingestion/audit?limit=${limit}`);
  return r.events;
}

/** Uploads the raw file; the server parses it, matches columns and validates it. */
export async function uploadDataset(dataset: DatasetId, file: File): Promise<IngestionJob> {
  const res = await apiFetch(`/api/ingestion/upload?dataset=${dataset}`, {
    method: "POST",
    headers: {
      "Content-Type": "application/octet-stream",
      "X-File-Name": encodeURIComponent(file.name),
      ...userHeaders(),
    },
    body: file,
  });
  const body = (await res.json().catch(() => null)) as
    | { job?: IngestionJob; error?: string }
    | null;
  if (!res.ok || !body?.job) {
    throw new Error(body?.error ?? `Upload failed (${res.status}).`);
  }
  return body.job;
}

/** Re-validates an upload with confirmed column choices (header → field key, or null to ignore). */
export async function remapJob(id: string, mapping: Record<string, string | null>): Promise<IngestionJob> {
  const r = await apiJson<{ job: IngestionJob }>(
    `/api/ingestion/jobs/${id}/remap`,
    postBody({ mapping }, "Could not apply the column mapping."),
  );
  return r.job;
}

export async function commitJob(id: string, attestNoPhi: boolean): Promise<IngestionJob> {
  const r = await apiJson<{ job: IngestionJob }>(
    `/api/ingestion/jobs/${id}/commit`,
    postBody({ attestNoPhi }, "Could not publish this dataset."),
  );
  return r.job;
}

export async function discardJob(id: string): Promise<IngestionJob> {
  const r = await apiJson<{ job: IngestionJob }>(
    `/api/ingestion/jobs/${id}/discard`,
    postBody({}, "Could not discard this upload."),
  );
  return r.job;
}

export async function setDatasetUsage(id: DatasetId, inAnalysis: boolean): Promise<PublishedDataset> {
  const r = await apiJson<{ published: PublishedDataset }>(
    `/api/ingestion/datasets/${id}/usage`,
    postBody({ inAnalysis }, "Could not update this dataset."),
  );
  return r.published;
}

/** Builds a CSV template (header row + one example row) for a dataset type and downloads it. */
export function downloadTemplate(dataset: IngestionDataset): void {
  const esc = (v: string) => (/[",\n]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v);
  const example = (t: string) => (t === "number" ? "0" : t === "date" ? "2026-01-31" : "");
  const csv =
    [
      dataset.fields.map((f) => esc(f.label)).join(","),
      dataset.fields.map((f) => example(f.type)).join(","),
    ].join("\r\n") + "\r\n";
  const url = URL.createObjectURL(new Blob([csv], { type: "text/csv;charset=utf-8" }));
  const a = document.createElement("a");
  a.href = url;
  a.download = `${dataset.id}_template.csv`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/* ----------------------------- manage connections ---------------------------- */

export async function fetchConnections(): Promise<{ connections: Connection[]; catalog: CatalogItem[] }> {
  return apiJson<{ connections: Connection[]; catalog: CatalogItem[] }>("/api/ingestion/connections");
}

const connPath = (id: string, action: string) => `/api/ingestion/connections/${encodeURIComponent(id)}/${action}`;

/** Tests a source. Pass `apiKey` to test a key before saving it. */
export async function testConnection(id: string, apiKey?: string): Promise<Connection> {
  const r = await apiJson<{ connection: Connection }>(
    connPath(id, "test"),
    postBody(apiKey !== undefined ? { apiKey } : {}, "Connection test failed."),
  );
  clearSourceStatusCache();
  return r.connection;
}

export async function connectSource(id: string, apiKey: string, schedule: Schedule): Promise<Connection> {
  const r = await apiJson<{ connection: Connection }>(
    connPath(id, "connect"),
    postBody({ apiKey, schedule }, "Could not connect this source."),
  );
  clearSourceStatusCache();
  return r.connection;
}

export async function disconnectSource(id: string): Promise<Connection> {
  const r = await apiJson<{ connection: Connection }>(connPath(id, "disconnect"), postBody({}, "Could not disconnect."));
  clearSourceStatusCache();
  return r.connection;
}

export async function syncConnection(id: string): Promise<Connection> {
  const r = await apiJson<{ connection: Connection }>(connPath(id, "sync"), postBody({}, "Sync failed."));
  clearSourceStatusCache();
  return r.connection;
}

export async function setConnectionSchedule(id: string, schedule: Schedule): Promise<Connection> {
  const r = await apiJson<{ connection: Connection }>(
    connPath(id, "schedule"),
    postBody({ schedule }, "Could not change the schedule."),
  );
  return r.connection;
}

export async function requestConnector(id: string): Promise<CatalogItem> {
  const r = await apiJson<{ item: CatalogItem }>(
    `/api/ingestion/connectors/${encodeURIComponent(id)}/request`,
    postBody({}, "Could not send the request."),
  );
  return r.item;
}

/** A random placeholder key for demos. The `demo_` prefix tells the server never to send it to the provider. */
export function generateDemoKey(): string {
  const bytes = new Uint8Array(12);
  crypto.getRandomValues(bytes);
  return `demo_${Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("")}`;
}