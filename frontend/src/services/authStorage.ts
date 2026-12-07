/**
 * Session persistence for the signed-in user.
 *
 * `remember` true  → localStorage (survives closing the browser).
 * `remember` false → sessionStorage (cleared when the tab closes). This is
 * what the login page uses.
 *
 * Every access is wrapped in try/catch: storage can throw (private mode,
 * blocked cookies) and the app should simply fall back to being signed out.
 */

export interface AuthUser {
  username: string;
  name?: string;
}

export interface StoredSession {
  token: string;
  user: AuthUser;
}

const KEY = "cts.auth.session";

function read(store: Storage): StoredSession | null {
  try {
    const raw = store.getItem(KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<StoredSession>;
    if (typeof parsed?.token === "string" && typeof parsed?.user?.username === "string") {
      return parsed as StoredSession;
    }
  } catch {
    /* corrupt or unavailable — treat as signed out */
  }
  return null;
}

export function loadSession(): StoredSession | null {
  return read(window.localStorage) ?? read(window.sessionStorage);
}

export function saveSession(session: StoredSession, remember: boolean): void {
  clearSession();
  try {
    (remember ? window.localStorage : window.sessionStorage).setItem(
      KEY,
      JSON.stringify(session),
    );
  } catch {
    /* storage unavailable — the session just won't persist across reloads */
  }
}

export function clearSession(): void {
  try {
    window.localStorage.removeItem(KEY);
    window.sessionStorage.removeItem(KEY);
  } catch {
    /* ignore */
  }
}

export function getToken(): string | null {
  return loadSession()?.token ?? null;
}