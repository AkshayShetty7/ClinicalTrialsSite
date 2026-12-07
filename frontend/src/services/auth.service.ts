import { apiUrl, postJson } from "./api";
import type { AuthUser } from "./authStorage";

export interface LoginResponse {
  token: string;
  user: AuthUser;
}

/**
 * Password login: any user name with the fixed password below is accepted.
 * This works without a backend. To switch to the real `/api/auth/login`
 * endpoint set `VITE_AUTH_DEMO=false` in `.env.local`.
 */
export const AUTH_DEMO_MODE = import.meta.env.VITE_AUTH_DEMO !== "false";
export const DEMO_PASSWORD = "1234";

/**
 * Single-sign-on entry point. Defaults to the backend's SSO endpoint, which
 * redirects to the configured identity provider (or the built-in local
 * provider in development) and returns here with a session token.
 * Set `VITE_SSO_URL` to point at a different entry point.
 */
export const SSO_URL: string =
  (import.meta.env.VITE_SSO_URL as string | undefined) ||
  apiUrl("/api/auth/sso/login");

/**
 * SSO demo mode (default): clicking "Sign in with SSO" signs the user in
 * immediately and opens the landing page — no identity-provider redirect.
 * Set `VITE_SSO_DEMO=false` in `.env.local` to use the real SSO redirect.
 */
export const SSO_DEMO_MODE = import.meta.env.VITE_SSO_DEMO !== "false";

/** Sends the browser to the SSO entry point (real IdP flow). */
export function startSsoRedirect(): void {
  window.location.assign(SSO_URL);
}

/** Demo SSO sign-in: returns a session without contacting an IdP. */
export async function demoSsoLogin(): Promise<LoginResponse> {
  await new Promise((r) => setTimeout(r, 300));
  return {
    token: "demo-sso-token",
    user: { username: "sso.user", name: "SSO User" },
  };
}

export interface SsoRedirectResult {
  session?: { token: string; user: { username: string; name?: string } };
  error?: string;
}

/**
 * The backend finishes SSO by redirecting to `/#sso_token=…` (or
 * `/#sso_error=…`). Reads and removes that fragment so the token never stays
 * in the address bar or browser history.
 */
export function consumeSsoRedirect(): SsoRedirectResult | null {
  if (typeof window === "undefined") return null;
  const hash = window.location.hash;
  if (!hash.startsWith("#sso_")) return null;
  const params = new URLSearchParams(hash.slice(1));
  window.history.replaceState(null, "", window.location.pathname + window.location.search);

  const error = params.get("sso_error");
  if (error) return { error };

  const token = params.get("sso_token");
  if (!token) return { error: "Single sign-on did not return a session." };
  try {
    const payload = JSON.parse(
      atob(token.split(".")[0].replace(/-/g, "+").replace(/_/g, "/")),
    ) as { sub?: string; name?: string };
    if (!payload.sub) throw new Error("bad token");
    return { session: { token, user: { username: payload.sub, name: payload.name } } };
  } catch {
    return { error: "Single sign-on returned an invalid session." };
  }
}

function displayName(username: string): string {
  return username
    .split(/[._-]+/)
    .filter(Boolean)
    .map((p) => p.charAt(0).toUpperCase() + p.slice(1))
    .join(" ");
}

export async function login(username: string, password: string): Promise<LoginResponse> {
  if (AUTH_DEMO_MODE) {
    await new Promise((r) => setTimeout(r, 500));
    if (password !== DEMO_PASSWORD) {
      throw new Error("Invalid user name or password.");
    }
    return {
      token: "demo-token",
      user: { username, name: displayName(username) },
    };
  }
  return postJson<LoginResponse>(
    "/api/auth/login",
    { username, password },
    "Sign in failed. Check your user name and password and try again.",
  );
}
