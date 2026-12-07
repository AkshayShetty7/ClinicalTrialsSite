/**
 * Saving Clinical Development Plans (UI-052).
 *
 * - Autosave: a few seconds after any change, and when the step changes, the
 *   plan is saved to the server as a draft (working copy, no new version).
 * - Save: the user names the plan (and optionally adds a note); each save adds
 *   a new version. "Save as new" creates a separate plan.
 * Saves run one at a time, in order.
 */
import { useEffect } from "react";
import { useWorkflowStore, type WorkflowState } from "../store/workflowStore";
import {
  CdpSaveError,
  createCdpReport,
  updateCdpReport,
  type SavedCdpReportSummary,
} from "../services/cdp.service";
import type { CdpReportSnapshot } from "../types/cdp";

const AUTOSAVE_DELAY_MS = 4000;

/** Plan data that should trigger an autosave when it changes. */
const WATCHED: (keyof WorkflowState)[] = [
  "cdpData",
  "evidenceGapData",
  "countryStrategyData",
  "selectedStrategyCountries",
  "enrollmentInputs",
  "executiveSummary",
  "aiOriginals",
  "milestoneOverrides",
  "sourceDocument",
];

/** Worth saving once there's at least a study name, indication, document or result. */
export function hasPlanContent(s: WorkflowState): boolean {
  const p = s.cdpData.profile;
  return !!(
    p.studyName.trim() ||
    p.indication.trim() ||
    s.sourceDocument?.text.trim() ||
    s.evidenceGapData ||
    s.countryStrategyData
  );
}

let chain: Promise<unknown> = Promise.resolve();

/* ---- O-20: send the protocol text once, then only its hash ---- */

/** Hashes of documents the server is known to have (this browser session). */
const serverDocHashes = new Set<string>();

/** sha256 (hex) of the text, or null where the browser can't hash (non-secure page). */
async function sha256Hex(text: string): Promise<string | null> {
  try {
    const subtle = globalThis.crypto?.subtle;
    if (!subtle) return null;
    const buf = await subtle.digest("SHA-256", new TextEncoder().encode(text));
    return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, "0")).join("");
  } catch {
    return null;
  }
}

/**
 * The snapshot to upload: the document's text is replaced by its hash when
 * the server already has that document. Returns the hash so a successful save
 * can record it.
 */
async function snapshotForUpload(
  snapshot: CdpReportSnapshot,
  forceText: boolean,
): Promise<{ upload: CdpReportSnapshot; hash: string | null }> {
  const doc = snapshot.sourceDocument;
  if (!doc || !doc.text) return { upload: snapshot, hash: null };
  const hash = await sha256Hex(doc.text);
  if (!hash) return { upload: snapshot, hash: null }; // can't hash: send the text as before
  const known = serverDocHashes.has(hash) || doc.docHash === hash;
  if (forceText || !known) return { upload: snapshot, hash };
  const { text: _omit, ...rest } = doc; // eslint-disable-line @typescript-eslint/no-unused-vars
  return {
    upload: { ...snapshot, sourceDocument: { ...rest, text: "", docHash: hash } },
    hash,
  };
}

/** The state a snapshot is built from; same references = nothing changed since. */
const SNAPSHOT_FIELDS: (keyof WorkflowState)[] = [...WATCHED, "generatedAt", "manualFields"];
const snapshotRefs = (s: WorkflowState) => SNAPSHOT_FIELDS.map((k) => s[k]);

export interface SaveOptions {
  /** true = autosave working copy; false = save a new version. */
  draft: boolean;
  label?: string;
  note?: string;
  /** Save as a separate new plan instead of a new version. */
  asNew?: boolean;
}

/** Saves the plan on screen. Queued behind any save already running. */
export function saveCdp(opts: SaveOptions): Promise<SavedCdpReportSummary | null> {
  const run = chain.then(() => doSave(opts));
  chain = run.catch(() => undefined);
  return run;
}

async function doSave(opts: SaveOptions): Promise<SavedCdpReportSummary | null> {
  const st = useWorkflowStore.getState();
  if (opts.draft && (!hasPlanContent(st) || st.saveStatus === "unavailable")) return null;
  const epoch = st.planEpoch;
  const ref = opts.asNew ? null : st.savedReport;
  const snapshot = st.getReportSnapshot();
  const refsAtSave = snapshotRefs(st);
  st.setSaveState({ saveStatus: "saving", saveMessage: null });
  try {
    const send = async (forceText: boolean) => {
      const { upload, hash } = await snapshotForUpload(snapshot, forceText);
      const input = { snapshot: upload, draft: opts.draft, label: opts.label, note: opts.note };
      const res = ref ? await updateCdpReport(ref.id, input) : await createCdpReport(input);
      if (hash) serverDocHashes.add(hash);
      return res;
    };
    let r: SavedCdpReportSummary;
    try {
      r = await send(false);
    } catch (err) {
      // 409: the server doesn't have the document we referred to; send its text once.
      if (err instanceof CdpSaveError && err.status === 409) r = await send(true);
      else throw err;
    }
    const now = useWorkflowStore.getState();
    // A different plan was opened or the plan was reset while saving: don't link it.
    if (now.planEpoch !== epoch) return r;
    now.setSavedReport({ id: r.id, label: r.label, version: r.current_version, isDraft: r.is_draft });
    const refsNow = snapshotRefs(now);
    now.setSaveState({
      // If the user kept typing during the save, there's still something to save.
      // (Compares state references instead of serialising the whole plan, O-20.)
      saveStatus: refsNow.every((v, i) => v === refsAtSave[i]) ? "saved" : "pending",
      lastSavedAt: new Date().toISOString(),
      saveMessage: null,
    });
    return r;
  } catch (err) {
    const status = err instanceof CdpSaveError ? err.status : 0;
    const now = useWorkflowStore.getState();
    if (now.planEpoch === epoch) {
      now.setSaveState({
        saveStatus: status === 503 ? "unavailable" : "error",
        saveMessage: (err as Error).message,
      });
    }
    throw err;
  }
}

/**
 * Autosaves the plan as a draft shortly after changes and on step changes.
 * Mount once in the CDP workspace.
 */
export function useCdpAutosave(): void {
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | null = null;
    const flush = () => {
      if (timer) clearTimeout(timer);
      timer = null;
      void saveCdp({ draft: true }).catch(() => undefined);
    };
    const unsub = useWorkflowStore.subscribe((s, prev) => {
      // Loading or resetting a plan isn't a user change.
      if (s.planEpoch !== prev.planEpoch) {
        if (timer) clearTimeout(timer);
        timer = null;
        return;
      }
      const changed = WATCHED.some((k) => s[k] !== prev[k]);
      if (changed && hasPlanContent(s) && s.saveStatus !== "unavailable") {
        if (s.saveStatus !== "saving" && s.saveStatus !== "pending") s.setSaveState({ saveStatus: "pending" });
        if (timer) clearTimeout(timer);
        timer = setTimeout(flush, AUTOSAVE_DELAY_MS);
      } else if (s.cdpStep !== prev.cdpStep && timer) {
        flush(); // save straight away when moving between steps
      }
    });
    return () => {
      if (timer) clearTimeout(timer);
      unsub();
    };
  }, []);
}
