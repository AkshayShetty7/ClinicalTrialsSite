import type { Request } from "express";
import { verifyToken } from "./token.js";

/**
 * Display name of the user making a request, for "saved by" and audit fields.
 * Uses the signed session token when present; demo-mode sign-ins use an
 * unsigned token, so the name the client sends (X-User-Name) is the fallback.
 */
export function actor(req: Request): string {
  const header = req.header("authorization") ?? "";
  const token = header.startsWith("Bearer ") ? header.slice(7) : "";
  const user = token ? verifyToken(token) : null;
  if (user) return user.name || user.username;
  const claimed = req.header("x-user-name");
  if (claimed) {
    try {
      return decodeURIComponent(claimed).slice(0, 80);
    } catch {
      /* ignore */
    }
  }
  return "Unknown user";
}
