import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";

import ConfirmDialog from "./ConfirmDialog";
import { ConfirmContext, type ConfirmFn, type ConfirmOptions } from "./confirmContext";

interface PendingConfirm {
  id: number;
  options: ConfirmOptions;
  resolve: (ok: boolean) => void;
}

/**
 * Hosts the app-wide confirm dialog behind `useConfirm()` (replaces the
 * browser's native confirm popup). Requests are shown one at a time, in order; any still
 * pending when the provider unmounts resolve to false.
 */
export default function ConfirmProvider({ children }: { children: ReactNode }) {
  const [queue, setQueue] = useState<PendingConfirm[]>([]);
  const queueRef = useRef(queue);
  queueRef.current = queue;
  const nextId = useRef(1);

  const confirm = useCallback<ConfirmFn>(
    (options) =>
      new Promise<boolean>((resolve) => {
        setQueue((q) => [...q, { id: nextId.current++, options, resolve }]);
      }),
    [],
  );

  useEffect(() => () => queueRef.current.forEach((p) => p.resolve(false)), []);

  const current = queue[0];

  function settle(ok: boolean) {
    if (!current) return;
    current.resolve(ok);
    setQueue((q) => q.filter((p) => p.id !== current.id));
  }

  return (
    <ConfirmContext.Provider value={confirm}>
      {children}
      {current && (
        <ConfirmDialog
          key={current.id}
          title={current.options.title}
          message={current.options.message}
          destructive={current.options.danger}
          confirmLabel={current.options.confirmLabel ?? (current.options.danger ? "Delete" : "Confirm")}
          cancelLabel={current.options.cancelLabel}
          onConfirm={() => settle(true)}
          onCancel={() => settle(false)}
        />
      )}
    </ConfirmContext.Provider>
  );
}
