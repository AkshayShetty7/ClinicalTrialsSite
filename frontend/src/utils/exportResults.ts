/**
 * Exports for the Ranking and Risk Register steps (UI-047).
 *
 * Excel: a real .xlsx with one sheet per table plus a "Study details" sheet
 * (parameters, filters, export date/user, data-source notes).
 * PDF: a printable HTML report sent to the browser print dialog through a hidden
 * iframe in the same window (no new window or pop-up); the user picks "Save as
 * PDF" there. Same approach as the Recommendation report.
 */
import type { RankingRow, RiskAssessmentRow, RiskRecord, TrialForm } from "../types";
import { loadSession } from "../services/authStorage";
import { buildXlsx, downloadBlob, type XlsxCell, type XlsxSheet } from "./xlsxWriter";
import { printHtmlInFrame } from "./printHtml";

export interface ExportContext {
  form: TrialForm;
  /** Country the analysis was run for. */
  country: string;
  /** Status filter label as shown on screen, e.g. "Recruiting" or "All statuses". */
  statusFilterLabel: string;
  /** Rows on screen vs total rows before filtering. */
  shown: number;
  total: number;
  /** Sort order applied on screen, e.g. "Score (descending)". */
  sortLabel?: string;
  /** Search text applied on screen. */
  search?: string;
  /** Score weights used, e.g. "Recruitment 35%, … (default)". */
  weightsLabel?: string;
}

/* --------------------------------- helpers --------------------------------- */

function statusLabel(status: string | null | undefined): string {
  if (!status) return "Unknown";
  if (status.toUpperCase() === "NOT_YET_RECRUITING") return "Recruiting not yet started";
  return status
    .toLowerCase()
    .split("_")
    .map((w) => (w[0]?.toUpperCase() ?? "") + w.slice(1))
    .join(" ");
}

function dataSourceLabel(src: string | undefined): string {
  if (src === "excel") return "Site dataset";
  if (src === "live") return "Live";
  if (src === "llm-estimated") return "AI estimate";
  return "";
}

const yesNo = (b: boolean | undefined) => (b ? "Yes" : "No");

/** Matches the labels shown in the on-screen risk register. */
function riskRecordOverall(r: RiskRecord): string {
  if (r.category === "Data Availability") return "Unassessed";
  if (r.likelihood === "Low" && r.impact === "Low") return "No Risk";
  return r.overallRisk;
}

function exportedBy(): string {
  const u = loadSession()?.user;
  return u?.name || u?.username || "";
}

function slug(s: string): string {
  return (
    s
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, 40) || "export"
  );
}

function fileName(kind: string, ctx: ExportContext, ext: string): string {
  const date = new Date().toISOString().slice(0, 10);
  return `${kind}_${slug(ctx.form.indication)}_${slug(ctx.country)}_${date}.${ext}`;
}

function filterNote(ctx: ExportContext): string {
  const search = ctx.search ? `, search "${ctx.search}"` : "";
  return ctx.shown === ctx.total
    ? `${ctx.statusFilterLabel}${search} (${ctx.total} sites)`
    : `${ctx.statusFilterLabel}${search}: ${ctx.shown} of ${ctx.total} sites exported`;
}

/* ------------------------------ sheet builders ----------------------------- */

function studySheet(ctx: ExportContext, extraNotes: string[]): XlsxSheet {
  const f = ctx.form;
  const rows: XlsxCell[][] = [
    ["Exported", new Date().toLocaleString()],
    ["Exported by", exportedBy()],
    ["Indication", f.indication],
    ["Phase", f.phase],
    ["Target enrolment", f.sampleSize === "" ? "" : f.sampleSize],
    ["Duration (months)", f.durationMonths === "" ? "" : f.durationMonths],
    ["Budget tier", f.budgetTier],
    ["Regions", f.regions.join(", ")],
    ["Age groups", f.ageGroups.join(", ")],
    ["Country analysed", ctx.country],
    ["Status filter", filterNote(ctx)],
    ...(ctx.search ? [["Search", ctx.search] as XlsxCell[]] : []),
    ...(ctx.sortLabel ? [["Sorted by", ctx.sortLabel] as XlsxCell[]] : []),
    ...(ctx.weightsLabel ? [["Score weights", ctx.weightsLabel] as XlsxCell[]] : []),
    [
      "Site status",
      "Trial status per site comes from ClinicalTrials.gov at the time of the analysis.",
    ],
    [
      "Data source column",
      "'Site dataset' = values from the site dataset; 'Live' = live registry data; 'AI estimate' = estimated by the AI model where no site data was available.",
    ],
    ...extraNotes.map((n): XlsxCell[] => ["Note", n]),
  ];
  return {
    name: "Study details",
    columns: [
      { header: "Item", width: 22 },
      { header: "Value", width: 90 },
    ],
    rows,
    table: false,
  };
}

