import { SkeletonBar, skeletonA11y } from "./BlockSkeleton";

import "../../styles/skeleton.css";

/**
 * Shaped placeholder for a card, or a grid of cards, while they load (UI
 * improvement plan, item 10). Configure the parts so it matches the real
 * card: e.g. a site card has a rank badge, name, score, a few badges and
 * action buttons.
 *
 * Pass the real grid class (`gridClassName="runner-grid"`) so the
 * placeholders take exactly the columns the loaded cards will.
 */
export default function CardSkeleton({
  count = 1,
  rank = false,
  score = false,
  subtitle = true,
  badges = 0,
  facts = 0,
  lines = 2,
  bars = 0,
  actions = 0,
  mediaHeight,
  hero = false,
  gridClassName = "skeleton-card-grid",
  label,
  className = "",
}: {
  /** How many cards to show. */
  count?: number;
  /** "#n" rank pill before the title (site cards). */
  rank?: boolean;
  /** Score block at the top right. */
  score?: boolean;
  /** Second, shorter line under the title. */
  subtitle?: boolean;
  /** Row of badge pills under the header. */
  badges?: number;
  /** Small label / value pairs in a two-column grid (e.g. "Sites needed: 4"). */
  facts?: number;
  /** Body text lines. */
  lines?: number;
  /** Labelled score bars in the body. */
  bars?: number;
  /** Buttons along the bottom. */
  actions?: number;
  /** Optional chart / map block inside the card. */
  mediaHeight?: number;
  /** Larger first card (e.g. the #1 site above the grid). */
  hero?: boolean;
  /** Grid wrapper class; use the real list's grid class to match columns. */
  gridClassName?: string;
  /** Accessible loading label. Omit when a parent already announces loading. */
  label?: string;
  className?: string;
}) {
  return (
    <div className={gridClassName} {...skeletonA11y(label)}>
      {Array.from({ length: count }).map((_, i) => (
        <div
          key={i}
          className={`skeleton-card${hero && i === 0 ? " skeleton-card--hero" : ""} ${className}`.trim()}
        >
          <div className="skeleton-card-head">
            {rank && <SkeletonBar width={30} height={22} radius={999} />}
            <div className="skeleton-card-title">
              <SkeletonBar width={`${55 + ((i * 13) % 30)}%`} height={hero && i === 0 ? 16 : 13} />
              {subtitle && <SkeletonBar width={`${30 + ((i * 9) % 20)}%`} height={9} />}
            </div>
            {score && <SkeletonBar width={hero && i === 0 ? 56 : 44} height={hero && i === 0 ? 30 : 24} radius={8} />}
          </div>

          {badges > 0 && (
            <div className="skeleton-card-badges">
              {Array.from({ length: badges }).map((_, b) => (
                <SkeletonBar key={b} width={56 + ((b * 23 + i * 7) % 40)} height={18} radius={999} />
              ))}
            </div>
          )}

          {facts > 0 && (
            <div className="skeleton-card-facts">
              {Array.from({ length: facts }).map((_, f) => (
                <div key={f} className="skeleton-card-fact">
                  <SkeletonBar width="60%" height={8} />
                  <SkeletonBar width={`${35 + ((f * 17 + i * 5) % 30)}%`} height={14} />
                </div>
              ))}
            </div>
          )}

          {mediaHeight !== undefined && (
            <SkeletonBar width="100%" height={mediaHeight} radius={8} />
          )}

          {lines > 0 && (
            <div className="skeleton-card-lines">
              {Array.from({ length: lines }).map((_, l) => (
                <SkeletonBar key={l} height={9} width={l === lines - 1 && lines > 1 ? "62%" : `${88 - ((l * 9 + i * 5) % 20)}%`} />
              ))}
            </div>
          )}

          {bars > 0 && (
            <div className="skeleton-card-bars">
              {Array.from({ length: bars }).map((_, b) => (
                <div key={b} className="skeleton-bars-row">
                  <div className="skeleton-bars-head">
                    <SkeletonBar width={`${30 + ((b * 13) % 25)}%`} height={8} />
                    <SkeletonBar width={22} height={8} />
                  </div>
                  <SkeletonBar width={`${55 + ((b * 17 + i * 11) % 40)}%`} height={6} radius={999} />
                </div>
              ))}
            </div>
          )}

          {actions > 0 && (
            <div className="skeleton-card-actions">
              {Array.from({ length: actions }).map((_, a) => (
                <SkeletonBar key={a} width={a === 0 ? 96 : 76} height={28} radius={8} />
              ))}
            </div>
          )}
        </div>
      ))}
    </div>
  );
}
