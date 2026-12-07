import { useEffect, useState } from "react";
import { fetchMeta } from "../../services/meta.service";
import { fetchSources } from "../../services/ingestion.service";
import type { MetaResponse } from "../../types";
import type { DataSourceStatus } from "../../types/ingestion";
import CountUp from "../ui/CountUp";

interface StatItem {
  label: string;
  value: number;
  sub?: string;
}

/**
 * Builds the headline stats only from numbers the backend returned. A failed
 * request or a fallback indication list drops that stat instead of showing a
 * made-up figure, and a zero count is never shown.
 */
function deriveStats(meta: MetaResponse | null, sources: DataSourceStatus[] | null): StatItem[] {
  const items: StatItem[] = [];
  if (meta && meta.indicationsSource !== "fallback") {
    items.push({ label: "Indications covered", value: new Set(meta.indications).size });
  }
  if (meta) {
    const countries = new Set(meta.regionOptions.map((r) => r.country).filter(Boolean));
    items.push({ label: "Countries covered", value: countries.size });
  }
  if (sources) {
    const live = sources.filter((s) => s.kind === "live").length;
    items.push({ label: "Data sources", value: sources.length, sub: `${live} live` });
  }
  return items.filter((i) => i.value > 0);
}

export default function LandingStats() {
  const [items, setItems] = useState<StatItem[] | null>(null);

  useEffect(() => {
    let alive = true;
    Promise.allSettled([fetchMeta(), fetchSources()]).then(([meta, sources]) => {
      if (!alive) return;
      setItems(
        deriveStats(
          meta.status === "fulfilled" ? meta.value : null,
          sources.status === "fulfilled" ? sources.value : null,
        ),
      );
    });
    return () => {
      alive = false;
    };
  }, []);

  if (!items || items.length === 0) return null;

  return (
    <dl className="landing-stats" aria-label="Platform coverage">
      {items.map((it) => (
        <div className="landing-stat" key={it.label}>
          <dt>{it.label}</dt>
          <dd>
            <CountUp value={it.value} />
          </dd>
          {it.sub && <p className="landing-stat-sub">{it.sub}</p>}
        </div>
      ))}
    </dl>
  );
}