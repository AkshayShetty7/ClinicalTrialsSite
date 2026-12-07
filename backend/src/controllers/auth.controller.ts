import crypto from "node:crypto";
import type { Request, Response } from "express";
import { config } from "../config.js";
import { issueToken, verifyToken, type SessionUser } from "../auth/token.js";
import { HttpError } from "../utils/httpError.js";

/* ------------------------------ password login ----------------------------- */

const digest = (v: string) => crypto.createHash("sha256").update(v).digest();

function safeEqual(a: string, b: string): boolean {
  // Hash first so lengths always match and timing doesn't leak the length.
  return crypto.timingSafeEqual(digest(a), digest(b));
}

export function login(req: Request, res: Response): void {
  const { username, password } = (req.body ?? {}) as {
    username?: unknown;
    password?: unknown;
  };
  if (typeof username !== "string" || typeof password !== "string" || !username || !password) {
    throw new HttpError(400, "Enter your user name and password.");
  }
  const okUser = safeEqual(username.trim(), config.auth.username);
  const okPass = safeEqual(password, config.auth.password);
  if (!okUser || !okPass) {
    throw new HttpError(401, "Invalid user name or password.");
  }
  const user: SessionUser = { username: config.auth.username, name: "Admin" };
  res.json({ token: issueToken(user), user });
}

export function me(req: Request, res: Response): void {
  const header = req.header("authorization") ?? "";
  const token = header.startsWith("Bearer ") ? header.slice(7) : "";
  const user = token ? verifyToken(token) : null;
  if (!user) throw new HttpError(401, "Not signed in.");
  res.json({ user });
}

/* ----------------------------------- SSO ----------------------------------- */

const oidc = config.auth.oidc;
const oidcConfigured = !!(oidc.issuer && oidc.clientId && oidc.clientSecret);

/** Where to send the browser once SSO finishes. Relative = same origin as the app. */
function appUrl(fragment: string): string {
  return `${config.auth.frontendUrl ?? ""}/#${fragment}`;
}

function ssoFailure(res: Response, message: string): void {
  res.redirect(appUrl(`sso_error=${encodeURIComponent(message)}`));
}

function ssoSuccess(res: Response, user: SessionUser): void {
  res.redirect(appUrl(`sso_token=${encodeURIComponent(issueToken(user))}`));
}

/** Signed, expiring `state` (CSRF protection) — keeps the flow stateless. */
function makeState(nonce: string): string {
  const body = Buffer.from(
    JSON.stringify({ n: nonce, exp: Date.now() + 10 * 60 * 1000 }),
  ).toString("base64url");
  const sig = crypto
    .createHmac("sha256", config.auth.secret)
    .update(`state.${body}`)
    .digest("base64url");
  return `${body}.${sig}`;
}

function readState(state: string): { n: string } | null {
  const [body, sig] = state.split(".");
  if (!body || !sig) return null;
  const expected = crypto
    .createHmac("sha256", config.auth.secret)
    .update(`state.${body}`)
    .digest("base64url");
  if (sig.length !== expected.length) return null;
  if (!crypto.timingSafeEqual(Buffer.from(sig), Buffer.from(expected))) return null;
  try {
    const p = JSON.parse(Buffer.from(body, "base64url").toString("utf8")) as {
      n: string;
      exp: number;
    };
    return p.exp > Date.now() ? { n: p.n } : null;
  } catch {
    return null;
  }
}

interface OidcDiscovery {
  authorization_endpoint: string;
  token_endpoint: string;
}

let discoveryCache: { at: number; doc: OidcDiscovery } | null = null;

async function discover(): Promise<OidcDiscovery> {
  if (discoveryCache && Date.now() - discoveryCache.at < 60 * 60 * 1000) {
    return discoveryCache.doc;
  }
  const r = await fetch(`${oidc.issuer}/.well-known/openid-configuration`);
  if (!r.ok) throw new Error(`Identity provider discovery failed (${r.status}).`);
  const doc = (await r.json()) as OidcDiscovery;
  if (!doc.authorization_endpoint || !doc.token_endpoint) {
    throw new Error("Identity provider discovery document is incomplete.");
  }
  discoveryCache = { at: Date.now(), doc };
  return doc;
}

