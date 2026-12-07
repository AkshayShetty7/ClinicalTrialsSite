import { useEffect, useState, type FormEvent } from "react";
import { useWorkflowStore } from "../../store/workflowStore";
import { hasPlanContent, saveCdp } from "../../hooks/useCdpSave";
import { CloseIcon, SaveIcon } from "../ui/Icons";
import { toast } from "../../utils/toast";

function ago(iso: string | null, now: number): string {
  if (!iso) return "";
  const s = Math.max(0, Math.round((now - Date.parse(iso)) / 1000));
  if (s < 10) return "just now";
  if (s < 60) return `${s}s ago`;
  const m = Math.round(s / 60);
  if (m < 60) return `${m} min ago`;
  return new Date(iso).toLocaleTimeString(undefined, { hour: "2-digit", minute: "2-digit" });
}

/** Save status + Save button shown on every CDP step (UI-052). */
export default function CdpSaveControls() {
  const status = useWorkflowStore((s) => s.saveStatus);
  const lastSavedAt = useWorkflowStore((s) => s.lastSavedAt);
  const saveMessage = useWorkflowStore((s) => s.saveMessage);
  const ref = useWorkflowStore((s) => s.savedReport);
  const canSave = useWorkflowStore(hasPlanContent);
  const [open, setOpen] = useState(false);
  const [now, setNow] = useState(() => Date.now());

  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 15_000);
    return () => clearInterval(t);
  }, []);

  const versionTag = ref && !ref.isDraft ? `v${ref.version}` : ref ? "Draft" : null;
  let text: string;
  let tone = "muted";
  switch (status) {
    case "saving":
      text = "Saving…";
      break;
    case "pending":
      text = "Unsaved changes";
      break;
    case "saved":
      text = ref?.isDraft ? `Draft autosaved · ${ago(lastSavedAt, now)}` : `Saved · ${ago(lastSavedAt, now)}`;
      tone = "ok";
      break;
    case "error":
      text = "Couldn't save";
      tone = "bad";
      break;
    case "unavailable":
      text = "Autosave off: saving isn't set up on the server";
      tone = "bad";
      break;
    default:
      text = ref ? "No changes" : "Not saved yet";
  }

  return (
    <div className="cdp-save-controls">
      <span className={`cdp-save-status cdp-save-status--${tone}`} role="status" aria-live="polite" title={saveMessage ?? undefined}>
        {versionTag && <span className="badge info cdp-save-version">{versionTag}</span>}
        {ref && <span className="cdp-save-name" title={ref.label}>{ref.label}</span>}
        <span>{status === "saved" && !lastSavedAt ? (ref?.isDraft ? "Draft" : "Saved") : text}</span>
        {status === "error" && (
          <button type="button" className="hub-link" onClick={() => void saveCdp({ draft: true }).catch(() => undefined)}>
            Retry
          </button>
        )}
      </span>
      <button type="button" className="save-run-btn" onClick={() => setOpen(true)} disabled={!canSave}>
        <SaveIcon className="btn-icon" />
        Save
      </button>
      {open && <CdpSaveDialog onClose={() => setOpen(false)} />}
    </div>
  );
}

/** Name + optional version note. Saving an existing plan adds a new version. */
export function CdpSaveDialog({ onClose }: { onClose: () => void }) {
  const ref = useWorkflowStore((s) => s.savedReport);
  const profile = useWorkflowStore((s) => s.cdpData.profile);
  const existing = !!ref && !ref.isDraft;
  const [label, setLabel] = useState(() =>
    existing ? ref!.label : profile.studyName || (profile.indication ? `${profile.indication} plan` : ""),
  );
  const [note, setNote] = useState("");
  const [asNew, setAsNew] = useState(false);
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState<string | null>(null);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && !saving && onClose();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose, saving]);

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (!label.trim()) {
      setMessage("Enter a name for this plan.");
      return;
    }
    setSaving(true);
    setMessage(null);
    try {
      const r = await saveCdp({ draft: false, label: label.trim(), note: note.trim() || undefined, asNew });
      if (r) {
        toast.success(`Saved "${r.label}" as version ${r.current_version}.`);
        onClose();
      }
    } catch (err) {
      setMessage((err as Error).message);
    } finally {
      setSaving(false);
    }
  }

  const nextVersion = existing && !asNew ? ref!.version + 1 : 1;

  return (
    <div className="run-modal-backdrop" onClick={() => !saving && onClose()}>
      <form
        className="run-modal run-modal-square"
        onClick={(e) => e.stopPropagation()}
        onSubmit={submit}
        role="dialog"
        aria-modal="true"
        aria-labelledby="cdp-save-title"
      >
        <div className="run-modal-head run-modal-head--sticky">
          <div>
            <h2 id="cdp-save-title">{existing && !asNew ? "Save a new version" : "Save this plan"}</h2>
            <p className="muted">
              {existing && !asNew
                ? `This saves version ${nextVersion} of "${ref!.label}". Earlier versions are kept.`
                : "Give it a name so you can find it again. You can reopen it from Saved CDP Reports."}
            </p>
          </div>
          <button type="button" className="icon-close-btn" onClick={onClose} aria-label="Close" disabled={saving}>
            <CloseIcon className="btn-icon" />
          </button>
        </div>

        <label className="field-block">
          <span className="field-label">Name</span>
          <input
            type="text"
            value={label}
            onChange={(e) => setLabel(e.target.value)}
            placeholder="e.g. T2D Phase III plan"
            disabled={saving}
            autoFocus
            maxLength={200}
          />
        </label>
        <label className="field-block">
          <span className="field-label">Version note (optional)</span>
          <input
            type="text"
            value={note}
            onChange={(e) => setNote(e.target.value)}
            placeholder="e.g. After sponsor review"
            disabled={saving}
            maxLength={500}
          />
        </label>
        {existing && (
          <label className="cdp-save-asnew">
            <input type="checkbox" checked={asNew} onChange={(e) => setAsNew(e.target.checked)} disabled={saving} />
            Save as a separate new plan instead
          </label>
        )}

        {message && <p className="save-message" role="alert">{message}</p>}

        <div className="save-modal-actions">
          <button type="button" className="btn-secondary" onClick={onClose} disabled={saving}>
            Cancel
          </button>
          <button type="submit" className="btn-primary" disabled={saving || !label.trim()}>
            {saving ? "Saving…" : existing && !asNew ? `Save version ${nextVersion}` : "Save plan"}
          </button>
        </div>
      </form>
    </div>
  );
}
