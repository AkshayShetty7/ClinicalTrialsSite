/**
 * Rule-based Copilot answers used when no LLM is configured (or it errors).
 * Operates only on the client-supplied workflow context snapshot.
 */
import { PHASE_SITE_RATE } from "./engine.js";

type Ctx = Record<string, unknown>;
interface CtxCountry {
  country: string;
  rank: number;
  overallScore: number;
  recommended: boolean;
  populationMatch: number;
  recruitmentFeasibility: number;
  competitionLevel: number;
  regulatoryComplexity: number;
  costIndex: number;
  diversityContribution: number;
  evidenceGapCoverage: number;
  coveredGapTags?: string[];
  rationale?: string;
}
interface CtxSite {
  rank: number;
  siteName: string;
  region?: string;
  score: number;
  strategicScore?: number | null;
  riskLevel?: string;
  diversity?: number | null;
  recruitment?: number | null;
  enrollmentRate?: number | null;
}

const arr = <T>(v: unknown): T[] => (Array.isArray(v) ? (v as T[]) : []);
const obj = (v: unknown): Ctx => (v && typeof v === "object" ? (v as Ctx) : {});

export function copilotFallback(question: string, context: Ctx): { answer: string; followUps: string[] } {
  const q = question.toLowerCase();
  const countries = arr<CtxCountry>(context.countries);
  const sites = arr<CtxSite>(context.sites);
  const study = obj(context.study);
  const plan = obj(context.enrollmentPlan);
  const gaps = arr<{ title: string; severity: string }>(context.evidenceGaps);
  const defaultFollowUps = [
    "Which countries best address evidence gaps?",
    "What is the enrollment risk?",
    "Which sites improve diversity objectives?",
  ];
  const note = "\n\n_Rule-based answer: no LLM is configured. Connect one for full conversational answers._";

  // "Why was X recommended?"
  const named = countries.find((c) => q.includes(c.country.toLowerCase()));
  if (named && /why|recommend|explain|rank/.test(q)) {
    return {
      answer:
        `**${named.country}** ranks #${named.rank} with an overall score of **${named.overallScore}/100**${named.recommended ? " and is in the recommended mix" : ", outside the recommended mix"}.\n` +
        `- Population match: ${named.populationMatch}\n- Recruitment feasibility: ${named.recruitmentFeasibility}\n` +
        `- Competition: ${named.competitionLevel} (lower is better)\n- Regulatory complexity: ${named.regulatoryComplexity} (lower is better)\n` +
        `- Cost index: ${named.costIndex} (lower is better)\n- Diversity contribution: ${named.diversityContribution}\n- Evidence-gap coverage: ${named.evidenceGapCoverage}` +
        (named.rationale ? `\n\n${named.rationale}` : "") +
        note,
      followUps: defaultFollowUps,
    };
  }

  if (/evidence|gap/.test(q)) {
    if (countries.length === 0) return { answer: "No country strategy yet. Run **Country Strategy** in the CDP workflow first." + note, followUps: defaultFollowUps };
    const top = [...countries].sort((a, b) => b.evidenceGapCoverage - a.evidenceGapCoverage).slice(0, 5);
    return {
      answer:
        `Countries with the best evidence-gap coverage:\n` +
        top.map((c) => `- **${c.country}**: ${c.evidenceGapCoverage}/100${c.coveredGapTags?.length ? ` (${c.coveredGapTags.join(", ")})` : ""}`).join("\n") +
        (gaps.length ? `\n\nOpen gaps: ${gaps.slice(0, 4).map((g) => `${g.title} (${g.severity})`).join("; ")}.` : "") +
        note,
      followUps: defaultFollowUps,
    };
  }

  if (/divers/.test(q)) {
    const topSites = sites.filter((s) => typeof s.diversity === "number").sort((a, b) => (b.diversity ?? 0) - (a.diversity ?? 0)).slice(0, 5);
    const topCountries = [...countries].sort((a, b) => b.diversityContribution - a.diversityContribution).slice(0, 3);
    let answer = "";
    if (topSites.length) answer += `Sites with the highest diversity scores:\n${topSites.map((s) => `- **${s.siteName}**: diversity ${Math.round(s.diversity!)}`).join("\n")}\n\n`;
    if (topCountries.length) answer += `Countries adding the most diversity: ${topCountries.map((c) => `${c.country} (${c.diversityContribution})`).join(", ")}.`;
    return { answer: (answer || "No site or country data yet. Run the analysis first.") + note, followUps: defaultFollowUps };
  }

  const nMatch = /(\d{2,5})\s*(patients|participants|subjects|pts)/.exec(q);
  if (/how many sites/.test(q) || nMatch) {
    const target = nMatch ? Number(nMatch[1]) : Number(obj(context.enrollment).targetEnrollment) || 0;
    const months = Number(obj(context.enrollment).recruitmentDurationMonths) || 12;
    const phase = String(study.phase ?? "");
    const rate = Number(plan.siteRate) || PHASE_SITE_RATE[phase] || 0.6;
    if (!target) return { answer: "Tell me the enrollment target, for example: how many sites are needed to recruit 600 patients?" + note, followUps: defaultFollowUps };
    const sitesNeeded = Math.ceil(target / (rate * months));
    const buffered = Math.ceil(sitesNeeded * 1.2);
    return {
      answer:
        `At about **${rate} patients per site per month** over **${months} months**, recruiting **${target}** patients needs about **${sitesNeeded} active sites**.\n` +
        `Plan for **${buffered} sites**, which adds a 20% buffer for sites that activate late or underperform.` +
        note,
      followUps: ["What is the enrollment risk?", "Which countries have the best recruitment feasibility?"],
    };
  }

  if (/enrol|recruit|risk/.test(q) && Object.keys(plan).length) {
    return {
      answer:
        `Enrollment forecast: **${plan.projectedTotal ?? "?"}** of **${plan.target ?? "?"}** patients within the recruitment window. ` +
        `${plan.achievable ? "The target **is achievable**." : "The target **is at risk**."}` +
        (plan.monthsToTarget ? ` Estimated time to reach target: ${plan.monthsToTarget} months.` : "") +
        (Array.isArray(plan.perCountry)
          ? `\n${(plan.perCountry as { country: string; patients: number; capacity: number }[])
              .map((p) => `- ${p.country}: ${p.patients} planned / ${p.capacity} capacity${p.capacity < p.patients ? " ⚠" : ""}`)
              .join("\n")}`
          : "") +
        note,
      followUps: defaultFollowUps,
    };
  }

  if (/site|fit|best/.test(q) && sites.length) {
    const top = [...sites].sort((a, b) => (b.strategicScore ?? b.score) - (a.strategicScore ?? a.score)).slice(0, 5);
    return {
      answer:
        `Best-fit sites${study.indication ? ` for ${study.phase ?? ""} ${study.indication}` : ""}:\n` +
        top.map((s) => `- **${s.siteName}**${s.region ? ` (${s.region})` : ""}: ${s.strategicScore != null ? `strategic ${s.strategicScore}` : `score ${s.score}`}, ${s.riskLevel ?? "?"} risk`).join("\n") +
        note,
      followUps: defaultFollowUps,
    };
  }

  const rec = countries.filter((c) => c.recommended).map((c) => c.country);
  return {
    answer:
      `I can explain country picks, evidence gaps, diversity, enrollment risk and site needs.` +
      (rec.length ? ` Current recommended countries: ${rec.join(", ")}.` : "") +
      note,
    followUps: [rec[0] ? `Why was ${rec[0]} recommended?` : "Which countries best address evidence gaps?", ...defaultFollowUps.slice(1)],
  };
}

