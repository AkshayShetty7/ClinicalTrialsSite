import crypto from "node:crypto";
import { config } from "../config.js";

export interface SessionUser {
  username: string;
  name?: string;
}

interface TokenPayload {
  sub: string;
  name?: string;
  exp: number;
}

const b64u = (buf: Buffer | string) =>
  Buffer.from(buf).toString("base64url");

function sign(body: string): string {
  return crypto
    .createHmac("sha256", config.auth.secret)
    .update(body)
    .digest("base64url");
}

/** Stateless HMAC-signed session token: `<payload>.<signature>`. */
export function issueToken(user: SessionUser): string {
  const payload: TokenPayload = {
    sub: user.username,
    name: user.name,
    exp: Date.now() + config.auth.tokenTtlMs,
  };
  const body = b64u(JSON.stringify(payload));
  return `${body}.${sign(body)}`;
}

export function verifyToken(token: string): SessionUser | null {
  const [body, sig] = token.split(".");
  if (!body || !sig) return null;
  const expected = sign(body);
  const a = Buffer.from(sig);
  const b = Buffer.from(expected);
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return null;
  try {
    const payload = JSON.parse(
      Buffer.from(body, "base64url").toString("utf8"),
    ) as TokenPayload;
    if (typeof payload.sub !== "string" || payload.exp < Date.now()) return null;
    return { username: payload.sub, name: payload.name };
  } catch {
    return null;
  }
}
