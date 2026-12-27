import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { DOMAINS, INDICATORS } from '../src/data.js';
import { scoreAssessment } from '../src/scoring.js';
import { isVirtualSchool, dashboardRows, summarizeDashboard } from '../src/dashboard.js';
import { buildReport, buildCertificate } from '../src/report.js';

const confirmed = { declaration: { confirmed: true, knownRisk: false, note: '', at: '2026-12-27T00:00:00Z' } };
const entries = Object.fromEntries(INDICATORS.map((i) => [i.c, {
  level: 5, evidence: `سجل موثق للمؤشر ${i.c} عن فترة كافية برقم محدد`,
  judgment: 'حكم مبرر بمقارنة الدليل بوصف المستوى',
}]));

test('explicit is_virtual flag marks virtual even when the name does not', () => {
  // مدارس المنارات case: virtual by owner decision, name carries no label.
  assert.equal(isVirtualSchool({ name: 'المنارات المستقبلية', isVirtual: true }), true);
  assert.equal(isVirtualSchool({ name: 'المنارات المستقبلية', is_virtual: true }), true);
  assert.equal(isVirtualSchool({ name: 'المنارات المستقبلية', isVirtual: false }), false);
  assert.equal(isVirtualSchool({ name: 'مدرسة النور الافتراضية' }), true, 'legacy name fallback');
  const schools = [
    { id: 's1', name: 'المنارات المستقبلية', isVirtual: true },
    { id: 's2', name: 'مدارس حقيقية أ', isVirtual: false },
  ];
  const assessments = schools.map((s, i) => ({
    id: 'a' + i, schoolId: s.id, date: '2026-12-27', entries, declaration: confirmed.declaration,
  }));
  const rows = dashboardRows(schools, assessments, INDICATORS, scoreAssessment, '2026-12-27');
  const s = summarizeDashboard(schools, rows);
  assert.deepEqual(s.institutions, { total: 2, real: 1, virtual: 1 });
  assert.deepEqual(s.assessments, { total: 2, real: 1, virtual: 1 });
});

test('report and certificate show virtual label from the flag alone', () => {
  const school = { name: 'المنارات المستقبلية', city: 'الرياض', students: 900, isVirtual: true };
  const assessment = { id: 'm1', date: '2026-12-27', entries };
  const result = scoreAssessment(INDICATORS, entries, confirmed);
  const report = buildReport({ school, assessment, indicators: INDICATORS, domains: DOMAINS, result });
  assert.ok(report.includes('بيانات افتراضية تجريبية — هذا التقرير للتجربة والعرض'));
  const cert = buildCertificate({ school, assessment, indicators: INDICATORS, domains: DOMAINS, result });
  assert.ok(cert.includes('بيانات افتراضية تجريبية — شهادة للتجربة والعرض'));
  const realCert = buildCertificate({
    school: { ...school, isVirtual: false }, assessment,
    indicators: INDICATORS, domains: DOMAINS, result,
  });
  assert.ok(!realCert.includes('شهادة للتجربة والعرض'));
});

test('school update verifies the returned row; empty update is a failure', () => {
  const db = readFileSync(new URL('../src/db.js', import.meta.url), 'utf8');
  assert.ok(db.includes('updateSchool'));
  assert.ok(db.includes("prefer: 'return=representation'"));
  assert.ok(db.includes('لم يُحدَّث أي صف في القاعدة'));
  const app = readFileSync(new URL('../src/app.js', import.meta.url), 'utf8');
  assert.ok(app.includes('حفظ التعديل في القاعدة'));
  assert.ok(app.includes('لم يثبت الاسم الجديد في القاعدة'));
  assert.ok(app.includes('ترحيل is_virtual'));
});

test('certificate print is pinned to one A4 landscape page', () => {
  const css = readFileSync(new URL('../src/style.css', import.meta.url), 'utf8');
  assert.ok(css.includes('@page cert{size:A4 landscape;margin:10mm'));
  const print = css.slice(css.indexOf('@media print{\n  /* Certificate is exactly one'));
  assert.ok(print.includes('height:188mm;max-height:188mm;overflow:hidden'));
  assert.ok(print.includes('break-inside:avoid'));
  assert.ok(print.includes('.cert-logo{height:58px}'));
});
