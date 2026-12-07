/**
 * "Manage connections": per-source connection settings for the Data hub.
 *
 * No admin role yet — every signed-in user can use these actions. Settings and
 * keys live in server memory and are lost on restart.
 */
import { setWorldPopApiKey, getWorldPopApiKey, isDemoKey } from "../runtimeSecrets.js";
import { clearWorldPopCache, pingWorldPop } from "../services/worldpop.client.js";
import { badRequest, notFoundError } from "../utils/httpError.js";
import {
  checkSource,
  clearAccessRequests,
  getAccessRequests,
  listSources,
  logEvent,
  refreshSource,
  resetSourceCheck,
  type DataSourceStatus,
} from "./ingestion.service.js";

export type Schedule = "daily" | "weekly" | "manual";

interface SourceMeta {
  access: "Public" | "Licensed" | "Bundled";
  auth: "none" | "api_key" | "bundled";
  authLabel: string;
  defaultSchedule: Schedule;
}

const META: Record<string, SourceMeta> = {
  ctgov: { access: "Public", auth: "none", authLabel: "No key needed", defaultSchedule: "daily" },
  orphanet: { access: "Public", auth: "none", authLabel: "No key needed", defaultSchedule: "weekly" },
  worldpop: { access: "Public", auth: "api_key", authLabel: "API key", defaultSchedule: "manual" },
  claims: { access: "Bundled", auth: "bundled", authLabel: "Bundled demo data", defaultSchedule: "manual" },
};

const PERIOD_MS: Record<Exclude<Schedule, "manual">, number> = {
  daily: 24 * 60 * 60 * 1000,
  weekly: 7 * 24 * 60 * 60 * 1000,
};

export interface TestResult {
  at: string;
  ok: boolean;
  ms: number;
  message: string;
}

interface ConnState {
  schedule: Schedule;
  connectedAt: string | null;
  connectedBy: string | null;
  keyHint: string | null;
  lastTest: TestResult | null;
}

const state = new Map<string, ConnState>();

function stateOf(id: string): ConnState {
  let s = state.get(id);
  if (!s) {
    s = {
      schedule: META[id]?.defaultSchedule ?? "manual",
      connectedAt: null,
      connectedBy: null,
      keyHint: null,
      lastTest: null,
    };
    state.set(id, s);
  }
  return s;
}

export interface Connection {
  source: DataSourceStatus;
  access: SourceMeta["access"];
  auth: SourceMeta["auth"];
  authLabel: string;
  schedule: Schedule;
  nextSyncAt: string | null;
  connectedAt: string | null;
  connectedBy: string | null;
  /** Last 4 characters of the saved key, e.g. "••••a1b2". The key itself is never returned. */
  keyHint: string | null;
  demoKey: boolean;
  lastTest: TestResult | null;
  accessRequests: { at: string; by: string }[];
  can: { test: boolean; sync: boolean; connect: boolean; disconnect: boolean; schedule: boolean };
}

function toConnection(src: DataSourceStatus): Connection {
  const meta = META[src.id] ?? { access: "Public", auth: "none", authLabel: "", defaultSchedule: "manual" as Schedule };
  const st = stateOf(src.id);
  const configured = src.health !== "not_configured";
  const live = src.kind === "live";
  const key = src.id === "worldpop" ? getWorldPopApiKey() : null;
  const hint = st.keyHint ?? (key ? `••••${key.slice(-4)}` : null);
  let nextSyncAt: string | null = null;
  if (live && configured && st.schedule !== "manual") {
    const base = src.lastSyncedAt ? Date.parse(src.lastSyncedAt) : Date.now();
    nextSyncAt = new Date(base + PERIOD_MS[st.schedule]).toISOString();
  }
  return {
    source: src,
    access: meta.access,
    auth: meta.auth,
    authLabel: meta.authLabel,
    schedule: st.schedule,
    nextSyncAt,
    connectedAt: st.connectedAt,
    connectedBy: st.connectedBy,
    keyHint: hint,
    demoKey: isDemoKey(key),
    lastTest: st.lastTest,
    accessRequests: getAccessRequests(src.id),
    can: {
      test: live && (configured || meta.auth === "api_key"),
      sync: live && configured,
      connect: meta.auth === "api_key",
      disconnect: meta.auth === "api_key" && configured,
      schedule: live && configured,
    },
  };
}

function findSource(id: string): DataSourceStatus {
  const src = listSources().find((s) => s.id === id);
  if (!src) throw notFoundError("Unknown data source.");
  return src;
}

export function listConnections(): Connection[] {
  return listSources().map(toConnection);
}

