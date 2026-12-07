import type { FinalResult, RankingRow, RiskAssessmentRow } from "../types";
import type {
  CdpData,
  CountryRecommendation,
  EnrollmentPlanResult,
  EvidenceGapAssessment,
  ExecutiveSummaryResponse,
  Milestone,
} from "../types/cdp";
import { STRATEGIC_OBJECTIVES } from "../constants/cdp";
import { formatDate } from "./cdpPlanning";
import { printHtmlInFrame } from "./printHtml";

const esc = (v: unknown) =>
  String(v ?? "—").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

export interface CdpReportInput {
  cdp: CdpData;
  gaps: EvidenceGapAssessment | null;
  countries: CountryRecommendation[];
  plan: EnrollmentPlanResult | null;
  milestones: Milestone[];
  ranking: RankingRow[] | null;
  strategicScores: Record<string, number>;
  risk: RiskAssessmentRow[] | null;
  finalResult: FinalResult | null;
  summary: ExecutiveSummaryResponse | null;
}

export function buildCdpExecutiveReportHtml(r: CdpReportInput): string {
  const p = r.cdp.profile;
  const objectives = r.cdp.objectives.map((o) => STRATEGIC_OBJECTIVES.find((x) => x.value === o)?.label ?? o);
  const topSites = [...(r.ranking ?? [])]
    .sort((a, b) => (r.strategicScores[b.siteId] ?? b.score) - (r.strategicScores[a.siteId] ?? a.score))
    .slice(0, 10);
  const riskCounts = { High: 0, Medium: 0, Low: 0 } as Record<string, number>;
  (r.risk ?? []).forEach((x) => (riskCounts[x.overallRisk] = (riskCounts[x.overallRisk] ?? 0) + 1));

  return `<!doctype html><html><head><meta charset="utf-8"/><title>CDP Executive Report — ${esc(p.studyName || p.indication)}</title>
<style>
body{font-family:-apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,Arial,sans-serif;color:#111827;max-width:900px;margin:32px auto;padding:0 24px;line-height:1.5}
h1{font-size:22px;margin:0 0 4px;color:#021848}h2{font-size:15px;margin:28px 0 8px;padding-bottom:6px;border-bottom:2px solid #4342d1;color:#021848}
.sub{color:#64748b;font-size:12.5px}.grid{display:grid;grid-template-columns:repeat(3,1fr);gap:10px}.kpi{border:1px solid #e5e7eb;border-radius:10px;padding:10px 12px}
.kpi b{display:block;font-size:18px}.kpi span{font-size:11px;color:#64748b;text-transform:uppercase;letter-spacing:.04em}
table{border-collapse:collapse;width:100%;font-size:12.5px}td,th{text-align:left;padding:6px 8px;border-bottom:1px solid #eee}th{background:#f8fafc}
.pill{display:inline-block;padding:2px 9px;border-radius:20px;font-size:11px;font-weight:700;background:#eef2ff;color:#021848;margin:2px}
.High{color:#dc2626}.Medium{color:#b45309}.Low{color:#16a34a}ul{margin:4px 0;padding-left:18px}li{font-size:13px}
.summary{background:#eef2ff;border-radius:10px;padding:14px 16px}.foot{margin-top:36px;font-size:10.5px;color:#94a3b8}
@media print{body{margin:0}h2{break-after:avoid}table{break-inside:auto}}
</style></head><body>
<h1>Clinical Development Plan: Executive Report</h1>
<p class="sub">${esc(p.studyName)} · ${esc(p.indication)} · ${esc(p.phase)} · ${esc(p.sponsor)} · Generated ${esc(new Date().toLocaleString())}</p>

<h2>Executive Summary</h2>
<div class="summary"><p>${esc(r.summary?.summary ?? "An executive summary has not been generated yet.")}</p>
${r.summary?.keyPoints?.length ? `<ul>${r.summary.keyPoints.map((k) => `<li>${esc(k)}</li>`).join("")}</ul>` : ""}</div>

<h2>1. CDP Summary</h2>
<div class="grid">
<div class="kpi"><span>Therapeutic Area</span><b>${esc(p.therapeuticArea)}</b></div>
<div class="kpi"><span>Study Type</span><b>${esc(p.studyType)}</b></div>
<div class="kpi"><span>Target Enrollment</span><b>${esc(r.cdp.enrollment.targetEnrollment)}</b></div>
<div class="kpi"><span>Countries / Sites</span><b>${esc(r.cdp.enrollment.numberOfCountries)} / ${esc(r.cdp.enrollment.numberOfSites)}</b></div>
<div class="kpi"><span>Recruitment</span><b>${esc(r.cdp.enrollment.recruitmentDurationMonths)} mo</b></div>
<div class="kpi"><span>Study Duration</span><b>${esc(r.cdp.enrollment.studyDurationMonths)} mo</b></div></div>
<table><tbody>
<tr><th>Target population</th><td>${esc(r.cdp.tpp.targetPopulation)}</td></tr>
<tr><th>Desired outcome</th><td>${esc(r.cdp.tpp.desiredOutcome)}</td></tr>
<tr><th>Safety expectations</th><td>${esc(r.cdp.tpp.safetyExpectations)}</td></tr>
<tr><th>Differentiator</th><td>${esc(r.cdp.tpp.competitiveDifferentiator)}</td></tr>
<tr><th>Primary endpoint</th><td>${esc(r.cdp.protocol.primaryEndpoint)}</td></tr></tbody></table>

<h2>2. Strategic Objectives</h2>
<p>${objectives.length ? objectives.map((o) => `<span class="pill">${esc(o)}</span>`).join(" ") : "Balanced (none selected)"}</p>

<h2>3. Evidence Gap Assessment</h2>
${r.gaps ? `<p>${esc(r.gaps.summary)}</p><table><thead><tr><th>Evidence</th><th>Status</th></tr></thead><tbody>${r.gaps.evidence
    .map((e) => `<tr><td>${esc(e.label)}</td><td>${esc(e.status)}</td></tr>`)
    .join("")}</tbody></table><table><thead><tr><th>Gap</th><th>Severity</th><th>Recommended action</th></tr></thead><tbody>${r.gaps.gaps
    .map((g) => `<tr><td>${esc(g.title)}</td><td class="${esc(g.severity)}">${esc(g.severity)}</td><td>${esc(g.recommendation)}</td></tr>`)
    .join("")}</tbody></table>` : "<p>Not assessed.</p>"}

<h2>4. Country Strategy</h2>
${r.countries.length ? `<table><thead><tr><th>Country</th><th>Score</th><th>Pop.</th><th>Feas.</th><th>Comp.↓</th><th>Reg.↓</th><th>Cost↓</th><th>Div.</th><th>Gap cov.</th></tr></thead><tbody>${r.countries
    .map((c) => `<tr><td><b>${esc(c.country)}</b></td><td>${c.overallScore}</td><td>${c.populationMatch.score}</td><td>${c.recruitmentFeasibility.score}</td><td>${c.competitionLevel.score}</td><td>${c.regulatoryComplexity.score}</td><td>${c.costIndex.score}</td><td>${c.diversityContribution.score}</td><td>${c.evidenceGapCoverage.score}</td></tr>`)
    .join("")}</tbody></table>` : "<p>No country strategy generated.</p>"}

<h2>5. Enrollment Forecast</h2>
${r.plan ? `<p><b>${r.plan.achievable ? "Achievable" : "At risk"}</b>: projected ${r.plan.projectedTotal} of ${r.plan.target} patients (${r.plan.probability}% planning confidence). ${r.plan.monthsToTarget !== null ? `Target reached around month ${r.plan.monthsToTarget}.` : ""}</p>
<table><thead><tr><th>Country</th><th>Sites</th><th>Patients</th><th>Capacity</th></tr></thead><tbody>${r.plan.perCountry
    .map((c) => `<tr><td>${esc(c.country)}</td><td>${c.sites}</td><td>${c.patients}</td><td>${c.capacity}</td></tr>`)
    .join("")}</tbody></table>` : "<p>No enrollment plan.</p>"}

<h2>6. Site Recommendations</h2>
${r.finalResult ? `<p>Top recommendation: <b>${esc(r.finalResult.recommendedSite)}</b> (${esc(r.finalResult.country)}): pipeline score ${r.finalResult.score}/100, ${esc(r.finalResult.riskLevel)} risk.</p>` : ""}
${topSites.length ? `<table><thead><tr><th>Site</th><th>Region</th><th>Strategic</th><th>Pipeline</th><th>Risk</th></tr></thead><tbody>${topSites
    .map((s) => `<tr><td>${esc(s.siteName)}</td><td>${esc(s.region)}</td><td>${r.strategicScores[s.siteId] ?? "—"}</td><td>${s.score}</td><td class="${esc(s.riskLevel)}">${esc(s.riskLevel)}</td></tr>`)
    .join("")}</tbody></table>` : "<p>Run the site analysis to add site recommendations.</p>"}

<h2>7. Risk Assessment</h2>
${r.risk ? `<p>${r.risk.length} site(s) assessed: <span class="High">${riskCounts.High} High</span>, <span class="Medium">${riskCounts.Medium} Medium</span>, <span class="Low">${riskCounts.Low} Low</span>.</p>${r.finalResult?.riskExplanation ? `<p>${esc(r.finalResult.riskExplanation.summary)}</p>` : ""}` : "<p>No risk assessment yet.</p>"}

<h2>8. Milestones & Decision Points</h2>
<table><thead><tr><th>Milestone</th><th>Forecast</th><th>Plan</th><th>Status</th><th>Go/No-Go</th><th>Success criteria</th></tr></thead><tbody>${r.milestones
    .map((m) => `<tr><td>${esc(m.label)}</td><td>${esc(formatDate(m.date))}</td><td>${esc(formatDate(m.plannedDate))}</td><td>${esc(m.status)}</td><td>${esc(m.decision)}</td><td>${esc(m.successCriteria)}</td></tr>`)
    .join("")}</tbody></table>

<p class="foot">Generated by the Clinical Development Planning & Site Selection platform. Some figures are AI-estimated, synthetic claims-based or
planning assumptions. See Data Transparency in the app. This report supports decisions and does not replace review by qualified clinical,
regulatory and operations teams.</p>
</body></html>`;
}

export function printHtmlReport(html: string): void {
  printHtmlInFrame(html);
}