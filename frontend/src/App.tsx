import { Suspense, useEffect, useState, type ReactNode } from "react";
import { hadStoredSession, readStoredEntryMode, writeStoredEntryMode } from "./utils/sessionRestore";
import StageLoader from "./components/ui/StageLoader";
import { useBeforeUnloadWarning, useHasUnsavedWork } from "./hooks/useUnsavedChanges";
import { useConfirm } from "./hooks/useConfirm";
import { useStepDirection } from "./hooks/useStepDirection";import { entryRouteFromHash, useEntryRoute } from "./hooks/useEntryRoute";
// Only the styles the always-loaded screens need. CDP, sign-in and Data Hub
// styles are imported by those screens, so they arrive with their lazy chunks.
import "./styles/App.css";
import "./styles/shared-ui.css";
import { AuthProvider, useAuth } from "./context/AuthContext";
import { isChunkLoadError, lazyScreen, whenIdle } from "./utils/lazyScreen";
import { PipelineProvider } from "./context/PipelineContext";
import { RouteProvider, useRoute } from "./context/RouteContext";
import { SiteMapProvider } from "./context/SiteMapContext";
import { usePipelineSelect, pipelineDerived } from "./hooks/usePipeline";
import TopBar from "./components/layout/TopBar";
import ParametersFormPage from "./components/layout/ParametersFormPage";
import EditParametersModal from "./components/layout/EditParametersModal";
import WorkflowNav from "./components/layout/WorkflowNav";
import CompetingTrialsPanel from "./components/prediction/CompetingTrialsPanel";
import RiskAssessmentPanel from "./components/risk/RiskAssessmentPanel";
import SiteRankingPanel from "./components/ranking/SiteRankingPanel";
import RecommendationPanel from "./components/recommendation/RecommendationPanel";
import SiteMapGlobalPage from "./components/sitemap/SiteMapGlobalPage";
import CohortBuilderPage from "./components/cohort/CohortBuilderPage";
import SiteMapDetailsPage from "./components/sitemap/SiteMapDetailsPage";
import SiteCombinationPlannerPage from "./components/sitemap/SiteCombinationPlannerPage";
import HistoryModal from "./components/runs/HistoryModal";
import ErrorBoundary from "./components/ui/ErrorBoundary";
import ToastViewport from "./components/ui/ToastViewport";
import RunAnalysisOverlay from "./components/ui/RunAnalysisOverlay";
import LandingScreen from "./components/landing/LandingScreen";
import RareDiseasePage from "./components/rareDisease/RareDiseasePage";
import { countriesFromRegionKeys } from "./utils/region";
// Code splitting (O-05): these screens, and the stylesheets they import, load
// only when first shown (or ahead of time when the browser is idle).
const LoginPage = lazyScreen(() => import("./components/auth/LoginPage"));
const CdpWorkspace = lazyScreen(() => import("./components/cdp/CdpWorkspace"));
const SharedReportView = lazyScreen(() => import("./components/cdp/SharedReportView"));
const DataIngestionPage = lazyScreen(() => import("./components/ingestion/DataIngestionPage"));
const ManageConnectionsPage = lazyScreen(() => import("./components/ingestion/ManageConnectionsPage"));

/** Shown while a lazy screen's code and styles download. */
function ScreenLoader() {
  return (
    <div className="app-restoring" style={{ display: "flex", alignItems: "center", justifyContent: "center", minHeight: "60vh" }}>
      <StageLoader label="Loading…" />
    </div>
  );
}
import { capturePendingShare, clearPendingShare, getPendingShare } from "./utils/shareLink";
import { hasPlanContent } from "./hooks/useCdpSave";

// UI-057: pick up a ?cdpShare=… link before the router touches the URL.
capturePendingShare();
import { useWorkflowStore } from "./store/workflowStore";
import { cdpToTrialForm } from "./utils/cdpForm";
import ErrorBanner from "./components/ui/ErrorBanner";
import { WORKFLOW_STEPS, WORKFLOW_STEP_KEYS } from "./constants/workflow";

