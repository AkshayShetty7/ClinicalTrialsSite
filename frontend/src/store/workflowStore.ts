import { create } from "zustand";
import { persist, type PersistStorage, type StateStorage, type StorageValue } from "zustand/middleware";
import { emptyCdp } from "../constants/cdp";
import type {
  CdpData,
  CdpReportSnapshot,
  CdpSourceDocument,
  CdpEnrollmentStrategy,
  CdpProtocolDetails,
  CdpStep,
  CdpStudyProfile,
  CdpTargetProductProfile,
  CountryStrategyResponse,
  EnrollmentPlanInputs,
  EvidenceGapAssessment,
  ExecutiveSummaryResponse,
  MilestoneOverride,
  ProtocolExtraction,
  StrategicObjective,
  WorkflowMode,
} from "../types/cdp";
import { dropKeys, EDIT_GROUPS, readText, writeText } from "../utils/cdpEdits";

/** Saved-plan identity of the plan on screen (UI-052). */
export interface SavedCdpRef {
  id: string;
  label: string;
  /** Latest saved version (0 = only autosaved so far). */
  version: number;
  isDraft: boolean;
}

/** pending = changes not yet autosaved; unavailable = saving isn't configured on the server. */
export type CdpSaveStatus = "idle" | "pending" | "saving" | "saved" | "error" | "unavailable";

/** Uploaded document text kept with saved plans is capped to keep saves small. */
const MAX_SAVED_DOC_CHARS = 300_000;

/**
 * Global workflow state for the dual-entry platform.
 *
 * - DIRECT_ANALYSIS: the existing Start Analysis flow; nothing in here is
 *   required, and CDP data is ignored everywhere downstream.
 * - CDP_DRIVEN: the Clinical Development Plan flow; CDP outputs pre-fill the
 *   Analysis Parameters, add strategic ranking and extend the final report.
 *
 * Site-selection pipeline state (runs, ranking, risk) intentionally stays in
 * PipelineContext, so both modes share one downstream engine.
 */

function firstOfNextMonthIso(): string {
  const d = new Date();
  return new Date(Date.UTC(d.getFullYear(), d.getMonth() + 1, 1)).toISOString().slice(0, 10);
}

export function defaultEnrollmentInputs(): EnrollmentPlanInputs {
  return { startDate: firstOfNextMonthIso(), siteRate: "", allocationOverrides: {}, siteOverrides: {} };
}

export interface WorkflowState {
  workflowMode: WorkflowMode;
  setWorkflowMode: (mode: WorkflowMode) => void;

  cdpData: CdpData;
  setCdpData: (updater: CdpData | ((prev: CdpData) => CdpData)) => void;
  updateProfile: (patch: Partial<CdpStudyProfile>) => void;
  updateTpp: (patch: Partial<CdpTargetProductProfile>) => void;
  updateEnrollment: (patch: Partial<CdpEnrollmentStrategy>) => void;
  updateProtocol: (patch: Partial<CdpProtocolDetails>) => void;
  toggleObjective: (objective: StrategicObjective) => void;

  /**
   * Field paths (e.g. "profile.indication") the user typed by hand. When a
   * protocol is also uploaded, extracted values fill every field EXCEPT these,
   * so manual entries override the document.
   */
  manualFields: string[];

  /** Uploaded/pasted source document — kept in memory only (not persisted). */
  sourceDocument: CdpSourceDocument | null;
  setSourceDocument: (doc: CdpSourceDocument | null) => void;

  extraction: ProtocolExtraction | null;
  setExtraction: (e: ProtocolExtraction | null) => void;

  executiveSummary: ExecutiveSummaryResponse | null;
  setExecutiveSummary: (s: ExecutiveSummaryResponse | null) => void;

  /** ISO time the last "Generate Clinical Development Plan" run finished. */
  generatedAt: string | null;
  setGeneratedAt: (iso: string | null) => void;

  evidenceGapData: EvidenceGapAssessment | null;
  setEvidenceGapData: (d: EvidenceGapAssessment | null) => void;

  countryStrategyData: CountryStrategyResponse | null;
  /** keepChoices (UI-014): regenerating keeps the user's country picks and split overrides. */
  setCountryStrategyData: (d: CountryStrategyResponse | null, opts?: { keepChoices?: boolean }) => void;
  /** Countries the user has confirmed for the plan (defaults to AI recommendations). */
  selectedStrategyCountries: string[];
  toggleStrategyCountry: (country: string) => void;

  enrollmentInputs: EnrollmentPlanInputs;
  setEnrollmentInputs: (patch: Partial<EnrollmentPlanInputs>) => void;

