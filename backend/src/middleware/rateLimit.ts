import type { Request } from "express";
import { ipKeyGenerator, rateLimit } from "express-rate-limit";
import { verifyToken } from "../auth/token.js";
import { config } from "../config.js";

/**
 * Per-user rate limiting for the expensive (AI / external-API) endpoints.
 *
 * The bucket key is the *verified* session user. The unsigned X-User-Name
 * header is never used (it is trivially spoofable); requests without a valid
 * token fall back to the client IP.
 *
 * Counters live in process memory. If the API runs on several instances,
 * plug a shared store (e.g. rate-limit-redis) into `store` below.
 */
function limiterKey(req: Request): string {
  const header = req.header("authorization") ?? "";
  const token = header.startsWith("Bearer ") ? header.slice(7) : "";
  const user = token ? verifyToken(token) : null;
  if (user) return `user:${user.username}`;
  return `ip:${ipKeyGenerator(req.ip ?? "")}`;
}

interface LimiterOptions {
  /** Shown in the error message, e.g. "analyses". */
  label: string;
  max: number;
}

function createLimiter({ label, max }: LimiterOptions) {
  const { windowMs, enabled } = config.rateLimit;
  const windowMinutes = Math.round(windowMs / 60_000);

  return rateLimit({
    windowMs,
    limit: max,
    standardHeaders: "draft-7", // RateLimit + RateLimit-Policy headers
    legacyHeaders: false,
    keyGenerator: limiterKey,
    skip: (req) => !enabled || req.method === "OPTIONS",
    handler: (req, res) => {
      const resetTime = (req as Request & { rateLimit?: { resetTime?: Date } })
        .rateLimit?.resetTime;
      const retryAfterSeconds = Math.max(
        1,
        Math.ceil(((resetTime?.getTime() ?? Date.now() + windowMs) - Date.now()) / 1000),
      );
      const minutes = Math.ceil(retryAfterSeconds / 60);
      res.setHeader("Retry-After", String(retryAfterSeconds));
      // Same { error } shape as errorHandler, so the existing UI error paths show it.
      res.status(429).json({
        error:
          `Rate limit reached: you can run up to ${max} ${label} every ${windowMinutes} minutes. ` +
          `Please try again in about ${minutes} minute${minutes === 1 ? "" : "s"}.`,
        retryAfterSeconds,
      });
    },
  });
}

const { analysisMax, aiMax, copilotMax, mapMax } = config.rateLimit;

/** Full analysis pipeline runs (/run, /site-analysis). */
export const analysisLimiter = createLimiter({
  label: "analyses",
  max: analysisMax,
});

/** One-shot LLM calls: region prediction, CDP generation, outreach drafts, recommendations. */
export const aiLimiter = createLimiter({ label: "AI requests", max: aiMax });

/** Chat-style CDP copilot — chattier by nature, so a higher ceiling. */
export const copilotLimiter = createLimiter({
  label: "copilot messages",
  max: copilotMax,
});

/** Live map / ClinicalTrials.gov / geocoding fan-out. */
export const mapLimiter = createLimiter({
  label: "map and trial lookups",
  max: mapMax,
});