export function executiveSummaryFallback(context: Ctx): { summary: string; keyPoints: string[] } {
  const study = obj(context.study);
  const plan = obj(context.enrollmentPlan);
  const countries = arr<CtxCountry>(context.countries).filter((c) => c.recommended);
  const sites = arr<CtxSite>(context.sites);
  const gaps = arr<{ title: string; severity: string }>(context.evidenceGaps);
  const objectives = arr<string>(context.objectives);
  const high = gaps.filter((g) => g.severity === "High");

  const summary =
    `${study.studyName || "This study"} is a ${study.phase || ""} ${study.indication || ""} program` +
    `${study.sponsor ? ` sponsored by ${study.sponsor}` : ""}, planned for ${plan.target ?? "the target number of"} patients. ` +
    `The plan prioritises ${objectives.length ? objectives.join(", ").replace(/-/g, " ") : "a balance of speed, cost and quality"}. ` +
    `The recommended country mix is ${countries.map((c) => c.country).join(", ") || "not yet generated"}. ` +
    `The enrollment forecast projects ${plan.projectedTotal ?? "n/a"} patients, so the target is ${plan.achievable ? "achievable" : "at risk"}. ` +
    `${gaps.length} evidence gap(s) were found${high.length ? `, ${high.length} of them high severity` : ""}. ` +
    `${sites[0] ? `The top-ranked site is ${sites[0].siteName} (${sites[0].strategicScore ?? sites[0].score}/100, ${sites[0].riskLevel ?? "?"} risk).` : "Run site analysis to add site recommendations."}`;

  const keyPoints = [
    countries.length ? `Proceed with ${countries.length} countries: ${countries.map((c) => c.country).join(", ")}` : "Generate a country strategy",
    plan.achievable ? "The enrollment target is achievable with the planned site footprint" : "Add sites or extend the recruitment window to reduce enrollment risk",
    ...high.slice(0, 2).map((g) => `Address the high-severity gap: ${g.title}`),
    sites[0] ? `Start feasibility outreach with ${sites[0].siteName}` : "Complete site evaluation and ranking",
  ];
  return { summary, keyPoints };
}
