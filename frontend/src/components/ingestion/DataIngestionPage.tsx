import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import "../../styles/cdp-ui.css";
import "../../styles/ingestion.css";
import TopBar from "../layout/TopBar";
import HistoryModal from "../runs/HistoryModal";
import { KpiStat } from "../cdp/CdpUi";
import { fmtDate, fmtTime, sourceBadge } from "./sourceStatus";
import { toast } from "../../utils/toast";
import {
  checkSource,
  commitJob,
  discardJob,
  downloadTemplate,
  fetchAudit,
  fetchDatasets,
  fetchJobs,
  fetchSources,
  MAX_UPLOAD_BYTES,
  refreshSource,
  remapJob,
  requestSourceAccess,
  setDatasetUsage,
  uploadDataset,
} from "../../services/ingestion.service";
import { cacheSources, dedupeCheck, getCachedCheck, getCachedSources } from "../../services/sourceStatusCache";
import type {
  AuditEvent,
  DataSourceStatus,
  DatasetId,
  IngestionDataset,
  IngestionJob,
  MatchKind,
} from "../../types/ingestion";
import { AppIcon } from "../ui/Icons";
import TableSkeleton from "../ui/TableSkeleton";
import ErrorBanner from "../ui/ErrorBanner";
import ConfirmDialog from "../ui/ConfirmDialog";

/* ------------------------------- helpers ---------------------------------- */

const MATCH: Record<MatchKind, { label: string; cls: string }> = {
  auto: { label: "Auto", cls: "low" },
  suggested: { label: "Confirm", cls: "medium" },
  manual: { label: "Confirmed", cls: "info" },
};

const STEPS = ["Upload", "Map columns", "Validate", "Review", "Publish"];


function fmtBytes(n: number): string {
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
  return `${(n / 1024 / 1024).toFixed(1)} MB`;
}

function syncLabel(s: DataSourceStatus): string {
  if (s.kind === "synthetic") return "Bundled demo data";
  if (s.health === "not_configured") {
    return s.fallback === "synthetic" ? "Not connected · using estimates" : "Not connected";
  }
  return s.lastSyncedAt ? `Last synced ${fmtTime(s.lastSyncedAt)}` : "Not synced yet";
}

function DatasetIcon({ id }: { id: DatasetId }) {
  const paths: Record<DatasetId, ReactNode> = {
    performance: <path d="M4 19h16M6 15l4-4 3 3 5-6" />,
    sites: (
      <>
        <path d="M5 20V6l7-3 7 3v14" />
        <path d="M10 20v-4h4v4M12 8v4M10 10h4" />
      </>
    ),
    feasibility: (
      <>
        <rect x="5" y="4" width="14" height="17" rx="2" />
        <path d="M9 4h6v3H9zM9 12l2 2 4-4M9 17h6" />
      </>
    ),
    claims: (
      <>
        <circle cx="9" cy="8" r="3" />
        <path d="M3 20c0-3 3-5 6-5s6 2 6 5M16 5a3 3 0 0 1 0 6M18 15c2 .6 3 2.4 3 5" />
      </>
    ),
    exclusions: (
      <>
        <circle cx="12" cy="12" r="8" />
        <path d="M6.5 6.5l11 11" />
      </>
    ),
  };
  return (
    <svg viewBox="0 0 24 24" className="hub-type-icon" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      {paths[id]}
    </svg>
  );
}

/* --------------------------------- page ----------------------------------- */

