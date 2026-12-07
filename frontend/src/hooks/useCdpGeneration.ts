import { useCallback, useEffect, useRef, useState } from "react";
import { usePipelineSelect } from "./usePipeline";
import { useWorkflowStore } from "../store/workflowStore";
import { CDP_GENERATION_STAGES } from "../constants/cdp";
import {
  extractProtocol,
  fetchCountryStrategy,
  fetchEvidenceGaps,
  fetchExecutiveSummary,
} from "../services/cdp.service";
import { mergeExtractionIntoCdp } from "../utils/cdpMerge";
import type { CountryStrategyResponse, EvidenceGapAssessment, ExecutiveSummaryResponse } from "../types/cdp";
import { computeEnrollmentPlan, computeMilestones } from "../utils/cdpPlanning";
import { buildWorkflowContext } from "../utils/copilotContext";

export interface CdpGenerationState {
  running: boolean;
  stageIndex: number;
  stageLabel: string | null;
  error: string | null;
  warnings: string[];
  generate: () => Promise<void>;
  cancel: () => void;
  clearError: () => void;
}

/**
 * Orchestrates "Generate Clinical Development Plan": protocol extraction →
 * CDP merge → evidence gaps → country strategy → enrollment forecast →
 * milestones → executive summary, then routes to Evidence Gap Assessment.
 */
export function useCdpGeneration(): CdpGenerationState {
  const {
    form,
  } = usePipelineSelect((s) => ({
    form: s.form,
  }));
  const [running, setRunning] = useState(false);
  const [stageIndex, setStageIndex] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const [warnings, setWarnings] = useState<string[]>([]);
  const abortRef = useRef<AbortController | null>(null);

  const cancel = useCallback(() => {
    abortRef.current?.abort();
  }, []);

  // Leaving the screen cancels any run still in flight.
  useEffect(() => () => abortRef.current?.abort(), []);

  const generate = useCallback(async () => {
    const store = useWorkflowStore.getState();
    const doc = store.sourceDocument;
    if (!doc && !store.cdpData.profile.indication.trim()) {
      setError("Upload a protocol, synopsis or study brief, or enter at least the Indication and Trial Phase.");
      return;
    }

    const controller = new AbortController();
    abortRef.current = controller;
    const { signal } = controller;
    const notes: string[] = [];
    setError(null);
    setWarnings([]);
    setStageIndex(0);
    setRunning(true);

    async function stage<T>(i: number, fn: () => Promise<T> | T): Promise<T> {
      // Stage changes mirror real work: no artificial minimum delay, so generation
      // finishes as soon as the server responds (UI-034).
      setStageIndex(i);
      const result = await fn();
      if (signal.aborted) throw new DOMException("Aborted", "AbortError");
      return result;
    }

    try {
      // 1. Analyzing Study Protocol — extracts only if "Extract Details" wasn't already run on this document.
      // Extraction only fills the CDP inputs (manual edits are preserved); the generated outputs
      // below are NOT written until every stage has succeeded.
      const cdp = await stage(0, async () => {
        if (doc && !doc.extracted) {
          try {
            const x = await extractProtocol(doc.text, doc.fileName ?? undefined, signal);
            const s = useWorkflowStore.getState();
            const { cdp: merged } = mergeExtractionIntoCdp(s.cdpData, x, s.manualFields);
            s.setExtraction(x);
            s.setCdpData(merged);
            s.setSourceDocument({ ...doc, extracted: true });
            notes.push(...x.warnings);
          } catch (err) {
            if ((err as Error).name === "AbortError") throw err;
            notes.push(`The protocol could not be analysed (${(err as Error).message}), so only the values you entered were used.`);
          }
        }
        const c = useWorkflowStore.getState().cdpData;
        if (!c.profile.indication.trim()) {
          throw new Error("No indication was found. Enter the Indication (or click Extract Details) and generate again.");
        }
        if (!c.profile.phase) notes.push("No trial phase was set, so default phase assumptions were used.");
        return c;
      });

      // 2. Identifying Evidence Gaps (held locally until commit)
      const gaps: EvidenceGapAssessment = await stage(1, () => fetchEvidenceGaps(cdp, signal));

      // 3. Building Country Strategy (held locally until commit)
      const strategy: CountryStrategyResponse = await stage(2, async () => {
        const st = await fetchCountryStrategy(cdp, gaps, signal);
        notes.push(...st.warnings);
        return st;
      });

      // UI-014: generating keeps the user's country picks and split overrides.
      // Mirrors setCountryStrategyData({ keepChoices: true }) so the forecast uses the same countries
      // the store will hold after commit.
      const before = useWorkflowStore.getState();
      const available = new Set(strategy.countries.map((c) => c.country));
      const kept = before.countryStrategyData
        ? before.selectedStrategyCountries.filter((c) => available.has(c))
        : [];
      const selectedCountries =
        kept.length > 0 ? kept : strategy.countries.filter((c) => c.recommended).map((c) => c.country);

      // 4. Estimating Enrollment Feasibility (client-side model)
      const plan = await stage(3, () => {
        const countries = strategy.countries.filter((c) => selectedCountries.includes(c.country));
        const p = computeEnrollmentPlan(cdp, countries, before.enrollmentInputs);
        if (!p) notes.push("Add a Target Enrollment to get the enrollment forecast.");
        return p;
      });

      // 5. Generating Milestones
      const milestones = await stage(4, () =>
        computeMilestones(cdp, plan, before.enrollmentInputs, gaps),
      );

      // 6. Generating Final Clinical Development Plan (executive summary)
      const summary: ExecutiveSummaryResponse | null = await stage(5, async () => {
        const context = buildWorkflowContext({
          workflowMode: "CDP_DRIVEN",
          cdpData: cdp,
          gaps,
          strategy,
          selectedCountries,
          plan,
          milestones,
          ranking: null,
          form,
          analysisCountry: "",
          finalResult: null,
        });
        try {
          return await fetchExecutiveSummary(context, signal);
        } catch (err) {
          if ((err as Error).name === "AbortError") throw err;
          notes.push("The executive summary could not be generated. You can regenerate it on the Final CDP Report.");
          return null;
        }
      });

      // Commit: reached only if nothing was cancelled, so a cancelled run never leaves a half-replaced plan.
      if (signal.aborted) throw new DOMException("Aborted", "AbortError");
      const s = useWorkflowStore.getState();
      s.setEvidenceGapData(gaps);
      s.setCountryStrategyData(strategy, { keepChoices: true });
      s.setExecutiveSummary(summary);
      s.setGeneratedAt(new Date().toISOString());
      s.setCdpStep("cdp-evidence");
      setWarnings(notes);
    } catch (err) {
      if ((err as Error).name !== "AbortError") setError((err as Error).message);
    } finally {
      setRunning(false);
      if (abortRef.current === controller) abortRef.current = null;
    }
  }, [form]);

  return {
    running,
    stageIndex,
    stageLabel: running ? CDP_GENERATION_STAGES[stageIndex] : null,
    error,
    warnings,
    generate,
    cancel,
    clearError: () => setError(null),
  };
}