export function getConnection(id: string): Connection {
  return toConnection(findSource(id));
}

function validateKey(key: string): string {
  const k = key.trim();
  if (k.length < 8 || k.length > 200) throw badRequest("The API key should be 8–200 characters.");
  if (!/^[A-Za-z0-9._\-]+$/.test(k)) throw badRequest("The API key can only contain letters, numbers, dots, dashes and underscores.");
  return k;
}

/**
 * Tests a source. For WorldPop an unsaved `candidateKey` can be tested before
 * connecting; otherwise the saved settings are tested.
 */
export async function testConnection(id: string, user: string, candidateKey?: string): Promise<Connection> {
  const src = findSource(id);
  if (src.kind !== "live") throw badRequest(`${src.name} is bundled data; there's nothing to test.`);
  const started = Date.now();
  let ok: boolean;
  let message: string;
  if (id === "worldpop" && candidateKey !== undefined) {
    const r = await pingWorldPop(validateKey(candidateKey));
    ok = r.ok;
    message = r.ok && isDemoKey(candidateKey) ? `${r.message} Demo key: it won't be sent to WorldPop.` : r.message;
  } else {
    if (src.health === "not_configured") throw badRequest(`${src.name} isn't connected yet.`);
    const checked = await checkSource(id);
    ok = checked.health === "connected";
    message = checked.detail;
  }
  const result: TestResult = { at: new Date().toISOString(), ok, ms: Date.now() - started, message };
  stateOf(id).lastTest = result;
  logEvent(user, "tested", src.name, `${ok ? "Passed" : "Failed"} · ${message}`);
  return getConnection(id);
}

/** Saves an API key for a key-based source, then tests it. Clears open access requests. */
export async function connectSource(id: string, apiKey: string, schedule: Schedule | undefined, user: string): Promise<Connection> {
  const src = findSource(id);
  if (META[id]?.auth !== "api_key") throw badRequest(`${src.name} doesn't need a key.`);
  const key = validateKey(apiKey);
  if (id === "worldpop") {
    setWorldPopApiKey(key);
    clearWorldPopCache();
  }
  resetSourceCheck(id);
  const st = stateOf(id);
  st.connectedAt = new Date().toISOString();
  st.connectedBy = user;
  st.keyHint = `••••${key.slice(-4)}`;
  if (schedule) st.schedule = schedule;
  const resolved = clearAccessRequests(id);
  logEvent(
    user,
    "connected",
    src.name,
    `${isDemoKey(key) ? "Demo key" : "API key"} ending ${key.slice(-4)}${resolved ? ` · ${resolved} access request${resolved === 1 ? "" : "s"} resolved` : ""}`,
  );
  return testConnection(id, user);
}

export function disconnectSource(id: string, user: string): Connection {
  const src = findSource(id);
  if (META[id]?.auth !== "api_key") throw badRequest(`${src.name} can't be disconnected here.`);
  if (id === "worldpop") {
    setWorldPopApiKey(null);
    clearWorldPopCache();
  }
  resetSourceCheck(id);
  state.delete(id);
  logEvent(user, "disconnected", src.name, "Key removed; synthetic estimates are used again");
  return getConnection(id);
}

export async function syncSource(id: string, user: string): Promise<Connection> {
  await refreshSource(id, user);
  return getConnection(id);
}

export function setSchedule(id: string, schedule: Schedule, user: string): Connection {
  const src = findSource(id);
  if (src.kind !== "live" || src.health === "not_configured") {
    throw badRequest(`Connect ${src.name} before setting a sync schedule.`);
  }
  stateOf(id).schedule = schedule;
  logEvent(user, "scheduled", src.name, `Sync set to ${schedule}`);
  return getConnection(id);
}

export function isSchedule(v: unknown): v is Schedule {
  return v === "daily" || v === "weekly" || v === "manual";
}

/* ------------------------------ connector catalog ------------------------- */

export interface CatalogItem {
  id: string;
  name: string;
  description: string;
  access: "Public" | "Licensed";
  improves: string;
  /** "registry" = clinical trial registries; "data" = other data providers. */
  group: "registry" | "data";
  /** Country or region a registry covers. */
  region?: string;
  requested: { at: string; by: string } | null;
}

type CatalogDef = Omit<CatalogItem, "requested">;

const REGISTRY = (id: string, name: string, region: string, description: string): CatalogDef => ({
  id, name, region, description, access: "Public", improves: "Competing trials", group: "registry",
});

