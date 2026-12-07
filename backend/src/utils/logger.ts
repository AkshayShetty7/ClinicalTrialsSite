import "dotenv/config";
import { AsyncLocalStorage } from "node:async_hooks";
import pino from "pino";

/**
 * Structured logging (O-58): one JSON line per event, with a level.
 *
 *   LOG_LEVEL=debug|info|warn|error|fatal|silent   (default: info)
 *
 * Every line written while a request is being handled automatically carries
 * that request's `reqId` (see middleware/requestId.ts), even from deep inside
 * the pipeline code that has no access to `req`.
 */

const LEVELS = ["fatal", "error", "warn", "info", "debug", "trace", "silent"];
const requested = process.env.LOG_LEVEL?.trim().toLowerCase();
const level = requested && LEVELS.includes(requested) ? requested : "info";

const requestContext = new AsyncLocalStorage<{ reqId: string }>();

/** Runs `fn` so that every log line inside it (sync or async) is tagged with `reqId`. */
export function runWithRequestId<T>(reqId: string, fn: () => T): T {
  return requestContext.run({ reqId }, fn);
}

export function getRequestId(): string | undefined {
  return requestContext.getStore()?.reqId;
}

export const logger = pino({
  level,
  base: { service: "clinical-trials-backend" },
  timestamp: pino.stdTimeFunctions.isoTime,
  // "level":"warn" instead of pino's default numeric "level":40.
  formatters: { level: (label) => ({ level: label }) },
  mixin: () => {
    const reqId = getRequestId();
    return reqId ? { reqId } : {};
  },
  // Belt and braces: never print credentials if an object ever sneaks into a log call.
  redact: {
    paths: [
      "authorization",
      "token",
      "password",
      "apiKey",
      "*.authorization",
      "*.token",
      "*.password",
      "*.apiKey",
      "req.headers.authorization",
    ],
    censor: "[redacted]",
  },
});

/** A logger tagged with the module that is writing, e.g. `createLogger("ctgov")`. */
export function createLogger(module: string) {
  return logger.child({ module });
}

const MAX_MESSAGE_CHARS = 300;

/**
 * Short, safe summary of an error for logging: name, message (truncated) and a
 * code — never the whole object. Whole errors (HTTP responses, `cause` chains,
 * request config) are large and can carry request details.
 */
export function errInfo(err: unknown): {
  errName?: string;
  errMessage: string;
  errCode?: string | number;
} {
  if (err === null || err === undefined) return { errMessage: "unknown error" };
  if (typeof err !== "object") {
    return { errMessage: String(err).slice(0, MAX_MESSAGE_CHARS) };
  }
  const e = err as {
    name?: unknown;
    message?: unknown;
    code?: unknown;
    status?: unknown;
    statusCode?: unknown;
    cause?: { code?: unknown };
  };
  const rawCode = e.code ?? e.cause?.code ?? e.status ?? e.statusCode;
  const out: ReturnType<typeof errInfo> = {
    errMessage: (typeof e.message === "string" ? e.message : String(err)).slice(
      0,
      MAX_MESSAGE_CHARS,
    ),
  };
  if (typeof e.name === "string") out.errName = e.name;
  if (typeof rawCode === "string" || typeof rawCode === "number") {
    out.errCode = rawCode;
  }
  return out;
}

/** The stack trace, only when debugging — otherwise logs stay one short line. */
export function debugStack(err: unknown): { stack?: string } {
  return logger.isLevelEnabled("debug") && err instanceof Error && err.stack
    ? { stack: err.stack }
    : {};
}