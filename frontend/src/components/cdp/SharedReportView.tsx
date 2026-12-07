import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import "../../styles/cdp-ui.css";
import "../../styles/cdp.css";
import TopBar from "../layout/TopBar";
import HistoryModal from "../runs/HistoryModal";
import {
  getCdpReport,
  getCdpReportVersion,
  listCdpReviews,
  submitCdpReview,
  type CdpReview,
  type ReviewDecision,
  type SavedCdpReportSummary,
} from "../../services/cdp.service";
import type { CdpReportSnapshot } from "../../types/cdp";
import { reportFromSnapshot } from "../../utils/cdpReportFromSnapshot";
import { buildCdpPlanReportHtml } from "../../utils/cdpExports";
import { useReportComments } from "../../hooks/useReportComments";
import { buildShareLink, setPendingShare, type ShareTarget } from "../../utils/shareLink";
import { copyText } from "../../utils/clipboard";
import { toast } from "../../utils/toast";
import CommentThreads from "./CommentThreads";
import { REPORT_SECTIONS } from "./reportSections";
import { AppIcon } from "../ui/Icons";
import BlockSkeleton from "../ui/BlockSkeleton";
import TableSkeleton from "../ui/TableSkeleton";
import ErrorBanner from "../ui/ErrorBanner";

