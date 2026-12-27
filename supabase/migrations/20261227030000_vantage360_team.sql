-- VANTAGE 360 team accounts, roles, assignments, client profiles,
-- electronic agreement, send log, and row-level isolation.
--
-- Before this migration every authenticated (invited) user could read
-- every school. After it: the owner sees everything; any other member
-- sees only schools assigned to their email; clients never touch
-- tables (portal RPC only). Existing data stays with the owner, and
-- each existing assessment's assessor is auto-assigned to its school,
-- so nobody loses work they already did.
-- Safe to re-run.

create table if not exists vantage360.members (
  id uuid primary key default gen_random_uuid(),
  email text not null unique,
  name text not null,
  role text not null default 'assessor'
    check (role in ('owner','assessor','consultant','assistant','client')),
  status text not null default 'active' check (status in ('active','suspended')),
  created_at timestamptz not null default now()
);
create table if not exists vantage360.assignments (
  id uuid primary key default gen_random_uuid(),
  school_id uuid not null references vantage360.schools(id) on delete cascade,
  assessment_id uuid references vantage360.assessments(id) on delete cascade,
  member_email text not null,
  assignment_role text not null default 'assessor'
    check (assignment_role in ('lead','assessor','consultant','assistant')),
  created_by text,
  created_at timestamptz not null default now(),
  unique (school_id, member_email)
);
create table if not exists vantage360.client_profiles (
  school_id uuid primary key references vantage360.schools(id) on delete cascade,
  school_name text, city text, address text,
  principal_name text, authorized_name text, authorized_title text,
  coordinator_name text, approved_email text, mobile text,
  website text, notes text,
  updated_at timestamptz not null default now()
);
create table if not exists vantage360.agreements (
  id uuid primary key default gen_random_uuid(),
  school_id uuid not null references vantage360.schools(id) on delete cascade,
  number text not null unique,
  status text not null default 'draft'
    check (status in ('draft','sent','accepted')),
  profile jsonb not null default '{}'::jsonb,
  accepted_by text, accepted_title text, accepted_at timestamptz,
  created_at timestamptz not null default now()
);
create table if not exists vantage360.send_log (
  id uuid primary key default gen_random_uuid(),
  school_id uuid references vantage360.schools(id) on delete cascade,
  assessment_id uuid references vantage360.assessments(id) on delete cascade,
  recipient text not null, items text not null,
  sent_by text, confirmed_at timestamptz not null default now()
);
create table if not exists vantage360.performance_reviews (
  id uuid primary key default gen_random_uuid(),
  member_email text not null,
  period text not null,
  score int check (score between 1 and 5),
  comment text, reviewer text,
  created_at timestamptz not null default now()
);

-- Owner seed + keep existing work assigned to whoever did it.
insert into vantage360.members (email, name, role)
values ('m.owainy74@gmail.com', 'محمد العويني', 'owner')
on conflict (email) do update set role = 'owner', status = 'active';
insert into vantage360.assignments (school_id, assessment_id, member_email, assignment_role, created_by)
select a.school_id, a.id, u.email, 'lead', 'migration'
from vantage360.assessments a join auth.users u on u.id = a.assessor
where u.email is not null
on conflict (school_id, member_email) do nothing;

-- Helpers (security definer so policies never recurse into members).
create or replace function vantage360.my_email() returns text
language sql stable security definer set search_path = vantage360, pg_temp
as $$ select lower(coalesce(auth.jwt() ->> 'email', '')) $$;
create or replace function vantage360.is_owner() returns boolean
language sql stable security definer set search_path = vantage360, pg_temp
as $$ select vantage360.my_email() = 'm.owainy74@gmail.com'
  or exists (select 1 from vantage360.members m
    where lower(m.email) = vantage360.my_email()
      and m.role = 'owner' and m.status = 'active') $$;
create or replace function vantage360.is_active_team() returns boolean
language sql stable security definer set search_path = vantage360, pg_temp
as $$ select vantage360.is_owner()
  or exists (select 1 from vantage360.members m
    where lower(m.email) = vantage360.my_email() and m.status = 'active'
      and m.role in ('assessor','consultant','assistant')) $$;
create or replace function vantage360.can_access_school(p_school uuid) returns boolean
language sql stable security definer set search_path = vantage360, pg_temp
as $$ select vantage360.is_owner()
  or (vantage360.is_active_team() and exists (
    select 1 from vantage360.assignments x
    where x.school_id = p_school
      and lower(x.member_email) = vantage360.my_email())) $$;
