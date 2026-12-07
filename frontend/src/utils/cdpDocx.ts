/**
 * Final CDP Report as a Word document (UI-052). Same sections and order as the
 * PDF export, built with the in-house docx writer (no extra dependency). Uses
 * the plan data as shown on screen, so user edits are included.
 */
import { COUNTRY_METRICS } from "../constants/cdp";
import { loadSession } from "../services/authStorage";
import { DISCLAIMER, fileSlug, objectiveLabels, studyRows, type CdpPlanReport } from "./cdpExports";
import { formatDate } from "./cdpPlanning";
import { buildDocx, type DocxBlock } from "./docxWriter";
import { downloadBlob } from "./xlsxWriter";

const dash = (v: unknown) => (v === null || v === undefined || v === "" ? "—" : String(v));

export function buildCdpDocxBlocks(r: CdpPlanReport): DocxBlock[] {
  const cdp = r.cdp;
  const p = cdp.profile;
  const obj = objectiveLabels(cdp);
  const blocks: DocxBlock[] = [
    { type: "title", text: "Final Clinical Development Plan Report" },
    {
      type: "paragraph",
      muted: true,
      runs: [{ text: [p.studyName, p.indication, p.phase].filter(Boolean).join(" · ") + ` · Generated ${new Date().toLocaleString()}` }],
    },

    { type: "heading", level: 1, text: "1. Executive Summary" },
    { type: "paragraph", shaded: true, runs: [{ text: r.summary?.summary ?? "An AI executive summary is not available." }] },
  ];
  if (r.summary?.keyPoints?.length) blocks.push({ type: "bullets", items: r.summary.keyPoints });

  blocks.push({ type: "heading", level: 1, text: "2. Evidence Gap Summary" });
  if (r.gaps) {
    blocks.push(
      { type: "paragraph", runs: [{ text: r.gaps.summary }] },
      { type: "heading", level: 2, text: "Existing evidence" },
      { type: "table", headers: ["Evidence", "Status"], widths: [3, 1], rows: r.gaps.evidence.map((e) => [e.label, e.status]) },
      { type: "heading", level: 2, text: "Gaps and recommended actions" },
      {
        type: "table",
        headers: ["Gap", "Category", "Severity", "Recommended action"],
        widths: [3, 1.6, 1, 4],
        rows: r.gaps.gaps.map((g) => [g.title, g.category, g.severity, g.recommendation]),
      },
    );
  } else {
    blocks.push({ type: "paragraph", runs: [{ text: "Not assessed." }] });
  }

  blocks.push(
    { type: "heading", level: 1, text: "3. Study Summary" },
    { type: "table", headers: ["Item", "Value"], widths: [1, 3], rows: studyRows(cdp).map(([k, v]) => [k, dash(v)]) },
    { type: "heading", level: 1, text: "4. Strategic Objectives" },
    obj.length ? { type: "bullets", items: obj } : { type: "paragraph", runs: [{ text: "Balanced (none selected)" }] },
    { type: "heading", level: 1, text: "5. Country Strategy" },
  );
  if (r.countries.length) {
    blocks.push({
      type: "table",
      headers: ["Country", "Score", ...COUNTRY_METRICS.map((m) => `${m.label}${m.inverted ? " ↓" : ""}`)],
      widths: [2, 1, ...COUNTRY_METRICS.map(() => 1)],
      rows: r.countries.map((c) => [c.country, String(c.overallScore), ...COUNTRY_METRICS.map((m) => String(c[m.key].score))]),
    });
    blocks.push({ type: "heading", level: 2, text: "Rationale" });
    blocks.push({
      type: "bullets",
      items: r.countries.map((c) => [{ text: `${c.country}: `, bold: true }, { text: c.rationale }]),
    });
  } else {
    blocks.push({ type: "paragraph", runs: [{ text: "No country strategy." }] });
  }

  blocks.push({ type: "heading", level: 1, text: "6. Enrollment Forecast" });
  if (r.plan) {
    const plan = r.plan;
    blocks.push(
      {
        type: "paragraph",
        runs: [
          { text: plan.achievable ? "Achievable" : "At risk", bold: true },
          { text: `: projected ${plan.projectedTotal} of ${plan.target} patients (${plan.probability}% planning confidence).` },
        ],
      },
      {
        type: "table",
        headers: ["Country", "Sites", "Patients", "Capacity", "Share"],
        widths: [2, 1, 1, 1, 1],
        rows: plan.perCountry.map((c) => [
          c.country,
          String(c.sites),
          String(c.patients),
          String(c.capacity),
          `${plan.target ? Math.round((c.patients / plan.target) * 100) : 0}%`,
        ]),
      },
    );
  } else {
    blocks.push({ type: "paragraph", runs: [{ text: "No enrollment plan." }] });
  }

  blocks.push(
    { type: "heading", level: 1, text: "7. Milestones & Decision Points" },
    {
      type: "table",
      headers: ["Milestone", "Forecast", "Plan", "Status", "Go / No-Go", "Decision note", "Success criteria"],
      widths: [2, 1.2, 1.2, 1, 1, 2.5, 2.5],
      rows: r.milestones.map((m) => [
        m.label,
        formatDate(m.date),
        formatDate(m.plannedDate),
        m.status,
        m.decision,
        m.decisionNote,
        m.successCriteria,
      ]),
    },
    { type: "heading", level: 1, text: "8. Key Risks" },
  );
  if (r.risks.length) {
    blocks.push({
      type: "table",
      headers: ["Category", "Risk", "Severity", "Mitigation"],
      widths: [1.2, 4, 1, 3.5],
      rows: r.risks.map((k) => [k.category, `${k.title}\n${k.detail}`, k.severity, k.mitigation]),
    });
  } else {
    blocks.push({ type: "paragraph", runs: [{ text: "No material risks identified." }] });
  }

  blocks.push(
    { type: "heading", level: 1, text: "9. AI Recommendations" },
    r.recommendations.length ? { type: "bullets", items: r.recommendations } : { type: "paragraph", runs: [{ text: "None." }] },
    { type: "paragraph", muted: true, runs: [{ text: DISCLAIMER, italic: true }] },
  );
  return blocks;
}

export function exportCdpDocx(r: CdpPlanReport): void {
  const u = loadSession()?.user;
  const blob = buildDocx(buildCdpDocxBlocks(r), {
    title: `Final CDP Report — ${r.cdp.profile.studyName || r.cdp.profile.indication || "Plan"}`,
    author: u?.name || u?.username || "",
  });
  downloadBlob(blob, `cdp-report_${fileSlug(r.cdp)}_${new Date().toISOString().slice(0, 10)}.docx`);
}
