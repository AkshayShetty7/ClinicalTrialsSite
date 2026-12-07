import { useEffect, useRef, useState } from "react";
import { usePipelineSelect } from "../../hooks/usePipeline";
import { useAuth } from "../../context/AuthContext";
import { useWorkflowStore } from "../../store/workflowStore";
import { clearSessionRestore } from "../../utils/sessionRestore";
import { resetPipelineStore } from "../../store/pipelineStore";
import { confirmLeave, useHasUnsavedWork } from "../../hooks/useUnsavedChanges";
import { useConfirm } from "../../hooks/useConfirm";import DataTransparencyModal from "../ui/DataTransparencyModal";
import { EditIcon } from "../ui/Icons";
import { PRODUCT_NAME } from "../../constants/brand";

export default function TopBar({
  onOpenHistory,
  onEditParameters,
  showEditParameters = true,
  onGoToLanding,
  onOpenDataIngestion,
}: {
  onOpenHistory: () => void;
  onEditParameters: () => void;
  showEditParameters?: boolean;
  onGoToLanding?: () => void;
  /** When provided, adds a "Data Ingestion" item to the user menu. */
  onOpenDataIngestion?: () => void;
}) {
  const {
    savedRuns,
    running,
    nctScope,
  } = usePipelineSelect((s) => ({
    savedRuns: s.savedRuns,
    running: s.running,
    nctScope: s.nctScope,
  }));
  const { user, logout } = useAuth();
  const hasUnsaved = useHasUnsavedWork(); // UI-012
  const confirm = useConfirm();
  const hasSavedRuns = !!savedRuns && savedRuns.length > 0;
  const [menuOpen, setMenuOpen] = useState(false);
  const [dataTransparencyOpen, setDataTransparencyOpen] = useState(false);
  const menuRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!menuOpen) return;
    function handleClickOutside(e: MouseEvent) {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) {
        setMenuOpen(false);
      }
    }
    document.addEventListener("mousedown", handleClickOutside);
    return () => document.removeEventListener("mousedown", handleClickOutside);
  }, [menuOpen]);

  const displayName = user?.name || user?.username || "";
  const initials =
    displayName
      .split(/[\s._-]+/)
      .filter(Boolean)
      .slice(0, 2)
      .map((p) => p.charAt(0).toUpperCase())
      .join("") || "U";

  const brandContent = (
    <>
      <div className="brand-mark" aria-hidden="true">
        <svg viewBox="0 0 24 24" fill="currentColor">
          <path d="M12 2 2 21h20L12 2zm0 5.2 5.8 11.3H9.4L12 7.2z" />
        </svg>
      </div>
      <span className="brand-name">{PRODUCT_NAME}</span>
    </>
  );

  return (
    <>
      <header className="top-bar">
      {onGoToLanding ? (
        <button
          type="button"
          className="top-bar-brand top-bar-brand--link"
          onClick={async () => {
            if (await confirmLeave(hasUnsaved, confirm)) onGoToLanding();
          }}
        >
          {brandContent}
        </button>
      ) : (
        <div className="top-bar-brand">{brandContent}</div>
      )}

      <div className="top-bar-actions">
        {showEditParameters && (
          <button
            type="button"
            className="history-btn edit-parameters-btn"
            onClick={onEditParameters}
            disabled={running || !!nctScope}
          >
            <EditIcon className="btn-icon" />
            Edit Parameters
          </button>
        )}
        <div className="user-menu-wrap" ref={menuRef}>
          <button
            type="button"
            className="user-chip"
            onClick={() => setMenuOpen((o) => !o)}
            aria-haspopup="menu"
            aria-expanded={menuOpen}
            aria-label="User menu"
          >
            <div className="user-avatar">{initials}</div>
            {hasSavedRuns && <span className="icon-btn-dot" />}
          </button>
          {menuOpen && (
            <div className="user-menu-dropdown">
              <button
                type="button"
                className="user-menu-item"
                data-tooltip="Saved runs"
                onClick={() => {
                  setMenuOpen(false);
                  onOpenHistory();
                }}
              >
                History
                {hasSavedRuns && <span className="icon-btn-dot" />}
              </button>
              <button
                type="button"
                className="user-menu-item"
                data-tooltip="What's live vs. synthetic data in this run"
                onClick={() => {
                  setMenuOpen(false);
                  setDataTransparencyOpen(true);
                }}
              >
                Data Transparency
              </button>
              {onOpenDataIngestion && (
                <button
                  type="button"
                  className="user-menu-item"
                  data-tooltip="Data sources and uploads"
                  onClick={() => {
                    setMenuOpen(false);
                    onOpenDataIngestion();
                  }}
                >
                  Data Ingestion
                </button>
              )}
              <button
                type="button"
                className="user-menu-item"
                onClick={async () => {
                  setMenuOpen(false);
                  // Clear persisted plan data so it doesn't carry over to the next sign-in.
                  if (!(await confirmLeave(hasUnsaved, confirm))) return;
                  useWorkflowStore.getState().resetCdp();
                  resetPipelineStore();
                  clearSessionRestore();
                  logout();
                }}
              >
                Sign out
              </button>
            </div>
          )}
        </div>
      </div>
    </header>

      {dataTransparencyOpen && (
        <DataTransparencyModal onClose={() => setDataTransparencyOpen(false)} />
      )}
    </>
  );
}