import { useState } from "react";
import type { MapSiteRow } from "../../types";

/**
 * Explains missing or estimated map data (backend warnings), and calls out
 * the case where no site has a patient estimate, which otherwise just shows
 * as rows of zeros.
 */
export default function MapDataNotice({
  warnings,
  sites,
  context = "map",
}: {
  warnings: string[] | undefined;
  sites: MapSiteRow[];
  /** "planner" adds what this means for site combinations. */
  context?: "map" | "planner";
}) {
  const [open, setOpen] = useState(false);
  const list = [...new Set(warnings ?? [])];
  const noPatients = sites.length > 0 && sites.every((s) => (s.grossEligiblePatients ?? 0) === 0);
  // Only shown when it explains something visible (every site at 0 patients);
  // the general "some figures are estimated" note is not shown.
  if (!noPatients) return null;

  // The prevalence warning is the one that explains zeros; show it first.
  const prevalence = list.filter((w) => /prevalence/i.test(w));
  const others = list.filter((w) => !/prevalence/i.test(w));

  return (
    <div className={`shell-notice map-data-notice${noPatients ? " map-data-notice--warn" : ""}`} role="status">
      <div className="notice-text">
        {noPatients ? (
          <>
            <strong>No patient estimates for these sites.</strong>{" "}
            {prevalence[0] ??
              "There's no prevalence figure for this indication in this country, so eligible and available patients are 0."}
            {context === "planner" && " Combinations need patient numbers, so none can be built for this country yet."}
            <span className="map-data-notice-tip">
              {" "}Try the indication's standard name from the indication list, or pick another country.
            </span>
          </>
        ) : (
          <strong>Some figures are estimated or unavailable.</strong>
        )}
        {(noPatients ? others : list).length > 0 && (
          <>
            {" "}
            <button type="button" className="hub-link" aria-expanded={open} onClick={() => setOpen((v) => !v)}>
              {open ? "Hide details" : `Details (${(noPatients ? others : list).length})`}
            </button>
            {open && (
              <ul className="map-data-notice-list">
                {(noPatients ? others : list).map((w) => (
                  <li key={w}>{w}</li>
                ))}
              </ul>
            )}
          </>
        )}
      </div>
    </div>
  );
}
