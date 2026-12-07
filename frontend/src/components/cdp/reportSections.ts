/** Sections of the Final CDP Report, in order (UI-057). Keys match the backend's comment sections. */
export const REPORT_SECTIONS = [
  { key: "summary", n: 1, title: "Executive Summary" },
  { key: "evidence", n: 2, title: "Evidence Gap Summary" },
  { key: "study", n: 3, title: "Study Summary" },
  { key: "objectives", n: 4, title: "Strategic Objectives" },
  { key: "countries", n: 5, title: "Country Strategy" },
  { key: "enrollment", n: 6, title: "Enrollment Forecast" },
  { key: "milestones", n: 7, title: "Milestones & Decision Points" },
  { key: "risks", n: 8, title: "Key Risks" },
  { key: "recommendations", n: 9, title: "AI Recommendations" },
] as const;

export type ReportSectionKey = (typeof REPORT_SECTIONS)[number]["key"];

export const sectionTitle = (key: string) => REPORT_SECTIONS.find((s) => s.key === key)?.title ?? key;

/** Which report section an edited-text key (utils/cdpEdits) belongs to. */
export function sectionForEditKey(editKey: string): ReportSectionKey | null {
  if (editKey === "summary") return "summary";
  if (editKey === "gapsSummary" || editKey.startsWith("gap:")) return "evidence";
  if (editKey.startsWith("country:")) return "countries";
  return null;
}