  cdpStep: CdpStep;
  setCdpStep: (step: CdpStep) => void;

  copilotOpen: boolean;
  setCopilotOpen: (open: boolean) => void;

  resetCdp: () => void;

  /* ---- Editable AI text (UI-052) ---- */
  /** Original AI text of each edited section, keyed by edit key (see utils/cdpEdits). */
  aiOriginals: Record<string, string>;
  editText: (key: string, text: string) => void;
  revertText: (key: string) => void;
  /** User overrides of computed milestone decisions, by milestone id. */
  milestoneOverrides: Record<string, MilestoneOverride>;
  setMilestoneOverride: (id: string, patch: MilestoneOverride | null) => void;

  /* ---- Saving (UI-052) ---- */
  /** Increases whenever a different plan is put on screen (reset / load). */
  planEpoch: number;
  savedReport: SavedCdpRef | null;
  setSavedReport: (ref: SavedCdpRef | null) => void;
  saveStatus: CdpSaveStatus;
  lastSavedAt: string | null;
  saveMessage: string | null;
  setSaveState: (patch: { saveStatus?: CdpSaveStatus; lastSavedAt?: string | null; saveMessage?: string | null }) => void;

  /** Snapshot of the current plan (for saving). */
  getReportSnapshot: () => CdpReportSnapshot;
  /**
   * Restores a saved plan. Opens the Final CDP Report step unless `step` is
   * given; `ref` links the plan to its saved record so later saves update it.
   */
  loadReportSnapshot: (snap: CdpReportSnapshot, opts?: { ref?: SavedCdpRef | null; step?: CdpStep }) => void;
}

const touch = (d: CdpData): CdpData => ({ ...d, updatedAt: new Date().toISOString() });
const markManual = (existing: string[], section: string, patch: object): string[] => {
  const add = Object.keys(patch).map((k) => `${section}.${k}`);
  return [...new Set([...existing, ...add])];
};

/** sessionStorage wrapper that never throws (private mode, blocked storage). */
const safeSessionStorage: StateStorage = {
  getItem: (name) => {
    try {
      return window.sessionStorage.getItem(name);
    } catch {
      return null;
    }
  },
  setItem: (name, value) => {
    try {
      window.sessionStorage.setItem(name, value);
    } catch {
      /* storage unavailable — state still works in memory */
    }
  },
  removeItem: (name) => {
    try {
      window.sessionStorage.removeItem(name);
    } catch {
      /* ignore */
    }
  },
};

/**
 * O-12: the store saves itself to sessionStorage after every change. Writing
 * (and JSON-encoding) the whole plan on every keystroke made typing laggy, so
 * writes are batched: the latest state is written ~300 ms after the last
 * change, and immediately when the tab is hidden or closed.
 */
const PERSIST_DELAY_MS = 300;

function batchedSessionStorage<S>(): PersistStorage<S> {
  const pending = new Map<string, StorageValue<S>>();
  let timer: ReturnType<typeof setTimeout> | null = null;

  const flush = () => {
    if (timer) {
      clearTimeout(timer);
      timer = null;
    }
    for (const [name, value] of pending) {
      try {
        safeSessionStorage.setItem(name, JSON.stringify(value));
      } catch {
        /* not serialisable / storage full — state still works in memory */
      }
    }
    pending.clear();
  };

  if (typeof window !== "undefined") {
    window.addEventListener("pagehide", flush);
    window.addEventListener("beforeunload", flush);
    document.addEventListener("visibilitychange", () => {
      if (document.visibilityState === "hidden") flush();
    });
  }

  return {
    getItem: (name) => {
      if (pending.has(name)) return pending.get(name) ?? null;
      const raw = safeSessionStorage.getItem(name);
      if (typeof raw !== "string" || !raw) return null;
      try {
        return JSON.parse(raw) as StorageValue<S>;
      } catch {
        return null;
      }
    },
    setItem: (name, value) => {
      pending.set(name, value);
      if (timer) clearTimeout(timer);
      timer = setTimeout(flush, PERSIST_DELAY_MS);
    },
    removeItem: (name) => {
      pending.delete(name);
      safeSessionStorage.removeItem(name);
    },
  };
}