function redirectUri(req: Request): string {
  return (
    oidc.redirectUri ?? `${req.protocol}://${req.get("host")}/api/auth/sso/callback`
  );
}

/** Starts SSO: sends the browser to the identity provider. */
export async function ssoLogin(req: Request, res: Response): Promise<void> {
  if (oidcConfigured) {
    try {
      const { authorization_endpoint } = await discover();
      const nonce = crypto.randomBytes(16).toString("hex");
      const url = new URL(authorization_endpoint);
      url.searchParams.set("response_type", "code");
      url.searchParams.set("client_id", oidc.clientId!);
      url.searchParams.set("redirect_uri", redirectUri(req));
      url.searchParams.set("scope", oidc.scope);
      url.searchParams.set("state", makeState(nonce));
      url.searchParams.set("nonce", nonce);
      res.redirect(url.toString());
    } catch (err) {
      ssoFailure(res, (err as Error).message);
    }
    return;
  }

  // No identity provider configured: built-in local SSO provider, development only.
  if (config.nodeEnv === "production") {
    ssoFailure(
      res,
      "Single sign-on is not configured. Set OIDC_ISSUER, OIDC_CLIENT_ID and OIDC_CLIENT_SECRET.",
    );
    return;
  }
  ssoSuccess(res, { username: config.auth.username, name: "Admin (SSO)" });
}

/** OIDC redirect target: exchanges the code, then hands a session token to the SPA. */
export async function ssoCallback(req: Request, res: Response): Promise<void> {
  if (!oidcConfigured) {
    ssoFailure(res, "Single sign-on is not configured.");
    return;
  }
  const { code, state, error, error_description } = req.query as Record<
    string,
    string | undefined
  >;
  if (error) {
    ssoFailure(res, error_description || error);
    return;
  }
  const parsed = state ? readState(state) : null;
  if (!code || !parsed) {
    ssoFailure(res, "Single sign-on response was invalid or expired. Please try again.");
    return;
  }

  try {
    const { token_endpoint } = await discover();
    const r = await fetch(token_endpoint, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        grant_type: "authorization_code",
        code,
        redirect_uri: redirectUri(req),
        client_id: oidc.clientId!,
        client_secret: oidc.clientSecret!,
      }),
    });
    if (!r.ok) throw new Error(`Token exchange failed (${r.status}).`);
    const tokens = (await r.json()) as { id_token?: string };
    if (!tokens.id_token) throw new Error("Identity provider returned no ID token.");

    // The ID token came straight from the provider's token endpoint over TLS
    // (back channel), so per OIDC Core §3.1.3.7 its claims can be trusted
    // without re-verifying the signature. We still check issuer/audience/nonce.
    const claims = JSON.parse(
      Buffer.from(tokens.id_token.split(".")[1] ?? "", "base64url").toString("utf8"),
    ) as {
      iss?: string;
      aud?: string | string[];
      nonce?: string;
      preferred_username?: string;
      email?: string;
      name?: string;
      sub?: string;
    };
    const aud = Array.isArray(claims.aud) ? claims.aud : [claims.aud];
    if (
      claims.iss?.replace(/\/+$/, "") !== oidc.issuer ||
      !aud.includes(oidc.clientId) ||
      claims.nonce !== parsed.n
    ) {
      throw new Error("ID token validation failed.");
    }
    const username = claims.preferred_username ?? claims.email ?? claims.sub;
    if (!username) throw new Error("ID token has no usable user identifier.");
    ssoSuccess(res, { username, name: claims.name });
  } catch (err) {
    ssoFailure(res, (err as Error).message);
  }
}