function rankingSheet(rows: RankingRow[], overallRank: Map<string, number>): XlsxSheet {
  return {
    name: "Ranking",
    columns: [
      { header: "Rank", width: 7 },
      { header: "Overall rank", width: 9 },
      { header: "Site ID", width: 14 },
      { header: "Site name", width: 34 },
      { header: "Region", width: 16 },
      { header: "Trial status", width: 18 },
      { header: "Score (/100)", width: 9 },
      { header: "Confidence", width: 11 },
      { header: "Recruitment", width: 11 },
      { header: "Quality", width: 9 },
      { header: "Retention", width: 10 },
      { header: "Diversity", width: 10 },
      { header: "Cost", width: 8 },
      { header: "Expected enrolment", width: 11 },
      { header: "Target enrolment", width: 10 },
      { header: "Months to target", width: 10 },
      { header: "Forecast probability (%)", width: 12 },
      { header: "Forecast basis", width: 22 },
      { header: "Requirements met", width: 11 },
      { header: "Meets all requirements", width: 11 },
      { header: "Failed criteria", width: 30 },
      { header: "Risk level", width: 9 },
      { header: "High risks", width: 8 },
      { header: "Data source", width: 12 },
      { header: "Caveats", width: 40 },
    ],
    rows: rows.map((r) => {
      const f = r.enrollmentForecast;
      const met = r.requirementChecks.filter((c) => c.pass).length;
      return [
        r.rank,
        overallRank.get(r.siteId) ?? "",
        r.siteId,
        r.siteName,
        r.region,
        statusLabel(r.status),
        r.score,
        r.confidence,
        r.components.recruitment,
        r.components.quality,
        r.components.retention,
        r.components.diversity,
        r.components.cost,
        f?.expectedEnrollment ?? "",
        f?.targetSampleSize ?? "",
        f?.estimatedMonthsToTarget ?? "",
        f?.probability ?? (f ? "Not enough data" : ""),
        f ? (f.rateSource === "real" ? "Site's real enrolment history" : "AI-estimated rate") : "Not available",
        `${met}/${r.requirementChecks.length}`,
        yesNo(r.meetsRequirements),
        r.failedCriteria.join("; "),
        r.riskLevel,
        r.highRiskCount,
        dataSourceLabel(r.dataSource),
        r.caveats.join(" "),
      ];
    }),
  };
}

function requirementsSheet(rows: RankingRow[]): XlsxSheet {
  return {
    name: "Requirements",
    columns: [
      { header: "Site ID", width: 14 },
      { header: "Site name", width: 34 },
      { header: "Criterion", width: 30 },
      { header: "Required", width: 22 },
      { header: "This site", width: 22 },
      { header: "Met", width: 6 },
      { header: "Site value is live data", width: 12 },
    ],
    rows: rows.flatMap((r) =>
      r.requirementChecks.map((c): XlsxCell[] => [
        r.siteId,
        r.siteName,
        c.criterion,
        c.required,
        c.actual,
        yesNo(c.pass),
        yesNo(c.actualIsLive),
      ]),
    ),
  };
}

function riskSummarySheet(rows: RiskAssessmentRow[], recommendedSiteId?: string): XlsxSheet {
  return {
    name: "Risk summary",
    columns: [
      { header: "Site ID", width: 14 },
      { header: "Site name", width: 34 },
      { header: "Region", width: 16 },
      { header: "Trial status", width: 18 },
      { header: "Overall risk", width: 10 },
      { header: "High-rated records", width: 10 },
      { header: "Medium-rated records", width: 10 },
      { header: "Total records", width: 9 },
      { header: "Risk data unavailable", width: 11 },
      { header: "Recommended site", width: 11 },
    ],
    rows: rows.map((r) => [
      r.siteId,
      r.siteName,
      r.region,
      statusLabel(r.status),
      r.overallRisk,
      r.highRiskCount,
      r.mediumRiskCount,
      r.riskRecords.length,
      yesNo(r.riskDataUnavailable),
      r.siteId === recommendedSiteId ? "Yes" : "",
    ]),
  };
}

