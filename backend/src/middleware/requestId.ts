import crypto from "node:crypto";
import type { RequestHandler } from "express";
import { logger, runWithRequestId } from "../utils/logger.js";

const SAFE_ID = /^[A-Za-z0-9._-]{8,64}$/;

/**
 * Gives every request an ID (reusing a sane X-Request-Id from a proxy/client),
 * returns it in the X-Request-Id response header, tags all log lines written
 * while handling the request, and logs one line when the request finishes.
 */
export const requestId: RequestHandler = (req, res, next) => {
  const incoming = req.header("x-request-id");
  const id = incoming && SAFE_ID.test(incoming) ? incoming : crypto.randomUUID();
  res.setHeader("X-Request-Id", id);

  const start = process.hrtime.bigint();
  res.on("finish", () => {
    const durationMs = Number((process.hrtime.bigint() - start) / 1_000_000n);
    // Path only (no query string: it can hold search terms or other user input).
    const path = req.originalUrl.split("?")[0];
    const level =
      path === "/api/health"
        ? "debug"
        : res.statusCode >= 500
          ? "error"
          : res.statusCode >= 400
            ? "warn"
            : "info";
    runWithRequestId(id, () =>
      logger[level]({ method: req.method, path, status: res.statusCode, durationMs }, "request completed"),
    );
  });

  runWithRequestId(id, next);
};