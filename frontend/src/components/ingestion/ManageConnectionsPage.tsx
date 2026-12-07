import { Fragment, useCallback, useEffect, useId, useState } from "react";
import "../../styles/cdp-ui.css";
import "../../styles/ingestion.css";
import TopBar from "../layout/TopBar";
import HistoryModal from "../runs/HistoryModal";
import CardSelect from "./CardSelect";
import {
  connectSource,
  disconnectSource,
  fetchConnections,
  generateDemoKey,
  requestConnector,
  setConnectionSchedule,
  syncConnection,
  testConnection,
} from "../../services/ingestion.service";
import type { CatalogItem, Connection, Schedule, TestResult } from "../../types/ingestion";
import { fmtDate, fmtTime, sourceBadge } from "./sourceStatus";
import { toast } from "../../utils/toast";
import TableSkeleton from "../ui/TableSkeleton";
import ErrorBanner from "../ui/ErrorBanner";
import { useConfirm } from "../../hooks/useConfirm";
import { AppIcon } from "../ui/Icons";

const SCHEDULES: { value: Schedule; label: string }[] = [
  { value: "daily", label: "Daily" },
  { value: "weekly", label: "Weekly" },
  { value: "manual", label: "Manual" },
];

const CATALOG_GROUPS: { id: CatalogItem["group"]; title: string; sub: string }[] = [
  {
    id: "registry",
    title: "Trial registries by country",
    sub: "Add registries beyond ClinicalTrials.gov to see competing trials in more countries.",
  },
];

function TestLine({ t }: { t: TestResult }) {
  return (
    <span className={`conn-test ${t.ok ? "conn-test--ok" : "conn-test--fail"}`}>
      {t.ok ? (<><AppIcon name="check" /> Passed</>) : (<><AppIcon name="x" /> Failed</>)} · {(t.ms / 1000).toFixed(1)}s
      <span className="ing-note"> · {fmtTime(t.at)}</span>
    </span>
  );
}

