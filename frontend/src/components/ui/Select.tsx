import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useListboxNavigation } from "../../hooks/useListboxNavigation";

export interface SelectOption {
  value: string;
  label: string;
  disabled?: boolean;
}

export default function Select({
  value,
  onChange,
  options,
  placeholder,
  disabled,
  title,
  ariaLabel,
  className,
  fullWidth,
}: {
  value: string;
  onChange: (value: string) => void;
  options: SelectOption[];
  placeholder?: string;
  disabled?: boolean;
  title?: string;
  ariaLabel?: string;
  className?: string;
  fullWidth?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const [menuRect, setMenuRect] = useState<{ top: number; left: number; width: number } | null>(null);
  const wrapRef = useRef<HTMLDivElement>(null);
  const controlRef = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLUListElement>(null);

  const closeAndFocusTrigger = useCallback(() => {
    setOpen(false);
    requestAnimationFrame(() => controlRef.current?.focus());
  }, []);

  const navItems = useMemo(
    () => options.map((o) => ({ id: o.value, disabled: o.disabled, option: o })),
    [options],
  );

  const handleSelectItem = useCallback(
    (item: (typeof navItems)[number]) => {
      if (item.disabled) return;
      onChange(item.id);
      closeAndFocusTrigger();
    },
    [onChange, closeAndFocusTrigger],
  );

  const {
    listboxId,
    activeIndex,
    setActiveIndex,
    activeDescendantId,
    getOptionId,
    handleKeyDown,
  } = useListboxNavigation({
    items: navItems,
    open: open && !disabled,
    onOpen: () => !disabled && setOpen(true),
    onClose: closeAndFocusTrigger,
    onSelect: handleSelectItem,
    initialActiveId: value || null,
  });

  const updateMenuRect = () => {
    const el = controlRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    setMenuRect({ top: rect.bottom + 6, left: rect.left, width: rect.width });
  };

  useLayoutEffect(() => {
    if (!open) return;
    updateMenuRect();
  }, [open]);

  useEffect(() => {
    if (!open) return;
    function handleClickOutside(e: MouseEvent) {
      const target = e.target as Node;
      if (
        wrapRef.current &&
        !wrapRef.current.contains(target) &&
        menuRef.current &&
        !menuRef.current.contains(target)
      ) {
        setOpen(false);
      }
    }
    function handleEscapeCapture(e: KeyboardEvent) {
      if (e.key === "Escape") {
        e.preventDefault();
        e.stopPropagation();
        closeAndFocusTrigger();
      }
    }
    function handleReposition() {
      updateMenuRect();
    }
    document.addEventListener("mousedown", handleClickOutside);
    document.addEventListener("keydown", handleEscapeCapture, true);
    window.addEventListener("scroll", handleReposition, true);
    window.addEventListener("resize", handleReposition);
    return () => {
      document.removeEventListener("mousedown", handleClickOutside);
      document.removeEventListener("keydown", handleEscapeCapture, true);
      window.removeEventListener("scroll", handleReposition, true);
      window.removeEventListener("resize", handleReposition);
    };
  }, [open, closeAndFocusTrigger]);

  const selected = options.find((o) => o.value === value);

  return (
    <div
      className={`ui-select${fullWidth ? " ui-select--full" : ""}${className ? ` ${className}` : ""}${disabled ? " ui-select--disabled" : ""}`}
      ref={wrapRef}
    >
      <button
        type="button"
        ref={controlRef}
        role="combobox"
        className="ui-select-control"
        onClick={() => !disabled && setOpen((o) => !o)}
        onKeyDown={handleKeyDown}
        disabled={disabled}
        data-tooltip={title}
        aria-label={ariaLabel || title || placeholder}
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-controls={open ? listboxId : undefined}
        aria-activedescendant={activeDescendantId}
      >
        <span className={selected ? "ui-select-value" : "ui-select-placeholder"}>
          {selected ? selected.label : placeholder || ""}
        </span>
        <svg
          className={`ui-select-chevron${open ? " open" : ""}`}
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="2"
          strokeLinecap="round"
          strokeLinejoin="round"
          aria-hidden="true"
        >
          <path d="m6 9 6 6 6-6" />
        </svg>
      </button>

      {open &&
        !disabled &&
        menuRect &&
        createPortal(
          <ul
            id={listboxId}
            className={`ui-select-menu ui-select-menu--portaled${className ? ` ${className}` : ""}`}
            role="listbox"
            aria-label={ariaLabel || title || placeholder || "Options"}
            ref={menuRef}
            style={{
              position: "fixed",
              top: menuRect.top,
              left: menuRect.left,
              width: menuRect.width,
            }}
          >
            {options.map((opt, idx) => {
              const isSelected = opt.value === value;
              const isActive = idx === activeIndex;
              return (
                <li
                  key={opt.value}
                  id={getOptionId(idx)}
                  role="option"
                  aria-selected={isSelected}
                  aria-disabled={opt.disabled || undefined}
                >
                  <button
                    type="button"
                    tabIndex={-1}
                    className={`ui-select-option${isSelected ? " selected" : ""}`}
                    style={isActive && !isSelected ? { background: "var(--bg)" } : undefined}
                    disabled={opt.disabled}
                    onMouseEnter={() => !opt.disabled && setActiveIndex(idx)}
                    onMouseDown={(e) => e.preventDefault()}
                    onClick={() => {
                      if (opt.disabled) return;
                      onChange(opt.value);
                      closeAndFocusTrigger();
                    }}
                  >
                    <span
                      className="ui-select-check"
                      aria-hidden="true"
                      style={{ visibility: isSelected ? "visible" : "hidden" }}
                    >
                      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round">
                        <path d="M20 6 9 17l-5-5" />
                      </svg>
                    </span>
                    {opt.label}
                  </button>
                </li>
              );
            })}
          </ul>,
          document.body,
        )}
    </div>
  );
}