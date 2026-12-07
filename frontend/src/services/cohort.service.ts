import type {
  CohortBaseResponse,
  CohortRelaxResponse,
  EligibilityFilterOption,
  EligibilityFilterSetResponse,
} from "../types";
import { postJson } from "./api";

/** Eligibility rules from the protocol's criteria (or, with none, a ClinicalTrials.gov sample). */
export function fetchCohortRules(
  input: { indication: string; inclusionCriteria: string[]; exclusionCriteria: string[] },
  signal?: AbortSignal,
): Promise<EligibilityFilterSetResponse> {
  return postJson<EligibilityFilterSetResponse>(
    "/api/cohort/rules",
    input,
    "Could not build eligibility rules from the protocol.",
    signal,
  );
}

/** Estimated patients with the indication in the picked regions (before eligibility rules). */
export function fetchCohortBase(
  input: { indication: string; regions: { region: string; country: string }[]; ageGroups: string[] },
  signal?: AbortSignal,
): Promise<CohortBaseResponse> {
  return postJson<CohortBaseResponse>(
    "/api/cohort/base",
    input,
    "Could not estimate the patient pool.",
    signal,
  );
}

/** AI suggestions for loosening the most restrictive rules. */
export function fetchCohortRelax(input: {
  indication: string;
  phase?: string;
  rules: EligibilityFilterOption[];
}): Promise<CohortRelaxResponse> {
  return postJson<CohortRelaxResponse>(
    "/api/cohort/relax",
    input,
    "Could not get AI suggestions.",
  );
}