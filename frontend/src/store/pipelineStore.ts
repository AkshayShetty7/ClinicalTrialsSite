import type { FormEvent } from "react";
import { create } from "zustand";
import { useShallow } from "zustand/react/shallow";
import type {
  FinalResult,
  LiveFacilityRow,
  MetaResponse,
  NctLookupResponse,
  RankingRow,
  RiskAssessmentRow,
  SavedRunDetail,
  SavedRunSummary,
  StageEventPayload,
  StagesMap,
  TrialForm,
} from "../types";
import { STAGE_LIST } from "../constants/pipeline";
import type { WorkflowStep } from "../constants/workflow";
import { streamRun, streamSiteAnalysis } from "../services/pipeline.service";
import { fetchLiveTrialLandscape, markLiveTrialLandscapeStale } from "../services/liveTrials.service";
import { markLiveMapStale } from "../services/map.service";
import { createRun, getRun, listRuns } from "../services/runs.service";
import { countriesFromRegionKeys, countryMatches } from "../utils/region";
import { toast } from "../utils/toast";
import { PIPELINE_SESSION_KEY } from "../utils/sessionRestore";

/* --------------------------------- helpers --------------------------------- */

function filterRecentFacilities(
  facilities: LiveFacilityRow[],
): LiveFacilityRow[] {
  const RECENT_YEARS = 3;
  const cutoff = new Date();
  cutoff.setFullYear(cutoff.getFullYear() - RECENT_YEARS);
  return facilities.filter((f) => {
    if (!f.lastUpdatePostDate) return false;
    const d = new Date(f.lastUpdatePostDate);
    return !isNaN(d.getTime()) && d >= cutoff;
  });
}

function filterAnalyzableFacilities(
  facilities: LiveFacilityRow[],
): LiveFacilityRow[] {
  return facilities.filter(
    (f) => typeof f.facility === "string" && f.facility.trim().length > 0,
  );
}

export interface TopRegionInfo {
  region: string;
  country: string;
}

export interface CountryAnalysis {
  riskAssessment: RiskAssessmentRow[];
  ranking: RankingRow[];
  finalResult: FinalResult;
  ongoingTrialSites: LiveFacilityRow[];
  topRegion: TopRegionInfo;
  analysisId: string | null;
}

async function consumeStageStream(
  res: Response,
  onStage: (payload: StageEventPayload) => void,
  onError: (message: string) => void,
): Promise<void> {
  if (!res.body)
    throw new Error("Streaming not supported by this browser/response.");
  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    const chunks = buffer.split("\n\n");
    buffer = chunks.pop() ?? "";
    for (const chunk of chunks) {
      let eventName = "message";
      let dataStr = "";
      for (const line of chunk.split("\n")) {
        if (line.startsWith("event:")) eventName = line.slice(6).trim();
        else if (line.startsWith("data:")) dataStr += line.slice(5).trim();
      }
      if (!dataStr) continue;
      const payload = JSON.parse(dataStr) as StageEventPayload & {
        message?: string;
      };
      if (eventName === "stage") onStage(payload);
      else if (eventName === "error")
        onError(payload.message ?? "Unknown error");
    }
  }
}

export function emptyStages(): StagesMap {
  const obj: StagesMap = {};
  for (const s of STAGE_LIST)
    obj[s.n] = { status: "pending", detail: null, data: null };
  return obj;
}

const EMPTY_FORM: TrialForm = {
  indication: "",
  phase: "",
  sampleSize: "",
  durationMonths: "",
  budgetTier: "",
  regions: [],
  ageGroups: [],
};

const EMPTY_REGION_OPTIONS: MetaResponse["regionOptions"] = [];

/* ------------------------- non-state runtime handles ------------------------ */

let runAbort: AbortController | null = null;
let navigate: (step: WorkflowStep) => void = () => {};

/** Lets the store change the workflow step (wired up by <PipelineProvider>). */
export function registerPipelineNavigator(
  fn: (step: WorkflowStep) => void,
): void {
  navigate = fn;
}

/* ---------------------------------- types ---------------------------------- */

