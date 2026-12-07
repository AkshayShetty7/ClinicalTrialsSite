import type { ErrorRequestHandler } from "express";
import { HttpError } from "../utils/httpError.js";
import { debugStack, errInfo, getRequestId, logger } from "../utils/logger.js";

export const errorHandler: ErrorRequestHandler = (err, _req, res, _next) => {
  const status = err instanceof HttpError ? err.status : 500;
  const message =
    err instanceof Error ? err.message : "Unexpected server error";

  if (status >= 500) {
    logger.error({ status, ...errInfo(err), ...debugStack(err) }, "unhandled request error");
  }

  if (res.headersSent) {
    res.end();
    return;
  }
  res.status(status).json({ error: message, requestId: getRequestId() });
};