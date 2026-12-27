-- VANTAGE 360 client portal links.
-- The assessor generates a long random token per assessment and sends
-- the link to that school only. Only the token's SHA-256 hash is
-- stored, so a database leak does not leak usable links. The public
-- portal reads through portal_get() alone: security definer, returns
-- exactly one assessment for a valid, unrevoked, unexpired token, and
-- null otherwise. Anonymous visitors get no direct table access.
create table if not exists vantage360.portal_links (
  id uuid primary key default gen_random_uuid(),
  assessment_id uuid not null references vantage360.assessments(id) on delete cascade,
  token_hash text not null unique check (token_hash ~ '^[0-9a-f]{64}$'),
  created_by uuid references auth.users(id),
  created_at timestamptz not null default now(),
  revoked_at timestamptz,
  expires_at timestamptz
);
create index if not exists portal_links_assessment_idx
  on vantage360.portal_links (assessment_id) where revoked_at is null;

alter table vantage360.portal_links enable row level security;
-- Assessor team manages links; no policy for anon, so anonymous
-- visitors cannot list, read or guess links through the tables.
drop policy if exists team_all_portal_links on vantage360.portal_links;
create policy team_all_portal_links on vantage360.portal_links
  for all to authenticated using (true) with check (true);
grant usage on schema vantage360 to authenticated;
grant select, insert, update, delete on vantage360.portal_links to authenticated;

create or replace function vantage360.portal_get(p_token text)
returns jsonb
language sql
stable
security definer
set search_path = vantage360, pg_temp
as $$
  select jsonb_build_object(
    'school', jsonb_build_object(
      'name', s.name, 'city', s.city, 'students', s.students),
    'assessment', jsonb_build_object(
      'id', a.id,
      'date', to_char(a.created_at, 'YYYY-MM-DD'),
      -- Only the confirmation flags the client report logic needs;
      -- the assessor's note and identity stay internal.
      'declaration', case when a.assessor_declaration is null then null
        else jsonb_build_object(
          'confirmed', coalesce((a.assessor_declaration->>'confirmed')::boolean, false),
          'knownRisk', coalesce((a.assessor_declaration->>'knownRisk')::boolean, false))
        end),
    'entries', coalesce((
      select jsonb_object_agg(e.indicator_code, jsonb_build_object(
        'level', e.level, 'evidence', e.evidence,
        'judgment', e.judgment, 'dangerGate', e.danger_gate))
      from vantage360.entries e where e.assessment_id = a.id), '{}'::jsonb)
  )
  from vantage360.portal_links pl
  join vantage360.assessments a on a.id = pl.assessment_id
  join vantage360.schools s on s.id = a.school_id
  where p_token is not null
    and length(p_token) >= 32
    and pl.token_hash = encode(sha256(convert_to(p_token, 'UTF8')), 'hex')
    and pl.revoked_at is null
    and (pl.expires_at is null or pl.expires_at > now())
  limit 1;
$$;

revoke all on function vantage360.portal_get(text) from public;
grant execute on function vantage360.portal_get(text) to anon, authenticated;
-- PostgREST also needs schema usage to expose the RPC to anon; table
-- access stays closed because anon holds no table grants or policies.
grant usage on schema vantage360 to anon;
