import { useId, useState, type FormEvent, type ReactNode } from "react";
import "../../styles/Auth.css";
import { useAuth } from "../../context/AuthContext";
import {
  AUTH_DEMO_MODE,
  DEMO_PASSWORD,
  
} from "../../services/auth.service";
import { PRODUCT_NAME, PRODUCT_TAGLINE } from "../../constants/brand";

/* ----------------------------- inline icons ----------------------------- */

type IconProps = { className?: string };

function Svg({ className, children }: IconProps & { children: ReactNode }) {
  return (
    <svg
      className={className}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      {children}
    </svg>
  );
}

const UserGlyph = ({ className }: IconProps) => (
  <Svg className={className}>
    <path d="M19 21a7 7 0 0 0-14 0" />
    <circle cx="12" cy="8" r="4" />
  </Svg>
);
const LockGlyph = ({ className }: IconProps) => (
  <Svg className={className}>
    <rect x="4" y="11" width="16" height="10" rx="2" />
    <path d="M8 11V7a4 4 0 0 1 8 0v4" />
  </Svg>
);
const EyeGlyph = ({ className, off }: IconProps & { off?: boolean }) => (
  <Svg className={className}>
    <path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7-10-7-10-7Z" />
    <circle cx="12" cy="12" r="3" />
    {off && <path d="m3 3 18 18" />}
  </Svg>
);
const ArrowGlyph = ({ className }: IconProps) => (
  <Svg className={className}>
    <path d="M5 12h14" />
    <path d="m13 6 6 6-6 6" />
  </Svg>
);
const KeyGlyph = ({ className }: IconProps) => (
  <Svg className={className}>
    <circle cx="7.5" cy="15.5" r="4.5" />
    <path d="m10.7 12.3 9.8-9.8" />
    <path d="m16 7 3 3" />
  </Svg>
);
const SparkGlyph = ({ className }: IconProps) => (
  <Svg className={className}>
    <path d="M12 3v4M12 17v4M3 12h4M17 12h4" />
    <path d="m6 6 2.5 2.5M15.5 15.5 18 18M18 6l-2.5 2.5M8.5 15.5 6 18" />
  </Svg>
);
const TargetGlyph = ({ className }: IconProps) => (
  <Svg className={className}>
    <circle cx="12" cy="12" r="9" />
    <circle cx="12" cy="12" r="5" />
    <circle cx="12" cy="12" r="1.5" />
  </Svg>
);
const AlertGlyph = ({ className }: IconProps) => (
  <Svg className={className}>
    <path d="M10.3 3.9 1.8 18a2 2 0 0 0 1.7 3h17a2 2 0 0 0 1.7-3L13.7 3.9a2 2 0 0 0-3.4 0Z" />
    <path d="M12 9v4M12 17h.01" />
  </Svg>
);
const PlanGlyph = ({ className }: IconProps) => (
  <Svg className={className}>
    <path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8Z" />
    <path d="M14 3v5h5M9 13h6M9 17h4" />
  </Svg>
);
const ShieldGlyph = ({ className }: IconProps) => (
  <Svg className={className}>
    <path d="M12 3 4 6v6c0 4.5 3.2 8 8 9 4.8-1 8-4.5 8-9V6l-8-3Z" />
    <path d="m9 12 2 2 4-4" />
  </Svg>
);

/* ------------------------------- content -------------------------------- */

const FEATURES = [
  {
    tone: "green",
    Icon: TargetGlyph,
    title: "Data-driven ranking",
    text: "Countries and sites scored on real trial data",
  },
  {
    tone: "violet",
    Icon: AlertGlyph,
    title: "Risk-aware planning",
    text: "Enrollment and operational risk surfaced up front",
  },
  {
    tone: "blue",
    Icon: PlanGlyph,
    title: "Plan to final report",
    text: "From site selection to a full development plan",
  },
] as const;

const SOURCES = ["ClinicalTrials.gov", "Orphanet", "Site-level analytics"];

function BrandLockup({ onDark }: { onDark?: boolean }) {
  return (
    <div className={`login-brand${onDark ? " login-brand--dark" : ""}`}>
      <div className="login-brand-tile" aria-hidden="true">
        <svg viewBox="0 0 24 24" fill="currentColor">
          <path d="M12 2 2 21h20L12 2zm0 5.2 5.8 11.3H9.4L12 7.2z" />
        </svg>
      </div>
      <div className="login-brand-text">
        <span className="login-brand-name">{PRODUCT_NAME}</span>
        <span className="login-brand-tag">{PRODUCT_TAGLINE}</span>
      </div>
    </div>
  );
}

/* -------------------------------- page ---------------------------------- */