export default function DataIngestionPage({
  onGoToLanding,
  onBack,
  onContinue,
  onManageConnections,
}: {
  onGoToLanding: () => void;
  /** Opens the Manage connections page. */
  onManageConnections: () => void;
  /** Returns to the screen the user came from. */
  onBack: () => void;
  /** Opens the Analysis Parameters form. */
  onContinue: () => void;
}) {
  const [historyOpen, setHistoryOpen] = useState(false);
  const [datasets, setDatasets] = useState<IngestionDataset[]>([]);
  const [sources, setSources] = useState<DataSourceStatus[]>([]);
  const [jobs, setJobs] = useState<IngestionJob[]>([]);
  const [, setAudit] = useState<AuditEvent[]>([]);
  const [datasetId, setDatasetId] = useState<DatasetId>("performance");
  const [file, setFile] = useState<File | null>(null);
  const [checking, setChecking] = useState<Set<string>>(new Set());
  const [openDetails, setOpenDetails] = useState<Set<string>>(new Set());
  const [validating, setValidating] = useState(false);
  const [busy, setBusy] = useState(false);
  const [dragOver, setDragOver] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [active, setActive] = useState<IngestionJob | null>(null);
  const [draft, setDraft] = useState<Record<string, string>>({});
  const [attest, setAttest] = useState(false);
  const [justPublished, setJustPublished] = useState(false);
  /** True once the first load finished (success or failure). Until then we show skeletons, not "backend unavailable". */
  const [loaded, setLoaded] = useState(false);
  const [discardTarget, setDiscardTarget] = useState<IngestionJob | null>(null);
  const [loadFailed, setLoadFailed] = useState(false);
  // What "Retry" does for the current error: the action that failed, so it is offered for every error, not just the first load.
  const [retry, setRetry] = useState<(() => void) | null>(null);

  function fail(err: unknown, again?: () => void) {
    setError((err as Error).message);
    setRetry(again ? () => again : null);
  }
  function failMessage(message: string) {
    setError(message);
    setRetry(null);
  }
  const fileRef = useRef<HTMLInputElement>(null);
  const reviewRef = useRef<HTMLElement>(null);
  const importRef = useRef<HTMLElement>(null);

  const dataset = datasets.find((d) => d.id === datasetId);
  const activeDef = active ? datasets.find((d) => d.id === active.datasetId) : undefined;
  const publishedList = datasets.filter((d) => d.published).map((d) => d.published!);
  const pending = jobs.filter((j) => j.status === "validated" && j.id !== active?.id);
  const lastChecked = sources
    .map((s) => s.lastCheckedAt)
    .filter((x): x is string => !!x)
    .sort()
    .pop() ?? null;

  /* ------------------------------ loading -------------------------------- */

  const checkOne = useCallback(async (id: string) => {
    setChecking((c) => new Set(c).add(id));
    try {
      // Joins a check that is already running (e.g. started before the user left and came back).
      const updated = await dedupeCheck(id, () => checkSource(id));
      setSources((prev) => prev.map((p) => (p.id === id ? updated : p)));
    } catch {
      /* leave the card as-is; the user can retry */
    } finally {
      setChecking((c) => {
        const n = new Set(c);
        n.delete(id);
        return n;
      });
    }
  }, []);

  async function handleRefreshData(s: DataSourceStatus) {
    setError(null);
    setChecking((c) => new Set(c).add(s.id));
    try {
      const updated = await refreshSource(s.id);
      setSources((prev) => prev.map((p) => (p.id === s.id ? updated : p)));
      if (updated.health === "connected") toast.success(`${s.name}: fresh data fetched.`);
      else toast.error(`${s.name} couldn't be reached. Try again shortly.`);
      setAudit(await fetchAudit());
    } catch (err) {
      fail(err, () => void handleRefreshData(s));
    } finally {
      setChecking((c) => {
        const n = new Set(c);
        n.delete(s.id);
        return n;
      });
    }
  }

  async function handleRequestAccess(s: DataSourceStatus) {
    setError(null);
    try {
      const updated = await requestSourceAccess(s.id);
      setSources((prev) => prev.map((p) => (p.id === s.id ? updated : p)));
      toast.success(`Access request sent to your workspace admin for ${s.name}.`);
      setAudit(await fetchAudit());
    } catch (err) {
      fail(err, () => void handleRequestAccess(s));
    }
  }

  /** "Replace with your data": pre-selects the matching upload type and scrolls to it. */
  // UI-010: select the dataset that matches the source that was clicked.
  function replaceWithUpload(target: DatasetId) {
    if (!active) setDatasetId(target);
    importRef.current?.scrollIntoView({ behavior: "smooth", block: "start" });
  }

  const refreshLists = useCallback(async () => {
    const [d, j, a] = await Promise.all([fetchDatasets(), fetchJobs(), fetchAudit()]);
    setDatasets(d);
    setJobs(j);
    setAudit(a);
  }, []);

  /**
   * Loads the page. Source status is remembered for 5 minutes (O-21), so
   * reopening the hub reuses it and makes no status calls. `force` (the
   * "Refresh status" button) skips the memory and re-checks every source.
   */
  const load = useCallback(
    async (force = false) => {
      setError(null);
      setLoadFailed(false);
      try {
        const cachedList = force ? null : getCachedSources();
        const [fetched] = await Promise.all([cachedList ?? fetchSources(), refreshLists()]);
        if (!cachedList) cacheSources(fetched);
        // Prefer any newer check result we already hold for a source.
        const s = fetched.map((x) => (force ? x : (getCachedCheck(x.id) ?? x)));
        setSources(s);
        for (const x of s.filter((x) => x.kind === "live" && x.health !== "not_configured")) {
          if (!force && getCachedCheck(x.id)) continue; // checked within the last 5 minutes
          void checkOne(x.id);
        }
      } catch (err) {
        fail(err, () => void load(force));
        setLoadFailed(true);
      } finally {
        setLoaded(true);
      }
    },
    [checkOne, refreshLists],
  );

  useEffect(() => {
    void load();
  }, [load]);

  /* --------------------------- active upload ----------------------------- */

  function openJob(job: IngestionJob | null) {
    setActive(job);
    setAttest(false);
    setDraft(job ? Object.fromEntries((job.columns ?? []).map((c) => [c.header, c.mappedTo ?? ""])) : {});
    if (job) {
      setDatasetId(job.datasetId);
      setTimeout(() => reviewRef.current?.scrollIntoView({ behavior: "smooth", block: "start" }), 50);
    }
  }

  const mappingDirty = useMemo(
    () => !!active && (active.columns ?? []).some((c) => (draft[c.header] ?? "") !== (c.mappedTo ?? "")),
    [active, draft],
  );
  const duplicateTargets = useMemo(() => {
    const seen = new Map<string, number>();
    Object.values(draft).forEach((v) => v && seen.set(v, (seen.get(v) ?? 0) + 1));
    return new Set([...seen].filter(([, n]) => n > 1).map(([k]) => k));
  }, [draft]);
  const draftMissing = useMemo(() => {
    if (!activeDef) return [];
    const chosen = new Set(Object.values(draft).filter(Boolean));
    return activeDef.fields.filter((f) => f.required && !chosen.has(f.key)).map((f) => f.label);
  }, [activeDef, draft]);

  const needsMapping = !!active && (active.unconfirmedMatches > 0 || active.missingRequired.length > 0 || mappingDirty);
  const step = active
    ? needsMapping
      ? 1
      : active.blocking
        ? 2
        : 3
    : file
      ? 0
      : justPublished
        ? 5
        : 0;

  function stageFile(f: File) {
    setError(null);
    setJustPublished(false);
    if (!/\.(csv|xlsx|xls|json)$/i.test(f.name)) {
      failMessage("Unsupported file type. Upload a CSV, XLSX or JSON file.");
      return;
    }
    if (f.size > MAX_UPLOAD_BYTES) {
      failMessage("That file is larger than 15 MB. Split it and upload in parts.");
      return;
    }
    setFile(f);
  }

  async function handleUpload() {
    if (!file) return;
    setError(null);
    setValidating(true);
    try {
      const job = await uploadDataset(datasetId, file);
      setFile(null);
      openJob(job);
      await refreshLists();
    } catch (err) {
      fail(err, () => void handleUpload());
    } finally {
      setValidating(false);
    }
  }

  async function handleConfirmMapping() {
    if (!active) return;
    setBusy(true);
    setError(null);
    try {
      const mapping = Object.fromEntries(Object.entries(draft).map(([h, v]) => [h, v || null]));
      openJob(await remapJob(active.id, mapping));
      setAudit(await fetchAudit());
    } catch (err) {
      fail(err, () => void handleConfirmMapping());
    } finally {
      setBusy(false);
    }
  }

  async function handlePublish() {
    if (!active) return;
    setBusy(true);
    setError(null);
    try {
      const done = await commitJob(active.id, attest);
      toast.success(`${done.datasetLabel} published: ${done.validRows.toLocaleString()} rows.`);
      setActive(null);
      setJustPublished(true);
      await refreshLists();
    } catch (err) {
      fail(err, () => void handlePublish());
    } finally {
      setBusy(false);
    }
  }

  async function handleDiscard(job: IngestionJob) {
    setBusy(true);
    setError(null);
    try {
      await discardJob(job.id);
      if (active?.id === job.id) setActive(null);
      await refreshLists();
    } catch (err) {
      fail(err, () => void handleDiscard(job));
    } finally {
      setBusy(false);
    }
  }

  async function handleUsage(id: DatasetId, on: boolean) {
    setError(null);
    try {
      const p = await setDatasetUsage(id, on);
      setDatasets((prev) => prev.map((d) => (d.id === id ? { ...d, published: p } : d)));
      setAudit(await fetchAudit());
    } catch (err) {
      fail(err, () => void handleUsage(id, on));
    }
  }

  const qualityTone = !active
    ? "neutral"
    : active.qualityScore >= 90
      ? "good"
      : active.qualityScore >= 60
        ? "warn"
        : "bad";

  const publishBlockedReason = !active
    ? null
    : needsMapping
      ? "Confirm the column mapping first."
      : active.blocking
        ? "Fix the errors below and upload the file again."
        : !attest
          ? "Confirm the file has no patient-identifiable data."
          : null;

  /* -------------------------------- render ------------------------------- */

  return (
    <div className="app-shell">
      <TopBar
        onOpenHistory={() => setHistoryOpen(true)}
        onEditParameters={() => {}}
        showEditParameters={false}
        onGoToLanding={onGoToLanding}
      />

      <div className="ing-page">
        <div className="ing-inner">
          {/* -------------------------------- header ------------------------------- */}
          <header className="ing-head">
            <div>
              <p className="ing-eyebrow">Workspace / Data hub</p>
              <h1 className="ing-title">Data hub</h1>
              <p className="ing-subtitle">
                Combine public registries with your organisation's site and performance data to sharpen site ranking
                and enrolment forecasts.
              </p>
            </div>
            <div className="ing-head-actions">
              <button type="button" className="btn-secondary" onClick={onBack}>
                Back
              </button>
              <button type="button" className="btn-primary" onClick={onContinue}>
                Continue to analysis →
              </button>
            </div>
          </header>

          {error && (
            <ErrorBanner
              message={error}
              onRetry={retry && !busy && !validating ? retry : undefined}
              onDismiss={() => {
                setError(null);
                setRetry(null);
              }}
            />
          )}

          {/* --------------------------- connected sources -------------------------- */}
          <section className="ing-panel" aria-label="Connected sources">
            <div className="ing-panel-head">
              <div>
                <h2 className="ing-panel-title">Connected sources</h2>
                <p className="ing-panel-sub">Public and reference data the app uses today, and where it's used.</p>
              </div>
              <span className="hub-head-meta">
                <span className="ing-count">Checked {fmtTime(lastChecked)}</span>
                <button type="button" className="save-run-btn" onClick={() => void load(true)}>
                  Refresh status
                </button>
                <button type="button" className="save-run-btn" onClick={onManageConnections}>
                  <AppIcon name="settings" /> Manage connections
                </button>
              </span>
            </div>
            {!loaded ? (
              <TableSkeleton columns={3} rows={3} label="Loading connected sources…" />
            ) : sources.length === 0 ? (
              <p className="ing-source-text">
                {loadFailed
                  ? "Source status isn't available. Check that the backend is running, then use Refresh status."
                  : "No data sources are configured yet."}
              </p>
            ) : (
              <div className="ing-sources">
                {sources.map((s) => {
                  const isChecking = checking.has(s.id);
                  const b = sourceBadge(s, isChecking);
                  const detailsOpen = openDetails.has(s.id);
                  return (
                    <div key={s.id} className="ing-source">
                      <div className="ing-source-top">
                        <span className="ing-source-name">{s.name}</span>
                        <span className={`badge ${b.cls}`}>{b.label}</span>
                      </div>
                      <span className="ing-source-text">{s.description}</span>
                      <span className="hub-used-in">
                        Used in: <strong>{s.usedIn.join(", ")}</strong>
                      </span>
                      {!isChecking && <span className="ing-source-text">{s.note}</span>}
                      <span className="hub-synced">{syncLabel(s)}</span>
                      <span className="hub-src-actions">
                        {s.kind === "live" && s.health === "degraded" && (
                          <button type="button" className="hub-link" onClick={() => checkOne(s.id)} disabled={isChecking}>
                            Retry
                          </button>
                        )}
                        {s.kind === "live" && s.health === "connected" && (
                          <button type="button" className="hub-link" onClick={() => handleRefreshData(s)} disabled={isChecking}>
                            {isChecking ? "Refreshing…" : (<><AppIcon name="refresh" /> Refresh data</>)}
                          </button>
                        )}
                        {s.kind === "live" && s.health === "not_configured" &&
                          (s.accessRequest ? (
                            <span className="hub-requested">
                              <AppIcon name="check" /> Requested {fmtDate(s.accessRequest.at)}
                            </span>
                          ) : (
                            <button type="button" className="hub-link" onClick={() => handleRequestAccess(s)}>
                              Request access
                            </button>
                          ))}
                        {s.kind === "synthetic" &&
                          s.replacedBy &&
                          datasets.some((d) => d.id === s.replacedBy) && (
                            <button
                              type="button"
                              className="hub-link"
                              onClick={() => s.replacedBy && replaceWithUpload(s.replacedBy)}
                            >
                              <AppIcon name="upload" /> Replace with your data
                            </button>
                          )}
                        <button
                          type="button"
                          className="hub-link hub-link--muted"
                          aria-expanded={detailsOpen}
                          onClick={() =>
                            setOpenDetails((o) => {
                              const n = new Set(o);
                              if (n.has(s.id)) n.delete(s.id);
                              else n.add(s.id);
                              return n;
                            })
                          }
                        >
                          {detailsOpen ? "Hide details" : "Details"}
                        </button>
                      </span>
                      {detailsOpen && <span className="hub-tech">{s.detail}</span>}
                    </div>
                  );
                })}
              </div>
            )}
          </section>

          {/* ---------------------------- import + guide --------------------------- */}
          <div>
            <section className="ing-panel" ref={importRef} aria-label="Import your organisation's data">
              <div className="ing-panel-head">
                <div>
                  <h2 className="ing-panel-title">Import your organisation's data</h2>
                  <p className="ing-panel-sub">Pick a dataset type. Each one shows what it improves.</p>
                </div>
              </div>

              <div className="hub-types" role="radiogroup" aria-label="Dataset type">
                {!loaded && <TableSkeleton columns={3} rows={2} label="Loading dataset types…" />}
                {datasets.map((d) => {
                  const selected = d.id === datasetId;
                  return (
                    <button
                      key={d.id}
                      type="button"
                      role="radio"
                      aria-checked={selected}
                      className={`hub-type${selected ? " hub-type--on" : ""}`}
                      onClick={() => !active && setDatasetId(d.id)}
                      disabled={!!active && !selected}
                    >
                      <span className="hub-type-top">
                        <DatasetIcon id={d.id} />
                        <span className="hub-type-name">{d.label}</span>
                      </span>
                      <span className="hub-type-hint">{d.hint}</span>
                      <span className="hub-feeds">
                        {d.feeds.map((f) => (
                          <span key={f} className="hub-feed">
                            {f}
                          </span>
                        ))}
                      </span>
                      {d.published && <span className="hub-type-ver">v{d.published.version} published</span>}
                    </button>
                  );
                })}
              </div>

              <ol className="hub-steps" aria-label="Import progress">
                {STEPS.map((label, i) => {
                  const state = i < step ? "done" : i === step ? "on" : "todo";
                  return (
                    <li key={label} className={`hub-step hub-step--${state}`} aria-current={state === "on" ? "step" : undefined}>
                      <span className="hub-step-dot">{state === "done" ? <AppIcon name="check" /> : i + 1}</span>
                      {label}
                    </li>
                  );
                })}
              </ol>

              {!active && (
                <>
                  {dataset && (
                    <div className="hub-req">
                      <span>
                        {dataset.description} Required columns:{" "}
                        <strong>{dataset.fields.filter((f) => f.required).map((f) => f.label).join(", ")}</strong>
                      </span>
                      <button type="button" className="hub-link" onClick={() => downloadTemplate(dataset)}>
                        <AppIcon name="download" /> Download template
                      </button>
                    </div>
                  )}

                  {file ? (
                    <div className="ing-file">
                      <span className="ing-icon-tile" aria-hidden="true">▤</span>
                      <div className="ing-file-main">
                        <strong title={file.name}>{file.name}</strong>
                        <span className="ing-note">{fmtBytes(file.size)} · ready to upload</span>
                      </div>
                      <button type="button" className="save-run-btn" onClick={() => fileRef.current?.click()} disabled={validating}>
                        Replace
                      </button>
                      <button
                        type="button"
                        className="cdp-icon-btn"
                        aria-label="Remove file"
                        onClick={() => setFile(null)}
                        disabled={validating}
                      >
                        ×
                      </button>
                    </div>
                  ) : (
                    <div
                      className={`cdp-dropzone cdp-dropzone--hero${dragOver ? " cdp-dropzone--over" : ""}`}
                      onDragOver={(e) => {
                        e.preventDefault();
                        setDragOver(true);
                      }}
                      onDragLeave={() => setDragOver(false)}
                      onDrop={(e) => {
                        e.preventDefault();
                        setDragOver(false);
                        const f = e.dataTransfer.files?.[0];
                        if (f) stageFile(f);
                      }}
                      onClick={() => fileRef.current?.click()}
                      role="button"
                      tabIndex={0}
                      onKeyDown={(e) => {
                        if (e.key === "Enter" || e.key === " ") fileRef.current?.click();
                      }}
                    >
                      <div className="cdp-dropzone-icon" aria-hidden="true"><AppIcon name="upload" /></div>
                      <div className="cdp-dropzone-title">Drag and drop your {dataset?.label.toLowerCase() ?? "dataset"} file</div>
                      <div className="cdp-muted">
                        or <span className="cdp-link-text">browse files</span> from your computer
                      </div>
                      <div className="ing-dropzone-sub">CSV, XLSX or JSON · up to 15 MB</div>
                    </div>
                  )}
                  <input
                    ref={fileRef}
                    type="file"
                    hidden
                    accept=".csv,.xlsx,.xls,.json"
                    onChange={(e) => {
                      const f = e.target.files?.[0];
                      if (f) stageFile(f);
                      e.target.value = "";
                    }}
                  />

                  <div className="ing-actions">
                    <button type="button" className="btn-primary" onClick={handleUpload} disabled={!file || validating}>
                      {validating ? "Reading file…" : "Upload and map columns"}
                    </button>
                    <span className="ing-note">Nothing is used until you review and publish it.</span>
                  </div>
                </>
              )}

              {active && (
                <div className="hub-active-note">
                  Reviewing <strong>{active.fileName}</strong> for {active.datasetLabel}. Finish or discard it below to
                  start another upload.
                </div>
              )}
            </section>

          </div>

          {/* --------------------------- map / validate / review -------------------- */}
          {active && (
            <section className="ing-panel" ref={reviewRef} aria-label="Review upload">
              <div className="ing-panel-head">
                <div>
                  <h2 className="ing-panel-title">Review upload</h2>
                  <p className="ing-panel-sub">
                    {active.fileName} · {fmtBytes(active.fileSizeBytes)} · {active.totalRows.toLocaleString()} rows ·{" "}
                    {active.datasetLabel} · uploaded by {active.uploadedBy}
                  </p>
                </div>
              </div>

              {/* -- column mapping -- */}
              <h3 className="ing-sub-h" style={{ marginTop: 0 }}>
                Column mapping
              </h3>
              <p className="ing-note" style={{ margin: "0 0 8px" }}>
                Check how your columns line up with this dataset. Columns marked “Confirm” were matched by a similar
                name.
              </p>
              <div className="ing-scroll">
                <table className="cdp-table">
                  <thead>
                    <tr>
                      <th>Your column</th>
                      <th>Maps to</th>
                      <th>Match</th>
                      <th>Example value</th>
                      <th>Missing</th>
                    </tr>
                  </thead>
                  <tbody>
                    {active.columns.map((c) => {
                      const value = draft[c.header] ?? "";
                      const changed = value !== (c.mappedTo ?? "");
                      const m = changed ? (value ? MATCH.manual : null) : c.match ? MATCH[c.match] : null;
                      const dup = value && duplicateTargets.has(value);
                      return (
                        <tr key={c.header} className={!changed && c.match === "suggested" ? "hub-row-warn" : undefined}>
                          <td>{c.header}</td>
                          <td>
                            <select
                              className={`hub-select${dup ? " hub-select--error" : ""}`}
                              value={value}
                              aria-label={`Field for column ${c.header}`}
                              onChange={(e) => setDraft((d) => ({ ...d, [c.header]: e.target.value }))}
                            >
                              <option value="">Ignore this column</option>
                              {activeDef?.fields.map((f) => (
                                <option key={f.key} value={f.key}>
                                  {f.label}
                                  {f.required ? " (required)" : ""}
                                </option>
                              ))}
                            </select>
                          </td>
                          <td>
                            {m ? <span className={`badge ${m.cls}`}>{m.label}</span> : <span className="badge no-data">Ignored</span>}
                          </td>
                          <td className="hub-sample">{active.previewRows[0]?.[c.header] || "—"}</td>
                          <td>{c.missingPct}%</td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
              {(duplicateTargets.size > 0 || draftMissing.length > 0) && (
                <p className="hub-inline-error">
                  {duplicateTargets.size > 0 && "Each field can be mapped to one column only. "}
                  {draftMissing.length > 0 && `Still needed: ${draftMissing.join(", ")}.`}
                </p>
              )}
              {needsMapping && (
                <div className="ing-actions">
                  <button
                    type="button"
                    className="btn-primary"
                    onClick={handleConfirmMapping}
                    disabled={busy || duplicateTargets.size > 0}
                  >
                    {busy ? "Checking…" : "Confirm mapping"}
                  </button>
                  <span className="ing-note">The file is checked again with your choices.</span>
                </div>
              )}

              {/* -- validation -- */}
              {!needsMapping && (
                <>
                  <h3 className="ing-sub-h">Validation</h3>
                  <div className="cdp-kpi-grid">
                    <KpiStat label="Rows in file" value={active.totalRows.toLocaleString()} />
                    <KpiStat label="Ready to publish" value={active.validRows.toLocaleString()} tone="good" />
                    <KpiStat
                      label="Skipped"
                      value={active.skippedRows.toLocaleString()}
                      tone={active.skippedRows ? "warn" : "neutral"}
                      hint={active.duplicateRows ? `${active.duplicateRows} duplicate` : undefined}
                    />
                    <KpiStat label="Data quality" value={active.qualityScore} unit="%" tone={qualityTone} />
                  </div>
                  <p className="ing-note" style={{ marginTop: 8 }}>
                    {active.issueCounts.errors} errors · {active.issueCounts.warnings} warnings
                  </p>

                  {active.issues.length > 0 && (
                    <div className="ing-scroll" style={{ marginTop: 8 }}>
                      <table className="cdp-table">
                        <thead>
                          <tr>
                            <th>Severity</th>
                            <th>Row</th>
                            <th>Column</th>
                            <th>Message</th>
                          </tr>
                        </thead>
                        <tbody>
                          {active.issues.map((i, n) => (
                            <tr key={n}>
                              <td>
                                <span className={`badge ${i.severity === "error" ? "high" : "medium"}`}>
                                  {i.severity === "error" ? "Error" : "Warning"}
                                </span>
                              </td>
                              <td>{i.row ?? "—"}</td>
                              <td>{i.column ?? "—"}</td>
                              <td>{i.message}</td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  )}
                  {active.issuesTruncated && (
                    <p className="ing-note" style={{ marginTop: 6 }}>
                      Showing the first {active.issues.length} issues.
                    </p>
                  )}

                  <h3 className="ing-sub-h">Preview (first {active.previewRows.length} rows)</h3>
                  <div className="ing-scroll">
                    <table className="cdp-table">
                      <thead>
                        <tr>
                          {active.previewHeaders.map((h) => (
                            <th key={h}>{h}</th>
                          ))}
                        </tr>
                      </thead>
                      <tbody>
                        {active.previewRows.map((r, n) => (
                          <tr key={n}>
                            {active.previewHeaders.map((h) => (
                              <td key={h}>{r[h]}</td>
                            ))}
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>

                  {!active.blocking && (
                    <label className="hub-attest">
                      <input type="checkbox" checked={attest} onChange={(e) => setAttest(e.target.checked)} />
                      <span>
                        I confirm this file contains no patient-identifiable data (names, patient IDs, dates of birth,
                        addresses or similar).
                      </span>
                    </label>
                  )}
                </>
              )}

              <div className="ing-actions">
                {!needsMapping && (
                  <button
                    type="button"
                    className="btn-primary"
                    onClick={handlePublish}
                    disabled={busy || !!publishBlockedReason}
                  >
                    {busy ? "Publishing…" : `Publish ${active.validRows.toLocaleString()} rows`}
                  </button>
                )}
                <button type="button" className="btn-secondary" onClick={() => setDiscardTarget(active)} disabled={busy}>
                  Discard upload
                </button>
                {!needsMapping && publishBlockedReason && <span className="ing-note">{publishBlockedReason}</span>}
                {!needsMapping && !publishBlockedReason && (
                  <span className="ing-note">
                    Skipped rows are left out.
                    {activeDef?.published ? ` This becomes v${activeDef.published.version + 1}.` : ""}
                  </span>
                )}
              </div>
            </section>
          )}

          {/* ------------------------------ your datasets ----------------------------- */}
          <section className="ing-panel" aria-label="Your datasets">
            <div className="ing-panel-head">
              <div>
                <h2 className="ing-panel-title">Your datasets</h2>
                <p className="ing-panel-sub">The current published version of each dataset type.</p>
              </div>
              <span className="ing-count">
                {loaded ? `${publishedList.length} published` : "Loading…"}
              </span>
            </div>

            {!loaded ? (
              <TableSkeleton columns={5} rows={3} label="Loading your datasets…" />
            ) : loadFailed && publishedList.length === 0 ? (
              <p className="ing-source-text">
                Your datasets aren't available. Check that the backend is running, then use Refresh status.
              </p>
            ) : publishedList.length === 0 ? (
              <div className="ing-empty">
                <div className="ing-empty-icon" aria-hidden="true">▤</div>
                <strong>Publish your first dataset</strong>
                <span>Historical site performance is the most useful place to start.</span>
              </div>
            ) : (
              <div className="ing-scroll">
                <table className="cdp-table">
                  <thead>
                    <tr>
                      <th>Dataset</th>
                      <th>Source file</th>
                      <th>Rows</th>
                      <th>Published</th>
                      <th>Use in analysis</th>
                    </tr>
                  </thead>
                  <tbody>
                    {publishedList.map((p) => (
                      <tr key={p.datasetId}>
                        <td>
                          <strong>{p.datasetLabel}</strong> <span className="badge info">v{p.version}</span>
                          {p.coverage && <div className="ing-note">{p.coverage}</div>}
                        </td>
                        <td>{p.fileName}</td>
                        <td>
                          {p.rows.toLocaleString()}
                          {p.warnings > 0 && <div className="ing-note">{p.warnings} warnings</div>}
                        </td>
                        <td>
                          {p.publishedBy}
                          <div className="ing-note">{fmtDate(p.publishedAt)}</div>
                        </td>
                        <td>
                          <label className="hub-switch">
                            <input
                              type="checkbox"
                              checked={p.inAnalysis}
                              onChange={(e) => handleUsage(p.datasetId, e.target.checked)}
                              aria-label={`Use ${p.datasetLabel} in analysis`}
                            />
                            <span className="hub-switch-track" aria-hidden="true" />
                            <span className="hub-switch-label">{p.inAnalysis ? "On" : "Off"}</span>
                          </label>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}

            {pending.length > 0 && (
              <>
                <h3 className="ing-sub-h">Uploads waiting for review</h3>
                <div className="ing-scroll">
                  <table className="cdp-table">
                    <tbody>
                      {pending.map((j) => (
                        <tr key={j.id}>
                          <td>{j.fileName}</td>
                          <td>{j.datasetLabel}</td>
                          <td>
                            {j.uploadedBy} · {fmtTime(j.createdAt)}
                          </td>
                          <td style={{ textAlign: "right", whiteSpace: "nowrap" }}>
                            <button type="button" className="save-run-btn" onClick={() => openJob(j)} disabled={!!active}>
                              Review
                            </button>{" "}
                            <button type="button" className="hub-link hub-link--muted" onClick={() => setDiscardTarget(j)} disabled={busy}>
                              Discard
                            </button>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </>
            )}

          </section>

        </div>
      </div>

      {historyOpen && <HistoryModal onClose={() => setHistoryOpen(false)} />}

      {discardTarget && (
        <ConfirmDialog
          title={`Discard ${discardTarget.fileName}?`}
          confirmLabel="Discard upload"
          destructive
          busy={busy}
          onCancel={() => setDiscardTarget(null)}
          onConfirm={async () => {
            const job = discardTarget;
            setDiscardTarget(null);
            await handleDiscard(job);
          }}
        >
          This removes the uploaded file and its validation results. This can't be undone.
        </ConfirmDialog>
      )}
    </div>
  );
}
