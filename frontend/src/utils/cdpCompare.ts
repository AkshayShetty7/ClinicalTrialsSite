/**
 * Compares two saved versions of a Clinical Development Plan (UI-052):
 * study details, chosen countries, AI text (word-level diff), evidence gaps,
 * enrollment outlook and milestones.
 */
import { STRATEGIC_OBJECTIVES } from "../constants/cdp";
import { applyMilestoneOverrides } from "../hooks/useCdpPlan";
import type { CdpReportSnapshot, Milestone } from "../types/cdp";
import { computeEnrollmentPlan, computeMilestones, formatDate } from "./cdpPlanning";
import { defaultEnrollmentInputs } from "../store/workflowStore";

export type DiffPart = { kind: "same" | "add" | "del"; text: string };

/**
 * Largest LCS table built for one changed stretch (tokens per side). With the
 * steps below a stretch is usually one edited paragraph, far under this.
 */
const MAX_TOKENS = 2500;

type Op<T> = { kind: DiffPart["kind"]; item: T };

/**
 * Diff of two sequences (O-15). Equal items at the start and end are matched
 * directly; only the changed middle goes through the LCS table. Returns null
 * when that middle is still too large for a table.
 */
function diffSeq<T>(a: T[], b: T[]): Op<T>[] | null {
  let pre = 0;
  while (pre < a.length && pre < b.length && a[pre] === b[pre]) pre++;
  let suf = 0;
  while (
    suf < a.length - pre &&
    suf < b.length - pre &&
    a[a.length - 1 - suf] === b[b.length - 1 - suf]
  ) {
    suf++;
  }
  const ma = a.slice(pre, a.length - suf);
  const mb = b.slice(pre, b.length - suf);
  if (ma.length > MAX_TOKENS || mb.length > MAX_TOKENS) return null;

  const out: Op<T>[] = [];
  for (let k = 0; k < pre; k++) out.push({ kind: "same", item: a[k] });

  const n = ma.length;
  const m = mb.length;
  if (n === 0 || m === 0) {
    for (const x of ma) out.push({ kind: "del", item: x });
    for (const y of mb) out.push({ kind: "add", item: y });
  } else {
    const dp: Uint16Array[] = Array.from({ length: n + 1 }, () => new Uint16Array(m + 1));
    for (let i = n - 1; i >= 0; i--) {
      for (let j = m - 1; j >= 0; j--) {
        dp[i][j] = ma[i] === mb[j] ? dp[i + 1][j + 1] + 1 : Math.max(dp[i + 1][j], dp[i][j + 1]);
      }
    }
    let i = 0;
    let j = 0;
    while (i < n && j < m) {
      if (ma[i] === mb[j]) {
        out.push({ kind: "same", item: ma[i] });
        i++;
        j++;
      } else if (dp[i + 1][j] >= dp[i][j + 1]) {
        out.push({ kind: "del", item: ma[i++] });
      } else {
        out.push({ kind: "add", item: mb[j++] });
      }
    }
    while (i < n) out.push({ kind: "del", item: ma[i++] });
    while (j < m) out.push({ kind: "add", item: mb[j++] });
  }

  for (let k = a.length - suf; k < a.length; k++) out.push({ kind: "same", item: a[k] });
  return out;
}

const tokenize = (s: string) => s.split(/(\s+)/).filter((t) => t !== "");
/** Paragraphs, keeping the blank-line separators as their own units. */
const paragraphs = (s: string) => s.split(/(\n\s*\n)/).filter((t) => t !== "");

/**
 * Word-level diff. Paragraphs are matched first; words are compared only
 * inside the paragraphs that changed (O-15), so a small edit in a long text
 * stays fast. A changed stretch too long to compare word by word is shown as
 * removed + added (that stretch only, not the whole text).
 */
