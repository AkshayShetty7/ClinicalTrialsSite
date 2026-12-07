import { apiFetch, postJson } from "./api";
import { loadSession } from "./authStorage";
import type {
  CdpData,
  CdpReportSnapshot,
  CopilotMessage,
  CopilotResponse,
  CountryStrategyResponse,
  EvidenceGapAssessment,
  ExecutiveSummaryResponse,
  ProtocolExtraction,
} from "../types/cdp";

export function extractProtocol(text: string, fileName?: string, signal?: AbortSignal): Promise<ProtocolExtraction> {
  return postJson<ProtocolExtraction>(
    "/api/cdp/extract",
    { text, fileName },
    "Could not extract the protocol. Please try again.",
    signal,
  );
}

export function fetchEvidenceGaps(cdp: CdpData, signal?: AbortSignal): Promise<EvidenceGapAssessment> {
  return postJson<EvidenceGapAssessment>(
    "/api/cdp/evidence-gaps",
    { cdp },
    "Could not generate the evidence gap assessment.",
    signal,
  );
}

export function fetchCountryStrategy(
  cdp: CdpData,
  evidenceGaps: EvidenceGapAssessment | null,
  signal?: AbortSignal,
): Promise<CountryStrategyResponse> {
  return postJson<CountryStrategyResponse>(
    "/api/cdp/country-strategy",
    { cdp, evidenceGaps },
    "Could not generate the country strategy.",
    signal,
  );
}

export function askCopilot(
  question: string,
  history: CopilotMessage[],
  context: Record<string, unknown>,
): Promise<CopilotResponse> {
  return postJson<CopilotResponse>(
    "/api/cdp/copilot",
    { question, history: history.map(({ role, content }) => ({ role, content })), context },
    "The AI Copilot is unavailable right now.",
  );
}

export function fetchExecutiveSummary(
  context: Record<string, unknown>,
  signal?: AbortSignal,
): Promise<ExecutiveSummaryResponse> {
  return postJson<ExecutiveSummaryResponse>(
    "/api/cdp/executive-summary",
    { context },
    "Could not generate the executive summary.",
    signal,
  );
}

/* ---------------- Client-side document text extraction ---------------- */

// pdf.js and mammoth are normal npm dependencies (versions pinned in
// package.json, integrity-checked by package-lock.json), code-split so they only
// download when a document is uploaded. Served from our own origin: no
// third-party CDN, works offline and under a strict CSP.
const MAX_FILE_BYTES = 15 * 1024 * 1024;
const MAX_PDF_PAGES = 80;

type PdfJsModule = typeof import("pdfjs-dist");
type MammothModule = typeof import("mammoth");

let pdfjsLoader: Promise<PdfJsModule> | null = null;
let mammothLoader: Promise<MammothModule> | null = null;

function loadPdfJs(): Promise<PdfJsModule> {
  if (!pdfjsLoader) {
    pdfjsLoader = Promise.all([
      import("pdfjs-dist"),
      // `?url` makes Vite emit the worker as a hashed static asset on our origin.
      import("pdfjs-dist/build/pdf.worker.min.mjs?url"),
    ])
      .then(([pdfjs, worker]) => {
        pdfjs.GlobalWorkerOptions.workerSrc = worker.default;
        return pdfjs;
      })
      .catch((err) => {
        pdfjsLoader = null; // allow retry after a dropped connection
        throw err;
      });
  }
  return pdfjsLoader;
}

function loadMammoth(): Promise<MammothModule> {
  if (!mammothLoader) {
    mammothLoader = import("mammoth")
      .then((mod) => ((mod as { default?: MammothModule }).default ?? mod) as MammothModule)
      .catch(() => {
        mammothLoader = null; // allow retry after a dropped connection
        throw new Error("Could not load the Word document reader. Check your network connection.");
      });
  }
  return mammothLoader;
}

/** Warm the PDF / Word readers (e.g. when the upload panel mounts). Safe to call repeatedly. */
export function preloadDocumentReaders(): void {
  loadPdfJs().catch(() => {});
  loadMammoth().catch(() => {});
}

