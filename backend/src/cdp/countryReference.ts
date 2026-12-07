import type { EvidenceGapTag } from "./types.js";

/**
 * Static country reference profile used by the CDP Country Strategy engine.
 *
 * Values are APPROXIMATE public reference figures (rounded, ~2023 UN World
 * Population Prospects scale) and editorial ancestry tags. They are used only
 * to shape relative scores (population scale, age-structure fit, diversity
 * contribution) and are labelled `source: "reference"` in API responses.
 * Live/claims metrics (prevalence, competing trials, regulatory weeks, cost)
 * still come from the existing `buildLiveRegionRow` pipeline.
 */
export interface CountryReference {
  country: string;
  lat: number;
  lng: number;
  populationMillions: number;
  /** Approx. share of population aged 65+ (%). */
  elderlySharePct: number;
  /** Approx. share of population aged <15 (%). */
  pediatricSharePct: number;
  ancestry: EvidenceGapTag[];
  /** 0-100 editorial estimate of within-country ethnic/ancestral heterogeneity. */
  heterogeneity: number;
}

export const COUNTRY_REFERENCE: Record<string, CountryReference> = {
  India: { country: "India", lat: 21, lng: 78, populationMillions: 1430, elderlySharePct: 7, pediatricSharePct: 25, ancestry: ["asian"], heterogeneity: 70 },
  Egypt: { country: "Egypt", lat: 26.8, lng: 30.8, populationMillions: 112, elderlySharePct: 5, pediatricSharePct: 33, ancestry: ["middle-eastern", "african"], heterogeneity: 40 },
  Nigeria: { country: "Nigeria", lat: 9.1, lng: 8.7, populationMillions: 223, elderlySharePct: 3, pediatricSharePct: 43, ancestry: ["african"], heterogeneity: 60 },
  Kenya: { country: "Kenya", lat: 0, lng: 37.9, populationMillions: 55, elderlySharePct: 3, pediatricSharePct: 38, ancestry: ["african"], heterogeneity: 60 },
  "South Africa": { country: "South Africa", lat: -30.6, lng: 22.9, populationMillions: 60, elderlySharePct: 6, pediatricSharePct: 28, ancestry: ["african", "european"], heterogeneity: 80 },
  Philippines: { country: "Philippines", lat: 12.9, lng: 121.8, populationMillions: 117, elderlySharePct: 6, pediatricSharePct: 30, ancestry: ["asian"], heterogeneity: 40 },
  Vietnam: { country: "Vietnam", lat: 14.1, lng: 108.3, populationMillions: 99, elderlySharePct: 9, pediatricSharePct: 23, ancestry: ["asian"], heterogeneity: 35 },
  Indonesia: { country: "Indonesia", lat: -0.8, lng: 113.9, populationMillions: 278, elderlySharePct: 7, pediatricSharePct: 25, ancestry: ["asian"], heterogeneity: 55 },
  "South Korea": { country: "South Korea", lat: 35.9, lng: 127.8, populationMillions: 52, elderlySharePct: 18, pediatricSharePct: 11, ancestry: ["asian"], heterogeneity: 10 },
  Japan: { country: "Japan", lat: 36.2, lng: 138.3, populationMillions: 124, elderlySharePct: 29, pediatricSharePct: 12, ancestry: ["asian"], heterogeneity: 10 },
  China: { country: "China", lat: 35.9, lng: 104.2, populationMillions: 1410, elderlySharePct: 14, pediatricSharePct: 17, ancestry: ["asian"], heterogeneity: 30 },
  Taiwan: { country: "Taiwan", lat: 23.7, lng: 121, populationMillions: 23.9, elderlySharePct: 18, pediatricSharePct: 12, ancestry: ["asian"], heterogeneity: 15 },
  Colombia: { country: "Colombia", lat: 4.6, lng: -74.3, populationMillions: 52, elderlySharePct: 9, pediatricSharePct: 22, ancestry: ["hispanic-latino"], heterogeneity: 65 },
  Peru: { country: "Peru", lat: -9.2, lng: -75, populationMillions: 34, elderlySharePct: 9, pediatricSharePct: 24, ancestry: ["hispanic-latino"], heterogeneity: 60 },
  Argentina: { country: "Argentina", lat: -38.4, lng: -63.6, populationMillions: 46, elderlySharePct: 12, pediatricSharePct: 23, ancestry: ["hispanic-latino", "european"], heterogeneity: 45 },
  Chile: { country: "Chile", lat: -35.7, lng: -71.5, populationMillions: 19.6, elderlySharePct: 13, pediatricSharePct: 19, ancestry: ["hispanic-latino"], heterogeneity: 45 },
  Brazil: { country: "Brazil", lat: -14.2, lng: -51.9, populationMillions: 216, elderlySharePct: 10, pediatricSharePct: 20, ancestry: ["hispanic-latino", "african", "european"], heterogeneity: 85 },
  "United States": { country: "United States", lat: 37.1, lng: -95.7, populationMillions: 335, elderlySharePct: 17, pediatricSharePct: 18, ancestry: ["european", "african", "hispanic-latino", "asian"], heterogeneity: 85 },
  Canada: { country: "Canada", lat: 56.1, lng: -106.3, populationMillions: 39, elderlySharePct: 19, pediatricSharePct: 16, ancestry: ["european", "asian"], heterogeneity: 70 },
  "United Kingdom": { country: "United Kingdom", lat: 55.4, lng: -3.4, populationMillions: 68, elderlySharePct: 19, pediatricSharePct: 17, ancestry: ["european"], heterogeneity: 45 },
  France: { country: "France", lat: 46.2, lng: 2.2, populationMillions: 68, elderlySharePct: 21, pediatricSharePct: 17, ancestry: ["european", "african"], heterogeneity: 45 },
  Germany: { country: "Germany", lat: 51.2, lng: 10.5, populationMillions: 84, elderlySharePct: 22, pediatricSharePct: 14, ancestry: ["european"], heterogeneity: 35 },
  Spain: { country: "Spain", lat: 40.5, lng: -3.7, populationMillions: 48, elderlySharePct: 20, pediatricSharePct: 14, ancestry: ["european", "hispanic-latino"], heterogeneity: 35 },
  Italy: { country: "Italy", lat: 41.9, lng: 12.6, populationMillions: 59, elderlySharePct: 24, pediatricSharePct: 13, ancestry: ["european"], heterogeneity: 25 },
  Netherlands: { country: "Netherlands", lat: 52.1, lng: 5.3, populationMillions: 17.9, elderlySharePct: 20, pediatricSharePct: 15, ancestry: ["european"], heterogeneity: 45 },
  Sweden: { country: "Sweden", lat: 60.1, lng: 18.6, populationMillions: 10.5, elderlySharePct: 20, pediatricSharePct: 17, ancestry: ["european"], heterogeneity: 35 },
  Poland: { country: "Poland", lat: 51.9, lng: 19.1, populationMillions: 37.6, elderlySharePct: 20, pediatricSharePct: 15, ancestry: ["european"], heterogeneity: 10 },
  "Czech Republic": { country: "Czech Republic", lat: 49.8, lng: 15.5, populationMillions: 10.9, elderlySharePct: 21, pediatricSharePct: 16, ancestry: ["european"], heterogeneity: 10 },
  Romania: { country: "Romania", lat: 45.9, lng: 25, populationMillions: 19, elderlySharePct: 20, pediatricSharePct: 16, ancestry: ["european"], heterogeneity: 15 },
  Israel: { country: "Israel", lat: 31, lng: 34.9, populationMillions: 9.8, elderlySharePct: 12, pediatricSharePct: 28, ancestry: ["middle-eastern", "european"], heterogeneity: 50 },
  "United Arab Emirates": { country: "United Arab Emirates", lat: 23.4, lng: 53.8, populationMillions: 9.5, elderlySharePct: 2, pediatricSharePct: 15, ancestry: ["middle-eastern", "asian"], heterogeneity: 75 },
  "Saudi Arabia": { country: "Saudi Arabia", lat: 23.9, lng: 45.1, populationMillions: 36, elderlySharePct: 3, pediatricSharePct: 25, ancestry: ["middle-eastern"], heterogeneity: 40 },
  Bangladesh: { country: "Bangladesh", lat: 23.7, lng: 90.4, populationMillions: 173, elderlySharePct: 6, pediatricSharePct: 26, ancestry: ["asian"], heterogeneity: 20 },
  "Sri Lanka": { country: "Sri Lanka", lat: 7.9, lng: 80.8, populationMillions: 22, elderlySharePct: 12, pediatricSharePct: 23, ancestry: ["asian"], heterogeneity: 35 },
  Pakistan: { country: "Pakistan", lat: 30.4, lng: 69.3, populationMillions: 240, elderlySharePct: 4, pediatricSharePct: 36, ancestry: ["asian"], heterogeneity: 45 },
  Australia: { country: "Australia", lat: -25.3, lng: 133.8, populationMillions: 26.6, elderlySharePct: 17, pediatricSharePct: 18, ancestry: ["european", "asian"], heterogeneity: 65 },
};

export const ANCESTRY_TAGS: EvidenceGapTag[] = [
  "asian",
  "hispanic-latino",
  "african",
  "european",
  "middle-eastern",
];
