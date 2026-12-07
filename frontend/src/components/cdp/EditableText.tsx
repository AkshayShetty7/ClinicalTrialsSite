import { useEffect, useId, useRef, useState, type ElementType } from "react";
import { useWorkflowStore } from "../../store/workflowStore";
import { AppIcon } from "../ui/Icons";
import { useConfirm } from "../../hooks/useConfirm";

/**
 * AI-written text the user can edit (UI-052). Shows the text with an Edit
 * button; edited text is marked "Edited by you" and can be reverted to the
 * original AI text. Edits are stored in the plan, so exports include them.
 */
export default function EditableText({
  editKey,
  value,
  as: Tag = "p",
  className,
  label = "text",
}: {
  /** Edit key (see utils/cdpEdits). */
  editKey: string;
  value: string;
  as?: ElementType;
  className?: string;
  /** What is being edited, for button labels, e.g. "executive summary". */
  label?: string;
}) {
  const edited = useWorkflowStore((s) => editKey in s.aiOriginals);
  const editText = useWorkflowStore((s) => s.editText);
  const revertText = useWorkflowStore((s) => s.revertText);
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(value);
  const [error, setError] = useState<string | null>(null);
  const areaRef = useRef<HTMLTextAreaElement>(null);
  const editBtnRef = useRef<HTMLButtonElement>(null);
  const areaId = useId();
  const confirm = useConfirm();

  useEffect(() => {
    if (editing) {
      const el = areaRef.current;
      el?.focus();
      el?.setSelectionRange(el.value.length, el.value.length);
    }
  }, [editing]);

  function start() {
    setDraft(value);
    setError(null);
    setEditing(true);
  }

  function cancel() {
    setEditing(false);
    setError(null);
    setTimeout(() => editBtnRef.current?.focus(), 0);
  }

  function save() {
    const t = draft.trim();
    if (!t) {
      setError("This can't be empty. Revert to the AI text instead if you want to undo your changes.");
      return;
    }
    editText(editKey, t);
    cancel();
  }

  async function revert() {
    const ok = await confirm({
      title: "Revert to the AI text?",
      message: `This ${label} goes back to the original AI text. Your edits will be lost.`,
      confirmLabel: "Revert",
      danger: true,
    });
    if (ok) revertText(editKey);
  }

  if (editing) {
    return (
      <div className="cdp-edit">
        <label htmlFor={areaId} className="sr-only">
          Edit {label}
        </label>
        <textarea
          id={areaId}
          ref={areaRef}
          className="cdp-edit-area"
          value={draft}
          rows={Math.min(14, Math.max(3, Math.ceil(draft.length / 90)))}
          onChange={(e) => {
            setDraft(e.target.value);
            if (error) setError(null);
          }}
          onKeyDown={(e) => {
            if (e.key === "Escape") {
              e.stopPropagation();
              cancel();
            }
            if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) save();
          }}
        />
        {error && <p className="hub-inline-error" role="alert">{error}</p>}
        <div className="cdp-edit-actions">
          <button type="button" className="btn-primary cdp-edit-save" onClick={save}>
            Save
          </button>
          <button type="button" className="btn-secondary" onClick={cancel}>
            Cancel
          </button>
          <span className="cdp-muted cdp-edit-hint">Ctrl+Enter to save · Esc to cancel</span>
        </div>
      </div>
    );
  }

  return (
    <div className={`cdp-editable${edited ? " cdp-editable--edited" : ""}`}>
      <Tag className={className}>{value}</Tag>
      <div className="cdp-editable-bar">
        {edited && <span className="cdp-edited-tag">Edited by you</span>}
        <button type="button" ref={editBtnRef} className="cdp-link-btn" onClick={start} aria-label={`Edit ${label}`}>
          <AppIcon name="edit" /> Edit
        </button>
        {edited && (
          <button type="button" className="cdp-link-btn" onClick={revert}>
            Revert to AI text
          </button>
        )}
      </div>
    </div>
  );
}

/** True when any edit key matching `match` has been edited (for regenerate warnings). */
export function useHasEdits(match: (key: string) => boolean): boolean {
  return useWorkflowStore((s) => Object.keys(s.aiOriginals).some(match));
}