import { useId, useState } from "react";
import type { ReportCommentsApi, CommentThread } from "../../hooks/useReportComments";
import type { CdpComment } from "../../services/cdp.service";
import { useConfirm } from "../../hooks/useConfirm";
import CardSkeleton from "../ui/CardSkeleton";
import { AppIcon } from "../ui/Icons";
import ErrorBanner from "../ui/ErrorBanner";

function when(iso: string): string {
  return new Date(iso).toLocaleString(undefined, { day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit" });
}

/** Small text box + Post/Cancel, used for new comments, replies and edits. */
function Composer({
  label,
  initial = "",
  submitLabel,
  onSubmit,
  onCancel,
  autoFocus = false,
}: {
  label: string;
  initial?: string;
  submitLabel: string;
  onSubmit: (text: string) => Promise<boolean>;
  onCancel?: () => void;
  autoFocus?: boolean;
}) {
  const [text, setText] = useState(initial);
  const [busy, setBusy] = useState(false);
  const id = useId();

  async function submit() {
    if (!text.trim() || busy) return;
    setBusy(true);
    const ok = await onSubmit(text.trim());
    setBusy(false);
    if (ok) {
      setText("");
      onCancel?.();
    }
  }

  return (
    <div className="cmt-composer">
      <label htmlFor={id} className="sr-only">
        {label}
      </label>
      <textarea
        id={id}
        className="cdp-edit-area"
        rows={2}
        placeholder={label}
        value={text}
        maxLength={4000}
        autoFocus={autoFocus}
        onChange={(e) => setText(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) void submit();
          if (e.key === "Escape" && onCancel) {
            e.stopPropagation();
            onCancel();
          }
        }}
      />
      <div className="cdp-edit-actions">
        <button type="button" className="btn-primary cdp-edit-save" onClick={submit} disabled={busy || !text.trim()}>
          {busy ? "Posting…" : submitLabel}
        </button>
        {onCancel && (
          <button type="button" className="btn-secondary" onClick={onCancel} disabled={busy}>
            Cancel
          </button>
        )}
      </div>
    </div>
  );
}

function CommentItem({ c, api, isRoot }: { c: CdpComment; api: ReportCommentsApi; isRoot: boolean }) {
  const [editing, setEditing] = useState(false);
  const confirm = useConfirm();
  const mine = c.author === api.me;
  const fromOlder = isRoot && api.version !== null && c.version < api.version;

  if (editing) {
    return (
      <Composer
        label="Edit your comment"
        initial={c.body}
        submitLabel="Save"
        autoFocus
        onSubmit={(t) => api.edit(c.id, t)}
        onCancel={() => setEditing(false)}
      />
    );
  }
  return (
    <div className={`cmt-item${isRoot ? "" : " cmt-item--reply"}`}>
      <div className="cmt-meta">
        <strong>{c.author}</strong>
        <span className="ef-muted">{when(c.created_at)}</span>
        {c.updated_at && <span className="ef-muted">(edited)</span>}
        {fromOlder && <span className="badge info cmt-from">from v{c.version}</span>}
      </div>
      <p className="cmt-body">{c.body}</p>
      {mine && (
        <div className="cmt-own-actions">
          <button type="button" className="hub-link hub-link--muted" onClick={() => setEditing(true)}>
            Edit
          </button>
          <button
            type="button"
            className="hub-link hub-link--muted"
            onClick={async () => {
              const ok = await confirm({
                title: isRoot ? "Delete this comment?" : "Delete this reply?",
                message: isRoot ? "The comment and all its replies are deleted." : "The reply is deleted.",
                confirmLabel: "Delete",
                danger: true,
              });
              if (ok) void api.remove(c.id);
            }}
          >
            Delete
          </button>
        </div>
      )}
    </div>
  );
}

function Thread({ t, api }: { t: CommentThread; api: ReportCommentsApi }) {
  const [replying, setReplying] = useState(false);
  const resolved = !!t.root.resolved_at;
  return (
    <li className={`cmt-thread${resolved ? " cmt-thread--resolved" : ""}`}>
      <CommentItem c={t.root} api={api} isRoot />
      {t.replies.map((r) => (
        <CommentItem key={r.id} c={r} api={api} isRoot={false} />
      ))}
      {resolved && (
        <p className="ef-muted cmt-resolved-note">
          <AppIcon name="check" /> Resolved by {t.root.resolved_by} · {when(t.root.resolved_at!)}
        </p>
      )}
      {replying ? (
        <Composer label="Write a reply" submitLabel="Reply" autoFocus onSubmit={(b) => api.reply(t.root.id, b)} onCancel={() => setReplying(false)} />
      ) : (
        <div className="cmt-thread-actions">
          {!resolved && (
            <button type="button" className="hub-link" onClick={() => setReplying(true)}>
              Reply
            </button>
          )}
          <button type="button" className="hub-link" onClick={() => void api.setResolved(t.root.id, !resolved)}>
            {resolved ? "Reopen" : "Resolve"}
          </button>
        </div>
      )}
    </li>
  );
}

/** Comment threads for one report section, with a box to add a new comment (UI-057). */
export default function CommentThreads({ section, api }: { section: string; api: ReportCommentsApi }) {
  const [showResolved, setShowResolved] = useState(false);
  // UI-037: remember which load error was dismissed, so a new failure shows again.
  const [dismissedError, setDismissedError] = useState<string | null>(null);
  const all = api.threads(section);
  const open = all.filter((t) => !t.root.resolved_at);
  const resolved = all.filter((t) => t.root.resolved_at);
  const shown = showResolved ? [...open, ...resolved] : open;

  return (
    <div className="cmt-panel">
      {api.error && api.error !== dismissedError && (
        <ErrorBanner
          message={api.error}
          onRetry={() => {
            setDismissedError(null);
            api.refresh();
          }}
          onDismiss={() => setDismissedError(api.error)}
        />
      )}
      {api.loading && all.length === 0 && (
        // Two comment-shaped rows: author / date line, then the comment text.
        <CardSkeleton count={2} subtitle={false} lines={2} gridClassName="skeleton-comments" label="Loading comments…" />
      )}
      {!api.loading && !api.error && open.length === 0 && <p className="ef-muted">No open comments on this section.</p>}
      {shown.length > 0 && (
        <ul className="cmt-list">
          {shown.map((t) => (
            <Thread key={t.root.id} t={t} api={api} />
          ))}
        </ul>
      )}
      {resolved.length > 0 && (
        <button type="button" className="hub-link hub-link--muted" onClick={() => setShowResolved((v) => !v)} aria-expanded={showResolved}>
          {showResolved ? "Hide resolved" : `Show resolved (${resolved.length})`}
        </button>
      )}
      <Composer label="Add a comment on this section" submitLabel="Comment" onSubmit={(b) => api.add(section, b)} />
    </div>
  );
}