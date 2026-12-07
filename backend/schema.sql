-- backend/schema.sql
-- Full schema for the site-selection / CDP backend (O-50).
--
-- NOTE: the trial_runs / trial_run_sites / trial_runs_summary definitions were
-- RECONSTRUCTED from the columns read and written in runs.repository.ts, because
-- no schema.sql existed. Column types are inferred. Compare with the live DB
-- (\d trial_runs, \d trial_run_sites, \sv trial_runs_summary) before relying on it.
-- Everything is idempotent (if not exists), so it is safe to re-run.

create extension if not exists pgcrypto;  -- gen_random_uuid() on PG < 13

-- ---------------------------------------------------------------- saved runs
create table if not exists trial_runs (
  id uuid primary key default gen_random_uuid(),
  created_at timestamptz not null default now(),
  label text,
  indication text not null,
  phase text,
  sample_size numeric,
  duration_months numeric,
  budget_tier text,
  region text,
  country text,
  estimated_patients numeric,
  recommended_site_id text,
  recommended_site_name text,
  score numeric,
  confidence text,
  risk_level text,
  high_risk_count int,
  meets_requirements boolean,
  recommendation_text text,
  score_explanation text,
  llm text,
  raw_final jsonb,
  raw_requirements jsonb
);

create table if not exists trial_run_sites (
  id bigint generated always as identity primary key,
  run_id uuid not null references trial_runs(id) on delete cascade,
  rank int,
  site_id text not null,
  site_name text,
  region text,
  score numeric,
  recruitment_score numeric,
  quality_score numeric,
  retention_score numeric,
  diversity_score numeric,
  cost_score numeric,
  confidence text,
  caveats text[] not null default '{}',
  meets_requirements boolean,
  failed_criteria text[] not null default '{}',
  suitability_score numeric,
  risk_level text,
  high_risk_count int
);

-- getRun: where run_id = $1 order by rank
create index if not exists trial_run_sites_run_rank_idx on trial_run_sites (run_id, rank);
-- listRuns: order by created_at desc limit n
create index if not exists trial_runs_created_at_idx on trial_runs (created_at desc);

create or replace view trial_runs_summary as
  select r.id, r.created_at, r.label, r.indication, r.phase, r.region, r.country,
         r.recommended_site_name, r.score, r.confidence, r.risk_level, r.meets_requirements,
         (select count(*) from trial_run_sites s where s.run_id = r.id)::int as ranked_site_count
    from trial_runs r;

-- ------------------------------------------------------------------ CDP plans
create table if not exists cdp_reports (
  id uuid primary key default gen_random_uuid(),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  label text not null,
  study_name text,
  indication text,
  phase text,
  country_count int,
  enrollment_target int,
  is_draft boolean not null default false,
  current_version int not null default 0,
  has_unsaved_changes boolean not null default false,
  created_by text,
  updated_by text,
  snapshot jsonb not null
);
-- listCdpReports: where [not] is_draft order by updated_at desc limit n
create index if not exists cdp_reports_list_idx on cdp_reports (is_draft, updated_at desc);

create table if not exists cdp_report_versions (
  id uuid primary key default gen_random_uuid(),
  report_id uuid not null references cdp_reports(id) on delete cascade,
  version int not null,
  created_at timestamptz not null default now(),
  created_by text,
  note text,
  label text,
  snapshot jsonb not null,
  unique (report_id, version)
);

create table if not exists cdp_documents (
  hash text primary key,
  text text not null,
  created_at timestamptz not null default now()
);

create table if not exists cdp_report_comments (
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
);
create index if not exists cdp_report_comments_report_idx on cdp_report_comments (report_id, version);
-- thread lookups and the on-delete-cascade from parent comments
create index if not exists cdp_report_comments_parent_idx on cdp_report_comments (parent_id);

create table if not exists cdp_report_reviews (
  id uuid primary key default gen_random_uuid(),
  report_id uuid not null references cdp_reports(id) on delete cascade,
  version int not null,
  reviewer text not null,
  decision text not null check (decision in ('approved','changes_requested')),
  note text,
  created_at timestamptz not null default now(),
  unique (report_id, version, reviewer)
);

-- ------------------------------------------------------------- geocode cache
create table if not exists geocode_cache (
  address_key text primary key,
  latitude double precision not null,
  longitude double precision not null,
  source text not null check (source in ('live-google', 'live-nominatim')),
  updated_at timestamptz not null default now()
);

-- Verify (on a table with real volume; tiny tables will still seq-scan):
--   explain select id from cdp_reports where not is_draft order by updated_at desc limit 50;
--   explain select * from cdp_report_comments where parent_id = '<uuid>';
--   explain select rank from trial_run_sites where run_id = '<uuid>' order by rank;