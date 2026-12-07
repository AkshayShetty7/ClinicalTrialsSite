import type { Request, Response } from "express";
import { HttpError, badRequest, notFoundError } from "../utils/httpError.js";
import { dbStatus } from "../db.js";
import {
  CdpDocumentMissingError,
  createCdpReport,
  deleteCdpReport,
  getCdpReport,
  getCdpReportVersion,
  listCdpReports,
  listCdpReportVersions,
  updateCdpReport,
  type SaveCdpReportInput,
} from "../repository/cdpReports.repository.js";
import { actor } from "../auth/actor.js";
import {
  addComment,
  CommentError,
  deleteComment,
  editComment,
  listComments,
  listReviews,
  reviewSummaries,
  setResolved,
  submitReview,
} from "../repository/cdpComments.repository.js";
import { COUNTRY_REFERENCE } from "../cdp/countryReference.js";
import { computeCountryStrategy, heuristicEvidenceGaps, heuristicExtract } from "../cdp/engine.js";
import {
  copilotWithLLM,
  countryNarrativeWithLLM,
  executiveSummaryWithLLM,
  extractProtocolWithLLM,
  llmConfigured,
  refineEvidenceGapsWithLLM,
} from "../cdp/llm.js";
import { copilotFallback, executiveSummaryFallback } from "../cdp/copilotFallback.js";
import type {
  CdpData,
  CopilotRequest,
  CopilotResponse,
  CountryStrategyRequest,
  CountryStrategyResponse,
  EvidenceGapAssessment,
  ExecutiveSummaryRequest,
  ExecutiveSummaryResponse,
  ProtocolExtraction,
  ProtocolExtractionRequest,
} from "../cdp/types.js";
import { createLogger, errInfo } from "../utils/logger.js";

const log = createLogger("cdp");

const MAX_TEXT = 400_000;

function requireCdp(body: unknown): CdpData {
  const cdp = (body as { cdp?: CdpData })?.cdp;
  if (!cdp || typeof cdp !== "object" || !cdp.profile || !cdp.enrollment || !cdp.protocol) {
    throw badRequest("A CDP payload (profile, enrollment, protocol) is required.");
  }
  if (!Array.isArray(cdp.objectives)) cdp.objectives = [];
  return cdp;
}

/** POST /api/cdp/extract — AI (or rule-based) protocol extraction. */
export async function postExtractProtocol(req: Request, res: Response): Promise<void> {
  const { text } = (req.body || {}) as ProtocolExtractionRequest;
  if (typeof text !== "string" || text.trim().length < 40) {
    throw badRequest("Provide at least a few sentences of protocol or synopsis text.");
  }
  if (text.length > MAX_TEXT) throw badRequest("The protocol text is too large. Paste the synopsis instead.");

  let result: ProtocolExtraction;
  if (llmConfigured()) {
    try {
      result = await extractProtocolWithLLM(text, Object.keys(COUNTRY_REFERENCE));
    } catch (err) {
      result = heuristicExtract(text);
      result.warnings.unshift(`AI extraction failed (${(err as Error).message}), so rule-based parsing was used instead.`);
    }
  } else {
    result = heuristicExtract(text);
  }
  res.json(result);
}

/** POST /api/cdp/evidence-gaps */
export async function postEvidenceGaps(req: Request, res: Response): Promise<void> {
  const cdp = requireCdp(req.body);
  const baseline = heuristicEvidenceGaps(cdp);
  let result: EvidenceGapAssessment = baseline;
  if (llmConfigured()) {
    try {
      result = await refineEvidenceGapsWithLLM(cdp, baseline);
    } catch (err) {
      log.warn(errInfo(err), "evidence-gap LLM refinement failed; using baseline");
    }
  }
  res.json(result);
}