export interface PipelineData {
  meta: MetaResponse | null;
  form: TrialForm;
  stages: StagesMap;
  running: boolean;
  llmInfo: string | null;
  finalResult: FinalResult | null;
  ranking: RankingRow[] | null;
  riskAssessment: RiskAssessmentRow[] | null;
  error: string | null;
  notice: string | null;
  ongoingTrialSites: LiveFacilityRow[] | null;
  analyzing: boolean;
  nctScope: string | null;
  nctScopeFacilities: LiveFacilityRow[];
  topRegion: TopRegionInfo | null;
  analysisCountry: string;
  analysisCache: Record<string, CountryAnalysis>;
  prefetchingCountries: Set<string>;
  countryErrors: Record<string, string>;
  prefetchQueue: string[];
  /** Countries the user picked (or the NCT's countries); kept in sync automatically. */
  selectedCountries: string[];
  /**
   * O-17: the parameters and countries of the analysis that was actually run.
   * Country switching and background analysis use these, so editing the form
   * afterwards starts nothing until Run is pressed again.
   */
  runForm: TrialForm | null;
  runCountries: string[];
  cancelSignal: number;
  saveLabel: string;
  saving: boolean;
  saveMessage: string | null;
  /** True once the current ranking has been saved as a run (UI-012). */
  runSaved: boolean;
  savedRuns: SavedRunSummary[] | null;
  openRun: SavedRunDetail | null;
  loadingRuns: boolean;
  openingRunId: string | null;
  openRunError: string | null;
  /** Set when the saved-runs list fails to load. Kept apart from saveMessage so a failure never looks like an empty list. */
  runsError: string | null;
}

export interface PipelineActions {
  setMeta: (meta: MetaResponse | null) => void;
  setError: (error: string | null) => void;
  setForm: (updater: TrialForm | ((f: TrialForm) => TrialForm)) => void;
  dismissNotice: () => void;
  setOngoingTrialSites: (sites: LiveFacilityRow[]) => void;
  setSaveLabel: (label: string) => void;
  setOpenRun: (run: SavedRunDetail | null) => void;
  clearRunsError: () => void;
  clearOpenRunError: () => void;
  /** Whether a dashboard step can be opened yet (reads the latest state). */
  workflowStepAvailable: (step: WorkflowStep) => boolean;
  handleSave: () => Promise<boolean>;
  loadSavedRuns: () => Promise<void>;
  openSavedRun: (id: string) => Promise<void>;
  runAnalysis: (formToUse: TrialForm) => Promise<void>;
  runAnalysisFromNct: (
    lookup: NctLookupResponse,
    formToUse: TrialForm,
  ) => Promise<void>;
  handleSubmit: (e: FormEvent<HTMLFormElement>) => Promise<void>;
  cancelRun: () => void;
  analyzeOngoingTrialSites: () => Promise<void>;
  analyzeForCountry: (
    country: string,
    opts?: { background?: boolean },
  ) => Promise<FinalResult | null>;
  setAnalysisCountry: (country: string) => void;
  /** Clears per-country results when the indication changes. */
  resetCountryCaches: () => void;
}

export type PipelineStore = PipelineData & PipelineActions;

/* ------------------------------ derived values ----------------------------- */

/** Values computed from state. Use inside selectors, e.g. `pipelineDerived.canSave(s)`. */
export const pipelineDerived = {
  regionOptions: (s: PipelineStore) =>
    s.meta?.regionOptions ?? EMPTY_REGION_OPTIONS,
  completedCount: (s: PipelineStore) =>
    Object.values(s.stages).filter((x) => x.status === "complete").length,
  progressPct: (s: PipelineStore) =>
    Math.round((pipelineDerived.completedCount(s) / STAGE_LIST.length) * 100),
  pipelineDone: (s: PipelineStore) =>
    pipelineDerived.completedCount(s) === STAGE_LIST.length,
  runningStageLabel: (s: PipelineStore): string | null => {
    if (!s.running) return null;
    const inProgress = STAGE_LIST.find(
      (x) => s.stages[x.n]?.status === "in-progress",
    );
    if (inProgress)
      return `Stage ${inProgress.n} of ${STAGE_LIST.length}: ${inProgress.label}`;
    const nextPending = STAGE_LIST.find(
      (x) => s.stages[x.n]?.status === "pending",
    );
    if (nextPending)
      return `Stage ${nextPending.n} of ${STAGE_LIST.length}: ${nextPending.label}`;
    return "Finalizing recommendation…";
  },
  canSave: (s: PipelineStore) =>
    !s.running && !!s.ranking && s.ranking.length > 0,
  hasTopRegion: (s: PipelineStore) => !!s.topRegion,
  /**
   * Changes whenever step availability can change. Include it in a selector
   * next to `workflowStepAvailable` so the component re-renders when it should.
   */
  stepAvailabilityKey: (s: PipelineStore) =>
    [
      !!s.form.indication.trim(),
      !!s.topRegion,
      s.running,
      s.analyzing,
      !!s.riskAssessment,
      !!s.ranking,
      !!s.finalResult,
    ].join(""),
};

