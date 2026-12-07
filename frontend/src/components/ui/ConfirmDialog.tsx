import { useId, useRef, type KeyboardEvent, type ReactNode } from "react";

import Modal from "./Modal";

import "../../styles/confirm-dialog.css";

export interface ConfirmDialogProps {
  title: string;
  /** Plain-text explanation under the title. `children` is used when richer content is needed. */
  message?: ReactNode;
  children?: ReactNode;
  confirmLabel?: string;
  cancelLabel?: string;
  /** Red confirm button for actions that delete or discard work. */
  destructive?: boolean;
  busy?: boolean;
  onConfirm: () => void;
  onCancel: () => void;
}

/**
 * Accessible confirm dialog (UI-040), built on the shared Modal so it gets the
 * modalBackdropIn / modalIn animations, the modal stack (Escape only closes the
 * top-most layer), the Tab focus trap, scroll lock and focus return.
 *
 * Keyboard: Enter confirms, Escape cancels, Tab / Shift+Tab stay inside.
 * Focus starts on the dialog itself (not a button), so Enter confirms straight
 * away; Tab moves to Cancel, then to the confirm button. Enter on a focused
 * button activates that button, so Enter on Cancel cancels.
 */
export default function ConfirmDialog({
  title,
  message,
  children,
  confirmLabel = "Confirm",
  cancelLabel = "Cancel",
  destructive = false,
  busy = false,
  onConfirm,
  onCancel,
}: ConfirmDialogProps) {
  const titleId = useId();
  const bodyId = useId();
  const contentRef = useRef<HTMLDivElement>(null);
  const cancelRef = useRef<HTMLButtonElement>(null);
  const confirmRef = useRef<HTMLButtonElement>(null);
  const body = message ?? children;

  function onKeyDown(e: KeyboardEvent<HTMLDivElement>) {
    const onWrapper = e.target === contentRef.current;

    if (e.key === "Enter") {
      // A focused button handles Enter itself (Cancel cancels, Confirm confirms).
      if (e.repeat || e.nativeEvent.isComposing || (e.target as HTMLElement).tagName === "BUTTON") return;
      e.preventDefault();
      if (!busy) onConfirm();
      return;
    }

    // The wrapper is not in the Tab order, so step into the buttons explicitly
    // instead of letting Shift+Tab escape to the page behind.
    if (e.key === "Tab" && onWrapper) {
      e.preventDefault();
      const last = confirmRef.current && !confirmRef.current.disabled ? confirmRef.current : cancelRef.current;
      (e.shiftKey ? last : cancelRef.current)?.focus();
    }
  }

  return (
    <Modal
      onClose={onCancel}
      labelledBy={titleId}
      describedBy={body ? bodyId : undefined}
      className="confirm-dialog"
      role="alertdialog"
      initialFocusRef={contentRef}
    >
      <div ref={contentRef} className="confirm-dialog-content" tabIndex={-1} onKeyDown={onKeyDown}>
        <h2 id={titleId} className="confirm-dialog-title">
          {title}
        </h2>
        {body && (
          <div id={bodyId} className="confirm-dialog-body">
            {body}
          </div>
        )}
        <div className="confirm-dialog-actions">
          <button ref={cancelRef} type="button" className="btn-secondary" onClick={onCancel}>
            {cancelLabel}
          </button>
          <button
            ref={confirmRef}
            type="button"
            className={destructive ? "btn-primary confirm-dialog-danger" : "btn-primary"}
            onClick={onConfirm}
            disabled={busy}
          >
            {confirmLabel}
          </button>
        </div>
        <p className="sr-only">Press Enter to {confirmLabel.toLowerCase()}, or Escape to cancel.</p>
      </div>
    </Modal>
  );
}