export const useWorkflowStore = create<WorkflowState>()(
  persist(
    (set, get) => ({
      workflowMode: "DIRECT_ANALYSIS",
      setWorkflowMode: (workflowMode) => set({ workflowMode }),

      cdpData: emptyCdp(),
      setCdpData: (updater) =>
        set((s) => ({ cdpData: touch(typeof updater === "function" ? updater(s.cdpData) : updater) })),
      updateProfile: (patch) =>
        set((s) => ({
          cdpData: touch({ ...s.cdpData, profile: { ...s.cdpData.profile, ...patch } }),
          manualFields: markManual(s.manualFields, "profile", patch),
        })),
      updateTpp: (patch) =>
        set((s) => ({
          cdpData: touch({ ...s.cdpData, tpp: { ...s.cdpData.tpp, ...patch } }),
          manualFields: markManual(s.manualFields, "tpp", patch),
        })),
      updateEnrollment: (patch) =>
        set((s) => ({
          cdpData: touch({ ...s.cdpData, enrollment: { ...s.cdpData.enrollment, ...patch } }),
          manualFields: markManual(s.manualFields, "enrollment", patch),
        })),
      updateProtocol: (patch) =>
        set((s) => ({
          cdpData: touch({ ...s.cdpData, protocol: { ...s.cdpData.protocol, ...patch } }),
          manualFields: markManual(s.manualFields, "protocol", patch),
        })),
      toggleObjective: (o) =>
        set((s) => {
          const has = s.cdpData.objectives.includes(o);
          return {
            cdpData: touch({
              ...s.cdpData,
              objectives: has ? s.cdpData.objectives.filter((x) => x !== o) : [...s.cdpData.objectives, o],
            }),
            manualFields: s.manualFields.includes("objectives") ? s.manualFields : [...s.manualFields, "objectives"],
          };
        }),

      manualFields: [],

      sourceDocument: null,
      setSourceDocument: (sourceDocument) => set({ sourceDocument }),

      extraction: null,
      setExtraction: (extraction) => set({ extraction }),

      executiveSummary: null,
      // New AI text replaces any edits to the old text.
      setExecutiveSummary: (executiveSummary) =>
        set((s) => ({ executiveSummary, aiOriginals: dropKeys(s.aiOriginals, EDIT_GROUPS.summary) })),

      generatedAt: null,
      setGeneratedAt: (generatedAt) => set({ generatedAt }),

      evidenceGapData: null,
      setEvidenceGapData: (evidenceGapData) =>
        set((s) => ({ evidenceGapData, aiOriginals: dropKeys(s.aiOriginals, EDIT_GROUPS.evidence) })),

      countryStrategyData: null,
      setCountryStrategyData: (d, opts) =>
        set((s) => {
          const recommended = d ? d.countries.filter((c) => c.recommended).map((c) => c.country) : [];
          const keep = !!opts?.keepChoices && !!s.countryStrategyData && !!d;
          // Keep the user's picks that still exist in the new result; otherwise use the AI picks.
          const available = new Set(d?.countries.map((c) => c.country) ?? []);
          const kept = s.selectedStrategyCountries.filter((c) => available.has(c));
          return {
            countryStrategyData: d,
            aiOriginals: dropKeys(s.aiOriginals, EDIT_GROUPS.countries),
            selectedStrategyCountries: keep && kept.length > 0 ? kept : recommended,
            // Per-country overrides belong to the previous country mix, unless the user is keeping their choices.
            enrollmentInputs: keep
              ? s.enrollmentInputs
              : { ...s.enrollmentInputs, allocationOverrides: {}, siteOverrides: {} },
          };
        }),
      selectedStrategyCountries: [],
      toggleStrategyCountry: (country) =>
        set((s) => ({
          selectedStrategyCountries: s.selectedStrategyCountries.includes(country)
            ? s.selectedStrategyCountries.filter((c) => c !== country)
            : [...s.selectedStrategyCountries, country],
        })),

      enrollmentInputs: defaultEnrollmentInputs(),
      setEnrollmentInputs: (patch) => set((s) => ({ enrollmentInputs: { ...s.enrollmentInputs, ...patch } })),

      cdpStep: "cdp-dashboard",
      setCdpStep: (cdpStep) => set({ cdpStep }),

      copilotOpen: false,
      setCopilotOpen: (copilotOpen) => set({ copilotOpen }),

      aiOriginals: {},
      editText: (key, text) =>
        set((s) => {
          const current = readText(s, key);
          if (current === null || current === text) return {};
          // Keep the first (AI) version; restoring the AI text clears the edit.
          const original = s.aiOriginals[key] ?? current;
          const aiOriginals = { ...s.aiOriginals };
          if (text === original) delete aiOriginals[key];
          else aiOriginals[key] = original;
          return { ...writeText(s, key, text), aiOriginals };
        }),
      revertText: (key) =>
        set((s) => {
          const original = s.aiOriginals[key];
          if (original === undefined) return {};
          const aiOriginals = { ...s.aiOriginals };
          delete aiOriginals[key];
          return { ...writeText(s, key, original), aiOriginals };
        }),
      milestoneOverrides: {},
      setMilestoneOverride: (id, patch) =>
        set((s) => {
          const next = { ...s.milestoneOverrides };
          if (!patch) delete next[id];
          else {
            const merged = { ...next[id], ...patch };
            if (merged.decision === undefined && merged.decisionNote === undefined) delete next[id];
            else next[id] = merged;
          }
          return { milestoneOverrides: next };
        }),

      planEpoch: 0,
      savedReport: null,
      setSavedReport: (savedReport) => set({ savedReport }),
      saveStatus: "idle",
      lastSavedAt: null,
      saveMessage: null,
      setSaveState: (patch) => set(patch),

      getReportSnapshot: () => {
        const s = get();
        const doc = s.sourceDocument;
        return {
          version: 2,
          cdpData: s.cdpData,
          evidenceGapData: s.evidenceGapData,
          countryStrategyData: s.countryStrategyData,
          selectedStrategyCountries: s.selectedStrategyCountries,
          enrollmentInputs: s.enrollmentInputs,
          executiveSummary: s.executiveSummary,
          generatedAt: s.generatedAt,
          aiOriginals: s.aiOriginals,
          milestoneOverrides: s.milestoneOverrides,
          sourceDocument: doc ? { ...doc, text: doc.text.slice(0, MAX_SAVED_DOC_CHARS) } : null,
          manualFields: s.manualFields,
          cdpStep: s.cdpStep,
        };
      },
      loadReportSnapshot: (snap, opts) =>
        set({
          cdpData: snap.cdpData,
          evidenceGapData: snap.evidenceGapData,
          countryStrategyData: snap.countryStrategyData,
          selectedStrategyCountries: snap.selectedStrategyCountries ?? [],
          enrollmentInputs: snap.enrollmentInputs ?? defaultEnrollmentInputs(),
          executiveSummary: snap.executiveSummary,
          // Keeps the loaded plan from being flagged "edited since generation".
          generatedAt: snap.generatedAt ?? snap.cdpData.updatedAt ?? new Date().toISOString(),
          aiOriginals: snap.aiOriginals ?? {},
          milestoneOverrides: snap.milestoneOverrides ?? {},
          manualFields: snap.manualFields ?? [],
          sourceDocument: snap.sourceDocument ?? null,
          extraction: null,
          cdpStep: opts?.step ?? "cdp-report",
          planEpoch: get().planEpoch + 1,
          savedReport: opts?.ref ?? null,
          saveStatus: opts?.ref ? "saved" : "idle",
          lastSavedAt: null,
          saveMessage: null,
        }),

      resetCdp: () =>
        set({
          cdpData: emptyCdp(),
          manualFields: [],
          sourceDocument: null,
          executiveSummary: null,
          generatedAt: null,
          extraction: null,
          evidenceGapData: null,
          countryStrategyData: null,
          selectedStrategyCountries: [],
          enrollmentInputs: defaultEnrollmentInputs(),
          cdpStep: "cdp-dashboard",
          aiOriginals: {},
          milestoneOverrides: {},
          planEpoch: get().planEpoch + 1,
          savedReport: null,
          saveStatus: "idle",
          lastSavedAt: null,
          saveMessage: null,
        }),
    }),
    {
      name: "ctss-workflow",
      version: 3,
      migrate: (persisted, version) => {
        const st = (persisted ?? {}) as Record<string, unknown>;
        // v1 had a separate "AI CDP Generation" step, now merged into the CDP screen.
        if (version < 2 && st.cdpStep === "cdp-ai-generation") st.cdpStep = "cdp-dashboard";
        // v3: copilot messages are no longer persisted; drop them from old saved state.
        if (version < 3) delete st.copilotMessages;
        return st as unknown as WorkflowState;
      },
      storage: batchedSessionStorage(),
      // UI-only flags are not persisted.
      partialize: (s) => ({
        workflowMode: s.workflowMode,
        cdpData: s.cdpData,
        manualFields: s.manualFields,
        extraction: s.extraction,
        executiveSummary: s.executiveSummary,
        generatedAt: s.generatedAt,
        evidenceGapData: s.evidenceGapData,
        countryStrategyData: s.countryStrategyData,
        selectedStrategyCountries: s.selectedStrategyCountries,
        enrollmentInputs: s.enrollmentInputs,
        cdpStep: s.cdpStep,
        aiOriginals: s.aiOriginals,
        milestoneOverrides: s.milestoneOverrides,
        savedReport: s.savedReport,
      }),
    },
  ),
);

export const useIsCdpMode = () => useWorkflowStore((s) => s.workflowMode === "CDP_DRIVEN");