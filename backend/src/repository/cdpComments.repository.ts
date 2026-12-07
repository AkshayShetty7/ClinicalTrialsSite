import { requirePool } from "../db.js";

/**
 * Review comments and approvals on saved Clinical Development Plans (UI-057).
 * Same Postgres database as cdp_reports; tables are created on first use.
 *
 *   create table if not exists cdp_report_comments (
 *     id uuid primary key default gen_random_uuid(),
 *     report_id uuid not null references cdp_reports(id) on delete cascade,
 *     version int not null,                 -- plan version the comment was made on
 *     section text not null,                -- report section key, e.g. "countries"
 *     parent_id uuid references cdp_report_comments(id) on delete cascade, -- replies
 *     author text not null,
 *     body text not null,
 *     created_at timestamptz not null default now(),
 *     updated_at timestamptz,
 *     resolved_at timestamptz, resolved_by text
 *   );
 *   create index if not exists cdp_report_comments_report_idx on cdp_report_comments (report_id, version);
 *   -- O-50: thread lookups (replies of a root comment) go through parent_id.
 *   create index if not exists cdp_report_comments_parent_idx on cdp_report_comments (parent_id);
 *   create table if not exists cdp_report_reviews (
 *     id uuid primary key default gen_random_uuid(),
 *     report_id uuid not null references cdp_reports(id) on delete cascade,
 *     version int not null,
 *     reviewer text not null,
 *     decision text not null check (decision in ('approved','changes_requested')),
 *     note text,
 *     created_at timestamptz not null default now(),
 *     unique (report_id, version, reviewer)
 *   );
 */

export const SECTIONS = [
  "summary",
  "evidence",
  "study",
  "objectives",
  "countries",
  "enrollment",
  "milestones",
  "risks",
  "recommendations",
] as const;
export type SectionKey = (typeof SECTIONS)[number];

export interface CdpComment {
  id: string;
  report_id: string;
  version: number;
  section: SectionKey;
  parent_id: string | null;
  author: string;
  body: string;
  created_at: string;
  updated_at: string | null;
  resolved_at: string | null;
  resolved_by: string | null;
}

export type ReviewDecision = "approved" | "changes_requested";

export interface CdpReview {
  version: number;
  reviewer: string;
  decision: ReviewDecision;
  note: string | null;
  created_at: string;
}

const MAX_BODY = 4000;
let ensured: Promise<void> | null = null;

function ensureTables(): Promise<void> {
  const db = requirePool();
  if (!ensured) {
    ensured = (async () => {
      await db.query(
        `create table if not exists cdp_report_comments (
           id uuid primary key default gen_random_uuid(),
           report_id uuid not null references cdp_reports(id) on delete cascade,
           version int not null,
           section text not null,
           parent_id uuid references cdp_report_comments(id) on delete cascade,
           author text not null,
           body text not null,
           created_at timestamptz not null default now(),
           updated_at timestamptz,
           resolved_at timestamptz,
           resolved_by text
         )`,
      );
      await db.query(
        `create index if not exists cdp_report_comments_report_idx on cdp_report_comments (report_id, version)`,
      );
      await db.query(
        `create index if not exists cdp_report_comments_parent_idx on cdp_report_comments (parent_id)`,
      );
      await db.query(
        `create table if not exists cdp_report_reviews (
           id uuid primary key default gen_random_uuid(),
           report_id uuid not null references cdp_reports(id) on delete cascade,
           version int not null,
           reviewer text not null,
           decision text not null check (decision in ('approved','changes_requested')),
           note text,
           created_at timestamptz not null default now(),
           unique (report_id, version, reviewer)
         )`,
      );
    })().catch((err) => {
      ensured = null;
      throw err;
    });
  }
  return ensured;
}

export class CommentError extends Error {
  status: number;
  constructor(message: string, status: number) {
    super(message);
    this.status = status;
  }
}

function cleanBody(body: unknown): string {
  const b = typeof body === "string" ? body.trim() : "";
  if (!b) throw new CommentError("Write a comment first.", 400);
  if (b.length > MAX_BODY) throw new CommentError(`Comments can be up to ${MAX_BODY} characters.`, 400);
  return b;
}

/**
 * Comments that matter for a version: everything made on that version, plus
 * still-open threads from earlier versions (with their replies).
 */
export async function listComments(reportId: string, version: number): Promise<CdpComment[]> {
  await ensureTables();
  const { rows } = await requirePool().query<CdpComment>(
    `with roots as (
       select id from cdp_report_comments
        where report_id = $1 and parent_id is null and version <= $2
          and (version = $2 or resolved_at is null)
     )
     select c.* from cdp_report_comments c
      where c.report_id = $1 and c.version <= $2
        and (c.id in (select id from roots) or c.parent_id in (select id from roots))
      order by c.created_at asc`,
    [reportId, version],
  );
  return rows;
}

