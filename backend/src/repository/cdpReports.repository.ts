import { createHash } from "node:crypto";
import type pg from "pg";
import { requirePool } from "../db.js";

/**
 * Saved Clinical Development Plans: drafts (autosaved working copies) and
 * versioned reports. Uses the same Postgres database (DATABASE_URL) as saved
 * site-selection runs. Tables are created/upgraded on first use, so no manual
 * migration is needed; the equivalent DDL is below for schema.sql.
 *
 *   create table if not exists cdp_reports (
 *     id uuid primary key default gen_random_uuid(),
 *     created_at timestamptz not null default now(),
 *     updated_at timestamptz not null default now(),
 *     label text not null,
 *     study_name text, indication text, phase text,
 *     country_count int, enrollment_target int,
 *     is_draft boolean not null default false,       -- never explicitly saved yet
 *     current_version int not null default 0,        -- latest saved version (0 = none)
 *     has_unsaved_changes boolean not null default false, -- autosaved since last version
 *     created_by text, updated_by text,
 *     snapshot jsonb not null                        -- latest working copy
 *   );
 *   -- O-50: plan lists filter by is_draft and sort by updated_at.
 *   create index if not exists cdp_reports_list_idx on cdp_reports (is_draft, updated_at desc);
 *   create table if not exists cdp_report_versions (
 *     id uuid primary key default gen_random_uuid(),
 *     report_id uuid not null references cdp_reports(id) on delete cascade,
 *     version int not null,
 *     created_at timestamptz not null default now(),
 *     created_by text, note text, label text,
 *     snapshot jsonb not null,
 *     unique (report_id, version)
 *   );
 *   -- O-20: uploaded protocol text, stored once per distinct document.
 *   -- Snapshots keep sourceDocument.docHash instead of the full text.
 *   create table if not exists cdp_documents (
 *     hash text primary key,                         -- sha256 of the text (hex)
 *     text text not null,
 *     created_at timestamptz not null default now()
 *   );
 */

/** Thrown when a save refers to a document (by hash) the server doesn't have. */
export class CdpDocumentMissingError extends Error {
  constructor() {
    super("The plan's source document isn't stored on the server yet. Send its text once.");
    this.name = "CdpDocumentMissingError";
  }
}

type Snapshot = {
  cdpData?: {
    profile?: { studyName?: string; indication?: string; phase?: string };
    enrollment?: { targetEnrollment?: number | "" };
  };
  selectedStrategyCountries?: string[];
  [key: string]: unknown;
};

export interface SaveCdpReportInput {
  label?: string;
  snapshot: Snapshot;
  /** Version note, e.g. "after sponsor review". */
  note?: string;
  /** true = autosave (working copy only, no new version). */
  draft?: boolean;
}

export interface SavedCdpReportSummary {
  id: string;
  created_at: string;
  updated_at: string;
  label: string;
  study_name: string | null;
  indication: string | null;
  phase: string | null;
  country_count: number | null;
  enrollment_target: number | null;
  is_draft: boolean;
  current_version: number;
  has_unsaved_changes: boolean;
  created_by: string | null;
  updated_by: string | null;
}

export interface CdpReportVersionSummary {
  version: number;
  created_at: string;
  created_by: string | null;
  note: string | null;
  label: string | null;
}

const SUMMARY_COLUMNS = `id, created_at, updated_at, label, study_name, indication, phase, country_count,
  enrollment_target, is_draft, current_version, has_unsaved_changes, created_by, updated_by`;

const MAX_SNAPSHOT_BYTES = 1_500_000;
let ensured: Promise<void> | null = null;

function ensureTables(): Promise<void> {
  const db = requirePool();
  if (!ensured) {
    ensured = (async () => {
      await db.query(
        `create table if not exists cdp_reports (
           id uuid primary key default gen_random_uuid(),
           created_at timestamptz not null default now(),
           label text not null,
           study_name text,
           indication text,
           phase text,
           country_count int,
           enrollment_target int,
           snapshot jsonb not null
         )`,
      );
      // Upgrade tables created by earlier versions of the app.
      await db.query(
        `alter table cdp_reports
           add column if not exists updated_at timestamptz not null default now(),
           add column if not exists is_draft boolean not null default false,
           add column if not exists current_version int not null default 0,
           add column if not exists has_unsaved_changes boolean not null default false,
           add column if not exists created_by text,
           add column if not exists updated_by text`,
      );
      // O-50: serves listCdpReports (where [not] is_draft order by updated_at desc limit n).
      // Created after the alter above so is_draft/updated_at exist on upgraded tables.
      await db.query(
        `create index if not exists cdp_reports_list_idx on cdp_reports (is_draft, updated_at desc)`,
      );
      await db.query(
        `create table if not exists cdp_report_versions (
           id uuid primary key default gen_random_uuid(),
           report_id uuid not null references cdp_reports(id) on delete cascade,
           version int not null,
           created_at timestamptz not null default now(),
           created_by text,
           note text,
           label text,
           snapshot jsonb not null,
           unique (report_id, version)
         )`,
      );
      // Reports saved before versioning existed become version 1.
      await db.query(
        `insert into cdp_report_versions (report_id, version, created_at, created_by, note, label, snapshot)
         select r.id, 1, r.created_at, r.created_by, 'Saved before version history', r.label, r.snapshot
           from cdp_reports r
          where not r.is_draft and r.current_version = 0
            and not exists (select 1 from cdp_report_versions v where v.report_id = r.id)`,
      );
      await db.query(`update cdp_reports set current_version = 1 where not is_draft and current_version = 0`);
      await db.query(
        `create table if not exists cdp_documents (
           hash text primary key,
           text text not null,
           created_at timestamptz not null default now()
         )`,
      );
    })().catch((err) => {
      ensured = null;
      throw err;
    });
  }
  return ensured;
}

