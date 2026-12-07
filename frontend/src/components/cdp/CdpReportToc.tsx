import { useEffect, useState } from "react";
import { useWorkflowStore } from "../../store/workflowStore";
import type { ReportCommentsApi } from "../../hooks/useReportComments";
import { REPORT_SECTIONS, sectionForEditKey } from "./reportSections";
import { AppIcon } from "../ui/Icons";

/** Scrolls to a report section and moves keyboard focus to its heading. */
export function goToSection(n: number) {
  const section = document.getElementById(`cdp-report-${n}`);
  if (!section) return;
  const reduce = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
  section.scrollIntoView({ behavior: reduce ? "auto" : "smooth", block: "start" });
  document.getElementById(`cdp-report-${n}-title`)?.focus({ preventScroll: true });
}

/**
 * Sticky "Contents" bar for the Final CDP Report (UI-057): jump links, the
 * section currently on screen highlighted, and small badges for edited text,
 * open comments and high risks. A dropdown replaces it on narrow screens.
 */
export default function CdpReportToc({ comments, highRisks }: { comments: ReportCommentsApi; highRisks: number }) {
  const [current, setCurrent] = useState(1);
  const editedSections = useWorkflowStore((s) => {
    const set = new Set<string>();
    Object.keys(s.aiOriginals).forEach((k) => {
      const sec = sectionForEditKey(k);
      if (sec) set.add(sec);
    });
    if (Object.keys(s.milestoneOverrides).length) set.add("milestones");
    return [...set].sort().join(",");
  });

  useEffect(() => {
    const els = REPORT_SECTIONS.map((s) => document.getElementById(`cdp-report-${s.n}`)).filter(
      (e): e is HTMLElement => !!e,
    );
    if (!("IntersectionObserver" in window) || els.length === 0) return;
    const visible = new Map<number, boolean>();
    const obs = new IntersectionObserver(
      (entries) => {
        for (const e of entries) visible.set(Number(e.target.id.replace("cdp-report-", "")), e.isIntersecting);
        const first = [...visible.entries()].filter(([, v]) => v).map(([n]) => n).sort((a, b) => a - b)[0];
        if (first) setCurrent(first);
      },
      { rootMargin: "-15% 0px -70% 0px" },
    );
    els.forEach((el) => obs.observe(el));
    return () => obs.disconnect();
  }, []);

  const badges = (key: string): Badge[] => {
    const out: Badge[] = [];
    if (editedSections.split(",").includes(key)) out.push({ kind: "edited" });
    const c = comments.enabled ? comments.openCount(key) : 0;
    if (c) out.push({ kind: "comments", count: c });
    if (key === "risks" && highRisks) out.push({ kind: "risks", count: highRisks });
    return out;
  };

  return (
    <nav className="cdp-report-toc-bar" id="cdp-report-top" aria-label="Report contents">
      <span className="cdp-toc-label">Contents</span>
      <ol className="cdp-report-toc">
        {REPORT_SECTIONS.map((s) => {
          const b = badges(s.key);
          return (
            <li key={s.key}>
              <a
                href={`#cdp-report-${s.n}`}
                className={`cdp-toc-link${current === s.n ? " cdp-toc-link--current" : ""}`}
                aria-current={current === s.n ? "location" : undefined}
                onClick={(e) => {
                  e.preventDefault(); // the app uses the URL hash for routing
                  setCurrent(s.n);
                  goToSection(s.n);
                }}
              >
                <span className="cdp-toc-num">{s.n}</span> {s.title}
                {b.length > 0 && (
                  <span className="cdp-toc-badges" aria-label={describe(b)}>
                    {b.map((x) => (
                      <span key={x.kind} className="cdp-toc-badge" aria-hidden="true">
                        <AppIcon name={x.kind === "edited" ? "edit" : x.kind === "comments" ? "message" : "alert"} />
                        {x.count ?? ""}
                      </span>
                    ))}
                  </span>
                )}
              </a>
            </li>
          );
        })}
      </ol>
      <label className="cdp-toc-select-wrap">
        <span className="sr-only">Jump to section</span>
        <select
          className="cdp-toc-select"
          value={current}
          onChange={(e) => {
            const n = Number(e.target.value);
            setCurrent(n);
            goToSection(n);
          }}
        >
          {REPORT_SECTIONS.map((s) => (
            <option key={s.key} value={s.n}>
              {s.n}. {s.title}
            </option>
          ))}
        </select>
      </label>
    </nav>
  );
}

type Badge = { kind: "edited" | "comments" | "risks"; count?: number };

function describe(badges: Badge[]): string {
  return badges
    .map((b) => (b.kind === "edited" ? "edited" : b.kind === "comments" ? `${b.count} open comments` : `${b.count} high risks`))
    .join(", ");
}