const CATALOG: CatalogDef[] = [
  // Trial registries (ClinicalTrials.gov is already connected above).
  REGISTRY("ictrp", "WHO trials registry (ICTRP)", "Global", "Combines many national registries in one feed."),
  REGISTRY("ctis", "EU Clinical Trials (CTIS)", "European Union", "Trials and sites registered in the EU."),
  REGISTRY("isrctn", "ISRCTN registry", "United Kingdom", "UK-based registry for trials worldwide."),
  REGISTRY("drks", "German Clinical Trials Register (DRKS)", "Germany", "Trials run in Germany."),
  REGISTRY("ctri", "Clinical Trials Registry – India (CTRI)", "India", "Trials run in India."),
  REGISTRY("chictr", "Chinese Clinical Trial Registry (ChiCTR)", "China", "Trials run in China."),
  REGISTRY("jrct", "Japan Registry of Clinical Trials (jRCT)", "Japan", "Trials run in Japan."),
  REGISTRY("cris", "Clinical Research Information Service (CRIS)", "South Korea", "Trials run in South Korea."),
  REGISTRY("anzctr", "Australian New Zealand Clinical Trials Registry (ANZCTR)", "Australia, New Zealand", "Trials run in Australia and New Zealand."),
  REGISTRY("rebec", "Brazilian Clinical Trials Registry (ReBEC)", "Brazil", "Trials run in Brazil."),
  REGISTRY("pactr", "Pan African Clinical Trials Registry (PACTR)", "Africa", "Trials run across Africa."),
  REGISTRY("hc-ctdb", "Health Canada Clinical Trials Database", "Canada", "Trials authorised in Canada."),
  // Other data providers.
  { id: "ctms", name: "Trial-management system", description: "Import site performance from your trial-management system automatically.", access: "Licensed", improves: "Site ranking, Enrolment forecast", group: "data" },
  { id: "rwd", name: "Real-world data provider", description: "Licensed claims or EHR patient counts.", access: "Licensed", improves: "Region metrics", group: "data" },
  { id: "ehr-network", name: "EHR feasibility network", description: "Matching patient counts near each site from hospital EHR networks.", access: "Licensed", improves: "Site ranking, Enrolment forecast", group: "data" },
  { id: "investigators", name: "Investigator database", description: "Investigator experience and past trial history.", access: "Licensed", improves: "Candidate sites, Site ranking", group: "data" },
  { id: "feasibility-tool", name: "Feasibility survey tool", description: "Pull site questionnaire answers in automatically.", access: "Licensed", improves: "Site ranking, Risk assessment", group: "data" },
  { id: "pubmed", name: "PubMed publications", description: "Investigator publications by therapeutic area.", access: "Public", improves: "Site ranking", group: "data" },
  { id: "who-gho", name: "WHO Global Health Observatory", description: "Country-level disease and health-system statistics.", access: "Public", improves: "Region metrics", group: "data" },
  { id: "regulatory", name: "Regulatory timelines", description: "Country approval and site start-up times.", access: "Licensed", improves: "Country ranking, Risk assessment", group: "data" },
];

const catalogRequests = new Map<string, { at: string; by: string }>();

export function listCatalog(): CatalogItem[] {
  return CATALOG.map((c) => ({ ...c, requested: catalogRequests.get(c.id) ?? null }));
}

/** These connectors aren't built yet; a request is recorded for the product team. */
export function requestConnector(id: string, user: string): CatalogItem {
  const item = CATALOG.find((c) => c.id === id);
  if (!item) throw notFoundError("Unknown connector.");
  const req = { at: new Date().toISOString(), by: user };
  catalogRequests.set(id, req);
  logEvent(user, "requested", item.name, "Requested a new connector");
  return { ...item, requested: req };
}

/* ---------------------------------- scheduler ----------------------------- */

const SCHEDULER_TICK_MS = 15 * 60 * 1000;
let running = false;

async function runDueSyncs(): Promise<void> {
  if (running) return;
  running = true;
  try {
    for (const src of listSources()) {
      const st = state.get(src.id);
      const schedule = st?.schedule ?? META[src.id]?.defaultSchedule ?? "manual";
      if (schedule === "manual" || src.kind !== "live" || src.health === "not_configured") continue;
      const last = src.lastSyncedAt ? Date.parse(src.lastSyncedAt) : 0;
      if (Date.now() - last < PERIOD_MS[schedule]) continue;
      try {
        await refreshSource(src.id, "Scheduled sync");
      } catch {
        /* recorded in the source status; try again next tick */
      }
    }
  } finally {
    running = false;
  }
}

setInterval(() => void runDueSyncs(), SCHEDULER_TICK_MS).unref();
