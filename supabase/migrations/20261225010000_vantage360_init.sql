-- VANTAGE 360: separate schema, fully apart from EDUVANTAGE tables.
create schema if not exists vantage360;
create table if not exists vantage360.schools (
  id uuid primary key default gen_random_uuid(),
  name text not null, city text, students int,
  created_at timestamptz not null default now()
);
create table if not exists vantage360.assessments (
  id uuid primary key default gen_random_uuid(),
  school_id uuid not null references vantage360.schools(id),
  assessor uuid not null references auth.users(id),
  status text not null default 'draft' check (status in ('draft','in_review','issued')),
  methodology_version text not null default 'v1',
  created_at timestamptz not null default now()
);
create table if not exists vantage360.entries (
  assessment_id uuid not null references vantage360.assessments(id) on delete cascade,
  indicator_code text not null,
  level int check (level between 1 and 6),
  -- Draft entries may be partial; the app blocks final report issue until
  -- every indicator carries evidence and judgment.
  evidence text,
  judgment text,
  danger_gate boolean not null default false,
  primary key (assessment_id, indicator_code)
);
create table if not exists vantage360.audit_log (
  id bigint generated always as identity primary key,
  actor uuid, action text not null, detail text,
  created_at timestamptz not null default now()
);
alter table vantage360.schools enable row level security;
alter table vantage360.assessments enable row level security;
alter table vantage360.entries enable row level security;
alter table vantage360.audit_log enable row level security;
-- Assessor-team only: authenticated users invited by the platform manager.
-- Disable public signup in Supabase Auth settings (server-side) before launch.
-- Also expose the vantage360 schema in Supabase API settings (Exposed schemas)
-- so PostgREST can serve it; RLS above still governs every row.
create policy team_all_schools on vantage360.schools for all to authenticated using (true) with check (true);
create policy team_all_assessments on vantage360.assessments for all to authenticated using (true) with check (true);
create policy team_all_entries on vantage360.entries for all to authenticated using (true) with check (true);
create policy team_read_audit on vantage360.audit_log for select to authenticated using (true);
create policy team_insert_audit on vantage360.audit_log for insert to authenticated with check (true);
