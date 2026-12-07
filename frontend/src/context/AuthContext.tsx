import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from "react";
import {
  consumeSsoRedirect,
  demoSsoLogin,
  login as loginRequest,
  SSO_DEMO_MODE,
  startSsoRedirect,
} from "../services/auth.service";
import {
  clearSession,
  loadSession,
  saveSession,
  type AuthUser,
} from "../services/authStorage";

export interface AuthState {
  user: AuthUser | null;
  /** Message from a failed SSO attempt, shown on the login page. */
  ssoError: string | null;
  /** One-time notice for the login page, e.g. "Your session expired". */
  authNotice: string | null;
  /** Hides the SSO error / session notice once the user has seen it. */
  dismissAuthNotice: () => void;
  /** Resolves on success; rejects with an Error whose message is user-safe. */
  login: (username: string, password: string, remember: boolean) => Promise<void>;
  /** Starts SSO: redirects to the IdP, or signs in as a demo SSO user. */
  loginWithSso: () => Promise<void>;
  logout: () => void;
}

const AuthContext = createContext<AuthState | null>(null);

// Read once at module load: the SSO redirect fragment is removed from the URL
// as it is read, so this must not run again on React re-renders/StrictMode.
const ssoRedirect = consumeSsoRedirect();
if (ssoRedirect?.session) saveSession(ssoRedirect.session, false);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<AuthUser | null>(
    () => loadSession()?.user ?? null,
  );
  const [ssoError, setSsoError] = useState<string | null>(
    ssoRedirect?.error ?? null,
  );

  const [authNotice, setAuthNotice] = useState<string | null>(null);

  useEffect(() => {
    // A 401 on an authenticated request means the token expired or was revoked.
    // Tell the user why they are back on the login page instead of failing silently.
    const onUnauthorized = () => {
      setAuthNotice("Your session expired. Sign in again.");
      setUser(null);
    };
    window.addEventListener("auth:unauthorized", onUnauthorized);
    return () => window.removeEventListener("auth:unauthorized", onUnauthorized);
  }, []);

  const login = useCallback(
    async (username: string, password: string, remember: boolean) => {
      const res = await loginRequest(username, password);
      saveSession({ token: res.token, user: res.user }, remember);
      setSsoError(null);
      setAuthNotice(null);
      setUser(res.user);
    },
    [],
  );

  const loginWithSso = useCallback(async () => {
    if (!SSO_DEMO_MODE) {
      startSsoRedirect();
      return;
    }
    const res = await demoSsoLogin();
    saveSession({ token: res.token, user: res.user }, false);
    setSsoError(null);
    setAuthNotice(null);
    // Setting the user swaps LoginPage for AppShell, which opens on the landing page.
    setUser(res.user);
  }, []);

  const logout = useCallback(() => {
    clearSession();
    setUser(null);
  }, []);

  const dismissAuthNotice = useCallback(() => {
    setSsoError(null);
    setAuthNotice(null);
  }, []);

  const value = useMemo(
    () => ({ user, ssoError, authNotice, dismissAuthNotice, login, loginWithSso, logout }),
    [user, ssoError, authNotice, dismissAuthNotice, login, loginWithSso, logout],
  );
  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth(): AuthState {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error("useAuth() must be used within an AuthProvider");
  return ctx;
}