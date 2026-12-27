-- VANTAGE 360: explicit owner-set virtual/demo flag on institutions.
-- خطوات التطبيق لمحمد: افتح مشروع EDUVANTAGE في Supabase ← SQL Editor
-- ← New query ← الصق هذا الملف كاملاً ← Run. آمن عند إعادة تشغيله،
-- ولا يغيّر أي بيانات قائمة؛ المؤسسات الحالية تبقى حقيقية (false)
-- حتى يعلّمها المالك «افتراضي تجريبي» من صفحة المؤسسات في البرنامج.
alter table vantage360.schools
  add column if not exists is_virtual boolean not null default false;

-- Portal payload carries the flag so report/certificate inside the
-- client portal show the virtual/demo label from the flag itself,
-- not from the school name or evidence wording.
create or replace function vantage360.portal_get(p_token text)
returns jsonb language sql stable security definer
set search_path = vantage360, pg_temp as $$
  select jsonb_build_object(
    'school', jsonb_build_object(
      'name', s.name, 'city', s.city, 'students', s.students,
      'is_virtual', s.is_virtual),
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