export async function addComment(
  reportId: string,
  input: { version?: unknown; section?: unknown; body?: unknown; parentId?: unknown },
  author: string,
): Promise<CdpComment> {
  await ensureTables();
  const db = requirePool();
  const body = cleanBody(input.body);
  const parentId = typeof input.parentId === "string" && input.parentId ? input.parentId : null;

  let version: number;
  let section: string;
  if (parentId) {
    // Replies go in the parent's thread (same section and version).
    const p = await db.query<{ version: number; section: string; parent_id: string | null }>(
      `select version, section, parent_id from cdp_report_comments where id = $1 and report_id = $2`,
      [parentId, reportId],
    );
    if (p.rows.length === 0) throw new CommentError("The comment you're replying to no longer exists.", 404);
    if (p.rows[0].parent_id) throw new CommentError("Reply to the first comment in the thread.", 400);
    version = p.rows[0].version;
    section = p.rows[0].section;
  } else {
    version = Number(input.version);
    section = String(input.section ?? "");
    if (!Number.isInteger(version) || version < 1) throw new CommentError("Save the plan before commenting.", 400);
    if (!(SECTIONS as readonly string[]).includes(section)) throw new CommentError("Unknown report section.", 400);
    const v = await db.query(`select 1 from cdp_report_versions where report_id = $1 and version = $2`, [reportId, version]);
    if (v.rows.length === 0) throw new CommentError(`Version ${version} of this plan doesn't exist.`, 404);
  }

  const { rows } = await db.query<CdpComment>(
    `insert into cdp_report_comments (report_id, version, section, parent_id, author, body)
     values ($1,$2,$3,$4,$5,$6) returning *`,
    [reportId, version, section, parentId, author, body],
  );
  return rows[0];
}

/** Throws unless the comment exists and was written by `user`. Only the author is needed. */
async function ownComment(commentId: string, user: string): Promise<void> {
  const { rows } = await requirePool().query<Pick<CdpComment, "author">>(
    `select author from cdp_report_comments where id = $1`,
    [commentId],
  );
  if (rows.length === 0) throw new CommentError("Comment not found.", 404);
  if (rows[0].author !== user) throw new CommentError("You can only change your own comments.", 403);
}

export async function editComment(commentId: string, body: unknown, user: string): Promise<CdpComment> {
  await ensureTables();
  await ownComment(commentId, user);
  const { rows } = await requirePool().query<CdpComment>(
    `update cdp_report_comments set body = $2, updated_at = now() where id = $1 returning *`,
    [commentId, cleanBody(body)],
  );
  return rows[0];
}

export async function deleteComment(commentId: string, user: string): Promise<void> {
  await ensureTables();
  await ownComment(commentId, user);
  await requirePool().query(`delete from cdp_report_comments where id = $1`, [commentId]);
}

/** Anyone can resolve or reopen a thread (no roles yet). */
export async function setResolved(commentId: string, resolved: boolean, user: string): Promise<CdpComment> {
  await ensureTables();
  const { rows } = await requirePool().query<CdpComment>(
    `update cdp_report_comments
        set resolved_at = case when $2 then now() else null end,
            resolved_by = case when $2 then $3 else null end
      where id = $1 and parent_id is null
      returning *`,
    [commentId, resolved, user],
  );
  if (rows.length === 0) throw new CommentError("Only the first comment of a thread can be resolved.", 404);
  return rows[0];
}

export async function listReviews(reportId: string, version: number): Promise<CdpReview[]> {
  await ensureTables();
  const { rows } = await requirePool().query<CdpReview>(
    `select version, reviewer, decision, note, created_at from cdp_report_reviews
      where report_id = $1 and version = $2 order by created_at desc`,
    [reportId, version],
  );
  return rows;
}

/** One decision per reviewer per version; submitting again replaces it. */
export async function submitReview(
  reportId: string,
  input: { version?: unknown; decision?: unknown; note?: unknown },
  reviewer: string,
): Promise<CdpReview> {
  await ensureTables();
  const version = Number(input.version);
  const decision = input.decision;
  if (!Number.isInteger(version) || version < 1) throw new CommentError("Invalid version.", 400);
  if (decision !== "approved" && decision !== "changes_requested") throw new CommentError("Choose Approve or Request changes.", 400);
  const note = typeof input.note === "string" ? input.note.trim().slice(0, 1000) || null : null;
  if (decision === "changes_requested" && !note) throw new CommentError("Say what needs to change.", 400);
  const db = requirePool();
  const v = await db.query(`select 1 from cdp_report_versions where report_id = $1 and version = $2`, [reportId, version]);
  if (v.rows.length === 0) throw new CommentError(`Version ${version} of this plan doesn't exist.`, 404);
  const { rows } = await db.query<CdpReview>(
    `insert into cdp_report_reviews (report_id, version, reviewer, decision, note)
     values ($1,$2,$3,$4,$5)
     on conflict (report_id, version, reviewer)
       do update set decision = excluded.decision, note = excluded.note, created_at = now()
     returning version, reviewer, decision, note, created_at`,
    [reportId, version, reviewer, decision, note],
  );
  return rows[0];
}

/**
 * Review summary of each plan's latest version, for the Saved CDP Reports
 * list: "changes_requested" wins over "approved".
 */
export async function reviewSummaries(reportIds: string[]): Promise<Record<string, { decision: ReviewDecision; reviewers: string[] }>> {
  if (reportIds.length === 0) return {};
  await ensureTables();
  const { rows } = await requirePool().query<{ report_id: string; decision: ReviewDecision; reviewer: string }>(
    `select rv.report_id, rv.decision, rv.reviewer
       from cdp_report_reviews rv
       join cdp_reports r on r.id = rv.report_id and rv.version = r.current_version
      where rv.report_id = any($1::uuid[])`,
    [reportIds],
  );
  const out: Record<string, { decision: ReviewDecision; reviewers: string[] }> = {};
  for (const r of rows) {
    const cur = out[r.report_id];
    if (!cur) out[r.report_id] = { decision: r.decision, reviewers: [r.reviewer] };
    else {
      if (r.decision === "changes_requested") cur.decision = "changes_requested";
      cur.reviewers.push(r.reviewer);
    }
  }
  return out;
}
