import { Router } from "express";
import {
  login,
  me,
  ssoCallback,
  ssoLogin,
} from "../controllers/auth.controller.js";
import { asyncHandler } from "../middleware/asyncHandler.js";

export const authRoutes = Router();

authRoutes.post("/auth/login", login);
authRoutes.get("/auth/me", me);
authRoutes.get("/auth/sso/login", asyncHandler(ssoLogin));
authRoutes.get("/auth/sso/callback", asyncHandler(ssoCallback));
