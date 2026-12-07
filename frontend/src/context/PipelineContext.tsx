import { useEffect, useRef, type ReactNode } from "react";
import { fetchMeta } from "../services/meta.service";
import {
  registerPipelineNavigator,
  usePipelineSelect,
  usePipelineStore,
} from "../store/pipelineStore";
import { useRoute } from "./RouteContext";
import { workflowStepFromHash } from "../constants/workflow";

/**
 * Wires the pipeline store (store/pipelineStore.ts) to the app. It holds no
 * state of its own: it loads the metadata once, lets the store change the
 * workflow step, and runs the background country analysis queue.
 */
export function PipelineProvider({ children }: { children: ReactNode }) {
  const { setRoute } = useRoute();
  const prefetchInFlight = useRef(false);

  const {
    running,
    topRegion,
    indication,
    selectedCountries,
    analysisCountry,
    analysisCache,
    prefetchQueue,
    prefetchingCountries,
  } = usePipelineSelect((s) => ({
    running: s.running,
    topRegion: s.topRegion,
    indication: s.form.indication,
    selectedCountries: s.selectedCountries,
    analysisCountry: s.analysisCountry,
    analysisCache: s.analysisCache,
    prefetchQueue: s.prefetchQueue,
    prefetchingCountries: s.prefetchingCountries,
  }));

  // The store changes the workflow step (e.g. after a run finishes).
  // Not while the user is on the Cohort Builder: the run finishes in the
  // background and they move on with "Next" when they're ready.
  useEffect(() => {
    registerPipelineNavigator((step) => {
      if (workflowStepFromHash(window.location.hash) === "cohort") return;
      setRoute(step);
    });
  }, [setRoute]);

  // Load the indication / region metadata once.
  useEffect(() => {
    const { setMeta, setError } = usePipelineStore.getState();
    fetchMeta()
      .then((data) => setMeta(data))
      .catch((err: Error) =>
        setError(`Could not reach backend: ${err.message}`),
      );
  }, []);

  // Pick which country is shown when the selection changes.
  useEffect(() => {
    if (running || !topRegion) return;
    const { setAnalysisCountry } = usePipelineStore.getState();
    if (selectedCountries.length === 0) {
      if (analysisCountry) setAnalysisCountry("");
      return;
    }
    if (!selectedCountries.includes(analysisCountry)) {
      const preferred = selectedCountries.includes(topRegion.country)
        ? topRegion.country
        : selectedCountries[0];
      setAnalysisCountry(preferred);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedCountries.join("|"), topRegion, running]);

  // Queue the other selected countries for quiet background analysis.
  useEffect(() => {
    if (running || !topRegion || !indication || selectedCountries.length <= 1)
      return;
    const missing = selectedCountries.filter(
      (c) =>
        c !== analysisCountry &&
        !analysisCache[c] &&
        !prefetchingCountries.has(c),
    );
    if (missing.length === 0) return;
    usePipelineStore.setState((s) => ({
      prefetchQueue: [
        ...s.prefetchQueue,
        ...missing.filter((c) => !s.prefetchQueue.includes(c)),
      ],
      prefetchingCountries: new Set([...s.prefetchingCountries, ...missing]),
    }));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [
    running,
    topRegion,
    indication,
    selectedCountries.join("|"),
    analysisCache,
    analysisCountry,
  ]);

  // Work through the queue one country at a time.
  useEffect(() => {
    if (prefetchInFlight.current || prefetchQueue.length === 0) return;
    const next = prefetchQueue[0];
    const drop = () =>
      usePipelineStore.setState((s) => ({
        prefetchQueue: s.prefetchQueue.filter((c) => c !== next),
      }));
    if (analysisCache[next]) {
      usePipelineStore.setState((s) => {
        const n = new Set(s.prefetchingCountries);
        n.delete(next);
        return {
          prefetchQueue: s.prefetchQueue.filter((c) => c !== next),
          prefetchingCountries: n,
        };
      });
      return;
    }
    prefetchInFlight.current = true;
    void usePipelineStore
      .getState()
      .analyzeForCountry(next, { background: true })
      .finally(() => {
        prefetchInFlight.current = false;
        drop();
      });
  }, [prefetchQueue, analysisCache, analysisCountry]);

  // A different indication invalidates every per-country result.
  useEffect(() => {
    usePipelineStore.getState().resetCountryCaches();
  }, [indication]);

  return <>{children}</>;
}