import { Router } from "express";
import {
  getCdpComments,
  getCdpReportById,
  getCdpReviews,
  patchCdpComment,
  postCdpComment,
  postCdpReview,
  removeCdpComment,
  getCdpReports,
  getCdpReportVersionById,
  getCdpReportVersions,
  postCdpReport,
  putCdpReport,
  removeCdpReport,
  postCopilot,
  postCountryStrategy,
  postEvidenceGaps,
  postExecutiveSummary,
  postExtractProtocol,
} from "../controllers/cdp.controller.js";
import { aiLimiter, copilotLimiter } from "../middleware/rateLimit.js";
import { asyncHandler } from "../middleware/asyncHandler.js";

export const cdpRoutes = Router();

cdpRoutes.post("/cdp/extract", aiLimiter, asyncHandler(postExtractProtocol));
cdpRoutes.post("/cdp/evidence-gaps", aiLimiter, asyncHandler(postEvidenceGaps));
cdpRoutes.post("/cdp/country-strategy", aiLimiter, asyncHandler(postCountryStrategy));
cdpRoutes.post("/cdp/copilot", copilotLimiter, asyncHandler(postCopilot));
cdpRoutes.post("/cdp/executive-summary", aiLimiter, asyncHandler(postExecutiveSummary));

cdpRoutes.post("/cdp/reports", asyncHandler(postCdpReport));
cdpRoutes.get("/cdp/reports", asyncHandler(getCdpReports));
cdpRoutes.get("/cdp/reports/:id", asyncHandler(getCdpReportById));
cdpRoutes.put("/cdp/reports/:id", asyncHandler(putCdpReport));
cdpRoutes.get("/cdp/reports/:id/versions", asyncHandler(getCdpReportVersions));
cdpRoutes.get("/cdp/reports/:id/versions/:version", asyncHandler(getCdpReportVersionById));
cdpRoutes.delete("/cdp/reports/:id", asyncHandler(removeCdpReport));
cdpRoutes.get("/cdp/reports/:id/comments", asyncHandler(getCdpComments));
cdpRoutes.post("/cdp/reports/:id/comments", asyncHandler(postCdpComment));
cdpRoutes.patch("/cdp/comments/:commentId", asyncHandler(patchCdpComment));
cdpRoutes.delete("/cdp/comments/:commentId", asyncHandler(removeCdpComment));
cdpRoutes.get("/cdp/reports/:id/reviews", asyncHandler(getCdpReviews));
cdpRoutes.post("/cdp/reports/:id/reviews", asyncHandler(postCdpReview));