/** POST /api/cdp/country-strategy */
export async function postCountryStrategy(req: Request, res: Response): Promise<void> {
  const cdp = requireCdp(req.body);
  const { evidenceGaps } = (req.body || {}) as CountryStrategyRequest;
  const { countries, weights, warnings } = await computeCountryStrategy(cdp, evidenceGaps);
  const recommended = countries.filter((c) => c.recommended);

  let narrative =
    `The recommended mix is ${recommended.map((c) => c.country).join(", ")}, chosen to balance ` +
    `${cdp.objectives.length ? cdp.objectives.join(", ").replace(/-/g, " ") : "population match, feasibility, cost and evidence-gap coverage"}.`;
  let llm = "heuristic";
  if (llmConfigured() && recommended.length) {
    try {
      const out = await countryNarrativeWithLLM(cdp, recommended);
      if (out.narrative) narrative = out.narrative;
      for (const c of recommended) if (out.rationales[c.country]) c.rationale = out.rationales[c.country];
      llm = "llm";
    } catch (err) {
      warnings.push(`AI narrative unavailable (${(err as Error).message}), so a rule-based rationale is shown.`);
    }
  }

  const response: CountryStrategyResponse = {
    countries,
    weights,
    narrative,
    llm,
    warnings,
    generatedAt: new Date().toISOString(),
  };
  res.json(response);
}

/** POST /api/cdp/copilot */
export async function postCopilot(req: Request, res: Response): Promise<void> {
  const { question, history, context } = (req.body || {}) as CopilotRequest;
  if (typeof question !== "string" || !question.trim()) throw badRequest("A question is required.");
  const ctx = context && typeof context === "object" ? context : {};
  const fallback = copilotFallback(question, ctx);

  let response: CopilotResponse = { answer: fallback.answer, llm: "heuristic", followUps: fallback.followUps };
  if (llmConfigured()) {
    try {
      const answer = await copilotWithLLM(question, Array.isArray(history) ? history : [], ctx);
      if (answer.trim()) response = { answer, llm: "llm", followUps: fallback.followUps };
    } catch (err) {
      log.warn(errInfo(err), "copilot LLM failed; using rule-based answer");
    }
  }
  res.json(response);
}

/** POST /api/cdp/executive-summary */
export async function postExecutiveSummary(req: Request, res: Response): Promise<void> {
  const { context } = (req.body || {}) as ExecutiveSummaryRequest;
  const ctx = context && typeof context === "object" ? context : {};
  let response: ExecutiveSummaryResponse = { ...executiveSummaryFallback(ctx), llm: "heuristic" };
  if (llmConfigured()) {
    try {
      response = { ...(await executiveSummaryWithLLM(ctx)), llm: "llm" };
    } catch (err) {
      log.warn(errInfo(err), "executive summary LLM failed; using template");
    }
  }
  res.json(response);
}

/* ---------- Saved CDP plans: drafts + versions (same DB + error pattern as /api/runs) ---------- */

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function reportId(req: Request): string {
  const id = String(req.params.id);
  if (!UUID_RE.test(id)) throw badRequest("Invalid report id.");
  return id;
}

/** 503 when saving isn't configured, otherwise the given status. */
function dbError(err: unknown, status: number): HttpError {
  return new HttpError(dbStatus().configured ? status : 503, (err as Error).message);
}

export async function postCdpReport(req: Request, res: Response): Promise<void> {
  try {
    res.status(201).json(await createCdpReport((req.body || {}) as SaveCdpReportInput, actor(req)));
  } catch (err) {
    // 409: the client sent only a document hash we don't have; it re-sends the text (O-20).
    if (err instanceof CdpDocumentMissingError) throw new HttpError(409, err.message);
    throw dbError(err, 400);
  }
}

export async function putCdpReport(req: Request, res: Response): Promise<void> {
  const id = reportId(req);
  try {
    res.json(await updateCdpReport(id, (req.body || {}) as SaveCdpReportInput, actor(req)));
  } catch (err) {
    if (err instanceof CdpDocumentMissingError) throw new HttpError(409, err.message);
    const msg = (err as Error).message;
    throw /^No saved plan/.test(msg) ? notFoundError(msg) : dbError(err, 400);
  }
}

