import { useEffect, useRef, useState, type ReactNode } from "react";
import type { ToastItem } from "../../utils/toast";
import { AppIcon } from "./Icons";

const ICON: Record<ToastItem["kind"], ReactNode> = {
  success: <AppIcon name="check" />,
  error: "!",
  info: <AppIcon name="info" />,
};

/**
 * One toast. Closes itself after `duration` (paused while hovered or
 * focused); errors have no duration and stay until dismissed.
 */
export default function Toast({ item, onDismiss }: { item: ToastItem; onDismiss: () => void }) {
  const [paused, setPaused] = useState(false);
  const remaining = useRef(item.duration);
  const started = useRef(Date.now());

  useEffect(() => {
    if (remaining.current === null || paused) return;
    started.current = Date.now();
    const t = setTimeout(onDismiss, remaining.current);
    return () => {
      clearTimeout(t);
      if (remaining.current !== null) {
        remaining.current = Math.max(800, remaining.current - (Date.now() - started.current));
      }
    };
  }, [paused, onDismiss]);

  return (
    <div
      className={`app-toast app-toast--${item.kind}`}
      onMouseEnter={() => setPaused(true)}
      onMouseLeave={() => setPaused(false)}
      onFocus={() => setPaused(true)}
      onBlur={() => setPaused(false)}
    >
      <span className="app-toast-icon" aria-hidden="true">
        {ICON[item.kind]}
      </span>
      <span className="app-toast-text">
        {item.kind === "error" && <span className="sr-only">Error: </span>}
        {item.message}
      </span>
      {item.action && (
        <button
          type="button"
          className="app-toast-action"
          onClick={() => {
            item.action!.onClick();
            onDismiss();
          }}
        >
          {item.action.label}
        </button>
      )}
      <button type="button" className="app-toast-dismiss" onClick={onDismiss} aria-label="Dismiss message">
        <AppIcon name="x" />
      </button>
    </div>
  );
}