export function diffWords(a: string, b: string): DiffPart[] {
  if (a === b) return [{ kind: "same", text: a }];

  const out: DiffPart[] = [];
  const push = (kind: DiffPart["kind"], text: string) => {
    if (!text) return;
    const last = out[out.length - 1];
    if (last && last.kind === kind) last.text += text;
    else out.push({ kind, text });
  };

  const wordDiff = (x: string, y: string) => {
    const ops = diffSeq(tokenize(x), tokenize(y));
    if (!ops) {
      push("del", x);
      push("add", y);
      return;
    }
    for (const o of ops) push(o.kind, o.item);
  };

  const paraOps = diffSeq(paragraphs(a), paragraphs(b));
  if (!paraOps) {
    wordDiff(a, b);
    return out;
  }

  // Unmatched paragraphs between two matches were edited: compare their words.
  let dels = "";
  let adds = "";
  const flushChanged = () => {
    if (dels || adds) wordDiff(dels, adds);
    dels = "";
    adds = "";
  };
  for (const o of paraOps) {
    if (o.kind === "same" && (dels || adds) && !o.item.trim()) {
      // A blank-line separator inside an edited stretch: keep it in the
      // stretch so one edit isn't split into separate comparisons.
      dels += o.item;
      adds += o.item;
    } else if (o.kind === "same") {
      flushChanged();
      push("same", o.item);
    } else if (o.kind === "del") {
      dels += o.item;
    } else {
      adds += o.item;
    }
  }
  flushChanged();
  return out;
}

export interface FieldChange {
  label: string;
  before: string;
  after: string;
}

export interface TextChange {
  label: string;
  parts: DiffPart[];
}

export interface PlanComparison {
  fields: FieldChange[];
  countriesAdded: string[];
  countriesRemoved: string[];
  texts: TextChange[];
  gapsAdded: string[];
  gapsRemoved: string[];
  outlook: FieldChange[];
  milestones: FieldChange[];
  /** True when nothing differs. */
  identical: boolean;
}

const str = (v: unknown) => (v === null || v === undefined || v === "" ? "—" : String(v));

function objectives(s: CdpReportSnapshot): string {
  const labels = s.cdpData.objectives.map((o) => STRATEGIC_OBJECTIVES.find((x) => x.value === o)?.label ?? o);
  return labels.length ? labels.join(", ") : "Balanced (none selected)";
}

function studyFields(s: CdpReportSnapshot): [string, string][] {
  const c = s.cdpData;
  return [
    ["Study name", str(c.profile.studyName)],
    ["Sponsor", str(c.profile.sponsor)],
    ["Indication", str(c.profile.indication)],
    ["Phase", str(c.profile.phase)],
    ["Therapeutic area", str(c.profile.therapeuticArea)],
    ["Target enrollment", str(c.enrollment.targetEnrollment)],
    ["Number of sites", str(c.enrollment.numberOfSites)],
    ["Recruitment (months)", str(c.enrollment.recruitmentDurationMonths)],
    ["Study duration (months)", str(c.enrollment.studyDurationMonths)],
    ["Target population", str(c.tpp.targetPopulation)],
    ["Primary endpoint", str(c.protocol.primaryEndpoint)],
    ["Strategic objectives", objectives(s)],
    ["Planned start", str(s.enrollmentInputs?.startDate)],
  ];
}

function derived(s: CdpReportSnapshot): { milestones: Milestone[]; plan: ReturnType<typeof computeEnrollmentPlan> } {
  const selected = s.selectedStrategyCountries ?? [];
  const inputs = s.enrollmentInputs ?? defaultEnrollmentInputs();
  const countries = (s.countryStrategyData?.countries ?? []).filter((c) => selected.includes(c.country));
  const plan = computeEnrollmentPlan(s.cdpData, countries, inputs);
  const milestones = applyMilestoneOverrides(
    computeMilestones(s.cdpData, plan, inputs, s.evidenceGapData),
    s.milestoneOverrides,
  );
  return { milestones, plan };
}

