import type { Request, Response } from "express";
import { llmStatus } from "../llm/client.js";
import { dbPing, dbStatus } from "../db.js";
import { config } from "../config.js";
import { cacheStats } from "../utils/ttlCache.js";

export async function getHealth(_req: Request, res: Response): Promise<void> {
  res.json({
    ok: true,
    ctgov: { enabled: config.ctgov.enabled },
    llm: llmStatus(),
    db: { ...dbStatus(), ...(await dbPing()) },
    // O-08: entry counts per in-memory cache (sizes only, no contents).
    caches: cacheStats(),
  });
}