async function extractPdfText(file: File, onProgress?: (pct: number) => void): Promise<string> {
  const pdfjs = await loadPdfJs();
  const doc = await pdfjs.getDocument({ data: await file.arrayBuffer() }).promise;
  const pages = Math.min(doc.numPages, MAX_PDF_PAGES);
  const out: string[] = [];
  for (let i = 1; i <= pages; i++) {
    const page = await doc.getPage(i);
    const content = await page.getTextContent();
    out.push(
      content.items
        .map((it) => {
          const t = it as { str?: string; hasEOL?: boolean };
          return (t.str ?? "") + (t.hasEOL ? "\n" : " ");
        })
        .join(""),
    );
    onProgress?.(Math.round((i / pages) * 100));
  }
  return out.join("\n\n");
}

async function extractDocxText(file: File, onProgress?: (pct: number) => void): Promise<string> {
  onProgress?.(20);
  const mammoth = await loadMammoth();
  onProgress?.(60);
  const { value } = await mammoth.extractRawText({ arrayBuffer: await file.arrayBuffer() });
  onProgress?.(100);
  return value;
}

/** Reads PDF / Word (.docx) / TXT / MD files in the browser. Returns plain text. */
export async function readDocumentText(file: File, onProgress?: (pct: number) => void): Promise<string> {
  if (file.size > MAX_FILE_BYTES) throw new Error("This file is larger than 15 MB. Upload the synopsis instead.");
  const name = file.name.toLowerCase();
  if (name.endsWith(".pdf") || file.type === "application/pdf") {
    try {
      return await extractPdfText(file, onProgress);
    } catch (err) {
      throw new Error(
        `Could not read this PDF (${(err as Error).message}). If it is a scanned image or the PDF reader could not load, paste the text instead.`,
      );
    }
  }
  if (name.endsWith(".docx") || file.type === "application/vnd.openxmlformats-officedocument.wordprocessingml.document") {
    try {
      return await extractDocxText(file, onProgress);
    } catch (err) {
      throw new Error(`Could not read this Word document (${(err as Error).message}). Paste the text instead.`);
    }
  }
  if (name.endsWith(".doc")) {
    throw new Error("Older .doc files can't be read in the browser. Save it as .docx or PDF, or paste the text.");
  }
  if (/\.(txt|md|text|csv)$/.test(name) || file.type.startsWith("text/")) {
    onProgress?.(100);
    return file.text();
  }
  throw new Error("Unsupported file type. Upload a PDF, Word (.docx) or text file, or paste the text.");
}

/* ---------------- Saved CDP plans: drafts + versions (UI-052) ---------------- */

export interface SavedCdpReportSummary {
  id: string;
  created_at: string;
  updated_at: string;
  label: string;
  study_name: string | null;
  indication: string | null;
  phase: string | null;
  country_count: number | null;
  enrollment_target: number | null;
  /** Autosaved but never explicitly saved. */
  is_draft: boolean;
  /** Latest saved version (0 = none yet). */
  current_version: number;
  /** Autosaved changes since the latest version. */
  has_unsaved_changes: boolean;
  created_by: string | null;
  updated_by: string | null;
  /** Review status of the latest version (UI-057). */
  review?: { decision: ReviewDecision; reviewers: string[] } | null;
}

export interface CdpReportVersionSummary {
  version: number;
  created_at: string;
  created_by: string | null;
  note: string | null;
  label: string | null;
}

/** Error with the HTTP status, so callers can tell "saving not configured" (503) apart. */
export class CdpSaveError extends Error {
  readonly status: number;
  constructor(message: string, status: number) {
    super(message);
    this.status = status;
  }
}

function userHeader(): Record<string, string> {
  const u = loadSession()?.user;
  const name = u?.name || u?.username;
  return name ? { "X-User-Name": encodeURIComponent(name) } : {};
}

async function cdpRequest<T>(path: string, init: RequestInit, fallback: string): Promise<T> {
  const res = await apiFetch(path, {
    ...init,
    headers: { "Content-Type": "application/json", ...userHeader(), ...(init.headers as Record<string, string> | undefined) },
  });
  if (res.status === 204) return undefined as T;
  const body = (await res.json().catch(() => null)) as { error?: string } | null;
  if (!res.ok) throw new CdpSaveError(body?.error ?? fallback, res.status);
  return body as T;
}

