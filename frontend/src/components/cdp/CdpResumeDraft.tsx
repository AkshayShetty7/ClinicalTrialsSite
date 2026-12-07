import { useEffect, useState } from "react";
import { useWorkflowStore } from "../../store/workflowStore";
import { hasPlanContent } from "../../hooks/useCdpSave";
import { toast } from "../../utils/toast";
import { useConfirm } from "../../hooks/useConfirm";
import { deleteCdpReport, getCdpReport, listCdpReports, type SavedCdpReportSummary } from "../../services/cdp.service";

/**
 * "Resume draft" banner on the CDP start screen (UI-052). Shown only when the
 * screen is empty and the server has an autosaved draft; hidden silently when
 * saving isn't configured.
 */
export default function CdpResumeDraft({ onShowAll }: { onShowAll: () => void }) {
  const empty = useWorkflowStore((s) => !s.savedReport && !hasPlanContent(s));
  const loadSnapshot = useWorkflowStore((s) => s.loadReportSnapshot);
  const [drafts, setDrafts] = useState<SavedCdpReportSummary[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const confirm = useConfirm();

  useEffect(() => {
    if (!empty) return;
    let cancelled = false;
    listCdpReports("only")
      .then((d) => !cancelled && setDrafts(d))
      .catch(() => !cancelled && setDrafts([]));
    return () => {
      cancelled = true;
    };
  }, [empty]);

  if (!empty || drafts.length === 0) return null;
  const latest = drafts[0];
  const name = latest.study_name || latest.indication || latest.label;

  async function resume() {
    setBusy(true);
    setError(null);
    try {
      const r = await getCdpReport(latest.id);
      loadSnapshot(r.snapshot, {
        ref: { id: r.id, label: r.label, version: r.current_version, isDraft: r.is_draft },
        step: r.snapshot.cdpStep ?? "cdp-dashboard",
      });
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  async function discard() {
    const ok = await confirm({
      title: `Discard the draft "${name}"?`,
      message: "The autosaved draft is deleted. This can't be undone.",
      confirmLabel: "Discard",
      danger: true,
    });
    if (!ok) return;
    setBusy(true);
    setError(null);
    try {
      await deleteCdpReport(latest.id);
      setDrafts((d) => d.filter((x) => x.id !== latest.id));
      toast.success("Draft discarded.");
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="cdp-resume" role="region" aria-label="Resume draft">
      <div className="cdp-resume-text">
        <strong>Resume your draft: {name}</strong>
        <span className="cdp-muted">
          {[latest.indication, latest.phase].filter(Boolean).join(" · ")}
          {latest.indication || latest.phase ? " · " : ""}last edited {new Date(latest.updated_at).toLocaleString()}
          {latest.updated_by ? ` by ${latest.updated_by}` : ""}
        </span>
        {drafts.length > 1 && (
          <button type="button" className="hub-link" onClick={onShowAll}>
            {drafts.length - 1} more draft{drafts.length === 2 ? "" : "s"} in Saved CDP Reports
          </button>
        )}
        {error && <span className="error-text">{error}</span>}
      </div>
      <div className="cdp-resume-actions">
        <button type="button" className="btn-primary" onClick={resume} disabled={busy}>
          {busy ? "Opening…" : "Resume draft"}
        </button>
        <button type="button" className="btn-secondary" onClick={discard} disabled={busy}>
          Discard
        </button>
      </div>
    </div>
  );
}