function computeSelectedCountries(
  s: Pick<PipelineData, "form" | "nctScope" | "nctScopeFacilities"> & {
    topRegion?: TopRegionInfo | null;
  },
): string[] {
  if (s.nctScope) {
    return [
      ...new Set(
        s.nctScopeFacilities
          .map((f) => f.country)
          .filter((c): c is string => !!c),
      ),
    ];
  }
  const fromRegions = countriesFromRegionKeys(s.form.regions);
  if (fromRegions.length > 0) return fromRegions;
  // No region chosen: default to the country of the analysis' top region, so
  // the map steps and Combination Planner open on it instead of "All countries".
  return s.topRegion?.country ? [s.topRegion.country] : [];
}

/* ---------------------------------- store ---------------------------------- */

export const usePipelineStore = create<PipelineStore>()((set, get) => {
  /** Applies a stage event to the stages map (same merge rules as before). */
  const applyStage = (payload: StageEventPayload) =>
    set((s) => ({
      stages: {
        ...s.stages,
        [payload.stage]: {
          status: payload.status,
          detail: payload.detail ?? s.stages[payload.stage]?.detail ?? null,
          data: payload.data ?? s.stages[payload.stage]?.data ?? null,
        },
      },
    }));

  const resetCountryState = {
    analysisCache: {} as Record<string, CountryAnalysis>,
    prefetchQueue: [] as string[],
    prefetchingCountries: new Set<string>(),
    countryErrors: {} as Record<string, string>,
  };

  /*
   * O-19: only the selected country's analysis may write to the screen.
   * - foregroundSeq: bumped whenever the shown country changes; an analysis
   *   started for an older selection keeps running quietly (its results are
   *   still cached) but no longer updates Risk/Ranking/Recommendation.
   * - runGeneration: bumped by a new run / indication; analyses from an older
   *   run don't write into the new run's cache at all.
   */
  let foregroundSeq = 0;
  let foregroundCountry: string | null = null;
  let runGeneration = 0;

  /** Stops the current on-screen analysis from writing; it finishes in the background. */
  const demoteForeground = () => {
    const prev = foregroundCountry;
    foregroundSeq++;
    foregroundCountry = null;
    if (prev) {
      set((s) => ({
        analyzing: false,
        prefetchingCountries: new Set(s.prefetchingCountries).add(prev),
      }));
    }
  };

  /** A new run / indication: older analyses stop writing anywhere (O-19). */
  const startNewGeneration = () => {
    runGeneration++;
    foregroundSeq++;
    foregroundCountry = null;
  };

  const actions: PipelineActions = {
    setMeta: (meta) => set({ meta }),
    setError: (error) => set({ error }),
    setForm: (updater) =>
      set((s) => ({
        form:
          typeof updater === "function"
            ? (updater as (f: TrialForm) => TrialForm)(s.form)
            : updater,
      })),
    dismissNotice: () => set({ notice: null }),
    setOngoingTrialSites: (sites) => set({ ongoingTrialSites: sites }),
    setSaveLabel: (saveLabel) => set({ saveLabel }),
    setOpenRun: (openRun) => set({ openRun }),
    clearRunsError: () => set({ runsError: null }),
    clearOpenRunError: () => set({ openRunError: null }),
    // Runs start a new generation themselves (O-19); this only clears caches.
    resetCountryCaches: () =>
      set({ ...resetCountryState, prefetchingCountries: new Set() }),

    workflowStepAvailable: (step) => {
      const s = get();
      // The Cohort Builder only needs an indication; it doesn't wait for the run.
      if (step === "cohort") return !!s.form.indication.trim() || !!s.topRegion;
      if (
        step === "site-map-global" ||
        step === "site-map-details" ||
        step === "site-combination"
      ) {
        return !!s.topRegion || s.running || s.analyzing;
      }
      if (step === "competing")
        return !!s.topRegion || s.running || s.analyzing;
      if (step === "risk")
        return !!s.riskAssessment || s.running || s.analyzing || !!s.topRegion;
      if (step === "ranking")
        return !!s.ranking || s.running || s.analyzing || !!s.topRegion;
      return !!s.finalResult || s.running || s.analyzing || !!s.topRegion;
    },

    handleSave: async () => {
      const s = get();
      if (!pipelineDerived.canSave(s) || !s.ranking) return false;
      set({ saving: true, saveMessage: null });
      try {
        const stage1Data = s.stages[1]?.data as {
          phase?: string;
          targetSampleSize?: number;
          durationMonths?: number;
          budgetTier?: string;
        } | null;
        // Save the parameters that produced these results, not unsaved form edits (O-17).
        const f = s.runForm ?? s.form;
        await createRun({
          label: s.saveLabel,
          indication: f.indication,
          phase: stage1Data?.phase ?? f.phase,
          sampleSize: stage1Data?.targetSampleSize ?? f.sampleSize,
          durationMonths: stage1Data?.durationMonths ?? f.durationMonths,
          budgetTier: stage1Data?.budgetTier ?? f.budgetTier,
          region: s.finalResult?.region,
          country: s.finalResult?.country,
          estimatedPatients: s.finalResult?.estimatedPatients,
          llm: s.llmInfo,
          final: s.finalResult,
          ranking: s.ranking,
        });
        toast.success(`Run "${s.saveLabel.trim()}" saved. Find it any time under History.`);
        set({ saveLabel: "", saveMessage: "Saved.", runSaved: true });
        await get().loadSavedRuns();
        return true;
      } catch (err) {
        set({ saveMessage: (err as Error).message });
        return false;
      } finally {
        set({ saving: false });
      }
    },

    loadSavedRuns: async () => {
      set({ loadingRuns: true, runsError: null });
      try {
        set({ savedRuns: await listRuns() });
      } catch (err) {
        // Keep whatever list we already had; the History modal shows the error with Retry.
        set({ runsError: (err as Error).message });
      } finally {
        set({ loadingRuns: false });
      }
    },

    openSavedRun: async (id) => {
      set({ openingRunId: id, openRunError: null });
      try {
        const detail = await getRun(id);
        if (!detail.sites || detail.sites.length === 0) {
          console.warn(
            `[openSavedRun] run ${id} loaded with no ranked sites — the detail modal will look empty.`,
            detail,
          );
        }
        set({ openRun: detail });
      } catch (err) {
        console.error(`[openSavedRun] failed to open run ${id}:`, err);
        set({ openRunError: (err as Error).message });
      } finally {
        set({ openingRunId: null });
      }
    },

    runAnalysis: async (formToUse) => {
      if (!formToUse.indication) {
        set({
          error: "Please select an indication before running the analysis.",
        });
        return;
      }
      // A new analysis refreshes map data: drop cached maps once, here, so the
      // map screens then share one fresh request instead of each forcing one.
      markLiveMapStale();
      markLiveTrialLandscapeStale(); // O-18: fresh ClinicalTrials.gov data for the new run
      startNewGeneration(); // O-19
      set({
        nctScope: null,
        nctScopeFacilities: [],
        stages: emptyStages(),
        finalResult: null,
        ranking: null,
        riskAssessment: null,
        llmInfo: null,
        error: null,
        running: true,
        runForm: formToUse,
        runCountries: countriesFromRegionKeys(formToUse.regions),
        ...resetCountryState,
        prefetchingCountries: new Set(),
      });
      let streamFailed = false;
      const abortController = new AbortController();
      runAbort = abortController;
      let runTopRegion: TopRegionInfo | null = null;
      let runRisk: RiskAssessmentRow[] | null = null;
      let runRanking: RankingRow[] | null = null;

      try {
        const res = await streamRun(formToUse, abortController.signal);
        await consumeStageStream(
          res,
          (payload) => {
            applyStage(payload);
            if (payload.stage === 2 && payload.status === "complete") {
              const top = (
                payload.data as { region: string; country: string }[]
              )?.[0];
              if (top) {
                runTopRegion = { region: top.region, country: top.country };
                set({ topRegion: runTopRegion });
              }
            }
            if (payload.stage === 8 && payload.llm)
              set({ llmInfo: payload.llm });
            if (payload.stage === 6 && payload.status === "complete") {
              runRisk = payload.data as RiskAssessmentRow[];
              set({ riskAssessment: runRisk });
            }
            if (payload.stage === 7 && payload.status === "complete") {
              runRanking = payload.data as RankingRow[];
              set({ ranking: runRanking });
            }
            if (payload.stage === 8 && payload.status === "complete") {
              const finalRes = payload.data as FinalResult;
              set({ finalResult: finalRes });
              if (runTopRegion && runRisk && runRanking) {
                const top = runTopRegion;
                set((s) => ({
                  analysisCountry: top.country,
                  analysisCache: {
                    ...s.analysisCache,
                    [top.country]: {
                      riskAssessment: runRisk!,
                      ranking: runRanking!,
                      finalResult: finalRes,
                      ongoingTrialSites: s.ongoingTrialSites ?? [],
                      topRegion: top,
                      analysisId: finalRes.analysisId ?? null,
                    },
                  },
                }));
              }
            }
          },
          (message) => {
            streamFailed = true;
            set({ error: message });
          },
        );
      } catch (err) {
        streamFailed = true;
        if ((err as Error).name !== "AbortError")
          set({ error: (err as Error).message });
      } finally {
        set({ running: false });
        runAbort = null;
        if (!streamFailed) navigate("competing");
      }
    },

    runAnalysisFromNct: async (lookup, formToUse) => {
      if (!formToUse.indication) {
        set({
          error: "Please select an indication before running the analysis.",
        });
        return;
      }
      const scopedFacilities = filterAnalyzableFacilities(
        lookup.facilities ?? [],
      );
      if (scopedFacilities.length === 0) {
        set({
          error: `${lookup.nctId} doesn't disclose any usable site locations, so it can't be scoped to a site-level analysis — try "Enter Study Details Manually" for a full indication-wide search instead.`,
        });
        return;
      }
      const countryCounts = new Map<string, number>();
      for (const f of scopedFacilities) {
        if (!f.country) continue;
        countryCounts.set(f.country, (countryCounts.get(f.country) ?? 0) + 1);
      }
      if (countryCounts.size === 0) {
        set({
          error: `${lookup.nctId}'s disclosed sites are missing country information, so a site-level analysis can't be scoped to them.`,
        });
        return;
      }

      startNewGeneration(); // O-19
      set({
        form: formToUse,
        stages: emptyStages(),
        finalResult: null,
        ranking: null,
        riskAssessment: null,
        llmInfo: null,
        error: null,
        notice: null,
        ongoingTrialSites: null,
        topRegion: null,
        analysisCountry: "",
        ...resetCountryState,
        prefetchingCountries: new Set(),
        nctScope: lookup.nctId,
        nctScopeFacilities: scopedFacilities,
        runForm: formToUse,
        runCountries: [...countryCounts.keys()],
      });

      const primaryCountry = [...countryCounts.entries()].sort(
        (a, b) => b[1] - a[1],
      )[0][0];
      const primaryResult = await get().analyzeForCountry(primaryCountry);
      if (primaryResult) set({ analysisCountry: primaryCountry });
      navigate("competing");
    },

    handleSubmit: async (e) => {
      e.preventDefault();
      await get().runAnalysis(get().form);
    },

    cancelRun: () => {
      if (!runAbort) return;
      runAbort.abort();
      set((s) => ({ cancelSignal: s.cancelSignal + 1 }));
    },

    analyzeOngoingTrialSites: async () => {
      const s = get();
      if (!s.ongoingTrialSites || s.ongoingTrialSites.length === 0) {
        set({
          error:
            "Search Ongoing Trials first — there are no live sites to analyze yet.",
        });
        return;
      }
      if (!s.topRegion) {
        set({
          error:
            "Run the initial analysis first so a region/country is selected.",
        });
        return;
      }
      const facilities = filterAnalyzableFacilities(s.ongoingTrialSites);
      if (facilities.length === 0) {
        set({
          error:
            "None of the loaded live sites have a usable facility name to analyze.",
        });
        return;
      }
      set({
        analyzing: true,
        error: null,
        ranking: null,
        riskAssessment: null,
        finalResult: null,
      });
      let localRisk: RiskAssessmentRow[] | null = null;
      let localRanking: RankingRow[] | null = null;
      let localResult: FinalResult | null = null;
      const localTopRegion = s.topRegion;
      const form = s.form;

      try {
        const res = await streamSiteAnalysis({
          indication: form.indication,
          phase: form.phase || undefined,
          sampleSize: form.sampleSize,
          durationMonths: form.durationMonths,
          budgetTier: form.budgetTier || undefined,
          ageGroups: form.ageGroups,
          region: localTopRegion.region,
          country: localTopRegion.country,
          facilities,
        });
        await consumeStageStream(
          res,
          (payload) => {
            applyStage(payload);
            if (payload.stage === 8 && payload.llm)
              set({ llmInfo: payload.llm });
            if (payload.stage === 6 && payload.status === "complete") {
              localRisk = payload.data as RiskAssessmentRow[];
              set({ riskAssessment: localRisk });
            }
            if (payload.stage === 7 && payload.status === "complete") {
              localRanking = payload.data as RankingRow[];
              set({ ranking: localRanking });
            }
            if (payload.stage === 8 && payload.status === "complete") {
              localResult = payload.data as FinalResult;
              set({ finalResult: localResult });
            }
          },
          (message) => set({ error: message }),
        );
        if (localRisk && localRanking && localResult) {
          const risk = localRisk;
          const rank = localRanking;
          const result: FinalResult = localResult;
          set((st) => ({
            analysisCache: {
              ...st.analysisCache,
              [localTopRegion.country]: {
                riskAssessment: risk,
                ranking: rank,
                finalResult: result,
                ongoingTrialSites: facilities,
                topRegion: localTopRegion,
                analysisId: result.analysisId ?? null,
              },
            },
          }));
        }
      } catch (err) {
        set({ error: (err as Error).message });
      } finally {
        set({ analyzing: false });
      }
    },

    analyzeForCountry: async (country, opts) => {
      const background = !!opts?.background;
      const generation = runGeneration;
      const token = background ? -1 : ++foregroundSeq;
      /** True while this analysis is the one shown on screen (O-19). */
      const shown = () => !background && token === foregroundSeq;
      if (!background) foregroundCountry = country;
      // Analyse with the parameters of the run being shown, not unsaved form edits (O-17).
      const form = get().runForm ?? get().form;
      if (!form.indication) {
        if (shown())
          set({ error: "Select an indication before analyzing a country." });
        return null;
      }
      const regionMatch = pipelineDerived
        .regionOptions(get())
        .find((r) => r.country === country);
      const region = regionMatch?.region ?? country;

      if (background) {
        set((s) => ({
          prefetchingCountries: new Set(s.prefetchingCountries).add(country),
        }));
      } else {
        set({
          analyzing: true,
          error: null,
          ranking: null,
          riskAssessment: null,
          finalResult: null,
        });
      }
      let result: FinalResult | null = null;
      let localRisk: RiskAssessmentRow[] | null = null;
      let localRanking: RankingRow[] | null = null;
      const localTopRegion: TopRegionInfo = { region, country };
      const setCountryError = (msg: string) =>
        set((s) => ({ countryErrors: { ...s.countryErrors, [country]: msg } }));

      try {
        let facilities: LiveFacilityRow[];
        const { nctScope, nctScopeFacilities } = get();
        if (nctScope) {
          const ownSitesInCountry = nctScopeFacilities.filter((f) =>
            countryMatches(f.country, country),
          );
          facilities = filterAnalyzableFacilities(ownSitesInCountry);
          if (facilities.length === 0) {
            const msg =
              ownSitesInCountry.length > 0
                ? `${nctScope} discloses site(s) in ${country}, but none had a usable facility name to analyze.`
                : `${nctScope} doesn't disclose any site locations in ${country}.`;
            if (shown()) set({ error: msg });
            setCountryError(msg);
            return null;
          }
        } else {
          const landscape = await fetchLiveTrialLandscape({
            indication: form.indication,
            country,
            ageGroups: form.ageGroups,
          });
          const recentFacilities = filterRecentFacilities(landscape.facilities);
          facilities = filterAnalyzableFacilities(recentFacilities);
          if (facilities.length === 0) {
            const msg =
              recentFacilities.length > 0
                ? `Live ClinicalTrials.gov sites were found for "${form.indication}" in ${country}, but none had a usable facility name to analyze.`
                : `No live ClinicalTrials.gov sites found for "${form.indication}" in ${country} (within the last 3 years).`;
            if (shown()) set({ error: msg });
            setCountryError(msg);
            return null;
          }
        }
        if (shown())
          set({ ongoingTrialSites: facilities, topRegion: localTopRegion });

        const res = await streamSiteAnalysis({
          indication: form.indication,
          phase: form.phase || undefined,
          sampleSize: form.sampleSize,
          durationMonths: form.durationMonths,
          budgetTier: form.budgetTier || undefined,
          ageGroups: form.ageGroups,
          region,
          country,
          facilities,
        });
        await consumeStageStream(
          res,
          (payload) => {
            if (shown()) {
              applyStage(payload);
              if (payload.stage === 8 && payload.llm)
                set({ llmInfo: payload.llm });
            }
            if (payload.stage === 6 && payload.status === "complete") {
              localRisk = payload.data as RiskAssessmentRow[];
              if (shown()) set({ riskAssessment: localRisk });
            }
            if (payload.stage === 7 && payload.status === "complete") {
              localRanking = payload.data as RankingRow[];
              if (shown()) set({ ranking: localRanking });
            }
            if (payload.stage === 8 && payload.status === "complete") {
              result = payload.data as FinalResult;
              if (shown()) set({ finalResult: result });
            }
          },
          (message) => {
            if (shown()) set({ error: message });
          },
        );
        if (localRisk && localRanking && result && generation === runGeneration) {
          const risk = localRisk;
          const rank = localRanking;
          const fin: FinalResult = result;
          set((s) => {
            const countryErrors = { ...s.countryErrors };
            delete countryErrors[country];
            return {
              analysisCache: {
                ...s.analysisCache,
                [country]: {
                  riskAssessment: risk,
                  ranking: rank,
                  finalResult: fin,
                  ongoingTrialSites: facilities,
                  topRegion: localTopRegion,
                  analysisId: fin.analysisId ?? null,
                },
              },
              countryErrors:
                country in s.countryErrors ? countryErrors : s.countryErrors,
            };
          });
        }
        return result;
      } catch (err) {
        const msg = (err as Error).message;
        if (shown()) set({ error: msg });
        setCountryError(msg);
        return null;
      } finally {
        if (shown()) {
          foregroundCountry = null;
          set({ analyzing: false });
        } else {
          // Background, or switched away from mid-analysis (O-19).
          set((s) => {
            const next = new Set(s.prefetchingCountries);
            next.delete(country);
            return { prefetchingCountries: next };
          });
        }
      }
    },

    setAnalysisCountry: (country) => {
      // A different country is now shown: the one still analysing keeps going
      // quietly (and is cached when done) but can't overwrite this one (O-19).
      if (foregroundCountry && foregroundCountry !== country) demoteForeground();
      set({ analysisCountry: country });
      if (!country) return;
      const s = get();
      const cached = s.analysisCache[country];
      if (cached) {
        set({
          riskAssessment: cached.riskAssessment,
          ranking: cached.ranking,
          finalResult: cached.finalResult,
          ongoingTrialSites: cached.ongoingTrialSites,
          topRegion: cached.topRegion,
        });
        return;
      }
      set({ riskAssessment: null, ranking: null, finalResult: null });
      if (s.prefetchingCountries.has(country)) {
        set((st) => ({
          prefetchQueue: st.prefetchQueue.includes(country)
            ? [country, ...st.prefetchQueue.filter((c) => c !== country)]
            : st.prefetchQueue,
        }));
        return;
      }
      void get().analyzeForCountry(country);
    },
  };

  return {
    meta: null,
    form: EMPTY_FORM,
    stages: emptyStages(),
    running: false,
    llmInfo: null,
    finalResult: null,
    ranking: null,
    riskAssessment: null,
    error: null,
    notice: null,
    ongoingTrialSites: null,
    analyzing: false,
    nctScope: null,
    nctScopeFacilities: [],
    topRegion: null,
    analysisCountry: "",
    ...resetCountryState,
    runForm: null,
    runCountries: [],
    selectedCountries: computeSelectedCountries({
      form: EMPTY_FORM,
      nctScope: null,
      nctScopeFacilities: [],
    }),
    cancelSignal: 0,
    saveLabel: "",
    saving: false,
    saveMessage: null,
    runSaved: false,
    savedRuns: null,
    openRun: null,
    loadingRuns: false,
    openingRunId: null,
    openRunError: null,
    runsError: null,
    ...actions,
  };
});