create or replace function vantage360.can_access_assessment(p_assessment uuid) returns boolean
language sql stable security definer set search_path = vantage360, pg_temp
as $$ select exists (select 1 from vantage360.assessments a
  where a.id = p_assessment and vantage360.can_access_school(a.school_id)) $$;

alter table vantage360.members enable row level security;
alter table vantage360.assignments enable row level security;
alter table vantage360.client_profiles enable row level security;
alter table vantage360.agreements enable row level security;
alter table vantage360.send_log enable row level security;
alter table vantage360.performance_reviews enable row level security;

-- Replace the old "whole team sees everything" policies.
drop policy if exists team_all_schools on vantage360.schools;
drop policy if exists team_all_assessments on vantage360.assessments;
drop policy if exists team_all_entries on vantage360.entries;
drop policy if exists team_all_portal_links on vantage360.portal_links;
drop policy if exists team_read_audit on vantage360.audit_log;
drop policy if exists team_insert_audit on vantage360.audit_log;

drop policy if exists scoped_schools on vantage360.schools;
create policy scoped_schools on vantage360.schools for all to authenticated
  using (vantage360.can_access_school(id))
  with check (vantage360.is_active_team());
drop policy if exists scoped_assessments on vantage360.assessments;
create policy scoped_assessments on vantage360.assessments for all to authenticated
  using (vantage360.can_access_school(school_id))
  with check (vantage360.can_access_school(school_id) or vantage360.is_owner());
drop policy if exists scoped_entries on vantage360.entries;
create policy scoped_entries on vantage360.entries for all to authenticated
  using (vantage360.can_access_assessment(assessment_id))
  with check (vantage360.can_access_assessment(assessment_id));
drop policy if exists scoped_portal_links on vantage360.portal_links;
create policy scoped_portal_links on vantage360.portal_links for all to authenticated
  using (vantage360.can_access_assessment(assessment_id))
  with check (vantage360.can_access_assessment(assessment_id));
drop policy if exists scoped_audit_read on vantage360.audit_log;
create policy scoped_audit_read on vantage360.audit_log for select to authenticated
  using (vantage360.is_owner() or actor = auth.uid());
drop policy if exists scoped_audit_insert on vantage360.audit_log;
create policy scoped_audit_insert on vantage360.audit_log for insert to authenticated
  with check (vantage360.is_active_team());

drop policy if exists members_read on vantage360.members;
create policy members_read on vantage360.members for select to authenticated
  using (vantage360.is_owner() or lower(email) = vantage360.my_email());
drop policy if exists members_write on vantage360.members;
create policy members_write on vantage360.members for all to authenticated
  using (vantage360.is_owner()) with check (vantage360.is_owner());
drop policy if exists assignments_read on vantage360.assignments;
create policy assignments_read on vantage360.assignments for select to authenticated
  using (vantage360.is_owner() or lower(member_email) = vantage360.my_email());
drop policy if exists assignments_write on vantage360.assignments;
create policy assignments_write on vantage360.assignments for all to authenticated
  using (vantage360.is_owner()) with check (vantage360.is_owner());
drop policy if exists profiles_scoped on vantage360.client_profiles;
create policy profiles_scoped on vantage360.client_profiles for all to authenticated
  using (vantage360.can_access_school(school_id))
  with check (vantage360.can_access_school(school_id));
drop policy if exists agreements_scoped on vantage360.agreements;
create policy agreements_scoped on vantage360.agreements for all to authenticated
  using (vantage360.can_access_school(school_id))
  with check (vantage360.can_access_school(school_id));
drop policy if exists sendlog_scoped on vantage360.send_log;
create policy sendlog_scoped on vantage360.send_log for all to authenticated
  using (vantage360.is_owner() or school_id is null
    or vantage360.can_access_school(school_id))
  with check (vantage360.is_active_team());
drop policy if exists reviews_read on vantage360.performance_reviews;
create policy reviews_read on vantage360.performance_reviews for select to authenticated
  using (vantage360.is_owner() or lower(member_email) = vantage360.my_email());
drop policy if exists reviews_write on vantage360.performance_reviews;
create policy reviews_write on vantage360.performance_reviews for all to authenticated
  using (vantage360.is_owner()) with check (vantage360.is_owner());

grant usage on schema vantage360 to authenticated;
grant select, insert, update, delete on vantage360.members,
  vantage360.assignments, vantage360.client_profiles,
  vantage360.agreements, vantage360.send_log,
  vantage360.performance_reviews to authenticated;

