import { useEffect } from "react";
import { usePipelineStore } from "../store/pipelineStore";
import { useWorkflowStore } from "../store/workflowStore";
import { hasPlanContent } from "./useCdpSave";
import type { ConfirmFn } from "./useConfirm";

/** CDP save states that mean the plan on screen isn't on the server yet. */
const CDP_UNSAVED_STATUSES = ["pending", "saving", "error", "unavailable"];

/**
 * True when there is work the user would lose by leaving: an analysis result
 * that hasn't been saved as a run, or a CDP plan that isn't saved yet (UI-012).
 */
export function useHasUnsavedWork(): boolean {
  const pipelineUnsaved = usePipelineStore((s) => s.ranking !== null && !s.runSaved);
  const cdpUnsaved = useWorkflowStore(
    (s) => hasPlanContent(s) && CDP_UNSAVED_STATUSES.includes(s.saveStatus),
  );
  return pipelineUnsaved || cdpUnsaved;
}

/**
 * Asks before an in-app navigation (logo, Home, Sign out). Resolves true to go
 * ahead. Pass the `confirm` from useConfirm().
 */
export async function confirmLeave(hasUnsaved: boolean, confirm: ConfirmFn): Promise<boolean> {
  if (!hasUnsaved) return true;
  return confirm({
    title: "Leave without saving?",
    message: "You have unsaved changes. If you leave now, they will be lost.",
    confirmLabel: "Leave",
    cancelLabel: "Stay",
    danger: true,
  });
}

/** Warns before the tab is closed or the page is reloaded while work is unsaved. */
export function useBeforeUnloadWarning(hasUnsaved: boolean): void {
  useEffect(() => {
    if (!hasUnsaved) return;
    const onBeforeUnload = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      e.returnValue = "";
    };
    window.addEventListener("beforeunload", onBeforeUnload);
    return () => window.removeEventListener("beforeunload", onBeforeUnload);
  }, [hasUnsaved]);
}