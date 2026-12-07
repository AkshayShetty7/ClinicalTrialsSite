import { useContext } from "react";

import { ConfirmContext, type ConfirmFn } from "../components/ui/confirmContext";

export type { ConfirmFn, ConfirmOptions } from "../components/ui/confirmContext";

/**
 * Styled, promise-based replacement for the browser's native confirm popup:
 *
 *   const confirm = useConfirm();
 *   if (!(await confirm({ title: "Delete report?", message: "This can't be undone.", danger: true }))) return;
 *
 * Requires <ConfirmProvider> (mounted in main.tsx).
 */
export function useConfirm(): ConfirmFn {
  const confirm = useContext(ConfirmContext);
  if (!confirm) throw new Error("useConfirm must be used inside <ConfirmProvider>.");
  return confirm;
}
