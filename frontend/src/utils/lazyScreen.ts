import { lazy, type ComponentType, type LazyExoticComponent } from "react";

/**
 * Code splitting (O-05): load a screen's code only when it's first shown.
 *
 *   const CdpWorkspace = lazyScreen(() => import("../components/cdp/CdpWorkspace"));
 *   <Suspense fallback={<ScreenLoader />}><CdpWorkspace … /></Suspense>
 *   CdpWorkspace.preload();   // optional: fetch ahead of time
 *
 * A failed download is retried once. If it still fails (network drop, or a
 * new release removed the old file), a ChunkLoadError is thrown; the app's
 * error screen then offers to reload the page.
 */
export type LazyScreen<T extends ComponentType<any>> = LazyExoticComponent<T> & { preload: () => void }; // eslint-disable-line @typescript-eslint/no-explicit-any

export class ChunkLoadError extends Error {
  constructor(cause: unknown) {
    super("This part of the app couldn't be downloaded. Check your connection, then reload the page.");
    this.name = "ChunkLoadError";
    (this as { cause?: unknown }).cause = cause;
  }
}

export function isChunkLoadError(err: unknown): boolean {
  return err instanceof ChunkLoadError || (err as Error)?.name === "ChunkLoadError";
}

const RETRY_DELAY_MS = 1000;

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export function lazyScreen<T extends ComponentType<any>>(factory: () => Promise<{ default: T }>): LazyScreen<T> {
  let pending: Promise<{ default: T }> | null = null;
  const load = () => {
    if (!pending) {
      pending = factory()
        .catch(() => new Promise<{ default: T }>((resolve) => setTimeout(() => resolve(factory()), RETRY_DELAY_MS)))
        .catch((err) => {
          pending = null; // allow a later preload/attempt to try again
          throw new ChunkLoadError(err);
        });
    }
    return pending;
  };
  const Screen = lazy(load) as LazyScreen<T>;
  Screen.preload = () => {
    load().catch(() => undefined);
  };
  return Screen;
}

/** Runs `fn` when the browser is idle (or after a short delay where unsupported). */
export function whenIdle(fn: () => void, timeoutMs = 3000): () => void {
  const w = window as Window & {
    requestIdleCallback?: (cb: () => void, opts?: { timeout: number }) => number;
    cancelIdleCallback?: (id: number) => void;
  };
  if (w.requestIdleCallback) {
    const id = w.requestIdleCallback(fn, { timeout: timeoutMs });
    return () => w.cancelIdleCallback?.(id);
  }
  const t = window.setTimeout(fn, 1500);
  return () => window.clearTimeout(t);
}
