import { readFileSync } from "node:fs";
import pg from "pg";
import { config } from "./config.js";
import { createLogger, errInfo } from "./utils/logger.js";

const log = createLogger("db");

pg.types.setTypeParser(1700, (value: string | null) =>
  value === null ? null : parseFloat(value),
);

const connectionString = config.databaseUrl;

/**
 * pg lets options embedded in the URL (?sslmode=require, ?sslrootcert=...)
 * override the `ssl` option below, which could silently weaken or bypass the
 * certificate check. TLS is controlled only through DB_SSL_* env vars, so those
 * URL parameters are removed.
 */
function stripSslParams(url: string): string {
  try {
    const u = new URL(url);
    for (const key of [...u.searchParams.keys()]) {
      if (key.toLowerCase().startsWith("ssl") || key === "uselibpqcompat") {
        u.searchParams.delete(key);
      }
    }
    return u.toString();
  } catch {
    return url;
  }
}

function buildSsl(): pg.PoolConfig["ssl"] {
  const { sslCaPath, sslInsecure } = config.db;
  const isProd = config.nodeEnv === "production";

  if (sslInsecure) {
    if (isProd) {
      throw new Error(
        "DB_SSL_INSECURE is not allowed when NODE_ENV=production. Disable it to verify certificates.",
      );
    }
    log.warn(
      "DB_SSL_INSECURE=true: database TLS certificate is NOT verified (local dev only)",
    );
    return { rejectUnauthorized: false };
  }

  let ca: string | undefined;
  if (sslCaPath) {
    try {
      ca = readFileSync(sslCaPath, "utf8");
    } catch (err) {
      throw new Error(
        `DB_SSL_CA_PATH could not be read (${sslCaPath}): ${(err as Error).message}`,
      );
    }
  }
  // Without a CA path, Node's built-in public CAs are used.
  return { rejectUnauthorized: true, ...(ca ? { ca } : {}) };
}

const pool: pg.Pool | null = connectionString
  ? new pg.Pool({
      connectionString: stripSslParams(connectionString),
      ssl: buildSsl(),
      max: config.db.poolMax,
      idleTimeoutMillis: 10_000,
      connectionTimeoutMillis: 5_000,
      // Server cancels any statement running longer than this (0 = off).
      statement_timeout: config.db.statementTimeoutMs,
    })
  : null;

pool?.on("error", (err) => {
  log.error(errInfo(err), "idle client error (will be recycled)");
});

export function dbStatus(): { configured: boolean; reason?: string } {
  return pool
    ? { configured: true }
    : { configured: false, reason: "DATABASE_URL is not set" };
}

export function requirePool(): pg.Pool {
  if (!pool) {
    throw new Error(
      "Saving is not configured — DATABASE_URL is not set. Add it to backend/.env and restart.",
    );
  }
  return pool;
}

export async function dbPing(): Promise<{ ok: boolean; detail: string }> {
  if (!pool)
    return { ok: false, detail: dbStatus().reason ?? "not configured" };
  try {
    await pool.query("select 1 from trial_runs limit 1");
    return { ok: true, detail: "connected, schema present" };
  } catch (err) {
    const message = (err as Error).message;
    return {
      ok: false,
      detail: /relation .* does not exist/i.test(message)
        ? "connected, but schema.sql has not been run"
        : message,
    };
  }
}