function validate(input: SaveCdpReportInput): { snap: Snapshot } {
  const snap = input?.snapshot;
  if (!snap || typeof snap !== "object" || !snap.cdpData) {
    throw new Error("There's nothing to save yet. Enter the study details first.");
  }
  return { snap };
}

type SourceDocument = { text?: unknown; docHash?: unknown; [key: string]: unknown };

const sha256 = (text: string) => createHash("sha256").update(text, "utf8").digest("hex");

/**
 * O-20: the protocol text is stored once in cdp_documents; the snapshot keeps
 * only its hash. A save may send the text (new document) or just the hash of a
 * document already stored; an unknown hash raises CdpDocumentMissingError so
 * the client re-sends the text. Returns the JSON to store.
 */
async function storeDocument(c: pg.PoolClient, snap: Snapshot): Promise<string> {
  const doc = snap.sourceDocument as SourceDocument | null | undefined;
  let stored: Snapshot = snap;
  if (doc && typeof doc === "object") {
    const { text, docHash, ...rest } = doc;
    if (typeof text === "string" && text.length > 0) {
      const hash = sha256(text);
      await c.query(
        `insert into cdp_documents (hash, text) values ($1, $2) on conflict (hash) do nothing`,
        [hash, text],
      );
      stored = { ...snap, sourceDocument: { ...rest, docHash: hash } };
    } else if (typeof docHash === "string" && docHash) {
      const { rowCount } = await c.query(`select 1 from cdp_documents where hash = $1`, [docHash]);
      if (!rowCount) throw new CdpDocumentMissingError();
      stored = { ...snap, sourceDocument: { ...rest, docHash } };
    }
  }
  const json = JSON.stringify(stored);
  if (json.length > MAX_SNAPSHOT_BYTES) {
    throw new Error("This plan is too large to save.");
  }
  return json;
}

/** Puts the document text back into a stored snapshot (older snapshots already have it). */
async function withDocumentText<T extends { snapshot: unknown }>(row: T): Promise<T> {
  const snap = row.snapshot as Snapshot | null;
  const doc = snap?.sourceDocument as SourceDocument | null | undefined;
  if (!doc || typeof doc !== "object" || typeof doc.text === "string" || typeof doc.docHash !== "string") {
    return row;
  }
  const { rows } = await requirePool().query<{ text: string }>(
    `select text from cdp_documents where hash = $1`,
    [doc.docHash],
  );
  return {
    ...row,
    snapshot: { ...snap, sourceDocument: { ...doc, text: rows[0]?.text ?? "" } },
  };
}

function meta(snap: Snapshot) {
  const p = snap.cdpData?.profile ?? {};
  const target = Number(snap.cdpData?.enrollment?.targetEnrollment);
  return {
    study: p.studyName || null,
    indication: p.indication || null,
    phase: p.phase || null,
    countries: Array.isArray(snap.selectedStrategyCountries) ? snap.selectedStrategyCountries.length : null,
    target: Number.isFinite(target) && target > 0 ? Math.round(target) : null,
  };
}

function cleanLabel(label: string | undefined, snap: Snapshot, draft: boolean): string {
  const l = (label ?? "").trim().slice(0, 200);
  if (l) return l;
  if (!draft) throw new Error("Enter a name for this report before saving.");
  const m = meta(snap);
  return `Draft · ${m.study || m.indication || "Untitled plan"}`.slice(0, 200);
}

async function inTransaction<T>(fn: (c: pg.PoolClient) => Promise<T>): Promise<T> {
  const client = await requirePool().connect();
  try {
    await client.query("begin");
    const out = await fn(client);
    await client.query("commit");
    return out;
  } catch (err) {
    await client.query("rollback").catch(() => undefined);
    throw err;
  } finally {
    client.release();
  }
}

async function summary(c: pg.PoolClient | pg.Pool, id: string): Promise<SavedCdpReportSummary> {
  const { rows } = await c.query<SavedCdpReportSummary>(`select ${SUMMARY_COLUMNS} from cdp_reports where id = $1`, [id]);
  if (rows.length === 0) throw new Error(`No saved plan with id ${id}.`);
  return rows[0];
}

