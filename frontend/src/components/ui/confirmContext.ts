import { createContext, type ReactNode } from "react";

export interface ConfirmOptions {
  title: string;
  message?: ReactNode;
  /** Red confirm button: use for delete / discard / overwrite actions. */
  danger?: boolean;
  confirmLabel?: string;
  cancelLabel?: string;
}

/** Resolves true when the user confirms, false on Cancel / Escape / backdrop click. */
export type ConfirmFn = (options: ConfirmOptions) => Promise<boolean>;

export const ConfirmContext = createContext<ConfirmFn | null>(null);
