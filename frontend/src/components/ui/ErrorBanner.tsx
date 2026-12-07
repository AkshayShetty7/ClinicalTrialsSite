import type { ReactNode } from "react";

/**
 * One error banner for the whole app (UI-037): announced to screen readers
 * (role="alert"), always dismissable, and retryable where a retry makes sense.
 */
export default function ErrorBanner({
  message,
  onDismiss,
  onRetry,
  retryLabel = "Retry",
  className,
  children,
}: {
  message: ReactNode;
  onDismiss?: () => void;
  onRetry?: () => void;
  retryLabel?: string;
  className?: string;
  /** Extra actions, e.g. a "Back" button. */
  children?: ReactNode;
}) {
  return (
    <div className={`error-banner${className ? ` ${className}` : ""}`} role="alert">
      <p className="error-banner-text">{message}</p>
      <div className="error-banner-actions">
        {onRetry && (
          <button type="button" className="error-banner-btn" onClick={onRetry}>
            {retryLabel}
          </button>
        )}
        {children}
        {onDismiss && (
          <button
            type="button"
            className="error-banner-dismiss"
            onClick={onDismiss}
            aria-label="Dismiss error"
          >
            ×
          </button>
        )}
      </div>
    </div>
  );
}