import express, { Router } from "express";
import {
  getAudit,
  getConnections,
  postConnectionConnect,
  postConnectionDisconnect,
  postConnectionSchedule,
  postConnectionSync,
  postConnectionTest,
  postConnectorRequest,
  getDatasets,
  getJobById,
  getJobs,
  getSources,
  postCommit,
  postDatasetUsage,
  postDiscard,
  postRemap,
  postSourceAccessRequest,
  postSourceCheck,
  postSourceRefresh,
  postUpload,
} from "../controllers/ingestion.controller.js";
import { asyncHandler } from "../middleware/asyncHandler.js";

export const ingestionRoutes = Router();

ingestionRoutes.get("/ingestion/datasets", getDatasets);
ingestionRoutes.post("/ingestion/datasets/:id/usage", postDatasetUsage);
ingestionRoutes.get("/ingestion/sources", getSources);
ingestionRoutes.post("/ingestion/sources/:id/check", asyncHandler(postSourceCheck));
ingestionRoutes.post("/ingestion/sources/:id/refresh", asyncHandler(postSourceRefresh));
ingestionRoutes.post("/ingestion/sources/:id/request-access", postSourceAccessRequest);
ingestionRoutes.get("/ingestion/jobs", getJobs);
ingestionRoutes.get("/ingestion/jobs/:id", getJobById);
ingestionRoutes.post(
  "/ingestion/upload",
  express.raw({ type: "*/*", limit: "15mb" }),
  asyncHandler(postUpload),
);
ingestionRoutes.post("/ingestion/jobs/:id/remap", postRemap);
ingestionRoutes.post("/ingestion/jobs/:id/commit", postCommit);
ingestionRoutes.post("/ingestion/jobs/:id/discard", postDiscard);
ingestionRoutes.get("/ingestion/audit", getAudit);

ingestionRoutes.get("/ingestion/connections", getConnections);
ingestionRoutes.post("/ingestion/connections/:id/test", asyncHandler(postConnectionTest));
ingestionRoutes.post("/ingestion/connections/:id/connect", asyncHandler(postConnectionConnect));
ingestionRoutes.post("/ingestion/connections/:id/disconnect", postConnectionDisconnect);
ingestionRoutes.post("/ingestion/connections/:id/sync", asyncHandler(postConnectionSync));
ingestionRoutes.post("/ingestion/connections/:id/schedule", postConnectionSchedule);
ingestionRoutes.post("/ingestion/connectors/:id/request", postConnectorRequest);