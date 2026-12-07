import type { Request, Response } from "express";
import { verifyToken } from "../auth/token.js";
import {
  checkSource,
  commitJob,
  createJobFromUpload,
  discardJob,
  getJob,
  listAudit,
  listDatasets,
  listJobs,
  listSources,
  refreshSource,
  requestSourceAccess,
  remapJob,
  setDatasetUsage,
} from "../ingestion/ingestion.service.js";
import {
  connectSource,
  disconnectSource,
  isSchedule,
  listCatalog,
  listConnections,
  requestConnector,
  setSchedule,
  syncSource,
  testConnection,
} from "../ingestion/connections.service.js";
import { badRequest } from "../utils/httpError.js";

const param = (req: Request, name: string): string => String(req.params[name] ?? "");

/** Display name of the signed-in user, for "uploaded by" and the audit trail. */
function actor(req: Request): string {
  const header = req.header("authorization") ?? "";
  const token = header.startsWith("Bearer ") ? header.slice(7) : "";
  const user = token ? verifyToken(token) : null;
  if (user) return user.name || user.username;
  // Demo-mode sign-ins use an unsigned token; fall back to the name the client sends.
  const claimed = req.header("x-user-name");
  if (claimed) {
    try {
      return decodeURIComponent(claimed).slice(0, 80);
    } catch {
      /* ignore */
    }
  }
  return "Unknown user";
}

export function getDatasets(_req: Request, res: Response): void {
  res.json({ datasets: listDatasets() });
}

export function getSources(_req: Request, res: Response): void {
  res.json({ sources: listSources() });
}

export async function postSourceCheck(req: Request, res: Response): Promise<void> {
  res.json({ source: await checkSource(param(req, "id")) });
}

export function getJobs(_req: Request, res: Response): void {
  res.json({ jobs: listJobs() });
}

export function getJobById(req: Request, res: Response): void {
  res.json({ job: getJob(param(req, "id")) });
}

/** Body is the raw file bytes; the file name travels in `x-file-name`. */
export async function postUpload(req: Request, res: Response): Promise<void> {
  const dataset = String(req.query.dataset ?? "");
  const rawName = req.header("x-file-name") ?? "";
  let fileName = "";
  try {
    fileName = decodeURIComponent(rawName);
  } catch {
    fileName = rawName;
  }
  if (!fileName) throw badRequest("Missing file name.");
  if (!Buffer.isBuffer(req.body)) throw badRequest("No file received.");
  res.status(201).json({ job: await createJobFromUpload(dataset, fileName, req.body, actor(req)) });
}

export function postRemap(req: Request, res: Response): void {
  const mapping = (req.body as { mapping?: unknown } | undefined)?.mapping;
  if (!mapping || typeof mapping !== "object" || Array.isArray(mapping)) {
    throw badRequest("Send a mapping of column → field.");
  }
  const clean: Record<string, string | null> = {};
  for (const [k, v] of Object.entries(mapping as Record<string, unknown>)) {
    clean[k] = typeof v === "string" && v ? v : null;
  }
  res.json({ job: remapJob(param(req, "id"), clean, actor(req)) });
}

export function postCommit(req: Request, res: Response): void {
  const attestNoPhi = (req.body as { attestNoPhi?: unknown } | undefined)?.attestNoPhi === true;
  res.json({ job: commitJob(param(req, "id"), { attestNoPhi, user: actor(req) }) });
}

export function postDiscard(req: Request, res: Response): void {
  res.json({ job: discardJob(param(req, "id"), actor(req)) });
}

export function postDatasetUsage(req: Request, res: Response): void {
  const inAnalysis = (req.body as { inAnalysis?: unknown } | undefined)?.inAnalysis;
  if (typeof inAnalysis !== "boolean") throw badRequest("inAnalysis must be true or false.");
  res.json({ published: setDatasetUsage(param(req, "id"), inAnalysis, actor(req)) });
}

export function getAudit(req: Request, res: Response): void {
  const limit = Number(req.query.limit ?? 50);
  res.json({ events: listAudit(Number.isFinite(limit) ? limit : 50) });
}

export async function postSourceRefresh(req: Request, res: Response): Promise<void> {
  res.json({ source: await refreshSource(param(req, "id"), actor(req)) });
}

export function postSourceAccessRequest(req: Request, res: Response): void {
  res.json({ source: requestSourceAccess(param(req, "id"), actor(req)) });
}

/* ----------------------------- manage connections ---------------------------- */

const body = (req: Request) => (req.body ?? {}) as Record<string, unknown>;

export function getConnections(_req: Request, res: Response): void {
  res.json({ connections: listConnections(), catalog: listCatalog() });
}

export async function postConnectionTest(req: Request, res: Response): Promise<void> {
  const key = body(req).apiKey;
  res.json({ connection: await testConnection(param(req, "id"), actor(req), typeof key === "string" ? key : undefined) });
}

export async function postConnectionConnect(req: Request, res: Response): Promise<void> {
  const { apiKey, schedule } = body(req);
  if (typeof apiKey !== "string" || !apiKey.trim()) throw badRequest("Enter an API key.");
  if (schedule !== undefined && !isSchedule(schedule)) throw badRequest("Schedule must be daily, weekly or manual.");
  res.json({ connection: await connectSource(param(req, "id"), apiKey, schedule, actor(req)) });
}

export function postConnectionDisconnect(req: Request, res: Response): void {
  res.json({ connection: disconnectSource(param(req, "id"), actor(req)) });
}

export async function postConnectionSync(req: Request, res: Response): Promise<void> {
  res.json({ connection: await syncSource(param(req, "id"), actor(req)) });
}

export function postConnectionSchedule(req: Request, res: Response): void {
  const { schedule } = body(req);
  if (!isSchedule(schedule)) throw badRequest("Schedule must be daily, weekly or manual.");
  res.json({ connection: setSchedule(param(req, "id"), schedule, actor(req)) });
}

export function postConnectorRequest(req: Request, res: Response): void {
  res.json({ item: requestConnector(param(req, "id"), actor(req)) });
}