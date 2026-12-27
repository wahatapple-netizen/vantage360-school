import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  OWNER_EMAIL, currentMember, isOwner, can, canSeeSchool, visibleData,
  validateMemberInput, memberPerformance, validateClientProfile,
  agreementText, agreementNumber, validateAcceptance, buildClientPackage,
} from '../src/team.js';

const owner = { email: OWNER_EMAIL, name: 'محمد', role: 'owner', status: 'active' };
const assessor = { email: 'a@x.sa', name: 'مقيّم', role: 'assessor', status: 'active' };
const assistant = { email: 's@x.sa', name: 'مساعد', role: 'assistant', status: 'active' };
const suspended = { ...assessor, email: 'z@x.sa', status: 'suspended' };
const schools = [{ id: 's1', name: 'مدرسة أ' }, { id: 's2', name: 'مدرسة ب' }];
const assessments = [
  { id: 'a1', schoolId: 's1', entries: {} },
  { id: 'a2', schoolId: 's2', entries: {} },
];
const assignments = [{ school_id: 's1', member_email: 'a@x.sa', assignment_role: 'lead' }];

test('owner by email before migration; stored role governs after', () => {
  assert.equal(isOwner(currentMember({ email: OWNER_EMAIL }, [])), true);
  assert.equal(currentMember({ email: 'a@x.sa' }, [assessor]).role, 'assessor');
  assert.equal(currentMember({ email: 'a@x.sa' }, [{ ...assessor, role: 'consultant' }]).role, 'consultant');
});

test('role permissions: team/assign/review owner-only, assistant cannot issue', () => {
  assert.equal(can(owner, 'manageTeam'), true);
  assert.equal(can(assessor, 'manageTeam'), false);
  assert.equal(can(assessor, 'assign'), false);
  assert.equal(can(assessor, 'issue'), true);
  assert.equal(can(assistant, 'issue'), false);
  assert.equal(can(assistant, 'sendClient'), true);
  assert.equal(can(suspended, 'view'), false);
  assert.equal(can({ email: 'c@x.sa', role: 'client', status: 'active' }, 'view'), false);
});

test('assignment isolation: unassigned member sees no other client data', () => {
  assert.equal(canSeeSchool(assessor, 's1', assignments, { teamReady: true }), true);
  assert.equal(canSeeSchool(assessor, 's2', assignments, { teamReady: true }), false);
  assert.equal(canSeeSchool(owner, 's2', assignments, { teamReady: true }), true);
  const vis = visibleData(assessor, schools, assessments, assignments, { teamReady: true });
  assert.deepEqual(vis.schools.map((s) => s.id), ['s1']);
  assert.deepEqual(vis.assessments.map((a) => a.id), ['a1']);
  const none = visibleData(assistant, schools, assessments, assignments, { teamReady: true });
  assert.equal(none.schools.length, 0);
  assert.equal(none.assessments.length, 0);
  // Before migration: disclosed legacy behaviour, whole invited team.
  assert.equal(visibleData(assessor, schools, assessments, [], { teamReady: false }).schools.length, 2);
});

test('member input validation', () => {
  assert.deepEqual(validateMemberInput({ name: 'أ', email: 'a@x.sa', role: 'assessor' }), []);
  assert.ok(validateMemberInput({ name: '', email: 'bad', role: 'x' }).length >= 3);
});

test('performance scorecard from real program data, no single rank', () => {
  const rows = [{
    school: schools[0], assessment: assessments[0],
    result: { completeness: 100, evidenceRate: 80 }, state: { key: 'documentation' },
  }];
  const p = memberPerformance(assessor, {
    schools, assessments, assignments, rows,
    followUps: [{ school: schools[0], status: { key: 'due' } }],
    reviews: [{ member_email: 'a@x.sa', period: '2026-Q1', score: 4, comment: 'جيد', created_at: '2026-03-01' }],
    audit: [{ actor: 'a@x.sa' }, { actor: 'other@x.sa' }],
  });
  assert.equal(p.assignedSchools, 1);
  assert.equal(p.completed, 1);
  assert.equal(p.dimensions.length, 4);
  assert.equal(p.dimensions.find((d) => d.key === 'quality').value, 80);
  assert.equal(p.dueFollowUps, 1);
  assert.equal(p.latestReview.score, 4);
  assert.equal(p.activityEvents, 1);
});

const profile = {
  school_id: 's1', school_name: 'مدارس النور', city: 'الرياض',
  principal_name: 'أ', authorized_name: 'ب', authorized_title: 'مالك',
  coordinator_name: 'ج', approved_email: 'info@school.sa', mobile: '0555',
};

test('client profile validation requires authorized person and approved email', () => {
  assert.deepEqual(validateClientProfile(profile), []);
  assert.ok(validateClientProfile({ school_name: 'x' }).length >= 3);
});

test('agreement text: authorization, limits, honest electronic acceptance', () => {
  const ag = agreementText(profile, { date: '2026-12-27' });
  assert.match(ag.number, /^V360-AGR-2026-/);
  assert.equal(ag.number, agreementNumber('s1', '2026-12-27'));
  const all = ag.parties + ag.clauses.map((c) => c.join(' ')).join(' ');
  for (const needle of ['تفوّض المدرسة', 'المقابلات', 'الاستبيانات', 'السرية',
    'ليست شهادة ISO', 'ليست توقيعاً رقمياً معتمداً'])
    assert.ok(all.includes(needle), needle);
  assert.deepEqual(validateAcceptance({ name: 'ب', title: 'مالك', agreed: true }), []);
  assert.ok(validateAcceptance({ name: '', title: '', agreed: false }).length >= 3);
});

test('send package: ready message, no claim of sending', () => {
  const pkg = buildClientPackage({
    school: schools[0], profile, items: ['report', 'portal', 'bogus'],
    portalLink: 'https://x/#portal=abc', result: { overall: 60, band: 'متقن' },
  });
  assert.equal(pkg.to, 'info@school.sa');
  assert.deepEqual(pkg.items, ['report', 'portal']);
  assert.ok(pkg.body.includes('https://x/#portal=abc'));
  assert.ok(pkg.body.includes('60'));
  assert.ok(pkg.mailto.startsWith('mailto:info%40school.sa'));
});

test('send package: partial choice only, unchosen never leaks', () => {
  const pkg = buildClientPackage({
    school: schools[0], profile, items: ['requirements', 'requirements'],
    portalLink: 'https://x/#portal=secret', result: { overall: 60, band: 'متقن' },
  });
  assert.deepEqual(pkg.items, ['requirements']);
  for (const leak of ['تقرير مستوى التميز', 'شهادة المستوى', 'رابط بوابة',
    'اتفاقية العمل', 'خطة رفع', 'secret', '60 من 100', 'متقن'])
    assert.ok(!pkg.subject.includes(leak) && !pkg.body.includes(leak), leak);
  assert.ok(pkg.body.includes('قائمة متطلبات التقييم'));
  const empty = buildClientPackage({ school: schools[0], profile, items: [] });
  assert.deepEqual(empty.items, []);
  assert.ok(!empty.body.includes('تقرير مستوى التميز'));
});