export default function LoginPage() {
  const { login, loginWithSso, ssoError, authNotice, dismissAuthNotice } = useAuth();
  const userId = useId();
  const passId = useId();
  const userErrId = useId();
  const passErrId = useId();

  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [touched, setTouched] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const [ssoBusy, setSsoBusy] = useState(false);

  const trimmedUser = username.trim();
  const userError = trimmedUser ? null : "Enter your user name.";
  const passError = password ? null : "Enter your password.";
  const showUserError = touched && userError;
  const showPassError = touched && passError;

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    if (submitting) return;
    setTouched(true);
    setFormError(null);
    if (userError || passError) return;

    // The user has seen the "session expired" / SSO message and is acting on
    // it, so retire it. Otherwise it would reappear (under the next attempt's
    // error) every time they retry, instead of being shown once.
    dismissAuthNotice();
    setSubmitting(true);
    try {
      // Session lasts for the tab (sessionStorage). On success AuthProvider
      // sets `user` and the gate in App.tsx swaps this page out.
      await login(trimmedUser, password, false);
    } catch (err) {
      setFormError(
        err instanceof Error && err.message
          ? err.message
          : "Sign in failed. Please try again.",
      );
      setSubmitting(false);
    }
  }

  async function handleSso() {
    if (submitting || ssoBusy) return;
    setFormError(null);
    dismissAuthNotice();
    setSsoBusy(true);
    try {
      // Redirects to the IdP (configured) or signs in as a demo SSO user.
      await loginWithSso();
    } catch (err) {
      setFormError(
        err instanceof Error && err.message
          ? err.message
          : "Single sign-on failed. Please try again.",
      );
      setSsoBusy(false);
    }
  }

  return (
    <div className="login-screen">
      {/* ------------------------- brand panel ------------------------- */}
      <aside className="login-hero">
        <span className="login-ring login-ring--top" aria-hidden="true" />
        <span className="login-ring login-ring--bottom" aria-hidden="true" />

        <div className="login-hero-inner">
          <BrandLockup onDark />

          <div className="login-hero-main">
            <span className="login-pill">
              <SparkGlyph className="login-pill-icon" />
              Built for clinical development teams
            </span>

            <h1 className="login-hero-title">
              Site selection that moves at the speed of trials.
            </h1>
            <p className="login-hero-sub">
              Predict countries, evaluate sites, and plan enrollment with
              confidence, without losing the rigor your clinical team expects.
            </p>

            <ul className="login-features">
              {FEATURES.map(({ tone, Icon, title, text }) => (
                <li key={title} className="login-feature">
                  <span className={`login-feature-icon login-feature-icon--${tone}`}>
                    <Icon className="login-feature-glyph" />
                  </span>
                  <strong>{title}</strong>
                  <span>{text}</span>
                </li>
              ))}
            </ul>
          </div>

          <ul className="login-sources" aria-label="Data sources">
            {SOURCES.map((s) => (
              <li key={s}>
                <ShieldGlyph className="login-source-icon" />
                {s}
              </li>
            ))}
          </ul>
        </div>
      </aside>

      {/* --------------------------- sign in --------------------------- */}
      <main className="login-panel">
        <div className="login-card">
          <div className="login-card-brand">
            <BrandLockup />
          </div>

          <p className="login-eyebrow">Welcome back</p>
          <h2 className="login-title">Sign in to your workspace</h2>
          <p className="login-subtitle">
            Use your organization credentials to continue.
          </p>

          {/* Priority: this attempt's error, then a failed SSO redirect, then
              the "session expired" notice. A redirect error / expiry notice is
              shown once: until the user dismisses it or tries to sign in, so
              it is never silent (UI-033) and never comes back on a retry. */}
          {(formError || ssoError || authNotice) && (
            <div className="login-alert" role="alert">
              <span>{formError ?? ssoError ?? authNotice}</span>
              {!formError && (
                <button
                  type="button"
                  className="login-alert-dismiss"
                  onClick={dismissAuthNotice}
                  aria-label="Dismiss message"
                >
                  ×
                </button>
              )}
            </div>
          )}

          <form className="login-form" onSubmit={handleSubmit} noValidate>
            <div className="login-field">
              <label className="login-label" htmlFor={userId}>
                User name
              </label>
              <div className={`login-input-wrap${showUserError ? " login-input-wrap--error" : ""}`}>
                <UserGlyph className="login-input-icon" />
                <input
                  id={userId}
                  className="login-input"
                  type="text"
                  autoComplete="username"
                  autoCapitalize="none"
                  spellCheck={false}
                  placeholder="elena.morris"
                  value={username}
                  onChange={(e) => setUsername(e.target.value)}
                  aria-invalid={!!showUserError}
                  aria-describedby={showUserError ? userErrId : undefined}
                  disabled={submitting}
                  autoFocus
                />
              </div>
              {showUserError && (
                <p className="login-field-error" id={userErrId}>
                  {userError}
                </p>
              )}
            </div>

            <div className="login-field">
              <label className="login-label" htmlFor={passId}>
                Password
              </label>
              <div className={`login-input-wrap${showPassError ? " login-input-wrap--error" : ""}`}>
                <LockGlyph className="login-input-icon" />
                <input
                  id={passId}
                  className="login-input login-input--has-action"
                  type={showPassword ? "text" : "password"}
                  autoComplete="current-password"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  aria-invalid={!!showPassError}
                  aria-describedby={showPassError ? passErrId : undefined}
                  disabled={submitting}
                />
                <button
                  type="button"
                  className="login-eye"
                  onClick={() => setShowPassword((s) => !s)}
                  aria-label={showPassword ? "Hide password" : "Show password"}
                  aria-pressed={showPassword}
                  disabled={submitting}
                >
                  <EyeGlyph className="login-eye-icon" off={showPassword} />
                </button>
              </div>
              {showPassError && (
                <p className="login-field-error" id={passErrId}>
                  {passError}
                </p>
              )}
            </div>

            <button type="submit" className="login-submit" disabled={submitting}>
              {submitting ? (
                <>
                  <span className="login-spinner" aria-hidden="true" />
                  Signing in…
                </>
              ) : (
                <>
                  Sign in securely
                  <ArrowGlyph className="login-submit-icon" />
                </>
              )}
            </button>
          </form>

          <div className="login-divider" role="separator">
            <span>or</span>
          </div>

          <button
            type="button"
            className="login-sso"
            onClick={handleSso}
            disabled={submitting || ssoBusy}
          >
            <KeyGlyph className="login-sso-icon" />
            {ssoBusy ? "Redirecting to SSO…" : "Continue with SSO"}
          </button>

          {AUTH_DEMO_MODE && (
            <p className="login-demo">
              Demo sign-in: any user name with the password{" "}
              <code>{DEMO_PASSWORD}</code>. Not for production use.
            </p>
          )}
        </div>
      </main>
    </div>
  );
}