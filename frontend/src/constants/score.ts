import type { ComponentScores } from "../types";
import type { ScoreWeights } from "../utils/scoring";

export const SCORE_COMPONENTS: {
  key: keyof ComponentScores;
  label: string;
  weight: number;
}[] = [
  { key: "recruitment", label: "Recruitment", weight: 35 },
  { key: "quality", label: "Quality", weight: 25 },
  { key: "retention", label: "Retention", weight: 20 },
  { key: "diversity", label: "Diversity", weight: 10 },
  { key: "cost", label: "Cost", weight: 10 },
];

export const DEFAULT_COMPONENT_WEIGHTS: ScoreWeights = SCORE_COMPONENTS.reduce(
  (acc, item) => {
    acc[item.key] = item.weight;
    return acc;
  },
  {} as ScoreWeights,
);

export const LIVE_FIELDS_FOR_COMPONENT: Partial<
  Record<keyof ComponentScores, string[]>
> = {
  recruitment: [
    "Historical Enrollment Rate (pts/month)",
    "Competing Trials at Site",
  ],
  retention: ["Dropout Rate (%)"],
  diversity: ["Diversity Index (0-100)"],
};