function when(iso: string): string {
  return new Date(iso).toLocaleString(undefined, { day: "2-digit", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" });
}

/** Approve / Request changes for one version, plus everyone's decisions. */
function ReviewBox({ target }: { target: ShareTarget }) {
  const [reviews, setReviews] = useState<CdpReview[] | null>(null);
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [noteError, setNoteError] = useState<string | null>(null);

  const load = useCallback(() => {
    listCdpReviews(target.reportId, target.version)
      .then(setReviews)
      .catch(() => setReviews([]));
  }, [target.reportId, target.version]);
  useEffect(load, [load]);

  async function submit(decision: ReviewDecision) {
    if (decision === "changes_requested" && !note.trim()) {
      setNoteError("Say what needs to change.");
      return;
    }
    setBusy(true);
    try {
      await submitCdpReview(target.reportId, { version: target.version, decision, note: note.trim() || undefined });
      toast.success(decision === "approved" ? `You approved version ${target.version}.` : "Change request sent.");
      setNote("");
      load();
    } catch (err) {
      toast.error((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="share-review" aria-labelledby="share-review-title">
      <h3 id="share-review-title" className="ing-sub-h" style={{ marginTop: 0 }}>
        Review of version {target.version}
      </h3>
      {reviews && reviews.length > 0 ? (
        <ul className="share-review-list">
          {reviews.map((r) => (
            <li key={r.reviewer}>
              <span className={`badge ${r.decision === "approved" ? "low" : "medium"}`}>
                {r.decision === "approved" ? "Approved" : "Changes requested"}
              </span>{" "}
              <strong>{r.reviewer}</strong> <span className="ef-muted">· {when(r.created_at)}</span>
              {r.note && <div className="cmt-body">{r.note}</div>}
            </li>
          ))}
        </ul>
      ) : (
        <p className="ef-muted">No review decisions yet.</p>
      )}
      <label className="cdp-kpi-label" htmlFor="share-review-note">
        Your note (required when requesting changes)
      </label>
      <textarea
        id="share-review-note"
        className="cdp-edit-area"
        rows={2}
        value={note}
        maxLength={1000}
        onChange={(e) => {
          setNote(e.target.value);
          if (noteError) setNoteError(null);
        }}
      />
      {noteError && <p className="hub-inline-error" role="alert">{noteError}</p>}
      <div className="cdp-edit-actions">
        <button type="button" className="btn-primary cdp-edit-save" onClick={() => submit("approved")} disabled={busy}>
          <AppIcon name="check" /> Approve
        </button>
        <button type="button" className="btn-secondary" onClick={() => submit("changes_requested")} disabled={busy}>
          Request changes
        </button>
      </div>
    </section>
  );
}

/**
 * Read-only view of a shared plan version (UI-057): the report as exported,
 * review decisions and section comments. Opened from a share link.
 */
export default function SharedReportView({
  target: initialTarget,
  onClose,
  onOpenInEditor,
  onGoToLanding,
}: {
  target: ShareTarget;
  onClose: () => void;
  /** Loads this version into the CDP workspace. */
  onOpenInEditor: (snapshot: CdpReportSnapshot, meta: SavedCdpReportSummary, version: number) => void;
  onGoToLanding: () => void;
}) {
  const [target, setTarget] = useState(initialTarget);
  const [snapshot, setSnapshot] = useState<CdpReportSnapshot | null>(null);
  const [meta, setMeta] = useState<SavedCdpReportSummary | null>(null);
  const [error, setError] = useState<string | null>(null);
  // UI-037: the banner can be dismissed; "Try again" re-runs the load below.
  const [errorDismissed, setErrorDismissed] = useState(false);
  const [reloadKey, setReloadKey] = useState(0);
  const [section, setSection] = useState<string>("summary");
  const [historyOpen, setHistoryOpen] = useState(false);
  const frameRef = useRef<HTMLIFrameElement>(null);
  const comments = useReportComments(target.reportId, target.version);

  useEffect(() => {
    let cancelled = false;
    setError(null);
    setErrorDismissed(false);
    setSnapshot(null);
    Promise.all([getCdpReportVersion(target.reportId, target.version), getCdpReport(target.reportId)])
      .then(([ver, report]) => {
        if (cancelled) return;
        setSnapshot(ver.snapshot);
        const { snapshot: _s, ...rest } = report;
        void _s;
        setMeta(rest);
      })
      .catch((err) => !cancelled && setError((err as Error).message));
    return () => {
      cancelled = true;
    };
  }, [target, reloadKey]);

  const retryLoad = () => setReloadKey((k) => k + 1);

  const html = useMemo(() => (snapshot ? buildCdpPlanReportHtml(reportFromSnapshot(snapshot)) : ""), [snapshot]);

  function fitFrame() {
    const doc = frameRef.current?.contentDocument;
    if (doc && frameRef.current) frameRef.current.style.height = `${doc.documentElement.scrollHeight + 16}px`;
  }

  async function copyLink() {
    const ok = await copyText(buildShareLink(target.reportId, target.version));
    if (ok) toast.success("Link copied. Anyone signed in to the app can open it.");
    else toast.error("Couldn't copy the link.");
  }

  const newer = meta && meta.current_version > target.version ? meta.current_version : null;

  return (
    <div className="app-shell">
      <TopBar onOpenHistory={() => setHistoryOpen(true)} onEditParameters={() => {}} showEditParameters={false} onGoToLanding={onGoToLanding} />
      <div className="ing-page">
        <div className="ing-inner">
          <header className="ing-head">
            <div>
              <p className="ing-eyebrow">Shared Clinical Development Plan · read-only</p>
              <h1 className="ing-title">{meta?.label ?? "Shared plan"}</h1>
              <p className="ing-subtitle">
                Version {target.version}
                {meta?.indication ? ` · ${meta.indication}` : ""}
                {meta?.phase ? ` · ${meta.phase}` : ""}
                {meta?.updated_by ? ` · last saved by ${meta.updated_by}` : ""}
              </p>
            </div>
            <div className="ing-head-actions">
              <button type="button" className="save-run-btn" onClick={copyLink}>
                <AppIcon name="link" /> Copy link
              </button>
              <button type="button" className="btn-secondary" onClick={onClose}>
                Close
              </button>
              <button
                type="button"
                className="btn-primary"
                disabled={!snapshot || !meta}
                onClick={() => snapshot && meta && onOpenInEditor(snapshot, meta, target.version)}
              >
                Open in editor
              </button>
            </div>
          </header>

          {error && !errorDismissed && (
            <ErrorBanner
              message={error}
              onRetry={retryLoad}
              onDismiss={() => setErrorDismissed(true)}
            />
          )}
          {newer && (
            <div className="shell-notice" role="status" style={{ margin: 0 }}>
              <p className="notice-text">
                A newer version (v{newer}) of this plan exists.{" "}
                <button
                  type="button"
                  className="hub-link"
                  onClick={() => {
                    const t = { reportId: target.reportId, version: newer };
                    setPendingShare(t);
                    setTarget(t);
                  }}
                >
                  View version {newer}
                </button>
              </p>
            </div>
          )}

          <div className="share-cols">
            <section className="ing-panel share-report" aria-label="Report">
              {!snapshot && !error && (
                // Report-shaped: title, KPI row, then section headings with paragraphs and a table.
                <div className="skeleton-document" role="status" aria-busy="true" aria-label="Loading the report…">
                  <BlockSkeleton variant="text" heading lines={1} />
                  <BlockSkeleton variant="kpis" count={6} />
                  <BlockSkeleton variant="text" heading lines={5} />
                  <BlockSkeleton variant="text" heading lines={3} />
                  <TableSkeleton columns={5} rows={4} decorative />
                  <BlockSkeleton variant="text" heading lines={4} />
                </div>
              )}
              {/* After the error is dismissed there is nothing to show, so offer a way forward instead of a blank panel. */}
              {!snapshot && error && errorDismissed && (
                <p className="predict-placeholder">
                  The report couldn't be loaded.{" "}
                  <button type="button" className="hub-link" onClick={retryLoad}>
                    Try again
                  </button>
                </p>
              )}
              {snapshot && (
                // Sandboxed (no scripts): the report HTML is the same as the PDF export.
                <iframe
                  ref={frameRef}
                  title={`Report: ${meta?.label ?? "shared plan"}, version ${target.version}`}
                  className="share-frame"
                  sandbox="allow-same-origin"
                  srcDoc={html}
                  onLoad={fitFrame}
                />
              )}
            </section>

            <aside className="ing-panel share-side" aria-label="Review and comments">
              <ReviewBox target={target} />
              <h3 className="ing-sub-h">Comments</h3>
              <label className="cdp-kpi-label" htmlFor="share-section">
                Section
              </label>
              <select id="share-section" className="weights-preset share-section-select" value={section} onChange={(e) => setSection(e.target.value)}>
                {REPORT_SECTIONS.map((s) => {
                  const c = comments.openCount(s.key);
                  return (
                    <option key={s.key} value={s.key}>
                      {s.n}. {s.title}
                      {c ? ` (${c} open)` : ""}
                    </option>
                  );
                })}
              </select>
              <CommentThreads section={section} api={comments} />
            </aside>
          </div>
        </div>
      </div>
      {historyOpen && <HistoryModal onClose={() => setHistoryOpen(false)} />}
    </div>
  );
}