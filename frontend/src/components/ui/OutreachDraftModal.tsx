import { CloseIcon } from "./Icons";
import { buildGmailComposeUrl, buildOutlookComposeUrl } from "../../utils/emailLinks";
import type { OutreachDraft } from "../../types";
import Tooltip from "./Tooltip";
import { useState } from "react";
import { copyText } from "../../utils/clipboard";
import { toast } from "../../utils/toast";

export default function OutreachDraftModal({
  draft,
  onClose,
}: {
  draft: OutreachDraft;
  onClose: () => void;
}) {
  const [copied, setCopied] = useState<"all" | "body" | null>(null);

  async function copy(what: "all" | "body") {
    const text = what === "all" ? `Subject: ${draft.subject}\n\n${draft.body}` : draft.body;
    if (await copyText(text)) {
      setCopied(what);
      setTimeout(() => setCopied((c) => (c === what ? null : c)), 2000);
      toast.success(what === "all" ? "Subject and email copied to clipboard." : "Email text copied to clipboard.");
    } else {
      toast.error("Your browser blocked copying. Select the text and press Ctrl+C (Cmd+C on Mac).");
    }
  }

  return (
    <div className="run-modal-backdrop" onClick={onClose}>
      <div
        className="run-modal"
        style={{ width: "min(720px, 100%)" }}
        onClick={(e) => e.stopPropagation()}
        role="dialog"
        aria-modal="true"
      >
        <div className="run-modal-head run-modal-head--sticky">
          <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
            <h2 style={{ fontSize: 18 }}>Outreach draft (not sent)</h2>
          </div>
          <Tooltip
            as="button"
            type="button"
            className="icon-close-btn"
            onClick={onClose}
            text="Close"
            aria-label="Close"
          >
            <CloseIcon className="btn-icon" />
          </Tooltip>
        </div>

        <div style={{ fontSize: 13 }}>
          <div>
            <strong>To:</strong> {draft.contactEmail}
          </div>
          <div>
            <strong>Subject:</strong> {draft.subject}
          </div>
          <pre
            style={{
              whiteSpace: "pre-wrap",
              marginTop: 6,
              fontFamily: "inherit",
              background: "var(--background)",
              border: "1px solid var(--line)",
              borderRadius: 10,
              padding: "12px 14px",
            }}
          >
            {draft.body}
          </pre>
        </div>

        <div style={{ display: "flex", gap: 8, marginTop: 12, flexWrap: "wrap" }}>
          <button type="button" className="save-run-btn" onClick={() => copy("all")}>
            {copied === "all" ? "Copied ✓" : "Copy subject + email"}
          </button>
          <button type="button" className="save-run-btn" onClick={() => copy("body")}>
            {copied === "body" ? "Copied ✓" : "Copy email only"}
          </button>
          <a
            className="save-run-btn"
            style={{ textDecoration: "none" }}
            href={buildGmailComposeUrl({
              to: draft.contactEmail,
              subject: draft.subject,
              body: draft.body,
            })}
            target="_blank"
            rel="noopener noreferrer"
          >
            Open in Gmail
          </a>
          <a
            className="save-run-btn"
            style={{ textDecoration: "none" }}
            href={buildOutlookComposeUrl({
              to: draft.contactEmail,
              subject: draft.subject,
              body: draft.body,
            })}
            target="_blank"
            rel="noopener noreferrer"
          >
            Open in Outlook
          </a>
        </div>
      </div>
    </div>
  );
}