const reportPath = (id: string) => `/api/cdp/reports/${encodeURIComponent(id)}`;

export interface SaveCdpInput {
  label?: string;
  note?: string;
  snapshot: CdpReportSnapshot;
  /** true = autosave the working copy only (no new version). */
  draft?: boolean;
}

/** Creates a saved plan (draft, or version 1). */
export function createCdpReport(input: SaveCdpInput): Promise<SavedCdpReportSummary> {
  return cdpRequest("/api/cdp/reports", { method: "POST", body: JSON.stringify(input) }, "Save failed");
}

/** Updates a saved plan: draft=true autosaves; otherwise adds a new version. */
export function updateCdpReport(id: string, input: SaveCdpInput): Promise<SavedCdpReportSummary> {
  return cdpRequest(reportPath(id), { method: "PUT", body: JSON.stringify(input) }, "Save failed");
}

export function listCdpReports(drafts: "exclude" | "include" | "only" = "include"): Promise<SavedCdpReportSummary[]> {
  return cdpRequest(`/api/cdp/reports?drafts=${drafts}`, { method: "GET" }, "Could not load saved plans");
}

export function getCdpReport(id: string): Promise<SavedCdpReportSummary & { snapshot: CdpReportSnapshot }> {
  return cdpRequest(reportPath(id), { method: "GET" }, "Could not open this plan");
}

export function listCdpReportVersions(id: string): Promise<CdpReportVersionSummary[]> {
  return cdpRequest(`${reportPath(id)}/versions`, { method: "GET" }, "Could not load versions");
}

export function getCdpReportVersion(id: string, version: number): Promise<CdpReportVersionSummary & { snapshot: CdpReportSnapshot }> {
  return cdpRequest(`${reportPath(id)}/versions/${version}`, { method: "GET" }, "Could not open this version");
}

export function deleteCdpReport(id: string): Promise<void> {
  return cdpRequest(reportPath(id), { method: "DELETE" }, "Could not delete this plan");
}

/* ---------------- Review comments + approvals (UI-057) ---------------- */

export type ReviewDecision = "approved" | "changes_requested";

export interface CdpComment {
  id: string;
  report_id: string;
  version: number;
  section: string;
  parent_id: string | null;
  author: string;
  body: string;
  created_at: string;
  updated_at: string | null;
  resolved_at: string | null;
  resolved_by: string | null;
}

export interface CdpReview {
  version: number;
  reviewer: string;
  decision: ReviewDecision;
  note: string | null;
  created_at: string;
}

export function listCdpComments(reportId: string, version: number): Promise<CdpComment[]> {
  return cdpRequest(`${reportPath(reportId)}/comments?version=${version}`, { method: "GET" }, "Could not load comments");
}

export function addCdpComment(
  reportId: string,
  input: { version?: number; section?: string; body: string; parentId?: string },
): Promise<CdpComment> {
  return cdpRequest(`${reportPath(reportId)}/comments`, { method: "POST", body: JSON.stringify(input) }, "Could not add the comment");
}

const commentPath = (id: string) => `/api/cdp/comments/${encodeURIComponent(id)}`;

export function editCdpComment(id: string, body: string): Promise<CdpComment> {
  return cdpRequest(commentPath(id), { method: "PATCH", body: JSON.stringify({ body }) }, "Could not edit the comment");
}

export function resolveCdpComment(id: string, resolved: boolean): Promise<CdpComment> {
  return cdpRequest(commentPath(id), { method: "PATCH", body: JSON.stringify({ resolved }) }, "Could not update the comment");
}

export function deleteCdpComment(id: string): Promise<void> {
  return cdpRequest(commentPath(id), { method: "DELETE" }, "Could not delete the comment");
}

export function listCdpReviews(reportId: string, version: number): Promise<CdpReview[]> {
  return cdpRequest(`${reportPath(reportId)}/reviews?version=${version}`, { method: "GET" }, "Could not load reviews");
}

export function submitCdpReview(
  reportId: string,
  input: { version: number; decision: ReviewDecision; note?: string },
): Promise<CdpReview> {
  return cdpRequest(`${reportPath(reportId)}/reviews`, { method: "POST", body: JSON.stringify(input) }, "Could not submit the review");
}