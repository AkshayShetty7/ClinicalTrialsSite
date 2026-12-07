import { useCallback, useRef, useState } from "react";
import DownloadFormatMenu, { type DownloadFormat } from "./DownloadFormatMenu";
import { DownloadIcon } from "./Icons";
import { RESULT_EXPORT_OPTIONS } from "../../utils/exportResults";
import { toast } from "../../utils/toast";

/**
 * "Download" button + PDF/Excel menu for result tables (Ranking, Risk Register).
 * `onExport` builds and downloads the file; success and errors are shown as toasts.
 */
export default function ExportResultsButton({
  onExport,
  disabled = false,
  label = "Download",
}: {
  onExport: (format: DownloadFormat) => void;
  disabled?: boolean;
  label?: string;
}) {
  const btnRef = useRef<HTMLButtonElement>(null);
  const [open, setOpen] = useState(false);
  const close = useCallback(() => setOpen(false), []);

  function handleSelect(format: DownloadFormat) {
    setOpen(false);
    try {
      onExport(format);
      toast.success(
        format === "pdf"
          ? "Report opened. Use Save as PDF in the print dialog."
          : format === "csv"
            ? "CSV file downloaded."
            : "Excel file downloaded.",
      );
    } catch (err) {
      toast.error((err as Error).message || "Export failed. Please try again.", {
        action: { label: "Retry", onClick: () => handleSelect(format) },
      });
    }
  }

  return (
    <span className="export-results">
      <button
        type="button"
        ref={btnRef}
        className="save-run-btn"
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={() => setOpen((v) => !v)}
        disabled={disabled}
        title={disabled ? "Nothing to export" : undefined}
      >
        <DownloadIcon className="btn-icon" />
        {label}
      </button>
      <DownloadFormatMenu
        anchorRef={btnRef}
        open={open}
        onClose={close}
        onSelect={handleSelect}
        options={RESULT_EXPORT_OPTIONS}
        ariaLabel="Choose an export format"
      />
    </span>
  );
}