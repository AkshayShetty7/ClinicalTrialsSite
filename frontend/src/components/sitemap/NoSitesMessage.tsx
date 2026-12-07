import type { ReactNode } from "react";
import EmptyState from "../ui/EmptyState";
import { AppIcon } from "../ui/Icons";

/** Same "no sites" message on every map step (Global, Details, Combination Planner). */
export default function NoSitesMessage({
  country,
  hint,
  title,
  icon = <AppIcon name="map" />,
}: {
  country?: string;
  hint?: string;
  /** Overrides the default "No sites available in …" heading. */
  title?: string;
  icon?: ReactNode;
}) {
  return (
    <div className="no-sites-message" role="status">
      <EmptyState
        icon={icon}
        title={title ?? (country ? `No sites available in ${country}` : "No sites available")}
        detail={hint ?? "No live ClinicalTrials.gov sites were found for this indication here. Try another country."}
      />
    </div>
  );
}