import { Router } from "express";
import {
  postCohortBase,
  postCohortRelax,
  postCohortRules,
} from "../controllers/cohort.controller.js";
import { aiLimiter } from "../middleware/rateLimit.js";
import { asyncHandler } from "../middleware/asyncHandler.js";

export const cohortRoutes = Router();

cohortRoutes.post("/cohort/rules", aiLimiter, asyncHandler(postCohortRules));
cohortRoutes.post("/cohort/base", asyncHandler(postCohortBase));
cohortRoutes.post("/cohort/relax", aiLimiter, asyncHandler(postCohortRelax));
