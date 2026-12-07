import { Router } from "express";
import { postPredictRegion } from "../controllers/region.controller.js";
import { aiLimiter } from "../middleware/rateLimit.js";
import { asyncHandler } from "../middleware/asyncHandler.js";

export const regionRoutes = Router();

regionRoutes.post("/predict-region", aiLimiter, asyncHandler(postPredictRegion));