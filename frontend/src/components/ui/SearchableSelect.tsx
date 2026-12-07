import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import type { SelectOption } from "./Select";
import { useListboxNavigation } from "../../hooks/useListboxNavigation";

const LIVE_SEARCH_MIN_CHARS = 2;
const LIVE_SEARCH_DEBOUNCE_MS = 300;
const MAX_VISIBLE_OPTIONS = 40;

export default function SearchableSelect({
  value,
  onChange,
  options,
  onSearch,
  placeholder,
  ariaLabel,
  ariaInvalid,
  ariaDescribedBy,
  disabled,
  className,
  fullWidth,
}: {
  value: string;
  onChange: (value: string) => void;
  options: SelectOption[];
  onSearch: (query: string) => Promise<string[]>;
  placeholder?: string;
  ariaLabel?: string;
  /** Marks the field invalid for screen readers (e.g. a required field left empty). */
  ariaInvalid?: boolean;
  /** id of the element holding the error message, so it is read with the field. */
  ariaDescribedBy?: string;
  disabled?: boolean;
  className?: string;
  fullWidth?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [liveResults, setLiveResults] = useState<string[]>([]);
  const [loading, setLoading] = useState(false);
  const [searchFailed, setSearchFailed] = useState(false);
  const [menuRect, setMenuRect] = useState<{ top: number; left: number; width: number } | null>(
    null,
  );
  const wrapRef = useRef<HTMLDivElement>(null);
  const controlRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLUListElement>(null);
  const requestIdRef = useRef(0);

  const updateMenuRect = () => {
    const el = controlRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    setMenuRect({ top: rect.bottom + 6, left: rect.left, width: rect.width });
  };

  useLayoutEffect(() => {
    if (!open) return;
    updateMenuRect();
    inputRef.current?.focus();
  }, [open]);

  const closeAndRestoreFocus = useCallback(() => {
    setOpen(false);
    requestAnimationFrame(() => triggerRef.current?.focus());
  }, []);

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
        closeAndRestoreFocus();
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
  }, [open, closeAndRestoreFocus]);

  useEffect(() => {
    if (!open) return;
    const trimmed = query.trim();
    if (trimmed.length < LIVE_SEARCH_MIN_CHARS) {
      setLiveResults([]);
      setLoading(false);
      setSearchFailed(false);
      return;
    }
    setLoading(true);
    setSearchFailed(false);
    const myRequestId = ++requestIdRef.current;
    const timer = setTimeout(() => {
      onSearch(trimmed)
        .then((results) => {
          if (requestIdRef.current !== myRequestId) return; // stale
          setLiveResults(results);
          setLoading(false);
        })
        .catch(() => {
          if (requestIdRef.current !== myRequestId) return;
          setLiveResults([]);
          setLoading(false);
          setSearchFailed(true);
        });
    }, LIVE_SEARCH_DEBOUNCE_MS);
    return () => clearTimeout(timer);
  }, [open, query, onSearch]);

  const selected =
    options.find((o) => o.value === value) ??
    (value ? { value, label: value } : undefined);
  const trimmedQuery = query.trim().toLowerCase();

  const localMatches =
    trimmedQuery.length === 0
      ? options
      : options.filter((o) => {
          const labelMatch = o.label.toLowerCase().includes(trimmedQuery);
          const valueMatch = o.value.toLowerCase().includes(trimmedQuery);
          return labelMatch || valueMatch;
        });

  const seen = new Set(localMatches.map((o) => o.label.toLowerCase()));
  const mergedOptions: SelectOption[] = useMemo(
    () =>
      [
        ...localMatches,
        ...liveResults
          .filter((v) => !seen.has(v.toLowerCase()))
          .map((v) => ({ value: v, label: v })),
      ].slice(0, MAX_VISIBLE_OPTIONS),
    [localMatches, liveResults, seen],
  );

  const navItems = useMemo(
    () => mergedOptions.map((o) => ({ id: o.value, disabled: o.disabled, option: o })),
    [mergedOptions],
  );

  const handleSelectItem = useCallback(
    (item: (typeof navItems)[number]) => {
      onChange(item.id);
      setQuery("");
      closeAndRestoreFocus();
    },
    [onChange, closeAndRestoreFocus],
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
    onClose: closeAndRestoreFocus,
    onSelect: handleSelectItem,
    initialActiveId: trimmedQuery.length === 0 ? value || null : null,
  });

  const accessibleName = ariaLabel || placeholder || "Search options";

  return (
    <div
      className={`ui-select${fullWidth ? " ui-select--full" : ""}${className ? ` ${className}` : ""}${disabled ? " ui-select--disabled" : ""}`}
      ref={wrapRef}
    >
      <div
        ref={controlRef}
        className="ui-select-control ui-select-control--searchable"
        onClick={() => !disabled && !open && setOpen(true)}
      >
        {open ? (
          <input
            ref={inputRef}
            role="combobox"
            className="ui-select-search-input"
            type="text"
            value={query}
            aria-label={accessibleName}
            aria-invalid={ariaInvalid}
            aria-describedby={ariaDescribedBy}
            aria-autocomplete="list"
            aria-haspopup="listbox"
            aria-expanded={open}
            aria-controls={listboxId}
            aria-activedescendant={activeDescendantId}
            placeholder={selected?.label || placeholder || "Type to search…"}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={handleKeyDown}
            disabled={disabled}
          />
        ) : (
          <button
            ref={triggerRef}
            type="button"
            role="combobox"
            className="ui-select-search-trigger"
            disabled={disabled}
            aria-label={accessibleName}
            aria-invalid={ariaInvalid}
            aria-describedby={ariaDescribedBy}
            aria-haspopup="listbox"
            aria-expanded={false}
            onKeyDown={handleKeyDown}
          >
            <span className={selected ? "ui-select-value" : "ui-select-placeholder"}>
              {selected ? selected.label : placeholder || ""}
            </span>
          </button>
        )}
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
      </div>

      {open &&
        !disabled &&
        menuRect &&
        createPortal(
          <ul
            id={listboxId}
            className={`ui-select-menu ui-select-menu--portaled${className ? ` ${className}` : ""}`}
            role="listbox"
            aria-label={accessibleName}
            ref={menuRef}
            style={{
              position: "fixed",
              top: menuRect.top,
              left: menuRect.left,
              width: menuRect.width,
            }}
          >
            {loading && (
              <li className="ui-select-status" role="status">
                Searching ClinicalTrials.gov…
              </li>
            )}
            {!loading && searchFailed && (
              <li className="ui-select-status" role="status">
                Live search failed — showing local matches only.
              </li>
            )}
            {!loading && mergedOptions.length === 0 && (
              <li className="ui-select-status" role="status">
                No matching indication found.
              </li>
            )}
            {mergedOptions.map((opt, idx) => {
              const isSelected = opt.value === value;
              const isActive = idx === activeIndex;
              return (
                <li
                  key={opt.value}
                  id={getOptionId(idx)}
                  role="option"
                  aria-selected={isSelected}
                >
                  <button
                    type="button"
                    tabIndex={-1}
                    className={`ui-select-option${isSelected ? " selected" : ""}`}
                    style={isActive && !isSelected ? { background: "var(--bg)" } : undefined}
                    onMouseEnter={() => setActiveIndex(idx)}
                    onMouseDown={(e) => e.preventDefault()}
                    onClick={() => {
                      onChange(opt.value);
                      setQuery("");
                      closeAndRestoreFocus();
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