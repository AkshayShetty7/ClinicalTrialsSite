import dotenv from "dotenv";

dotenv.config();

function optional(name: string): string | undefined {
  const value = process.env[name]?.trim();
  return value ? value : undefined;
}

function list(name: string): string[] {
  return (process.env[name] ?? "")
    .split(",")
    .map((entry) => entry.trim())
    .filter(Boolean);
}

export const config = {
  port: Number(process.env.PORT) || 4000,
  nodeEnv: process.env.NODE_ENV ?? "development",
  corsOrigins: list("CORS_ORIGIN"),
  /**
   * Express "trust proxy" (e.g. "1", "loopback", or a CIDR). Set it when the API
   * sits behind a load balancer / reverse proxy, otherwise every user looks like
   * the proxy's IP to the rate limiter.
   */
  trustProxy: optional("TRUST_PROXY"),
  databaseUrl: optional("DATABASE_URL"),

  /** Postgres connection settings (O-52). See db.ts and .env.example. */
  db: {
    /** Max pooled connections. */
    poolMax: Math.max(1, Math.floor(Number(process.env.DB_POOL_MAX)) || 5),
    /** Server-side cap per statement, in ms. 0 turns the timeout off. */
    statementTimeoutMs: Math.max(0, Math.floor(Number(process.env.DB_STATEMENT_TIMEOUT_MS ?? 30_000)) || 0),
    /** Path to the provider's CA certificate (PEM) used to verify the server. */
    sslCaPath: optional("DATABASE_SSL_CA"),
    /**
     * Explicit opt-out of certificate checking, for local dev only. Ignored
     * (startup fails) when NODE_ENV=production.
     */
    sslInsecure: optional("DATABASE_SSL_INSECURE")?.toLowerCase() === "true",
  },

  auth: {
    // Built-in account. Override with AUTH_USERNAME / AUTH_PASSWORD.
    username: optional("AUTH_USERNAME") ?? "admin",
    password: optional("AUTH_PASSWORD") ?? "admin",
    // Signs session tokens. Set AUTH_SECRET to a long random value outside local dev.
    secret: optional("AUTH_SECRET") ?? "dev-only-insecure-secret-change-me",
    tokenTtlMs: (Number(process.env.AUTH_TOKEN_TTL_HOURS) || 12) * 60 * 60 * 1000,
    // Where the browser lands after SSO. Empty = same origin as the request
    // (works through the Vite dev proxy).
    frontendUrl: optional("FRONTEND_URL")?.replace(/\/+$/, ""),
    // Real SSO (OpenID Connect). When OIDC_ISSUER/CLIENT_ID/CLIENT_SECRET are
    // all set, "Continue with SSO" uses that provider; otherwise the built-in
    // local SSO provider is used so the flow works out of the box in dev.
    oidc: {
      issuer: optional("OIDC_ISSUER")?.replace(/\/+$/, ""),
      clientId: optional("OIDC_CLIENT_ID"),
      clientSecret: optional("OIDC_CLIENT_SECRET"),
      redirectUri: optional("OIDC_REDIRECT_URI"),
      scope: optional("OIDC_SCOPE") ?? "openid profile email",
    },
  },

  /** Per-user limits on expensive endpoints (see middleware/rateLimit.ts). */
  rateLimit: {
    enabled: optional("RATE_LIMIT_ENABLED") !== "false",
    windowMs: (Number(process.env.RATE_LIMIT_WINDOW_MINUTES) || 10) * 60 * 1000,
    /** Full analyses (/run, /site-analysis) per window. */
    analysisMax: Number(process.env.RATE_LIMIT_ANALYSIS_MAX) || 20,
    /** Other one-shot LLM calls (predict-region, CDP generation, outreach...). */
    aiMax: Number(process.env.RATE_LIMIT_AI_MAX) || 30,
    /** CDP copilot chat messages. */
    copilotMax: Number(process.env.RATE_LIMIT_COPILOT_MAX) || 60,
    /** Live map / trial landscape lookups. */
    mapMax: Number(process.env.RATE_LIMIT_MAP_MAX) || 60,
  },

  llm: {
    model:
      optional("AZURE_OPENAI_LLM_DEPLOYMENT") ??
      optional("OPENAI_MODEL") ??
      "gpt-4.1",
    azureEndpoint: optional("AZURE_OPENAI_ENDPOINT"),
    azureKey: optional("AZURE_OPENAI_API_KEY"),
    openaiKey: optional("OPENAI_API_KEY"),
  },

  ctgov: {
    enabled: optional("CTGOV_ENABLED") !== "false",
    timeoutMs: Number(process.env.CTGOV_TIMEOUT_MS) || 6000,
    cacheTtlMs: Number(process.env.CTGOV_CACHE_TTL_MS) || 6 * 60 * 60 * 1000,
    regionConcurrency: Number(process.env.PREDICT_REGION_CONCURRENCY) || 4,
    facilityConcurrency: Number(process.env.PREDICT_FACILITY_CONCURRENCY) || 6,
  },

  /** "Predict region" limits (O-02): only the most promising regions get full site work. */
  predictRegion: {
    /** Regions (after a cheap first-pass ranking) that get candidate sites built. */
    shortlist: Number(process.env.PREDICT_REGION_SHORTLIST) || 8,
    /** Candidate sites built per shortlisted region. */
    maxSites: Number(process.env.PREDICT_MAX_SITES) || 10,
    /** Same inputs within this window return the cached prediction. */
    cacheTtlMs: Number(process.env.PREDICT_CACHE_TTL_MS) || 6 * 60 * 60 * 1000,
  },

  pipeline: {
    /**
     * Pause after each analysis stage (O-03). 0 = none (default). Only for
     * demos: on-screen stage pacing is handled by the frontend.
     */
    stepDelayMs: Math.max(0, Number(process.env.PIPELINE_STEP_DELAY_MS) || 0),
  },

  google: {
    mapsApiKey: optional("GOOGLE_MAPS_API_KEY"),
  },

  geo: {
    contactEmail: optional("GEO_CONTACT_EMAIL"),
  },

  map: {
    defaultRadiusMiles: Number(process.env.MAP_DEFAULT_RADIUS_MILES) || 50,

    baselineRecruitmentRate:
      Number(process.env.MAP_BASELINE_RECRUITMENT_RATE) || 0.225,
    addressableFraction: Number(process.env.MAP_ADDRESSABLE_FRACTION) || 0.02,

    patientSegmentSplit: {
      newlyDiagnosed: Number(process.env.MAP_SEGMENT_NEWLY_DIAGNOSED) || 0.15,
      nonResponder: Number(process.env.MAP_SEGMENT_NON_RESPONDER) || 0.25,
      stableOnTreatment:
        Number(process.env.MAP_SEGMENT_STABLE_ON_TREATMENT) || 0.6,
    },

    catchmentPrefilterFactor:
      Number(process.env.MAP_CATCHMENT_PREFILTER_FACTOR) || 1.4,

    // O-07: how many sites are worked on at once (geocode, distances,
    // WorldPop), and how many LLM risk calls may run at once. Every site is
    // still returned; these only spread the outbound calls out.
    siteConcurrency: Number(process.env.MAP_SITE_CONCURRENCY) || 5,
    siteRiskConcurrency: Number(process.env.MAP_SITE_RISK_CONCURRENCY) || 3,
  },

  siteCombination: {
    assumedConsentRate:
      Number(process.env.SITE_COMBO_ASSUMED_CONSENT_RATE) || 0.1,
  },

  competingTrials: {
    statuses:
      list("COMPETING_TRIAL_STATUSES").length > 0
        ? list("COMPETING_TRIAL_STATUSES")
        : [
            "RECRUITING",
            "NOT_YET_RECRUITING",
            "ACTIVE_NOT_RECRUITING",
            "ENROLLING_BY_INVITATION",
          ],
  },

  siteWorkload: {
    highThreshold: Number(process.env.SITE_WORKLOAD_HIGH_THRESHOLD) || 8,
    mediumThreshold: Number(process.env.SITE_WORKLOAD_MEDIUM_THRESHOLD) || 4,
  },

  rareDisease: {
    timeoutMs: Number(process.env.ORPHADATA_TIMEOUT_MS) || 8000,
    searchCacheTtlMs: Number(process.env.ORPHADATA_SEARCH_CACHE_TTL_MS) || 60 * 60 * 1000,
    bulkFileCacheTtlMs:
      Number(process.env.ORPHADATA_BULK_CACHE_TTL_MS) || 24 * 60 * 60 * 1000,
  },

  worldPop: {
    apiKey: optional("WORLDPOP_API_KEY"),
    datasetYear: Number(process.env.WORLDPOP_DATASET_YEAR) || 2020,
    timeoutMs: Number(process.env.WORLDPOP_TIMEOUT_MS) || 28000,
    /** Maximum total time for one site's initial request plus async polling. */
    overallTimeoutMs: Number(process.env.WORLDPOP_OVERALL_TIMEOUT_MS) || 20000,
    pollIntervalMs: Number(process.env.WORLDPOP_POLL_INTERVAL_MS) || 2000,
    maxPollAttempts: Number(process.env.WORLDPOP_MAX_POLL_ATTEMPTS) || 10,
    cacheTtlMs:
      Number(process.env.WORLDPOP_CACHE_TTL_MS) || 30 * 24 * 60 * 60 * 1000,
  },
} as const;