export async function getCdpReports(req: Request, res: Response): Promise<void> {
  const d = String(req.query.drafts ?? "exclude");
  const drafts = d === "include" || d === "only" ? d : "exclude";
  const limit = Number(req.query.limit ?? 50);
  try {
    const reports = await listCdpReports({ drafts, limit: Number.isFinite(limit) ? limit : 50 });
    // Review status of each plan's latest version (UI-057); not fatal if unavailable.
    const reviews = await reviewSummaries(reports.filter((r) => !r.is_draft).map((r) => r.id)).catch(() => ({}));
    res.json(reports.map((r) => ({ ...r, review: (reviews as Record<string, unknown>)[r.id] ?? null })));
  } catch (err) {
    throw dbError(err, 500);
  }
}

export async function getCdpReportById(req: Request, res: Response): Promise<void> {
  const id = reportId(req);
  try {
    res.json(await getCdpReport(id));
  } catch (err) {
    throw dbStatus().configured ? notFoundError((err as Error).message) : dbError(err, 503);
  }
}

export async function getCdpReportVersions(req: Request, res: Response): Promise<void> {
  const id = reportId(req);
  try {
    res.json(await listCdpReportVersions(id));
  } catch (err) {
    throw dbError(err, 500);
  }
}

export async function getCdpReportVersionById(req: Request, res: Response): Promise<void> {
  const id = reportId(req);
  const version = Number(req.params.version);
  if (!Number.isInteger(version) || version < 1) throw badRequest("Invalid version.");
  try {
    res.json(await getCdpReportVersion(id, version));
  } catch (err) {
    throw dbStatus().configured ? notFoundError((err as Error).message) : dbError(err, 503);
  }
}

export async function removeCdpReport(req: Request, res: Response): Promise<void> {
  const id = reportId(req);
  try {
    await deleteCdpReport(id);
    res.status(204).end();
  } catch (err) {
    throw dbError(err, 400);
  }
}

/* ---------- Review comments + approvals (UI-057) ---------- */

function commentId(req: Request): string {
  const id = String(req.params.commentId);
  if (!UUID_RE.test(id)) throw badRequest("Invalid comment id.");
  return id;
}

function commentError(err: unknown): HttpError {
  if (err instanceof CommentError) return new HttpError(err.status, err.message);
  return dbError(err, 500);
}

function versionParam(req: Request): number {
  const v = Number(req.query.version);
  if (!Number.isInteger(v) || v < 1) throw badRequest("Pass ?version=<number>.");
  return v;
}

export async function getCdpComments(req: Request, res: Response): Promise<void> {
  const id = reportId(req);
  const version = versionParam(req);
  try {
    res.json(await listComments(id, version));
  } catch (err) {
    throw commentError(err);
  }
}

export async function postCdpComment(req: Request, res: Response): Promise<void> {
  const id = reportId(req);
  try {
    res.status(201).json(await addComment(id, req.body || {}, actor(req)));
  } catch (err) {
    throw commentError(err);
  }
}

export async function patchCdpComment(req: Request, res: Response): Promise<void> {
  const cid = commentId(req);
  const body = (req.body || {}) as { body?: unknown; resolved?: unknown };
  try {
    if (typeof body.resolved === "boolean") res.json(await setResolved(cid, body.resolved, actor(req)));
    else res.json(await editComment(cid, body.body, actor(req)));
  } catch (err) {
    throw commentError(err);
  }
}

export async function removeCdpComment(req: Request, res: Response): Promise<void> {
  const cid = commentId(req);
  try {
    await deleteComment(cid, actor(req));
    res.status(204).end();
  } catch (err) {
    throw commentError(err);
  }
}

export async function getCdpReviews(req: Request, res: Response): Promise<void> {
  const id = reportId(req);
  const version = versionParam(req);
  try {
    res.json(await listReviews(id, version));
  } catch (err) {
    throw commentError(err);
  }
}

export async function postCdpReview(req: Request, res: Response): Promise<void> {
  const id = reportId(req);
  try {
    res.status(201).json(await submitReview(id, req.body || {}, actor(req)));
  } catch (err) {
    throw commentError(err);
  }
}