// Keep selectedCountries in sync with the form regions / NCT scope, and only
// replace the array when its contents change (so subscribers don't re-render).
usePipelineStore.subscribe((s, prev) => {
  if (
    s.form.regions === prev.form.regions &&
    s.topRegion === prev.topRegion &&
    s.nctScope === prev.nctScope &&
    s.nctScopeFacilities === prev.nctScopeFacilities
  ) {
    return;
  }
  const next = computeSelectedCountries(s);
  if (next.join("|") !== s.selectedCountries.join("|"))
    usePipelineStore.setState({ selectedCountries: next });
});

/** Snapshot of the store before any session restore, used to reset it on sign-out (UI-011). */
const initialPipelineState = usePipelineStore.getState();

/** Clears all analysis state in memory. Called on sign-out. */
export function resetPipelineStore(): void {
  usePipelineStore.setState(initialPipelineState, true);
}

/* ------------------------ session restore (UI-011) ------------------------ */

/** Results kept across a page refresh. UI flags (running, analyzing…) are not kept. */
const SESSION_FIELDS = [
  "form",
  "analysisCountry",
  "selectedCountries",
  "ranking",
  "riskAssessment",
  "finalResult",
  "ongoingTrialSites",
  "topRegion",
  "llmInfo",
  "nctScope",
  "nctScopeFacilities",
  "runSaved",
] as const;

