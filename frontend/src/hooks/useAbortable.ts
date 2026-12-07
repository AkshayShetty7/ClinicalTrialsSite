import { useCallback, useEffect, useRef } from "react";

export function isAbortError(err: unknown): boolean {
  return (err as { name?: string } | null)?.name === "AbortError";
}

/**
 * Gives an async UI action a cancellable AbortSignal (UI-035).
 *
 *   const { begin, cancel } = useAbortable();
 *   const signal = begin();            // aborts any previous run
 *   await fetchSomething(args, signal);
 *   ...
 *   catch (e) { if (!isAbortError(e)) setError(...) }   // cancel is not an error
 *
 * Because callers only write results on success, cancelling leaves the
 * previous content untouched. The request is also aborted on unmount.
 */
export function useAbortable() {
  const ref = useRef<AbortController | null>(null);

  const cancel = useCallback(() => {
    ref.current?.abort();
    ref.current = null;
  }, []);

  const begin = useCallback((): AbortSignal => {
    ref.current?.abort();
    const controller = new AbortController();
    ref.current = controller;
    return controller.signal;
  }, []);

  useEffect(() => () => ref.current?.abort(), []);

  return { begin, cancel };
}