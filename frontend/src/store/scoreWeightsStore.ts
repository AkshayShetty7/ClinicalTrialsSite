import { create } from "zustand";
import { DEFAULT_WEIGHTS, rebalance, type ScoreWeights, type WeightKey } from "../utils/scoring";

/**
 * What-if score weights (UI-050). Shared by Ranking, Recommendation and exports.
 * Kept in memory for the session; not yet saved with runs.
 */
interface ScoreWeightsState {
  weights: ScoreWeights;
  setWeight: (key: WeightKey, value: number) => void;
  setWeights: (w: ScoreWeights) => void;
  reset: () => void;
}

export const useScoreWeights = create<ScoreWeightsState>((set) => ({
  weights: DEFAULT_WEIGHTS,
  setWeight: (key, value) => set((s) => ({ weights: rebalance(s.weights, key, value) })),
  setWeights: (weights) => set({ weights }),
  reset: () => set({ weights: DEFAULT_WEIGHTS }),
}));
