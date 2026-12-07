import type { CdpData, ProtocolExtraction } from "../types/cdp";

/**
 * Merges an AI protocol extraction into the CDP.
 *
 * Rule: the uploaded protocol is the primary source, but any field the user
 * typed by hand (tracked in `manualFields`, e.g. "profile.indication")
 * overrides the extracted value. Empty extracted values never blank a field.
 */
export function mergeExtractionIntoCdp(
  cdp: CdpData,
  x: ProtocolExtraction,
  manualFields: string[],
): { cdp: CdpData; applied: string[] } {
  const manual = new Set(manualFields);
  const applied: string[] = [];
  const next: CdpData = {
    ...cdp,
    profile: { ...cdp.profile },
    tpp: { ...cdp.tpp },
    enrollment: { ...cdp.enrollment },
    protocol: { ...cdp.protocol },
  };

  function set<S extends "profile" | "tpp" | "enrollment" | "protocol">(
    section: S,
    key: keyof CdpData[S] & string,
    value: unknown,
    label: string,
  ) {
    const empty = value === null || value === undefined || value === "" || (Array.isArray(value) && value.length === 0);
    if (empty || manual.has(`${section}.${key}`)) return;
    (next[section] as unknown as Record<string, unknown>)[key] = value;
    applied.push(label);
  }

  set("profile", "studyName", x.studyName, "Study Name");
  set("profile", "sponsor", x.sponsor, "Sponsor");
  set("profile", "therapeuticArea", x.therapeuticArea, "Therapeutic Area");
  set("profile", "indication", x.indication, "Indication");
  set("profile", "phase", x.phase, "Phase");
  set("profile", "studyType", x.studyType, "Study Type");
  set("tpp", "targetPopulation", x.targetPopulation, "Target Population");
  set("tpp", "desiredOutcome", x.desiredOutcome, "Desired Outcome");
  set("tpp", "safetyExpectations", x.safetyExpectations, "Safety Expectations");
  set("tpp", "competitiveDifferentiator", x.competitiveDifferentiator, "Competitive Differentiator");
  set("enrollment", "targetEnrollment", x.enrollmentTarget, "Enrollment Target");
  set("enrollment", "studyDurationMonths", x.studyDurationMonths, "Study Duration");
  set("enrollment", "recruitmentDurationMonths", x.recruitmentDurationMonths, "Recruitment Duration");
  set("enrollment", "numberOfCountries", x.numberOfCountries, "Number of Countries");
  set("enrollment", "numberOfSites", x.numberOfSites, "Number of Sites");
  set("protocol", "inclusionCriteria", x.inclusionCriteria, "Inclusion Criteria");
  set("protocol", "exclusionCriteria", x.exclusionCriteria, "Exclusion Criteria");
  set("protocol", "primaryEndpoint", x.primaryEndpoint, "Primary Endpoint");
  set("protocol", "secondaryEndpoints", x.secondaryEndpoints, "Secondary Endpoints");
  set("protocol", "targetGeography", x.targetGeography, "Geography");
  set("protocol", "ageGroups", x.ageGroups, "Age Groups");
  set("protocol", "studyObjectives", x.studyObjectives, "Study Objectives");

  if (x.strategicObjectives?.length && !manual.has("objectives")) {
    next.objectives = [...new Set([...cdp.objectives, ...x.strategicObjectives])];
    applied.push("Strategic Objectives");
  }

  if (applied.length > 0) next.source = "ai-extracted";
  next.updatedAt = new Date().toISOString();
  return { cdp: next, applied };
}
