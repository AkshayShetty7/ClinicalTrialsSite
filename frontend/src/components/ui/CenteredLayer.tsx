import type { ReactNode } from "react";
import { createPortal } from "react-dom";

/**
 * Shows its content in the middle of the window, above the page, without
 * blocking it: the page stays clickable around it. Used for every loader so
 * they all appear in the same place. Set `interactive` when the content has
 * buttons (e.g. Cancel).
 */
export default function CenteredLayer({ children, interactive = false }: { children: ReactNode; interactive?: boolean }) {
  if (typeof document === "undefined") return null;
  return createPortal(
    <div className={`loader-layer${interactive ? " loader-layer--interactive" : ""}`}>{children}</div>,
    document.body,
  );
}
