import { Fragment, useEffect, useState } from "react";
import {
  deleteCdpReport,
  getCdpReport,
  getCdpReportVersion,
  listCdpReports,
  listCdpReportVersions,
  type CdpReportVersionSummary,
  type SavedCdpReportSummary,
} from "../../services/cdp.service";
import { useWorkflowStore } from "../../store/workflowStore";
import { hasPlanContent, saveCdp } from "../../hooks/useCdpSave";
import type { CdpReportSnapshot } from "../../types/cdp";
import {  CloseIcon, EyeIcon, RefreshIcon } from "../ui/Icons";
import Modal from "../ui/Modal";
import CdpVersionCompare from "./CdpVersionCompare";
import { toast } from "../../utils/toast";
import { useConfirm } from "../../hooks/useConfirm";
import TableSkeleton from "../ui/TableSkeleton";
import BlockSkeleton from "../ui/BlockSkeleton";
import { AppIcon } from "../ui/Icons";

/** 0 = the current working copy (autosaved changes not yet saved as a version). */
const WORKING_COPY = 0;

interface CompareState {
  report: SavedCdpReportSummary;
  left: { title: string; snapshot: CdpReportSnapshot };
  right: { title: string; snapshot: CdpReportSnapshot };
}

function when(iso: string): string {
  return new Date(iso).toLocaleString(undefined, { day: "2-digit", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" });
}

/**
 * Saved Clinical Development Plans (UI-052): drafts and saved plans, each with
 * its version history. Open the latest or any version, restore an old version
 * as the newest, or compare two versions side by side.
 */
export default function SavedCdpReportsModal({ onClose }: { onClose: () => void }) {
  const loadSnapshot = useWorkflowStore((s) => s.loadReportSnapshot);
  const [reports, setReports] = useState<SavedCdpReportSummary[] | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [expanded, setExpanded] = useState<string | null>(null);
  const [versions, setVersions] = useState<Record<string, CdpReportVersionSummary[]>>({});
  const [picked, setPicked] = useState<number[]>([]);
  const [compare, setCompare] = useState<CompareState | null>(null);
  const confirm = useConfirm();

  async function load() {
    setLoading(true);
    setError(null);
    try {
      setReports(await listCdpReports("include"));
    } catch (err) {
      setError((err as Error).message);
      setReports([]);
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    load();
  }, []);

  /** Opening replaces the plan on screen: confirm if it has unsaved work. */
  async function okToReplace(targetId: string): Promise<boolean> {
    const st = useWorkflowStore.getState();
    const unsaved =
      st.saveStatus === "pending" || st.saveStatus === "error" || st.saveStatus === "unavailable" || (hasPlanContent(st) && !st.savedReport);
    if (!unsaved || st.savedReport?.id === targetId) return true;
    return confirm({
      title: "Discard unsaved changes?",
      message: "The plan on screen has changes that aren't saved. Open this plan anyway and lose them?",
      confirmLabel: "Open anyway",
      danger: true,
    });
  }

  const refOf = (r: SavedCdpReportSummary) => ({ id: r.id, label: r.label, version: r.current_version, isDraft: r.is_draft });

  async function openLatest(r: SavedCdpReportSummary) {
    if (!(await okToReplace(r.id))) return;
    setBusyId(r.id);
    setError(null);
    try {
      const full = await getCdpReport(r.id);
      loadSnapshot(full.snapshot, { ref: refOf(full), step: r.is_draft ? full.snapshot.cdpStep ?? "cdp-dashboard" : "cdp-report" });
      onClose();
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusyId(null);
    }
  }

  async function openVersion(r: SavedCdpReportSummary, v: number) {
    if (!(await okToReplace(r.id))) return;
    setBusyId(r.id);
    setError(null);
    try {
      const ver = await getCdpReportVersion(r.id, v);
      loadSnapshot(ver.snapshot, { ref: refOf(r), step: "cdp-report" });
      if (v !== r.current_version) {
        // An older version is now on screen: it isn't the saved latest any more.
        useWorkflowStore.getState().setSaveState({
          saveStatus: "pending",
          saveMessage: `Opened version ${v}. Save to make it the latest version.`,
        });
      }
      onClose();
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusyId(null);
    }
  }

  async function restoreVersion(r: SavedCdpReportSummary, v: number) {
    const restore = await confirm({
      title: `Restore version ${v}?`,
      message: `Version ${v} of "${r.label}" will be saved as version ${r.current_version + 1}. Later versions are kept.`,
      confirmLabel: "Restore",
    });
    if (!restore) return;
    if (!(await okToReplace(r.id))) return;
    setBusyId(r.id);
    setError(null);
    try {
      const ver = await getCdpReportVersion(r.id, v);
      loadSnapshot(ver.snapshot, { ref: refOf(r), step: "cdp-report" });
      await saveCdp({ draft: false, label: r.label, note: `Restored from version ${v}` });
      toast.success(`Version ${v} restored as version ${r.current_version + 1}.`);
      onClose();
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusyId(null);
    }
  }

  async function toggleVersions(r: SavedCdpReportSummary) {
    setPicked([]);
    if (expanded === r.id) {
      setExpanded(null);
      return;
    }
    setExpanded(r.id);
    if (versions[r.id]) return;
    try {
      const list = await listCdpReportVersions(r.id);
      setVersions((m) => ({ ...m, [r.id]: list }));
    } catch (err) {
      setError((err as Error).message);
    }
  }

  async function runCompare(r: SavedCdpReportSummary) {
    if (picked.length !== 2) return;
    const [older, newer] = [...picked].sort((a, b) => (a === WORKING_COPY ? 1 : b === WORKING_COPY ? -1 : a - b));
    setBusyId(r.id);
    setError(null);
    try {
      const fetchSide = async (v: number) =>
        v === WORKING_COPY
          ? { title: "Current working copy", snapshot: (await getCdpReport(r.id)).snapshot }
          : { title: `Version ${v}`, snapshot: (await getCdpReportVersion(r.id, v)).snapshot };
      const [left, right] = await Promise.all([fetchSide(older), fetchSide(newer)]);
      setCompare({ report: r, left, right });
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusyId(null);
    }
  }

  async function remove(r: SavedCdpReportSummary) {
    const ok = await confirm({
      title: `Delete "${r.label}"?`,
      message: "The plan and all its versions are deleted. This can't be undone.",
      confirmLabel: "Delete",
      danger: true,
    });
    if (!ok) return;
    setBusyId(r.id);
    try {
      await deleteCdpReport(r.id);
      setReports((prev) => (prev ?? []).filter((x) => x.id !== r.id));
      toast.success(`Deleted "${r.label}".`);
      const st = useWorkflowStore.getState();
      if (st.savedReport?.id === r.id) st.setSavedReport(null);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusyId(null);
    }
  }

  function togglePick(v: number) {
    setPicked((p) => (p.includes(v) ? p.filter((x) => x !== v) : p.length >= 2 ? [p[1], v] : [...p, v]));
  }

  return (
    <Modal
      onClose={() => (compare ? setCompare(null) : onClose())}
      labelledBy="saved-cdp-title"
      className="run-modal-wide"
    >
      <div className="run-modal-head run-modal-head--sticky">
        <div>
          <h2 id="saved-cdp-title">{compare ? `Compare: ${compare.report.label}` : "Saved CDP Reports"}</h2>
          <p className="muted">
            {compare
              ? `${compare.left.title} → ${compare.right.title}`
              : "Drafts and saved plans, most recently changed first. Open a plan, or use Versions to open, restore or compare earlier versions."}
          </p>
        </div>
        <div className="run-modal-head-actions">
          {compare ? (
            <button type="button" className="save-run-btn" onClick={() => setCompare(null)}>
              ← Back to list
            </button>
          ) : (
            <button type="button" className="icon-close-btn" onClick={load} disabled={loading} aria-label="Refresh">
              <RefreshIcon className="btn-icon" />
            </button>
          )}
          <button type="button" className="icon-close-btn" onClick={onClose} aria-label="Close">
            <CloseIcon className="btn-icon" />
          </button>
        </div>
      </div>

      {error && <p className="error-text" role="alert">{error}</p>}

      {compare ? (
        <CdpVersionCompare left={compare.left} right={compare.right} />
      ) : (
        <>
          {loading && reports === null && <TableSkeleton columns={7} rows={5} label="Loading saved plans…" />}
          {reports && reports.length === 0 && !error && (
            <p className="muted">No saved plans yet. Plans are autosaved as drafts while you work; use Save to keep a named version.</p>
          )}

          {reports && reports.length > 0 && (
            <div className="table-scroll">
              <table className="cdp-table">
                <thead>
                  <tr>
                    <th>Name</th>
                    <th>Indication</th>
                    <th>Phase</th>
                    <th>Countries</th>
                    <th>Enrollment</th>
                    <th>Last changed</th>
                    <th>
                      <span className="sr-only">Actions</span>
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {reports.map((r) => {
                    const open = expanded === r.id;
                    const list = versions[r.id];
                    return (
                      <Fragment key={r.id}>
                        <tr>
                          <td>
                            <strong>{r.label}</strong>{" "}
                            {r.is_draft ? (
                              <span className="badge medium">Draft</span>
                            ) : (
                              <span className="badge info">v{r.current_version}</span>
                            )}
                            {r.review && (
                              <span
                                className={`badge ${r.review.decision === "approved" ? "low" : "medium"} cdp-review-badge`}
                                title={`v${r.current_version}: ${r.review.reviewers.join(", ")}`}
                              >
                                {r.review.decision === "approved" ? <><AppIcon name="check" /> Approved</> : "Changes requested"}
                              </span>
                            )}
                            {r.has_unsaved_changes && <div className="cdp-muted">Autosaved changes since v{r.current_version}</div>}
                            {r.study_name && r.study_name !== r.label && <div className="cdp-muted">{r.study_name}</div>}
                          </td>
                          <td>{r.indication ?? "—"}</td>
                          <td>{r.phase ?? "—"}</td>
                          <td>{r.country_count ?? "—"}</td>
                          <td>{r.enrollment_target?.toLocaleString() ?? "—"}</td>
                          <td>
                            {when(r.updated_at ?? r.created_at)}
                            {r.updated_by && <div className="cdp-muted">by {r.updated_by}</div>}
                          </td>
                          <td style={{ whiteSpace: "nowrap" }}>
                            <button type="button" className="save-run-btn" onClick={() => openLatest(r)} disabled={busyId === r.id}>
                              {busyId === r.id ? <span className="spinner" /> : <EyeIcon className="btn-icon" />} Open
                            </button>{" "}
                            {!r.is_draft && (
                              <button
                                type="button"
                                className="save-run-btn"
                                aria-expanded={open}
                                onClick={() => toggleVersions(r)}
                              >
                                Versions
                              </button>
                            )}{" "}
                            <button
                              type="button"
                              className="cdp-icon-btn"
                              aria-label={`Delete ${r.label}`}
                              onClick={() => remove(r)}
                              disabled={busyId === r.id}
                            >
                              ×
                            </button>
                          </td>
                        </tr>
                        {open && (
                          <tr className="cdp-versions-row">
                            <td colSpan={7}>
                              {!list ? (
                                <BlockSkeleton variant="list" count={3} label="Loading versions…" />
                              ) : (
                                <div className="cdp-versions">
                                  <div className="cdp-versions-head">
                                    <span className="cdp-muted">Tick two versions to compare them.</span>
                                    <button
                                      type="button"
                                      className="btn-primary"
                                      disabled={picked.length !== 2 || busyId === r.id}
                                      onClick={() => runCompare(r)}
                                    >
                                      Compare selected
                                    </button>
                                  </div>
                                  <ul className="cdp-version-list">
                                    {r.has_unsaved_changes && (
                                      <li>
                                        <label>
                                          <input
                                            type="checkbox"
                                            checked={picked.includes(WORKING_COPY)}
                                            onChange={() => togglePick(WORKING_COPY)}
                                          />
                                          <strong>Current working copy</strong>
                                          <span className="cdp-muted">
                                            autosaved {when(r.updated_at)}
                                            {r.updated_by ? ` by ${r.updated_by}` : ""}
                                          </span>
                                        </label>
                                      </li>
                                    )}
                                    {list.map((v) => (
                                      <li key={v.version}>
                                        <label>
                                          <input
                                            type="checkbox"
                                            checked={picked.includes(v.version)}
                                            onChange={() => togglePick(v.version)}
                                          />
                                          <strong>Version {v.version}</strong>
                                          {v.version === r.current_version && <span className="badge low">Latest</span>}
                                          <span className="cdp-muted">
                                            {when(v.created_at)}
                                            {v.created_by ? ` by ${v.created_by}` : ""}
                                          </span>
                                          {v.note && <span className="cdp-version-note">“{v.note}”</span>}
                                        </label>
                                        <span className="cdp-version-actions">
                                          <button type="button" className="hub-link" onClick={() => openVersion(r, v.version)} disabled={busyId === r.id}>
                                            Open
                                          </button>
                                          {v.version !== r.current_version && (
                                            <button
                                              type="button"
                                              className="hub-link"
                                              onClick={() => restoreVersion(r, v.version)}
                                              disabled={busyId === r.id}
                                            >
                                              Restore as latest
                                            </button>
                                          )}
                                        </span>
                                      </li>
                                    ))}
                                  </ul>
                                </div>
                              )}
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
        </>
      )}
    </Modal>
  );
}