function Dashboard({
  onGoToLanding,
  onOpenCdp,
  onOpenDataIngestion,
}: {
  onGoToLanding: () => void;
  onOpenDataIngestion: () => void;
  /** Only set for runs that came from the CDP workflow. */
  onOpenCdp?: () => void;
}) {
  const [historyOpen, setHistoryOpen] = useState(false);
  const [editParametersOpen, setEditParametersOpen] = useState(false);
  const {
    form,
    error,
    setError,
    notice,
    dismissNotice,
    workflowStepAvailable,
    running,
    analyzing,
    nctScope,
    runForm,
    analysisCountry,
    runAnalysis,
    analyzeForCountry,
  } = usePipelineSelect((s) => ({
    form: s.form,
    running: s.running,
    analyzing: s.analyzing,
    nctScope: s.nctScope,
    runForm: s.runForm,
    analysisCountry: s.analysisCountry,
    runAnalysis: s.runAnalysis,
    analyzeForCountry: s.analyzeForCountry,
    error: s.error,
    setError: s.setError,
    notice: s.notice,
    dismissNotice: s.dismissNotice,
    workflowStepAvailable: s.workflowStepAvailable,
    stepAvailabilityKey: pipelineDerived.stepAvailabilityKey(s),
  }));
  const { route } = useRoute();
  const locked = !workflowStepAvailable(route);
  // The incoming step slides in from the side the user is moving towards.
  const stepDirection = useStepDirection(route, WORKFLOW_STEP_KEYS);

  // Retry re-does the step that failed: one country's analysis, or the whole run.
  // Not offered while something is running, or for NCT-scoped runs (they start from a lookup we no longer hold).
  const retryForm = runForm ?? form;
  const retryError =
    running || analyzing
      ? undefined
      : analysisCountry
        ? () => void analyzeForCountry(analysisCountry)
        : !nctScope && retryForm.indication
          ? () => void runAnalysis(retryForm)
          : undefined;

  return (
    <div className="app-shell">
      <RunAnalysisOverlay />
      <TopBar
        onOpenHistory={() => setHistoryOpen(true)}
        onEditParameters={() => setEditParametersOpen(true)}
        onGoToLanding={onGoToLanding}
        onOpenDataIngestion={onOpenDataIngestion}
      />

      <div className="dashboard-body">
        <main className="main-panel">
          <WorkflowNav onOpenCdp={onOpenCdp} />

          {error && <ErrorBanner message={error} onRetry={retryError} onDismiss={() => setError(null)} />}

          {notice && (
            <div className="shell-notice">
              <p className="notice-text">{notice}</p>
              <button
                type="button"
                className="notice-dismiss"
                onClick={dismissNotice}
                aria-label="Dismiss notice"
              >
                ×
              </button>
            </div>
          )}

          <div className="wizard-panel" data-direction={stepDirection}>
            {locked ? (
              // Keyed by step so moving between two locked steps still animates.
              <div className="card" key={route}>
                <p className="predict-placeholder">
                  Run the analysis to unlock{" "}
                  <strong>{WORKFLOW_STEPS.find((s) => s.key === route)?.label ?? "this step"}</strong>.
                  Use <em>Edit Parameters</em> in the top bar if you need to
                  change the inputs first.
                </p>
              </div>
            ) : (
              <>
                {route === "cohort" && <CohortBuilderPage />}
                {route === "site-map-global" && <SiteMapGlobalPage />}
                {route === "site-map-details" && <SiteMapDetailsPage />}
                {route === "site-combination" && <SiteCombinationPlannerPage />}
                {route === "competing" && (
                  <CompetingTrialsPanel
                    indication={form.indication}
                    selectedCountries={countriesFromRegionKeys(form.regions)}
                    ageGroups={form.ageGroups}
                  />
                )}
                {route === "risk" && <RiskAssessmentPanel />}
                {route === "ranking" && <SiteRankingPanel />}
                {route === "recommendation" && <RecommendationPanel />}
              </>
            )}
          </div>
        </main>
      </div>

      {historyOpen && <HistoryModal onClose={() => setHistoryOpen(false)} />}

      {editParametersOpen && (
        <EditParametersModal onClose={() => setEditParametersOpen(false)} />
      )}
    </div>
  );
}

