import { clearSession, getToken } from "./authStorage";

const API_BASE_URL = (import.meta.env.VITE_API_BASE_URL ?? "").replace(
  /\/+$/,
  "",
);

export function apiUrl(path: string): string {
  return `${API_BASE_URL}${path}`;
}

export async function apiFetch(
  path: string,
  options?: RequestInit,
): Promise<Response> {
  const token = getToken();
  const headers = new Headers(options?.headers);
  if (token && !headers.has("Authorization")) {
    headers.set("Authorization", `Bearer ${token}`);
  }
  const res = await fetch(apiUrl(path), { ...options, headers });
  // An expired/invalid session: drop it and let AuthProvider return to login.
  if (res.status === 401 && token) {
    clearSession();
    window.dispatchEvent(new Event("auth:unauthorized"));
  }
  return res;
}

/** Pulls the server's `{ error }` message out of a failed response. */
export async function readApiError(
  res: Response,
  fallback?: string,
): Promise<string> {
  try {
    const body = (await res.json()) as { error?: string } | null;
    if (body?.error) return body.error;
  } catch {
    /* body was not JSON */
  }
  if (res.status === 429) {
    return "You are sending requests too quickly. Please wait a few minutes and try again.";
  }
  return fallback ?? `Request failed (${res.status})`;
}

export async function apiJson<T>(
  path: string,
  options?: RequestInit & { fallbackError?: string },
): Promise<T> {
  const { fallbackError, ...init } = options ?? {};
  const res = await apiFetch(path, init);
  let body: unknown;
  try {
    body = await res.json();
  } catch {
    body = null;
  }
  if (!res.ok) {
    const message =
      (body as { error?: string } | null)?.error ??
      fallbackError ??
      `Request failed (${res.status})`;
    throw new Error(message);
  }
  return body as T;
}

export function postJson<T>(
  path: string,
  payload: unknown,
  fallbackError?: string,
  signal?: AbortSignal,
): Promise<T> {
  return apiJson<T>(path, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
    fallbackError,
    signal,
  });
}