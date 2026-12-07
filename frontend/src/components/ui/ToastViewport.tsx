import { useCallback } from "react";
import { useToastStore } from "../../utils/toast";
import Toast from "./Toast";

/**
 * Bottom-right toast stack (UI-056). Two live regions so screen readers
 * announce success/info politely and errors straight away.
 */
export default function ToastViewport() {
  const toasts = useToastStore((s) => s.toasts);
  const dismiss = useToastStore((s) => s.dismiss);
  const errors = toasts.filter((t) => t.kind === "error");
  const others = toasts.filter((t) => t.kind !== "error");

  return (
    <div className="app-toast-stack">
      <div role="status" aria-live="polite" aria-relevant="additions" className="app-toast-region">
        {others.map((t) => (
          <ToastSlot key={t.id} id={t.id} dismiss={dismiss} />
        ))}
      </div>
      <div role="alert" aria-live="assertive" aria-relevant="additions" className="app-toast-region">
        {errors.map((t) => (
          <ToastSlot key={t.id} id={t.id} dismiss={dismiss} />
        ))}
      </div>
    </div>
  );
}

function ToastSlot({ id, dismiss }: { id: number; dismiss: (id: number) => void }) {
  const item = useToastStore((s) => s.toasts.find((t) => t.id === id));
  const onDismiss = useCallback(() => dismiss(id), [dismiss, id]);
  return item ? <Toast item={item} onDismiss={onDismiss} /> : null;
}