function AppShell() {
  // UI-013: the current screen lives in the URL. setEntryMode(mode, param) updates it.
  const { mode: entryMode, param: routeParam, go: setEntryMode } = useEntryRoute(() =>
    getPendingShare()
      ? { mode: "cdp-share", param: null }
      : (entryRouteFromHash(window.location.hash) ?? { mode: readStoredEntryMode() ?? "landing", param: null }),
  );
  // UI-011: remember the current screen so a refresh returns to it.
  useEffect(() => {
    writeStoredEntryMode(entryMode);
  }, [entryMode]);
  // UI-012: warn before closing the tab or reloading with unsaved work.
  useBeforeUnloadWarning(useHasUnsavedWork());
  const confirm = useConfirm();
  // O-05: once the first screen is up, fetch the CDP and Data Hub screens in
  // the background so opening them later doesn't wait on the network.
  useEffect(
    () =>
      whenIdle(() => {
        CdpWorkspace.preload();
        DataIngestionPage.preload();
      }),
    [],
  );
  // UI-011: while a saved screen comes back, wait for the backend settings to load.
  const metaReady = usePipelineSelect((s) => ({ ready: s.meta !== null })).ready;
  const [restoreTimedOut, setRestoreTimedOut] = useState(false);
  useEffect(() => {
    const t = setTimeout(() => setRestoreTimedOut(true), 8000);
    return () => clearTimeout(t);
  }, []);
  const restoring =
    entryMode !== "landing" && entryMode !== "cdp-share" && hadStoredSession() && !metaReady && !restoreTimedOut;
  // Data Ingestion is a side destination, not a workflow step: remember where
  // the user came from so "Back" returns them there with their work intact.
  const [ingestionReturn, setIngestionReturn] = useState<
    "landing" | "form" | "dashboard" | "cdp"
  >("landing");
  const setWorkflowMode = useWorkflowStore((s) => s.setWorkflowMode);
  const isCdp = useWorkflowStore((s) => s.workflowMode === "CDP_DRIVEN");
  const {
    form,
    setForm,
    regionOptions,
  } = usePipelineSelect((s) => ({
    form: s.form,
    setForm: s.setForm,
    regionOptions: pipelineDerived.regionOptions(s),
  }));

  /**
   * CDP → Site Selection handoff. The CDP pre-fills Analysis Parameters and
   * the user continues in the standard site-selection pages. The mode stays
   * CDP_DRIVEN only so those pages can show the auto-fill banner and a
   * "Clinical Development Plan" step for going back; Start Analysis from the
   * homepage sets DIRECT_ANALYSIS, so none of that appears there.
   */
  function continueFromCdpToSiteSelection() {
    const s = useWorkflowStore.getState();
    const { form: prefilled } = cdpToTrialForm(s.cdpData, s.selectedStrategyCountries, regionOptions, form);
    setForm(prefilled);
    setWorkflowMode("CDP_DRIVEN");
    setEntryMode("form");
  }
  const [rareDiseaseOrphaCode, setRareDiseaseOrphaCode] = useState<
    string | null
  >(null);
  // The rare-disease code comes from the URL on refresh or a pasted link.
  useEffect(() => {
    if (entryMode === "rare-disease" && routeParam) setRareDiseaseOrphaCode(routeParam);
  }, [entryMode, routeParam]);

  function openDataIngestion() {
    if (entryMode !== "ingestion" && entryMode !== "rare-disease" && entryMode !== "connections" && entryMode !== "cdp-share") {
      setIngestionReturn(entryMode);
    }
    setEntryMode("ingestion");
  }

  if (restoring) {
    return (
      <div className="app-restoring" style={{ display: "flex", alignItems: "center", justifyContent: "center", minHeight: "60vh" }}>
        <StageLoader label="Restoring your session…" />
      </div>
    );
  }
  if (entryMode === "landing") {
    return (
      <LandingScreen
        onEnterDashboard={() => {
          setWorkflowMode("DIRECT_ANALYSIS");
          setEntryMode("dashboard");
        }}
        onStartManual={() => {
          setWorkflowMode("DIRECT_ANALYSIS");
          setEntryMode("form");
        }}
        onCreateCdp={() => {
          setWorkflowMode("CDP_DRIVEN");
          setEntryMode("cdp");
        }}
        onOpenDataIngestion={openDataIngestion}
        onOpenRareDisease={(orphaCode) => {
          setWorkflowMode("DIRECT_ANALYSIS");
          setRareDiseaseOrphaCode(orphaCode);
          setEntryMode("rare-disease", orphaCode);
        }}
      />
    );
  }
  const shareTarget = entryMode === "cdp-share" ? getPendingShare() : null;
  if (entryMode === "cdp-share" && shareTarget) {
    return (
      <Suspense fallback={<ScreenLoader />}>
        <SharedReportView
          target={shareTarget}
          onGoToLanding={() => {
            clearPendingShare();
            setEntryMode("landing");
          }}
          onClose={() => {
            clearPendingShare();
            setEntryMode("landing");
          }}
          onOpenInEditor={async (snapshot, meta, version) => {
            const before = useWorkflowStore.getState();
            const unsaved =
              before.saveStatus === "pending" || before.saveStatus === "error" || (hasPlanContent(before) && !before.savedReport);
            if (
              unsaved &&
              before.savedReport?.id !== meta.id &&
              !(await confirm({
                title: "Discard unsaved changes?",
                message: "The plan currently in the editor has changes that aren't saved. Open this one anyway and lose them?",
                confirmLabel: "Open anyway",
                danger: true,
              }))
            ) {
              return;
            }
            const st = useWorkflowStore.getState();
            st.loadReportSnapshot(snapshot, {
              ref: { id: meta.id, label: meta.label, version: meta.current_version, isDraft: meta.is_draft },
              step: "cdp-report",
            });
            if (version !== meta.current_version) {
              useWorkflowStore.getState().setSaveState({
                saveStatus: "pending",
                saveMessage: `Opened version ${version}. Save to make it the latest version.`,
              });
            }
            clearPendingShare();
            setWorkflowMode("CDP_DRIVEN");
            setEntryMode("cdp");
          }}
        />
      </Suspense>
    );
  }
  if (entryMode === "connections") {
    return (
      <Suspense fallback={<ScreenLoader />}>
        <ManageConnectionsPage
          onGoToLanding={() => setEntryMode("landing")}
          onBack={() => setEntryMode("ingestion")}
        />
      </Suspense>
    );
  }
  if (entryMode === "ingestion") {
    return (
      <Suspense fallback={<ScreenLoader />}>
        <DataIngestionPage
          onManageConnections={() => setEntryMode("connections")}
          onGoToLanding={() => setEntryMode("landing")}
          onBack={() => setEntryMode(ingestionReturn)}
          onContinue={() => {
            setWorkflowMode("DIRECT_ANALYSIS");
            setEntryMode("form");
          }}
        />
      </Suspense>
    );
  }
  if (entryMode === "rare-disease" && rareDiseaseOrphaCode) {
    return (
      <RareDiseasePage
        orphaCode={rareDiseaseOrphaCode}
        onBack={() => setEntryMode("landing")}
        onRunAnalysis={() => setEntryMode("dashboard")}
      />
    );
  }
  if (entryMode === "cdp") {
    return (
      <Suspense fallback={<ScreenLoader />}>
        <CdpWorkspace
          onGoToLanding={() => setEntryMode("landing")}
          onContinueToParameters={continueFromCdpToSiteSelection}
          onOpenDataIngestion={openDataIngestion}
        />
      </Suspense>
    );
  }
  if (entryMode === "form") {
    return (
      <ParametersFormPage
        onEnterDashboard={() => setEntryMode("dashboard")}
        onGoToLanding={() => setEntryMode("landing")}
        onBackToCdp={isCdp ? () => setEntryMode("cdp") : undefined}
        onOpenDataIngestion={openDataIngestion}
      />
    );
  }
  return (
    <Dashboard
      onGoToLanding={() => setEntryMode("landing")}
      onOpenCdp={isCdp ? () => setEntryMode("cdp") : undefined}
      onOpenDataIngestion={openDataIngestion}
    />
  );
}

