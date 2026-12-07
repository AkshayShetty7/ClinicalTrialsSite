/** Target datasets a user file can be ingested into, with their expected columns. */

export interface DatasetField {
  key: string;
  label: string;
  required: boolean;
  type: "text" | "number" | "date";
  /** Normalised header aliases (lowercase, no spaces/underscores/punctuation). */
  aliases: string[];
}

export type DatasetId = "performance" | "sites" | "feasibility" | "claims" | "exclusions";

export interface DatasetDef {
  id: DatasetId;
  label: string;
  description: string;
  /** Short list of the most useful columns, shown on the dataset card. */
  hint: string;
  /** Analysis steps this dataset is meant to improve. */
  feeds: string[];
  /** Fields that together identify a record, used for duplicate detection. */
  keyFields: string[];
  /** Field used to count distinct sites (coverage), if any. */
  siteField?: string;
  fields: DatasetField[];
}

const SITE_ID = ["siteid", "sitecode", "sitenumber", "siteno", "sitenum", "siteref"];
const SITE_NAME = ["sitename", "site", "facility", "facilityname", "institution", "hospital"];
const COUNTRY = ["country", "countryname", "nation", "countrycode"];
const STUDY = ["studyid", "study", "protocol", "protocolid", "protocolnumber", "trialid", "nctid", "nct"];