/** Creates a report. draft=true makes an autosaved draft; otherwise saves version 1. */
export async function createCdpReport(input: SaveCdpReportInput, user: string): Promise<SavedCdpReportSummary> {
  const { snap } = validate(input);
  const draft = input.draft === true;
  const label = cleanLabel(input.label, snap, draft);
  const m = meta(snap);
  await ensureTables();
  return inTransaction(async (c) => {
    const json = await storeDocument(c, snap);
    const { rows } = await c.query<{ id: string }>(
      `insert into cdp_reports (label, study_name, indication, phase, country_count, enrollment_target, snapshot,
                                is_draft, current_version, created_by, updated_by)
       values ($1,$2,$3,$4,$5,$6,$7::jsonb,$8,$9,$10,$10) returning id`,
      [label, m.study, m.indication, m.phase, m.countries, m.target, json, draft, draft ? 0 : 1, user],
    );
    const id = rows[0].id;
    if (!draft) {
      await c.query(
        `insert into cdp_report_versions (report_id, version, created_by, note, label, snapshot)
         values ($1, 1, $2, $3, $4, $5::jsonb)`,
        [id, user, input.note?.trim().slice(0, 500) || null, label, json],
      );
    }
    return summary(c, id);
  });
}

/**
 * Updates a report. draft=true replaces the working copy only (autosave);
 * otherwise a new version is added and becomes current.
 */
export async function updateCdpReport(id: string, input: SaveCdpReportInput, user: string): Promise<SavedCdpReportSummary> {
  const { snap } = validate(input);
  const draft = input.draft === true;
  const m = meta(snap);
  await ensureTables();
  return inTransaction(async (c) => {
    const { rows } = await c.query<{ label: string; is_draft: boolean; current_version: number }>(
      `select label, is_draft, current_version from cdp_reports where id = $1 for update`,
      [id],
    );
    if (rows.length === 0) throw new Error(`No saved plan with id ${id}.`);
    const current = rows[0];
    const json = await storeDocument(c, snap);
    const label = (input.label ?? "").trim().slice(0, 200) || current.label;

    if (draft) {
      await c.query(
        `update cdp_reports
            set snapshot = $2::jsonb, label = $3, study_name = $4, indication = $5, phase = $6,
                country_count = $7, enrollment_target = $8, updated_at = now(), updated_by = $9,
                has_unsaved_changes = not is_draft
          where id = $1`,
        [id, json, label, m.study, m.indication, m.phase, m.countries, m.target, user],
      );
    } else {
      if (!(input.label ?? "").trim() && current.is_draft) throw new Error("Enter a name for this report before saving.");
      const next = current.current_version + 1;
      await c.query(
        `insert into cdp_report_versions (report_id, version, created_by, note, label, snapshot)
         values ($1, $2, $3, $4, $5, $6::jsonb)`,
        [id, next, user, input.note?.trim().slice(0, 500) || null, label, json],
      );
      await c.query(
        `update cdp_reports
            set snapshot = $2::jsonb, label = $3, study_name = $4, indication = $5, phase = $6,
                country_count = $7, enrollment_target = $8, updated_at = now(), updated_by = $9,
                is_draft = false, current_version = $10, has_unsaved_changes = false
          where id = $1`,
        [id, json, label, m.study, m.indication, m.phase, m.countries, m.target, user, next],
      );
    }
    return summary(c, id);
  });
}

/** Lists reports, most recently updated first. Drafts are included only when asked. */
export async function listCdpReports(opts: { limit?: number; drafts?: "exclude" | "include" | "only" } = {}): Promise<SavedCdpReportSummary[]> {
  const limit = Math.max(1, Math.min(200, opts.limit ?? 50));
  const where = opts.drafts === "only" ? "where is_draft" : opts.drafts === "include" ? "" : "where not is_draft";
  await ensureTables();
  const { rows } = await requirePool().query<SavedCdpReportSummary>(
    `select ${SUMMARY_COLUMNS} from cdp_reports ${where} order by updated_at desc limit $1`,
    [limit],
  );
  return rows;
}

export async function getCdpReport(id: string): Promise<SavedCdpReportSummary & { snapshot: unknown }> {
  await ensureTables();
  const { rows } = await requirePool().query(`select ${SUMMARY_COLUMNS}, snapshot from cdp_reports where id = $1`, [id]);
  if (rows.length === 0) throw new Error(`No saved plan with id ${id}.`);
  return withDocumentText(rows[0]);
}

export async function listCdpReportVersions(id: string): Promise<CdpReportVersionSummary[]> {
  await ensureTables();
  const { rows } = await requirePool().query<CdpReportVersionSummary>(
    `select version, created_at, created_by, note, label from cdp_report_versions
      where report_id = $1 order by version desc`,
    [id],
  );
  return rows;
}

export async function getCdpReportVersion(id: string, version: number): Promise<CdpReportVersionSummary & { snapshot: unknown }> {
  await ensureTables();
  const { rows } = await requirePool().query(
    `select version, created_at, created_by, note, label, snapshot from cdp_report_versions
      where report_id = $1 and version = $2`,
    [id, version],
  );
  if (rows.length === 0) throw new Error(`Version ${version} of this plan was not found.`);
  return withDocumentText(rows[0]);
}

export async function deleteCdpReport(id: string): Promise<void> {
  await ensureTables();
  await requirePool().query(`delete from cdp_reports where id = $1`, [id]);
}