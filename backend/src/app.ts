import compression from "compression";
import cors from "cors";
import express from "express";
import { config } from "./config.js";
import { errorHandler } from "./middleware/errorHandler.js";
import { notFound } from "./middleware/notFound.js";
import { healthRoutes } from "./routes/health.routes.js";
import { liveTrialsRoutes } from "./routes/liveTrials.routes.js";
import { nctLookupRoutes } from "./routes/nctLookup.routes.js";
import { liveMapRoutes } from "./routes/liveMap.routes.js";
import { metaRoutes } from "./routes/meta.routes.js";
import { regionRoutes } from "./routes/region.routes.js";
import { runRoutes } from "./routes/run.routes.js";
import { runsRoutes } from "./routes/runs.routes.js";
import { siteCombinationRoutes } from "./routes/siteCombination.routes.js";
import { siteAnalysisRoutes } from "./routes/siteAnalysis.routes.js";
import { siteRecommendationRoutes } from "./routes/siteRecommendation.routes.js";
import { eligibilityFiltersRoutes } from "./routes/eligibilityFilters.routes.js";
import { indicationSearchRoutes } from "./routes/indicationSearch.routes.js";
import { rareDiseaseRoutes } from "./routes/rareDisease.routes.js";
import { cdpRoutes } from "./routes/cdp.routes.js";
import { authRoutes } from "./routes/auth.routes.js";
import { ingestionRoutes } from "./routes/ingestion.routes.js";
import { cohortRoutes } from "./routes/cohort.routes.js";
import { requestId } from "./middleware/requestId.js";

export function createApp() {
  const app = express();

  // First, so every later log line (and error) carries the request ID.
  app.use(requestId);

  // Behind a proxy/load balancer, trust X-Forwarded-For so req.ip (used by the
  // rate limiter's IP fallback) is the real client, not the proxy.
  if (config.trustProxy) {
    const n = Number(config.trustProxy);
    app.set("trust proxy", Number.isNaN(n) ? config.trustProxy : n);
  }

  app.use(
    cors(
      config.corsOrigins.length > 0
        ? { origin: config.corsOrigins }
        : undefined,
    ),
  );

  // O-53: gzip JSON and other text responses. Event streams are excluded so the
  // analysis progress events still reach the browser stage by stage.
  app.use(
    compression({
      filter: (req, res) => {
        const type = String(res.getHeader("Content-Type") ?? "");
        if (type.includes("text/event-stream")) return false;
        return compression.filter(req, res);
      },
    }) as unknown as express.RequestHandler,
  );

  app.use(express.json({ limit: "2mb" }));
  app.use("/api", healthRoutes);
  app.use("/api", metaRoutes);
  app.use("/api", regionRoutes);
  app.use("/api", runRoutes);
  app.use("/api", runsRoutes);
  app.use("/api", liveTrialsRoutes);
  app.use("/api", nctLookupRoutes);
  app.use("/api", liveMapRoutes);
  app.use("/api", siteCombinationRoutes);
  app.use("/api", siteAnalysisRoutes);
  app.use("/api", siteRecommendationRoutes);
  app.use("/api", eligibilityFiltersRoutes);
  app.use("/api", indicationSearchRoutes);
  app.use("/api", rareDiseaseRoutes);
  app.use("/api", cdpRoutes);
  app.use("/api", authRoutes);
  app.use("/api", ingestionRoutes);
  app.use("/api", cohortRoutes);

  app.use(notFound);
  app.use(errorHandler);

  return app;
}