export const DATASETS: DatasetDef[] = [
  {
    id: "performance",
    label: "Historical site performance",
    description: "How sites performed on your past studies, exported from your trial-management system.",
    hint: "Enrolment, screen-fail %, activation days",
    feeds: ["Site ranking", "Enrolment forecast"],
    keyFields: ["siteId", "studyId"],
    siteField: "siteId",
    fields: [
      { key: "siteId", label: "Site ID", required: true, type: "text", aliases: SITE_ID },
      { key: "studyId", label: "Study / protocol ID", required: true, type: "text", aliases: STUDY },
      { key: "enrolled", label: "Patients enrolled", required: true, type: "number", aliases: ["enrolled", "randomized", "randomised", "ptsrandomised", "ptsrandomized", "patientsenrolled", "enrollment", "enrolment", "subjectsenrolled"] },
      { key: "siteName", label: "Site name", required: false, type: "text", aliases: SITE_NAME },
      { key: "country", label: "Country", required: false, type: "text", aliases: COUNTRY },
      { key: "indication", label: "Indication", required: false, type: "text", aliases: ["indication", "condition", "disease", "therapeuticarea"] },
      { key: "enrolmentTarget", label: "Enrolment target", required: false, type: "number", aliases: ["target", "enrolmenttarget", "enrollmenttarget", "plannedenrollment", "plannedenrolment"] },
      { key: "screenFailPct", label: "Screen-fail %", required: false, type: "number", aliases: ["screenfailpct", "screenfailrate", "sfrate", "screenfailure", "screenfailurerate", "sfpct"] },
      { key: "activationDays", label: "Activation days", required: false, type: "number", aliases: ["activationdays", "startupdays", "sitestartupdays", "daystoactivation", "siteactivationdays"] },
      { key: "monthsEnrolling", label: "Months enrolling", required: false, type: "number", aliases: ["monthsenrolling", "enrollmentmonths", "enrolmentmonths", "monthsactive", "recruitmentmonths"] },
      { key: "deviations", label: "Protocol deviations", required: false, type: "number", aliases: ["deviations", "protocoldeviations", "pdcount", "majordeviations"] },
    ],
  },
  {
    id: "sites",
    label: "Site and investigator list",
    description: "Your master list of sites and principal investigators.",
    hint: "Site, PI, specialty, GCP date",
    feeds: ["Candidate sites", "Site map"],
    keyFields: ["siteName", "country", "city"],
    siteField: "siteName",
    fields: [
      { key: "siteName", label: "Site name", required: true, type: "text", aliases: SITE_NAME },
      { key: "country", label: "Country", required: true, type: "text", aliases: COUNTRY },
      { key: "siteId", label: "Site ID", required: false, type: "text", aliases: SITE_ID },
      { key: "city", label: "City", required: false, type: "text", aliases: ["city", "town", "location"] },
      { key: "region", label: "Region", required: false, type: "text", aliases: ["region", "state", "province"] },
      { key: "specialty", label: "Specialty", required: false, type: "text", aliases: ["specialty", "specialization", "therapeuticarea", "department"] },
      { key: "investigator", label: "Principal investigator", required: false, type: "text", aliases: ["investigator", "principalinvestigator", "pi", "piname"] },
      { key: "gcpDate", label: "GCP certification date", required: false, type: "date", aliases: ["gcpdate", "gcpcertdate", "gcpcertification", "gcpcertificationdate", "gcpexpiry", "gcp"] },
      { key: "activeTrials", label: "Active trials", required: false, type: "number", aliases: ["activetrials", "ongoingtrials", "currenttrials", "workload", "activestudies"] },
      { key: "patientCapacity", label: "Patient capacity", required: false, type: "number", aliases: ["patientcapacity", "capacity", "patientvolume", "patientsperyear"] },
    ],
  },
  {
    id: "feasibility",
    label: "Feasibility responses",
    description: "Site answers to your feasibility questionnaires.",
    hint: "Est. patients/month, competing studies",
    feeds: ["Site ranking", "Risk assessment"],
    keyFields: ["site", "studyId"],
    siteField: "site",
    fields: [
      { key: "site", label: "Site", required: true, type: "text", aliases: [...SITE_ID, ...SITE_NAME] },
      { key: "estPatientsPerMonth", label: "Est. patients per month", required: true, type: "number", aliases: ["estpatientspermonth", "patientspermonth", "estimatedmonthlyenrollment", "monthlyenrollment", "monthlyenrolment", "estimatedpatients", "ptspermonth"] },
      { key: "studyId", label: "Study / protocol ID", required: false, type: "text", aliases: STUDY },
      { key: "country", label: "Country", required: false, type: "text", aliases: COUNTRY },
      { key: "competingStudies", label: "Competing studies", required: false, type: "number", aliases: ["competingstudies", "competingtrials", "concurrentstudies", "competition"] },
      { key: "equipmentReady", label: "Equipment available", required: false, type: "text", aliases: ["equipmentready", "equipment", "equipmentavailable", "hasequipment"] },
      { key: "responseDate", label: "Response date", required: false, type: "date", aliases: ["responsedate", "submitted", "submissiondate", "date"] },
    ],
  },
  {
    id: "claims",
    label: "Real-world patient counts",
    description: "Aggregated patient counts from claims or EHR data. No patient-level records.",
    hint: "Aggregated claims/EHR by country",
    feeds: ["Region metrics", "Site map"],
    keyFields: ["country", "indication", "year", "ageGroup"],
    fields: [
      { key: "country", label: "Country", required: true, type: "text", aliases: COUNTRY },
      { key: "indication", label: "Indication", required: true, type: "text", aliases: ["indication", "condition", "disease", "diagnosis"] },
      { key: "patientCount", label: "Patient count", required: true, type: "number", aliases: ["patientcount", "patients", "count", "cases", "records"] },
      { key: "year", label: "Year", required: false, type: "number", aliases: ["year", "reportingyear", "period"] },
      { key: "ageGroup", label: "Age group", required: false, type: "text", aliases: ["agegroup", "age", "ageband", "cohort"] },
      { key: "prevalencePer100k", label: "Prevalence per 100k", required: false, type: "number", aliases: ["prevalenceper100k", "prevalence", "prevalencerate"] },
    ],
  },
  {
    id: "exclusions",
    label: "Excluded or preferred sites",
    description: "Sites to always leave out of, or favour in, recommendations.",
    hint: "Site ID, list type, reason, valid until",
    feeds: ["Final recommendation"],
    keyFields: ["site"],
    siteField: "site",
    fields: [
      { key: "site", label: "Site", required: true, type: "text", aliases: [...SITE_ID, ...SITE_NAME] },
      { key: "listType", label: "List type (excluded / preferred)", required: true, type: "text", aliases: ["listtype", "list", "type", "status", "category"] },
      { key: "reason", label: "Reason", required: false, type: "text", aliases: ["reason", "comment", "comments", "notes", "justification"] },
      { key: "validUntil", label: "Valid until", required: false, type: "date", aliases: ["validuntil", "expiry", "expires", "enddate", "until"] },
    ],
  },
];

export function getDataset(id: string): DatasetDef | undefined {
  return DATASETS.find((d) => d.id === id);
}