function riskRegisterSheet(rows: RiskAssessmentRow[]): XlsxSheet {
  return {
    name: "Risk register",
    columns: [
      { header: "Site ID", width: 14 },
      { header: "Site name", width: 30 },
      { header: "Site overall risk", width: 10 },
      { header: "Risk ID", width: 12 },
      { header: "Category", width: 18 },
      { header: "Description", width: 50 },
      { header: "Likelihood", width: 10 },
      { header: "Impact", width: 9 },
      { header: "Overall", width: 11 },
      { header: "Risk score", width: 8 },
      { header: "Status", width: 11 },
      { header: "Owner", width: 16 },
      { header: "Mitigation plan", width: 44 },
      { header: "Date identified", width: 12 },
      { header: "Data source", width: 12 },
      { header: "Standard reference", width: 18 },
    ],
    rows: rows.flatMap((s) =>
      s.riskRecords.map((r): XlsxCell[] => {
        const unassessed = r.category === "Data Availability";
        return [
          s.siteId,
          s.siteName,
          s.overallRisk,
          r.riskId,
          r.category,
          r.description,
          unassessed ? "Unassessed" : r.likelihood,
          unassessed ? "Unassessed" : r.impact,
          riskRecordOverall(r),
          r.riskScore,
          r.status,
          r.owner,
          r.mitigationPlan,
          r.dateIdentified,
          dataSourceLabel(r.dataSource),
          r.standardReference ?? "",
        ];
      }),
    ),
  };
}

/* ------------------------------- PDF (print) ------------------------------- */