-- Portal payload grows: client profile + agreement state for the
-- school's own assessment only, so the authorized person can read
-- and accept the agreement inside the portal.
create or replace function vantage360.portal_get(p_token text)
returns jsonb language sql stable security definer
set search_path = vantage360, pg_temp as $$
  select jsonb_build_object(
    'school', jsonb_build_object(
      'name', s.name, 'city', s.city, 'students', s.students),
    'assessment', jsonb_build_object(
      'id', a.id,
      'date', to_char(a.created_at, 'YYYY-MM-DD'),
      'declaration', case when a.assessor_declaration is null then null
        else jsonb_build_object(
          'confirmed', coalesce((a.assessor_declaration->>'confirmed')::boolean, false),
          'knownRisk', coalesce((a.assessor_declaration->>'knownRisk')::boolean, false))
        end),
    'entries', coalesce((
      select jsonb_object_agg(e.indicator_code, jsonb_build_object(
        'level', e.level, 'evidence', e.evidence,
        'judgment', e.judgment, 'dangerGate', e.danger_gate))
      from vantage360.entries e where e.assessment_id = a.id), '{}'::jsonb),
    'profile', (select to_jsonb(cp) - 'school_id' - 'updated_at'
      from vantage360.client_profiles cp where cp.school_id = s.id),
    'agreement', (select jsonb_build_object(
        'number', ag.number, 'status', ag.status,
        'accepted_by', ag.accepted_by, 'accepted_title', ag.accepted_title,
        'accepted_at', ag.accepted_at)
      from vantage360.agreements ag where ag.school_id = s.id
      order by ag.created_at desc limit 1)
  )
  from vantage360.portal_links pl
  join vantage360.assessments a on a.id = pl.assessment_id
  join vantage360.schools s on s.id = a.school_id
  where p_token is not null and length(p_token) >= 32
    and pl.token_hash = encode(sha256(convert_to(p_token, 'UTF8')), 'hex')
    and pl.revoked_at is null
    and (pl.expires_at is null or pl.expires_at > now())
  limit 1;
$$;
revoke all on function vantage360.portal_get(text) from public;
grant execute on function vantage360.portal_get(text) to anon, authenticated;

-- Electronic acceptance through the school's own portal link only.
-- Documented by name, title, time and link; not a certified digital
-- signature. An accepted agreement cannot be re-accepted or altered.
create or replace function vantage360.agreement_accept(
  p_token text, p_name text, p_title text)
returns jsonb language plpgsql security definer
set search_path = vantage360, pg_temp as $$
declare v_school uuid; v_agreement vantage360.agreements;
begin
  if coalesce(trim(p_name), '') = '' or coalesce(trim(p_title), '') = '' then
    return jsonb_build_object('ok', false, 'error', 'الاسم والمنصب مطلوبان.');
  end if;
  select a.school_id into v_school
  from vantage360.portal_links pl
  join vantage360.assessments a on a.id = pl.assessment_id
  where length(coalesce(p_token, '')) >= 32
    and pl.token_hash = encode(sha256(convert_to(p_token, 'UTF8')), 'hex')
    and pl.revoked_at is null
    and (pl.expires_at is null or pl.expires_at > now())
  limit 1;
  if v_school is null then
    return jsonb_build_object('ok', false, 'error', 'رابط غير صالح.');
  end if;
  select * into v_agreement from vantage360.agreements
  where school_id = v_school order by created_at desc limit 1;
  if v_agreement.id is null then
    return jsonb_build_object('ok', false, 'error', 'لا اتفاقية معدة بعد.');
  end if;
  if v_agreement.status = 'accepted' then
    return jsonb_build_object('ok', true, 'already', true,
      'number', v_agreement.number, 'accepted_at', v_agreement.accepted_at);
  end if;
  update vantage360.agreements
  set status = 'accepted', accepted_by = trim(p_name),
      accepted_title = trim(p_title), accepted_at = now()
  where id = v_agreement.id
  returning * into v_agreement;
  return jsonb_build_object('ok', true, 'number', v_agreement.number,
    'accepted_by', v_agreement.accepted_by,
    'accepted_at', v_agreement.accepted_at);
end $$;
revoke all on function vantage360.agreement_accept(text, text, text) from public;
grant execute on function vantage360.agreement_accept(text, text, text) to anon, authenticated;
grant usage on schema vantage360 to anon;