/**
 * Renders the app only for a signed-in user. Because the providers below sit
 * inside the gate, signing out unmounts them and clears all in-memory state
 * (parameters, runs, results) so nothing leaks to the next person.
 */
function AuthGate({ children }: { children: ReactNode }) {
  const { user } = useAuth();
  return user ? (
    <>{children}</>
  ) : (
    <Suspense fallback={<ScreenLoader />}>
      <LoginPage />
    </Suspense>
  );
}

export default function App() {
  return (
    <ErrorBoundary
      fallback={(error, reset) => (
        <div className="app-crash-screen">
          <h2>Something went wrong</h2>
          <p>{error.message}</p>
          {isChunkLoadError(error) ? (
            // A lazy screen failed to download (offline, or a new release
            // replaced the file): only a page reload can fetch it again.
            <button type="button" className="btn-primary" onClick={() => window.location.reload()}>
              Reload page
            </button>
          ) : (
            <button type="button" className="btn-primary" onClick={reset}>
              Try again
            </button>
          )}
        </div>
      )}
    >
      <AuthProvider>
        <AuthGate>
          <RouteProvider>
            <PipelineProvider>
              <SiteMapProvider>
                <AppShell />
              </SiteMapProvider>
            </PipelineProvider>
          </RouteProvider>
        </AuthGate>
      </AuthProvider>
      <ToastViewport />
    </ErrorBoundary>
  );
}