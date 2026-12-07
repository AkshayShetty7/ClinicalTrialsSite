import {
  useId,
  useRef,
  useState,
  type CSSProperties,
  type KeyboardEvent as ReactKeyboardEvent,
  type ReactNode,
} from "react";
import { createPortal } from "react-dom";

type TooltipTag = "span" | "div" | "td" | "th" | "button" | "a" | "label";

const NON_INTERACTIVE_TAGS: ReadonlySet<TooltipTag> = new Set([
  "span",
  "div",
  "td",
  "th",
]);

export default function Tooltip({
  text,
  children,
  as: Tag = "span",
  className,
  style,
  elementRef,
  tabIndex,
  onKeyDown,
  ...rest
}: {
  text?: string | null;
  children?: ReactNode;
  as?: TooltipTag;
  className?: string;
  style?: CSSProperties;
  elementRef?:
    | { current: HTMLElement | null }
    | ((node: HTMLElement | null) => void);
  tabIndex?: number;
  onKeyDown?: (e: ReactKeyboardEvent<HTMLElement>) => void;
  [key: string]: any;
}) {
  const tooltipId = useId();
  const [open, setOpen] = useState(false);
  const [pos, setPos] = useState<{
    top: number;
    left: number;
    flip: boolean;
  } | null>(null);
  const ref = useRef<HTMLElement>(null);
  const FLIP_THRESHOLD = 48;

  function setRefs(node: HTMLElement | null) {
    ref.current = node;
    if (typeof elementRef === "function") {
      elementRef(node);
    } else if (elementRef) {
      elementRef.current = node;
    }
  }

  function show() {
    if (!text) return;
    const el = ref.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    const flip = rect.top < FLIP_THRESHOLD;
    setPos({
      top: flip ? rect.bottom + 8 : rect.top - 8,
      left: rect.left + rect.width / 2,
      flip,
    });
    setOpen(true);
  }

  function hide() {
    setOpen(false);
  }

  function handleKeyDown(e: ReactKeyboardEvent<HTMLElement>) {
    if (open && e.key === "Escape") {
      e.stopPropagation();
      hide();
    }
    onKeyDown?.(e);
  }

  const resolvedTabIndex =
    tabIndex !== undefined
      ? tabIndex
      : text && NON_INTERACTIVE_TAGS.has(Tag)
        ? 0
        : undefined;

  return (
    <Tag
      ref={setRefs as any}
      className={className}
      style={style}
      tabIndex={resolvedTabIndex}
      aria-describedby={open && text ? tooltipId : undefined}
      onMouseEnter={show}
      onMouseLeave={hide}
      onFocus={show}
      onBlur={hide}
      onKeyDown={handleKeyDown}
      {...rest}
    >
      {children}
      {open &&
        text &&
        pos &&
        createPortal(
          <div
            id={tooltipId}
            className="app-tooltip"
            role="tooltip"
            style={{
              position: "fixed",
              top: pos.top,
              left: pos.left,
              transform: pos.flip
                ? "translate(-50%, 0)"
                : "translate(-50%, -100%)",
            }}
          >
            {text}
          </div>,
          document.body,
        )}
    </Tag>
  );
}