function h(value: XlsxCell): string {
  return String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function htmlTable(sheet: XlsxSheet, pick?: number[]): string {
  const idx = pick ?? sheet.columns.map((_, i) => i);
  return (
    `<table><thead><tr>${idx.map((i) => `<th>${h(sheet.columns[i].header)}</th>`).join("")}</tr></thead>` +
    `<tbody>${
      sheet.rows.length
        ? sheet.rows.map((r) => `<tr>${idx.map((i) => `<td>${h(r[i])}</td>`).join("")}</tr>`).join("")
        : `<tr><td colspan="${idx.length}">No rows.</td></tr>`
    }</tbody></table>`
  );
}

function studyBlock(ctx: ExportContext): string {
  const s = studySheet(ctx, []);
  const skip = new Set(["Site status", "Data source column", "Note"]);
  return `<dl class="study">${s.rows
    .filter((r) => !skip.has(String(r[0])))
    .map((r) => `<dt>${h(r[0])}</dt><dd>${h(r[1]) || "—"}</dd>`)
    .join("")}</dl>`;
}

/** Wraps the report body in a print-ready page and opens the print dialog. */
function printReport(title: string, body: string): void {
  const html = `<!doctype html><html><head><meta charset="utf-8"><title>${h(title)}</title>
<style>
  @page { size: A4 landscape; margin: 12mm; }
  body { font-family: Arial, Helvetica, sans-serif; color: #111827; font-size: 10px; margin: 24px; }
  h1 { font-size: 18px; margin: 0 0 4px; }
  h2 { font-size: 13px; margin: 18px 0 6px; page-break-after: avoid; }
  .sub { color: #4b5563; margin: 0 0 12px; }
  .study { display: grid; grid-template-columns: 140px 1fr; gap: 2px 12px; margin: 0 0 8px; }
  .study dt { font-weight: bold; color: #374151; }
  .study dd { margin: 0; }
  table { width: 100%; border-collapse: collapse; margin-bottom: 8px; }
  th, td { border: 1px solid #d1d5db; padding: 3px 5px; text-align: left; vertical-align: top; }
  th { background: #1f2a5a; color: #fff; font-weight: bold; }
  tr { page-break-inside: avoid; }
  thead { display: table-header-group; }
  .note { color: #4b5563; font-size: 9px; margin-top: 12px; }
  @media print { body { margin: 0; } }
</style></head><body>${body}</body></html>`;
  printHtmlInFrame(html);
}

const SOURCE_NOTE =
  "Trial status per site comes from ClinicalTrials.gov at the time of the analysis. Data source: 'Site dataset' = site dataset values, 'Live' = live registry data, 'AI estimate' = estimated by the AI model where no site data was available.";

/* --------------------------------- public ---------------------------------- */

export interface RankingExportInput {
  /** Rows as shown on screen (after filtering). */
  rows: RankingRow[];
  /** Full ranking before filtering, used for the overall rank. */
  all: RankingRow[];
  /** Risk register rows for the same sites, if available. */
  risk: RiskAssessmentRow[] | null;
  ctx: ExportContext;
}

function overallRanks(all: RankingRow[]): Map<string, number> {
  return new Map(all.map((r, i) => [r.siteId, i + 1]));
}

function riskFor(rows: RankingRow[], risk: RiskAssessmentRow[] | null): RiskAssessmentRow[] {
  if (!risk) return [];
  const ids = new Set(rows.map((r) => r.siteId));
  return risk.filter((r) => ids.has(r.siteId));
}

export function exportRankingXlsx({ rows, all, risk, ctx }: RankingExportInput): void {
  const sheets: XlsxSheet[] = [rankingSheet(rows, overallRanks(all)), requirementsSheet(rows)];
  const siteRisk = riskFor(rows, risk);
  if (siteRisk.length) sheets.push(riskRegisterSheet(siteRisk));
  sheets.push(
    studySheet(ctx, [
      "'Rank' is the site's rank by score within the status filter (sorting and searching don't change it); 'Overall rank' is its position among all sites before filtering. Rows are in the order shown on screen.",
      ...(siteRisk.length ? [] : ["Risk register not included: it hadn't loaded for these sites at export time."]),
    ]),
  );
  downloadBlob(buildXlsx(sheets), fileName("site-ranking", ctx, "xlsx"));
}

export function exportRankingPdf({ rows, all, ctx }: RankingExportInput): void {
  const sheet = rankingSheet(rows, overallRanks(all));
  // Compact column set for a landscape page.
  const cols = [0, 1, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 15, 16, 18, 21];
  const req = requirementsSheet(rows);
  const body =
    `<h1>Site ranking: ${h(ctx.form.indication)} · ${h(ctx.country)}</h1>` +
    `<p class="sub">${h(filterNote(ctx))}${ctx.sortLabel ? ` · sorted by ${h(ctx.sortLabel)}` : ""}</p>` +
    studyBlock(ctx) +
    `<h2>Ranking</h2>${htmlTable(sheet, cols)}` +
    `<h2>Protocol requirements</h2>${htmlTable(req, [1, 2, 3, 4, 5])}` +
    `<p class="note">${h(SOURCE_NOTE)} Overall rank is each site's position before filtering.</p>`;
  printReport(`Site ranking – ${ctx.form.indication}`, body);
}

export interface RiskExportInput {
  rows: RiskAssessmentRow[];
  recommendedSiteId?: string;
  ctx: ExportContext;
}

export function exportRiskXlsx({ rows, recommendedSiteId, ctx }: RiskExportInput): void {
  const sheets = [riskSummarySheet(rows, recommendedSiteId), riskRegisterSheet(rows), studySheet(ctx, [])];
  downloadBlob(buildXlsx(sheets), fileName("risk-register", ctx, "xlsx"));
}

export function exportRiskPdf({ rows, recommendedSiteId, ctx }: RiskExportInput): void {
  const summary = riskSummarySheet(rows, recommendedSiteId);
  const register = riskRegisterSheet(rows);
  const body =
    `<h1>Risk register: ${h(ctx.form.indication)} · ${h(ctx.country)}</h1>` +
    `<p class="sub">${h(filterNote(ctx))}</p>` +
    studyBlock(ctx) +
    `<h2>Risk summary by site</h2>${htmlTable(summary, [1, 2, 3, 4, 5, 6, 7, 9])}` +
    `<h2>Risk register</h2>${htmlTable(register, [1, 3, 4, 5, 6, 7, 8, 11, 12])}` +
    `<p class="note">${h(SOURCE_NOTE)}</p>`;
  printReport(`Risk register – ${ctx.form.indication}`, body);
}

/** Download-menu options for these exports (the Excel option is a real .xlsx). */
export const RESULT_EXPORT_OPTIONS = [
  { format: "pdf" as const, title: "PDF", sub: "Printable report" },
  { format: "excel" as const, title: "Excel", sub: "Workbook (.xlsx), one sheet per table" },
];