export function comparePlans(a: CdpReportSnapshot, b: CdpReportSnapshot): PlanComparison {
  const fa = studyFields(a);
  const fb = new Map(studyFields(b));
  const fields = fa
    .filter(([k, v]) => fb.get(k) !== v)
    .map(([k, v]) => ({ label: k, before: v, after: fb.get(k) ?? "—" }));

  const ca = new Set(a.selectedStrategyCountries ?? []);
  const cb = new Set(b.selectedStrategyCountries ?? []);
  const countriesAdded = [...cb].filter((c) => !ca.has(c));
  const countriesRemoved = [...ca].filter((c) => !cb.has(c));

  const texts: TextChange[] = [];
  const addText = (label: string, x: string | undefined | null, y: string | undefined | null) => {
    const xs = x ?? "";
    const ys = y ?? "";
    if (xs !== ys) texts.push({ label, parts: diffWords(xs, ys) });
  };
  addText("Executive summary", a.executiveSummary?.summary, b.executiveSummary?.summary);
  addText("Evidence gap summary", a.evidenceGapData?.summary, b.evidenceGapData?.summary);

  const gapsA = new Map((a.evidenceGapData?.gaps ?? []).map((g) => [g.title, g]));
  const gapsB = new Map((b.evidenceGapData?.gaps ?? []).map((g) => [g.title, g]));
  const gapsAdded = [...gapsB.keys()].filter((t) => !gapsA.has(t));
  const gapsRemoved = [...gapsA.keys()].filter((t) => !gapsB.has(t));
  for (const [title, ga] of gapsA) {
    const gb = gapsB.get(title);
    if (!gb) continue;
    if (ga.severity !== gb.severity) texts.push({ label: `Gap severity: ${title}`, parts: diffWords(ga.severity, gb.severity) });
    addText(`Recommended action: ${title}`, ga.recommendation, gb.recommendation);
  }

  const ratA = new Map((a.countryStrategyData?.countries ?? []).map((c) => [c.country, c.rationale]));
  for (const c of b.countryStrategyData?.countries ?? []) {
    if (!cb.has(c.country) && !ca.has(c.country)) continue; // only countries in either plan
    if (ratA.has(c.country)) addText(`Rationale: ${c.country}`, ratA.get(c.country), c.rationale);
  }

  const da = derived(a);
  const db = derived(b);
  const outlook: FieldChange[] = [];
  const o = (label: string, x: unknown, y: unknown) => {
    if (str(x) !== str(y)) outlook.push({ label, before: str(x), after: str(y) });
  };
  o("Projected patients", da.plan?.projectedTotal, db.plan?.projectedTotal);
  o("Countries in plan", (a.selectedStrategyCountries ?? []).length, (b.selectedStrategyCountries ?? []).length);
  o("Planning confidence", da.plan ? `${da.plan.probability}%` : null, db.plan ? `${db.plan.probability}%` : null);
  o("Outlook", da.plan ? (da.plan.achievable ? "Achievable" : "At risk") : null, db.plan ? (db.plan.achievable ? "Achievable" : "At risk") : null);
  o("Total sites", da.plan?.totalSites, db.plan?.totalSites);

  const msB = new Map(db.milestones.map((m) => [m.id, m]));
  const milestones: FieldChange[] = [];
  for (const ma of da.milestones) {
    const mb = msB.get(ma.id);
    if (!mb) continue;
    if (ma.date !== mb.date) milestones.push({ label: `${ma.label}: date`, before: formatDate(ma.date), after: formatDate(mb.date) });
    if (ma.decision !== mb.decision) milestones.push({ label: `${ma.label}: Go / No-Go`, before: ma.decision, after: mb.decision });
    if (ma.decisionNote !== mb.decisionNote) {
      milestones.push({ label: `${ma.label}: decision note`, before: ma.decisionNote, after: mb.decisionNote });
    }
  }

  const identical =
    !fields.length && !countriesAdded.length && !countriesRemoved.length && !texts.length &&
    !gapsAdded.length && !gapsRemoved.length && !outlook.length && !milestones.length;
  return { fields, countriesAdded, countriesRemoved, texts, gapsAdded, gapsRemoved, outlook, milestones, identical };
}
