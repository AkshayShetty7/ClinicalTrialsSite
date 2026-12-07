import { create } from "zustand";

export type ToastKind = "success" | "error" | "info";

export interface ToastAction {
  label: string;
  onClick: () => void;
}

export interface ToastItem {
  id: number;
  kind: ToastKind;
  message: string;
  action?: ToastAction;
  duration: number | null;
}

const MAX_TOASTS = 3;
const DEFAULT_DURATION = 5000;

interface ToastState {
  toasts: ToastItem[];
  push: (t: Omit<ToastItem, "id">) => number;
  dismiss: (id: number) => void;
}

let nextId = 1;

export const useToastStore = create<ToastState>((set) => ({
  toasts: [],
  push: (t) => {
    const id = nextId++;
    set((s) => {
      const rest = s.toasts.filter(
        (x) => !(x.message === t.message && x.kind === t.kind),
      );
      return { toasts: [...rest, { ...t, id }].slice(-MAX_TOASTS) };
    });
    return id;
  },
  dismiss: (id) =>
    set((s) => ({ toasts: s.toasts.filter((t) => t.id !== id) })),
}));

interface ToastOptions {
  action?: ToastAction;
  /** Override auto-close time in ms; null keeps it open until dismissed. */
  duration?: number | null;
}

function show(
  kind: ToastKind,
  message: string,
  opts: ToastOptions = {},
): number {
  const duration =
    opts.duration !== undefined
      ? opts.duration
      : kind === "error"
        ? null
        : DEFAULT_DURATION;
  return useToastStore
    .getState()
    .push({ kind, message, action: opts.action, duration });
}

export const toast = {
  success: (message: string, opts?: ToastOptions) =>
    show("success", message, opts),
  info: (message: string, opts?: ToastOptions) => show("info", message, opts),
  error: (message: string, opts?: ToastOptions) => show("error", message, opts),
  dismiss: (id: number) => useToastStore.getState().dismiss(id),
};