try {
  const raw = window.sessionStorage.getItem(PIPELINE_SESSION_KEY);
  if (raw) usePipelineStore.setState(JSON.parse(raw) as Partial<PipelineStore>);
} catch {
  /* unreadable snapshot: start empty */
}

usePipelineStore.subscribe((s, prev) => {
  if (!SESSION_FIELDS.some((k) => s[k] !== prev[k])) return;
  const snapshot: Partial<Record<(typeof SESSION_FIELDS)[number], unknown>> = {};
  for (const k of SESSION_FIELDS) snapshot[k] = s[k];
  try {
    window.sessionStorage.setItem(PIPELINE_SESSION_KEY, JSON.stringify(snapshot));
  } catch {
    /* storage full: results work in memory but won't survive a refresh */
  }
});

// A new analysis result is unsaved until the user saves it.
usePipelineStore.subscribe((s, prev) => {
  if (s.ranking !== prev.ranking && s.runSaved === prev.runSaved && s.runSaved) {
    usePipelineStore.setState({ runSaved: false });
  }
});

/**
 * Subscribe to just the fields a component needs. The selector should return
 * a small object of fields; the component re-renders only when one of them
 * changes (shallow comparison).
 */
export function usePipelineSelect<T extends object>(selector: (s: PipelineStore) => T): T {
  return usePipelineStore(useShallow(selector));
}