import { useEffect, useRef, useState, type KeyboardEvent as ReactKeyboardEvent } from "react";
import { createPortal } from "react-dom";
import "../../styles/ingestion.css";

export interface CardSelectOption<T extends string = string> {
  value: T;
  label: string;
}

/** Card-style dropdown (same look as the account / sign out menu). Styles: .hub-dd-* in ingestion.css */
export default function CardSelect<T extends string = string>({
  value,
  options,
  onChange,
  disabled,
  invalid,
  ariaLabel,
  className = "",
  menuMinWidth = 250,
}: {
  value: T;
  options: CardSelectOption<T>[];
  onChange: (v: T) => void;
  disabled?: boolean;
  invalid?: boolean;
  ariaLabel: string;
  className?: string;
  menuMinWidth?: number;
}) {
  const [open, setOpen] = useState(false);
  const [pos, setPos] = useState<{ top?: number; bottom?: number; left: number; minWidth: number; maxHeight: number } | null>(null);
  const btnRef = useRef<HTMLButtonElement>(null);
  const popRef = useRef<HTMLDivElement>(null);
  const current = options.find((o) => o.value === value) ?? options[0];

  const openMenu = () => {
    const r = btnRef.current?.getBoundingClientRect();
    if (!r) return;
    const below = window.innerHeight - r.bottom - 16;
    const above = r.top - 16;
    const flip = below < 220 && above > below;
    const minWidth = Math.max(r.width, menuMinWidth);
    setPos({
      left: Math.max(8, Math.min(r.left, window.innerWidth - minWidth - 8)),
      minWidth,
      maxHeight: Math.min(340, flip ? above : below),
      ...(flip ? { bottom: window.innerHeight - r.top + 8 } : { top: r.bottom + 8 }),
    });
    setOpen(true);
  };

  useEffect(() => {
    if (!open) return;
    popRef.current?.querySelector<HTMLElement>('[aria-selected="true"]')?.focus();
    const close = () => setOpen(false);
    const onDown = (e: MouseEvent) => {
      const t = e.target as Node;
      if (!popRef.current?.contains(t) && !btnRef.current?.contains(t)) close();
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        close();
        btnRef.current?.focus();
      }
    };
    const onScroll = (e: Event) => {
      if (!popRef.current?.contains(e.target as Node)) close();
    };
    document.addEventListener("mousedown", onDown);
    document.addEventListener("keydown", onKey);
    window.addEventListener("scroll", onScroll, true);
    window.addEventListener("resize", close);
    return () => {
      document.removeEventListener("mousedown", onDown);
      document.removeEventListener("keydown", onKey);
      window.removeEventListener("scroll", onScroll, true);
      window.removeEventListener("resize", close);
    };
  }, [open]);

  const onMenuKey = (e: ReactKeyboardEvent<HTMLDivElement>) => {
    if (e.key !== "ArrowDown" && e.key !== "ArrowUp") return;
    e.preventDefault();
    const items = Array.from(popRef.current?.querySelectorAll<HTMLElement>("[role=option]") ?? []);
    const i = items.indexOf(document.activeElement as HTMLElement);
    const next = e.key === "ArrowDown" ? Math.min(items.length - 1, i + 1) : Math.max(0, i - 1);
    items[next]?.focus();
  };

  return (
    <>
      <button
        ref={btnRef}
        type="button"
        disabled={disabled}
        className={`hub-select ${className} hub-dd-trigger${invalid ? " hub-select--error" : ""}`}
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-label={ariaLabel}
        onClick={() => (open ? setOpen(false) : openMenu())}
      >
        <span className="hub-dd-label">{current?.label}</span>
        <svg viewBox="0 0 12 12" width="10" height="10" aria-hidden="true" className="hub-dd-caret">
          <path d="M2 4l4 4 4-4" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
      </button>
      {open &&
        pos &&
        createPortal(
          <div ref={popRef} className="hub-dd-menu" role="listbox" aria-label={ariaLabel} style={pos} onKeyDown={onMenuKey}>
            {options.map((o) => (
              <button
                key={o.value || "__empty"}
                type="button"
                role="option"
                aria-selected={o.value === value}
                className={`hub-dd-item${o.value === value ? " hub-dd-item--on" : ""}`}
                onClick={() => {
                  onChange(o.value);
                  setOpen(false);
                  btnRef.current?.focus();
                }}
              >
                {o.label}
              </button>
            ))}
          </div>,
          document.body,
        )}
    </>
  );
}