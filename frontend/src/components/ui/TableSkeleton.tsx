const WIDTH_PATTERN = [92, 62, 78, 45, 84, 58, 70];

export default function TableSkeleton({
  columns = 5,
  rows = 6,
  label,
  decorative = false,
}: {
  columns?: number;
  rows?: number;
  label?: string;
  /** Hide from screen readers when a parent already announces the loading state. */
  decorative?: boolean;
}) {
  const a11y = decorative
    ? ({ "aria-hidden": true } as const)
    : ({ role: "status", "aria-label": label ?? "Loading table data" } as const);
  return (
    <div className="table-skeleton" {...a11y}>
      {Array.from({ length: rows }).map((_, r) => (
        <div className="table-skeleton-row" key={r}>
          {Array.from({ length: columns }).map((_, c) => (
            // Each column gets an equal cell; the bar width is a share of its cell,
            // so many columns can't add up to more than the row and overflow.
            <span key={c} className="table-skeleton-cell">
              <span
                className="table-skeleton-bar"
                style={{ width: `${WIDTH_PATTERN[(r + c) % WIDTH_PATTERN.length]}%` }}
              />
            </span>
          ))}
        </div>
      ))}
    </div>
  );
}
