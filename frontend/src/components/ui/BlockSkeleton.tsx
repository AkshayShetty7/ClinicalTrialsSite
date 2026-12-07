import type { CSSProperties } from "react";

import "../../styles/skeleton.css";

/** Same varied widths TableSkeleton uses, so text lines don't look ruled. */
const WIDTHS = [92, 78, 85, 64, 88, 72, 58];

/**
 * One shimmering bar. Uses the TableSkeleton bar class, so it shares the
 * table-skeleton-shimmer animation and its reduced-motion rule.
 */
export function SkeletonBar({
  width = "100%",
  height,
  radius,
  className = "",
  style,
}: {
  width?: number | string;
  height?: number | string;
  radius?: number | string;
  className?: string;
  style?: CSSProperties;
}) {
  return (
    <span
      className={`table-skeleton-bar skeleton-bar ${className}`.trim()}
      style={{ width, height, borderRadius: radius, ...style }}
      aria-hidden="true"
    />
  );
}

/**
 * Screen-reader contract shared by the skeletons: with a `label` the
 * placeholder announces itself as a loading status; without one it is
 * decorative (use that when a parent already carries the status).
 */
export function skeletonA11y(label?: string) {
  return label
    ? ({ role: "status", "aria-label": label, "aria-busy": true } as const)
    : ({ "aria-hidden": true } as const);
}

export type BlockSkeletonVariant = "text" | "kpis" | "bars" | "list" | "map" | "media";

/**
 * Shaped placeholder for a block of content while it loads (UI improvement
 * plan, item 10). Pick the variant that matches what will appear:
 *
 * - `text`:  a paragraph (optional heading line), e.g. an AI summary
 * - `kpis`:  a row of KPI tiles (label / value / hint)
 * - `bars`:  labelled score bars, e.g. a score breakdown
 * - `list`:  accordion / list rows with a badge, title and meta
 * - `map`:   a map panel with a few marker dots
 * - `media`: a plain block for a chart, image or embedded document
 */
export default function BlockSkeleton({
  variant = "text",
  lines = 3,
  count = 4,
  heading = false,
  height,
  caption,
  label,
  className = "",
}: {
  variant?: BlockSkeletonVariant;
  /** `text`: number of paragraph lines. */
  lines?: number;
  /** `kpis` / `bars` / `list`: number of tiles or rows. */
  count?: number;
  /** `text` / `bars`: show a heading line above. */
  heading?: boolean;
  /** `map` / `media`: block height (px or CSS length). */
  height?: number | string;
  /** `map` / `media`: short visible caption, e.g. "Loading site map…". */
  caption?: string;
  /** Accessible loading label. Omit when a parent already announces loading. */
  label?: string;
  className?: string;
}) {
  const a11y = skeletonA11y(label);

  if (variant === "kpis") {
    return (
      <div className={`skeleton-kpis ${className}`.trim()} {...a11y}>
        {Array.from({ length: count }).map((_, i) => (
          <div className="skeleton-kpi" key={i}>
            <SkeletonBar width="55%" height={9} />
            <SkeletonBar width={`${30 + ((i * 13) % 25)}%`} height={20} />
            <SkeletonBar width="70%" height={9} />
          </div>
        ))}
      </div>
    );
  }

  if (variant === "bars") {
    return (
      <div className={`skeleton-bars ${className}`.trim()} {...a11y}>
        {heading && <SkeletonBar width="34%" height={13} className="skeleton-heading" />}
        {Array.from({ length: count }).map((_, i) => (
          <div className="skeleton-bars-row" key={i}>
            <div className="skeleton-bars-head">
              <SkeletonBar width={`${28 + ((i * 11) % 22)}%`} height={9} />
              <SkeletonBar width={26} height={9} />
            </div>
            <SkeletonBar width={`${WIDTHS[i % WIDTHS.length]}%`} height={7} radius={999} />
          </div>
        ))}
      </div>
    );
  }

  if (variant === "list") {
    return (
      <div className={`skeleton-list ${className}`.trim()} {...a11y}>
        {Array.from({ length: count }).map((_, i) => (
          <div className="skeleton-list-row" key={i}>
            <SkeletonBar width={64} height={20} radius={999} />
            <div className="skeleton-list-main">
              <SkeletonBar width={`${42 + ((i * 17) % 30)}%`} height={11} />
              <SkeletonBar width={`${24 + ((i * 7) % 18)}%`} height={9} />
            </div>
            <SkeletonBar width={44} height={11} />
            <SkeletonBar width={14} height={14} radius={4} />
          </div>
        ))}
      </div>
    );
  }

  if (variant === "map" || variant === "media") {
    return (
      <div
        className={`skeleton-media ${variant === "map" ? "skeleton-map" : ""} ${className}`.trim()}
        style={{ height: height ?? (variant === "map" ? 420 : 240) }}
        {...a11y}
      >
        <SkeletonBar width="100%" height="100%" radius="inherit" className="skeleton-media-fill" />
        {variant === "map" && (
          <span className="skeleton-map-pins" aria-hidden="true">
            {/* Fixed positions, so the placeholder doesn't jump between renders. */}
            {[
              [22, 38, 14],
              [31, 52, 10],
              [47, 30, 18],
              [55, 61, 12],
              [68, 44, 16],
              [76, 27, 10],
              [40, 70, 12],
            ].map(([x, y, r]) => (
              <i key={`${x}-${y}`} style={{ left: `${x}%`, top: `${y}%`, width: r, height: r }} />
            ))}
          </span>
        )}
        {caption && <span className="skeleton-media-caption">{caption}</span>}
      </div>
    );
  }

  // text
  return (
    <div className={`skeleton-text ${className}`.trim()} {...a11y}>
      {heading && <SkeletonBar width="38%" height={14} className="skeleton-heading" />}
      {Array.from({ length: lines }).map((_, i) => (
        <SkeletonBar
          key={i}
          height={10}
          width={i === lines - 1 && lines > 1 ? "58%" : `${WIDTHS[i % WIDTHS.length]}%`}
        />
      ))}
    </div>
  );
}
