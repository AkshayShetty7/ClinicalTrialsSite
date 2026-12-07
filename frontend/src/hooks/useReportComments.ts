import { useCallback, useEffect, useMemo, useState } from "react";
import {
  addCdpComment,
  deleteCdpComment,
  editCdpComment,
  listCdpComments,
  resolveCdpComment,
  type CdpComment,
} from "../services/cdp.service";
import { loadSession } from "../services/authStorage";
import { toast } from "../utils/toast";

export interface CommentThread {
  root: CdpComment;
  replies: CdpComment[];
}

export interface ReportCommentsApi {
  enabled: boolean;
  version: number | null;
  loading: boolean;
  error: string | null;
  me: string;
  threads: (section: string) => CommentThread[];
  /** Open (unresolved) threads per section. */
  openCount: (section: string) => number;
  add: (section: string, body: string) => Promise<boolean>;
  reply: (rootId: string, body: string) => Promise<boolean>;
  edit: (id: string, body: string) => Promise<boolean>;
  remove: (id: string) => Promise<void>;
  setResolved: (id: string, resolved: boolean) => Promise<void>;
  refresh: () => void;
}

/** Name the backend records as the author (signed session or demo name). */
export function currentUserName(): string {
  const u = loadSession()?.user;
  return u?.name || u?.username || "Unknown user";
}

/**
 * Review comments for one version of a saved plan (UI-057). Disabled (no
 * requests) until the plan has a saved version.
 */
export function useReportComments(reportId: string | null, version: number | null): ReportCommentsApi {
  const enabled = !!reportId && !!version && version > 0;
  const [comments, setComments] = useState<CdpComment[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [tick, setTick] = useState(0);
  const me = currentUserName();

  useEffect(() => {
    if (!enabled) {
      setComments([]);
      return;
    }
    let cancelled = false;
    setLoading(true);
    setError(null);
    listCdpComments(reportId!, version!)
      .then((c) => !cancelled && setComments(c))
      .catch((err) => !cancelled && setError((err as Error).message))
      .finally(() => !cancelled && setLoading(false));
    return () => {
      cancelled = true;
    };
  }, [enabled, reportId, version, tick]);

  const refresh = useCallback(() => setTick((t) => t + 1), []);

  const bySection = useMemo(() => {
    const roots = comments.filter((c) => !c.parent_id);
    const map = new Map<string, CommentThread[]>();
    for (const root of roots) {
      const t = { root, replies: comments.filter((c) => c.parent_id === root.id) };
      map.set(root.section, [...(map.get(root.section) ?? []), t]);
    }
    return map;
  }, [comments]);

  async function guard<T>(fn: () => Promise<T>, fail: string): Promise<T | null> {
    try {
      const out = await fn();
      refresh();
      return out;
    } catch (err) {
      toast.error((err as Error).message || fail);
      return null;
    }
  }

  return {
    enabled,
    version,
    loading,
    error,
    me,
    threads: (section) => bySection.get(section) ?? [],
    openCount: (section) => (bySection.get(section) ?? []).filter((t) => !t.root.resolved_at).length,
    add: async (section, body) =>
      !!(await guard(() => addCdpComment(reportId!, { version: version!, section, body }), "Could not add the comment")),
    reply: async (rootId, body) => !!(await guard(() => addCdpComment(reportId!, { parentId: rootId, body }), "Could not reply")),
    edit: async (id, body) => !!(await guard(() => editCdpComment(id, body), "Could not edit the comment")),
    remove: async (id) => {
      await guard(() => deleteCdpComment(id), "Could not delete the comment");
    },
    setResolved: async (id, resolved) => {
      const r = await guard(() => resolveCdpComment(id, resolved), "Could not update the comment");
      if (r) toast.success(resolved ? "Thread resolved." : "Thread reopened.");
    },
    refresh,
  };
}