export default function ManageConnectionsPage({
  onGoToLanding,
  onBack,
}: {
  onGoToLanding: () => void;
  /** Returns to the Data hub. */
  onBack: () => void;
}) {
  const [historyOpen, setHistoryOpen] = useState(false);
  const confirm = useConfirm();
  const [connections, setConnections] = useState<Connection[]>([]);
  const [catalog, setCatalog] = useState<CatalogItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState<Record<string, string>>({});
  const [error, setError] = useState<string | null>(null);
  // What "Retry" does for the current error: reload the list, or redo the action that failed.
  const [retry, setRetry] = useState<(() => void) | null>(null);
  const [loadFailed, setLoadFailed] = useState(false);

  // Connect form (one source at a time).
  const [formFor, setFormFor] = useState<string | null>(null);
  const [apiKey, setApiKey] = useState("");
  const [showKey, setShowKey] = useState(false);
  const [formSchedule, setFormSchedule] = useState<Schedule>("daily");
  const [keyTest, setKeyTest] = useState<TestResult | null>(null);
  const keyId = useId();
  const schedId = useId();

  const load = useCallback(async () => {
    setError(null);
    setRetry(null);
    setLoadFailed(false);
    try {
      const r = await fetchConnections();
      setConnections(r.connections);
      setCatalog(r.catalog);
    } catch (err) {
      setError((err as Error).message);
      setRetry(() => () => void load());
      setLoadFailed(true);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  const replace = (c: Connection) => setConnections((prev) => prev.map((p) => (p.source.id === c.source.id ? c : p)));

  async function run(id: string, label: string, fn: () => Promise<void>) {
    setError(null);
    setRetry(null);
    setBusy((b) => ({ ...b, [id]: label }));
    try {
      await fn();
    } catch (err) {
      setError((err as Error).message);
      // Retry redoes this same action, not just a reload of the list.
      setRetry(() => () => void run(id, label, fn));
    } finally {
      setBusy((b) => {
        const n = { ...b };
        delete n[id];
        return n;
      });
    }
  }

  function openForm(c: Connection) {
    setFormFor(c.source.id);
    setApiKey(generateDemoKey());
    setShowKey(false);
    setFormSchedule(c.schedule === "manual" ? "daily" : c.schedule);
    setKeyTest(null);
  }

  const handleTest = (c: Connection) =>
    run(c.source.id, "Testing…", async () => {
      const r = await testConnection(c.source.id);
      replace(r);
      if (r.lastTest?.ok) toast.success(`${c.source.name}: test passed.`);
      else toast.error(`${c.source.name}: test failed. ${r.lastTest?.message ?? ""}`.trim());
    });

  const handleSync = (c: Connection) =>
    run(c.source.id, "Syncing…", async () => {
      const r = await syncConnection(c.source.id);
      replace(r);
      if (r.source.health === "connected") toast.success(`${c.source.name}: fresh data fetched.`);
      else toast.error(`${c.source.name} couldn't be reached. Try again shortly.`);
    });

  const handleSchedule = (c: Connection, schedule: Schedule) =>
    run(c.source.id, "Saving…", async () => {
      replace(await setConnectionSchedule(c.source.id, schedule));
    });

  const handleDisconnect = async (c: Connection) => {
    const ok = await confirm({
      title: `Disconnect ${c.source.name}?`,
      message: "The saved key is removed and synthetic estimates are used again.",
      confirmLabel: "Disconnect",
      danger: true,
    });
    if (!ok) return;
    void run(c.source.id, "Disconnecting…", async () => {
      replace(await disconnectSource(c.source.id));
      toast.success(`${c.source.name} disconnected.`);
    });
  };

  const handleTestKey = (c: Connection) =>
    run(c.source.id, "Testing…", async () => {
      const r = await testConnection(c.source.id, apiKey.trim());
      setKeyTest(r.lastTest);
    });

  const handleConnect = (c: Connection) =>
    run(c.source.id, "Connecting…", async () => {
      const r = await connectSource(c.source.id, apiKey.trim(), formSchedule);
      replace(r);
      setFormFor(null);
      setApiKey("");
      if (r.lastTest?.ok) toast.success(`${c.source.name} connected.`);
      else toast.error(`${c.source.name} key saved, but the test failed: ${r.lastTest?.message ?? "unknown error"}`);
    });

  const handleRequest = (item: CatalogItem) =>
    run(`cat:${item.id}`, "Sending…", async () => {
      const r = await requestConnector(item.id);
      setCatalog((prev) => prev.map((p) => (p.id === r.id ? r : p)));
      toast.success(`Request for ${item.name} recorded.`);
    });

  const keyValid = /^[A-Za-z0-9._-]{8,200}$/.test(apiKey.trim());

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
          <header className="ing-head">
            <div>
              <p className="ing-eyebrow">Data hub / Manage connections</p>
              <h1 className="ing-title">Manage connections</h1>
              <p className="ing-subtitle">
                Connect data providers for the whole workspace. Saved keys stay on the server and are never shown again.
              </p>
            </div>
            <div className="ing-head-actions">
              <button type="button" className="btn-secondary" onClick={onBack}>
                ← Back to Data hub
              </button>
            </div>
          </header>

          {error && (
            <ErrorBanner
              message={error}
              onRetry={retry && !Object.keys(busy).length ? retry : undefined}
              onDismiss={() => {
                setError(null);
                setRetry(null);
              }}
            />
          )}

          {/* --------------------------------- sources -------------------------------- */}
          <section className="ing-panel" aria-label="Sources">
            <div className="ing-panel-head">
              <div>
                <h2 className="ing-panel-title">Sources</h2>
                <p className="ing-panel-sub">Test, sync and schedule each source, or connect one that needs a key.</p>
              </div>
              <button type="button" className="save-run-btn" onClick={load}>
                Refresh
              </button>
            </div>

            {loading ? (
              <TableSkeleton columns={4} rows={4} label="Loading connections…" />
            ) : connections.length === 0 ? (
              <p className="ing-note">
                {loadFailed
                  ? "Connection details aren't available. Check that the backend is running, then use Refresh."
                  : "No connections are configured yet."}
              </p>
            ) : (
              <div className="ing-scroll">
                <table className="cdp-table conn-table">
                  <thead>
                    <tr>
                      <th>Source</th>
                      <th>Status</th>
                      <th>Sync</th>
                      <th>Last test</th>
                      <th>Actions</th>
                    </tr>
                  </thead>
                  <tbody>
                    {connections.map((c) => {
                      const id = c.source.id;
                      const working = busy[id];
                      const badge = c.source.kind === "live" && c.source.health === "not_configured"
                        ? { label: "Not connected", cls: "no-data" }
                        : sourceBadge(c.source, false);
                      const formOpen = formFor === id;
                      const requests = c.accessRequests;
                      return (
                        <Fragment key={id}>
                          <tr className={requests.length ? "conn-row--attention" : undefined}>
                            <td>
                              <strong>{c.source.name}</strong>
                              <div className="ing-note">
                                {c.access} · {c.authLabel}
                                {c.keyHint && ` · key ${c.keyHint}`}
                                {c.demoKey && " (demo)"}
                              </div>
                              {c.connectedBy && (
                                <div className="ing-note">
                                  Connected by {c.connectedBy} · {fmtDate(c.connectedAt)}
                                </div>
                              )}
                              {requests.length > 0 && (
                                <span className="badge medium conn-req" title={requests.map((r) => `${r.by} · ${fmtDate(r.at)}`).join("\n")}>
                                  {requests.length} access request{requests.length === 1 ? "" : "s"} ·{" "}
                                  {requests.map((r) => r.by).join(", ")}
                                </span>
                              )}
                            </td>
                            <td>
                              <span className={`badge ${badge.cls}`}>{working ?? badge.label}</span>
                            </td>
                            <td>
                              {c.can.schedule ? (
                                <>
                                  <CardSelect<Schedule>
                                    className="conn-select"
                                    value={c.schedule}
                                    ariaLabel={`Sync schedule for ${c.source.name}`}
                                    disabled={!!working}
                                    menuMinWidth={200}
                                    onChange={(v) => handleSchedule(c, v)}
                                    options={SCHEDULES}
                                  />
                                  <div className="ing-note">
                                    {c.nextSyncAt ? `Next ${fmtTime(c.nextSyncAt)}` : "Sync now when needed"}
                                  </div>
                                </>
                              ) : (
                                <span className="ing-note">—</span>
                              )}
                            </td>
                            <td>
                              {c.lastTest ? (
                                <>
                                  <TestLine t={c.lastTest} />
                                  {!c.lastTest.ok && <div className="ing-note conn-msg">{c.lastTest.message}</div>}
                                </>
                              ) : (
                                <span className="ing-note">Not tested</span>
                              )}
                            </td>
                            <td>
                              <span className="conn-actions">
                                {c.can.test && c.source.health !== "not_configured" && (
                                  <button type="button" className="save-run-btn" onClick={() => handleTest(c)} disabled={!!working}>
                                    Test
                                  </button>
                                )}
                                {c.can.sync && (
                                  <button type="button" className="save-run-btn" onClick={() => handleSync(c)} disabled={!!working}>
                                    Sync now
                                  </button>
                                )}
                                {c.can.connect && !formOpen && (
                                  <button
                                    type="button"
                                    className={c.source.health === "not_configured" ? "btn-primary conn-btn" : "save-run-btn"}
                                    onClick={() => openForm(c)}
                                    disabled={!!working}
                                  >
                                    {c.source.health === "not_configured" ? "Connect" : "Replace key"}
                                  </button>
                                )}
                                {c.can.disconnect && (
                                  <button type="button" className="hub-link hub-link--muted" onClick={() => handleDisconnect(c)} disabled={!!working}>
                                    Disconnect
                                  </button>
                                )}
                                {!c.can.test && !c.can.connect && <span className="ing-note">Bundled, nothing to manage</span>}
                              </span>
                            </td>
                          </tr>

                          {formOpen && (
                            <tr className="conn-form-row">
                              <td colSpan={5}>
                                <div className="conn-form">
                                  <h3 className="ing-panel-title">Connect {c.source.name}</h3>
                                  <label className="ing-label" htmlFor={keyId}>
                                    API key
                                  </label>
                                  <div className="conn-key-row">
                                    <input
                                      id={keyId}
                                      className="conn-input"
                                      type={showKey ? "text" : "password"}
                                      value={apiKey}
                                      onChange={(e) => {
                                        setApiKey(e.target.value);
                                        setKeyTest(null);
                                      }}
                                      autoComplete="off"
                                      spellCheck={false}
                                    />
                                    <button type="button" className="save-run-btn" onClick={() => setShowKey((v) => !v)}>
                                      {showKey ? "Hide" : "Show"}
                                    </button>
                                    <button
                                      type="button"
                                      className="save-run-btn"
                                      onClick={() => {
                                        setApiKey(generateDemoKey());
                                        setKeyTest(null);
                                      }}
                                    >
                                      New demo key
                                    </button>
                                  </div>
                                  <p className="ing-note" style={{ margin: "6px 0 0" }}>
                                    A random demo key is filled in for now. Keys starting with <code>demo_</code> are saved
                                    but never sent to {c.source.name}. Paste a real key to replace it.
                                  </p>
                                  {apiKey && !keyValid && (
                                    <p className="hub-inline-error">Use 8–200 letters, numbers, dots, dashes or underscores.</p>
                                  )}

                                  <div className="conn-form-row2">
                                    <label className="ing-label" htmlFor={schedId} style={{ margin: 0 }}>
                                      Sync
                                    </label>
                                    <select
                                      id={schedId}
                                      className="hub-select conn-select"
                                      value={formSchedule}
                                      onChange={(e) => setFormSchedule(e.target.value as Schedule)}
                                    >
                                      {SCHEDULES.map((s) => (
                                        <option key={s.value} value={s.value}>
                                          {s.label}
                                        </option>
                                      ))}
                                    </select>
                                    <button
                                      type="button"
                                      className="save-run-btn"
                                      onClick={() => handleTestKey(c)}
                                      disabled={!keyValid || !!working}
                                    >
                                      {working === "Testing…" ? "Testing…" : "Test connection"}
                                    </button>
                                    {keyTest && (
                                      <>
                                        <TestLine t={keyTest} />
                                        {!keyTest.ok && <span className="ing-note conn-msg">{keyTest.message}</span>}
                                      </>
                                    )}
                                  </div>

                                  <div className="ing-actions">
                                    <button
                                      type="button"
                                      className="btn-primary"
                                      onClick={() => handleConnect(c)}
                                      disabled={!keyValid || !!working}
                                    >
                                      {working === "Connecting…" ? "Connecting…" : "Save and connect"}
                                    </button>
                                    <button type="button" className="btn-secondary" onClick={() => setFormFor(null)} disabled={!!working}>
                                      Cancel
                                    </button>
                                    {requests.length > 0 && (
                                      <span className="ing-note">
                                        Connecting resolves {requests.length} access request{requests.length === 1 ? "" : "s"}.
                                      </span>
                                    )}
                                  </div>
                                </div>
                              </td>
                            </tr>
                          )}
                        </Fragment>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </section>

          {/* ------------------------------- add a source ------------------------------ */}
          <section className="ing-panel" aria-label="Add a source">
            <div className="ing-panel-head">
              <div>
                <h2 className="ing-panel-title">Add a source</h2>
                <p className="ing-panel-sub">
                  These connectors aren't built yet. Request the ones you need so they can be prioritised.
                </p>
              </div>
            </div>
            {loading ? (
              <TableSkeleton columns={3} rows={2} label="Loading available connectors…" />
            ) : CATALOG_GROUPS.map((g) => {
              const items = catalog.filter((i) => i.group === g.id);
              if (items.length === 0) return null;
              return (
                <div key={g.id} className="conn-cat-group">
                  <h3 className="ing-sub-h">{g.title}</h3>
                  <p className="ing-note" style={{ margin: "0 0 10px" }}>{g.sub}</p>
                  <div className="hub-types">
                    {items.map((item) => (
                      <div key={item.id} className="hub-type conn-cat">
                        <span className="hub-type-top">
                          <span className="hub-type-name">{item.name}</span>
                        </span>
                        <span className="hub-type-hint">{item.description}</span>
                        <span className="hub-feeds">
                          {item.region && <span className="badge info">{item.region}</span>}
                          <span className={`badge ${item.access === "Public" ? "low" : "no-data"}`}>{item.access}</span>
                          <span className="hub-feed">{item.improves}</span>
                        </span>
                        {item.requested ? (
                          <span className="hub-requested">
                            <AppIcon name="check" /> Requested by {item.requested.by} · {fmtDate(item.requested.at)}
                          </span>
                        ) : (
                          <button
                            type="button"
                            className="hub-link"
                            onClick={() => handleRequest(item)}
                            disabled={!!busy[`cat:${item.id}`]}
                          >
                            Request this connector
                          </button>
                        )}
                      </div>
                    ))}
                  </div>
                </div>
              );
            })}
          </section>
        </div>
      </div>

      {historyOpen && <HistoryModal onClose={() => setHistoryOpen(false)} />}
    </div>
  );
}