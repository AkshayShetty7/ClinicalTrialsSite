import { useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent as ReactKeyboardEvent, type RefObject } from "react";
import { createPortal } from "react-dom";

export type DownloadFormat = "pdf" | "csv" | "excel" | "pptx" | "docx";

export interface DownloadFormatOption {
  format: DownloadFormat;
  title: string;
  sub: string;
}

const DEFAULT_OPTIONS: DownloadFormatOption[] = [
  { format: "pdf", title: "PDF", sub: "Opens print dialog: choose Save as PDF" },
  { format: "csv", title: "CSV", sub: "Spreadsheet-compatible (opens in Excel)" },
];

export default function DownloadFormatMenu({
  anchorRef,
  open,
  onClose,
  onSelect,
  onOpen,
  options = DEFAULT_OPTIONS,
  ariaLabel = "Choose a download format",
}: {
  anchorRef: RefObject<HTMLButtonElement | null>;
  open: boolean;
  onClose: () => void;
  onSelect: (format: DownloadFormat) => void;
  /** Called each time the menu opens, e.g. to prefetch a lazy export library. */
  onOpen?: () => void;
  options?: DownloadFormatOption[];
  ariaLabel?: string;
}) {
  const [pos, setPos] = useState<{ top: number; left: number; flip: boolean } | null>(null);
  const menuRef = useRef<HTMLDivElement>(null);

  useLayoutEffect(() => {
    if (!open) {
      setPos(null);
      return;
    }
    const el = anchorRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    const width = 200;
    const spaceBelow = window.innerHeight - rect.bottom;
    const flip = spaceBelow < 140 && rect.top > 140;
    let left = rect.right - width;
    if (left < 12) left = 12;
    if (left + width > window.innerWidth - 12) left = window.innerWidth - width - 12;
    setPos({ top: flip ? rect.top - 8 : rect.bottom + 8, left, flip });
  }, [open, anchorRef]);

  useEffect(() => {
    if (open) onOpen?.();
    // onOpen is intentionally not a dependency: it is a fire-and-forget hint.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const focusTimer = requestAnimationFrame(() => {
      const firstItem = menuRef.current?.querySelector<HTMLButtonElement>('[role="menuitem"]');
      firstItem?.focus();
    });

    function handlePointerDown(e: MouseEvent) {
      const target = e.target as Node;
      if (menuRef.current?.contains(target)) return;
      if (anchorRef.current?.contains(target)) return;
      onClose();
    }
    function handleEscapeCapture(e: KeyboardEvent) {
      if (e.key === "Escape") {
        e.preventDefault();
        e.stopPropagation();
        onClose();
        anchorRef.current?.focus();
      }
    }
    function handleDismiss() {
      onClose();
    }
    document.addEventListener("mousedown", handlePointerDown);
    document.addEventListener("keydown", handleEscapeCapture, true);
    window.addEventListener("resize", handleDismiss);
    window.addEventListener("scroll", handleDismiss, true);
    return () => {
      cancelAnimationFrame(focusTimer);
      document.removeEventListener("mousedown", handlePointerDown);
      document.removeEventListener("keydown", handleEscapeCapture, true);
      window.removeEventListener("resize", handleDismiss);
      window.removeEventListener("scroll", handleDismiss, true);
    };
  }, [open, onClose, anchorRef]);

  function handleMenuKeyDown(e: ReactKeyboardEvent<HTMLDivElement>) {
    if (e.key === "Escape") {
      e.preventDefault();
      e.stopPropagation();
      onClose();
      anchorRef.current?.focus();
    }
  }

  if (!open || !pos) return null;

  return createPortal(
    <div
      ref={menuRef}
      role="menu"
      aria-label={ariaLabel}
      className="download-format-menu"
      onKeyDown={handleMenuKeyDown}
      style={{
        position: "fixed",
        top: pos.top,
        left: pos.left,
        width: 200,
        transform: pos.flip ? "translateY(-100%)" : undefined,
      }}
    >
      {options.map((o) => (
        <button
          key={o.format}
          type="button"
          role="menuitem"
          className="download-format-menu-item"
          onClick={() => onSelect(o.format)}
        >
          <span className="download-format-menu-item-title">{o.title}</span>
          <span className="download-format-menu-item-sub">{o.sub}</span>
        </button>
      ))}
    </div>,
    document.body,
  );
}