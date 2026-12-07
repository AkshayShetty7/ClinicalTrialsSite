import { Router } from "express";
import {
  getCombinedCatchment,
  getLiveSiteMap,
} from "../controllers/liveMap.controller.js";
import { mapLimiter } from "../middleware/rateLimit.js";
import { asyncHandler } from "../middleware/asyncHandler.js";

export const liveMapRoutes = Router();

liveMapRoutes.get("/live-map", mapLimiter, asyncHandler(getLiveSiteMap));
liveMapRoutes.post(
  "/live-map/combined-catchment",
  mapLimiter,
  asyncHandler(getCombinedCatchment),
);