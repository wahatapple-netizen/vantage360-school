import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DOMAINS, INDICATORS } from '../src/data.js';
import { awardBand, confidenceOf, scoreAssessment, validUntil } from '../src/scoring.js';
import { buildCertificate, buildReport, certificateNumber, certSchoolClass } from '../src/report.js';
import { readFileSync } from 'node:fs';

const CONFIRMED = { declaration: { confirmed: true } };
// Entries at a level per domain, evidence varied and specific.
const byDomain = (levels) => Object.fromEntries(INDICATORS.map((i, idx) => [i.c, {
  level: i.c === 'SS-01-04' ? Math.min(4, levels[i.domain]) : levels[i.domain],
  evidence: `اطلعت على سجل ${i.domainName} رقم ${idx + 1} عن فترة 2025-2026 ووجدت رقماً محدداً موثقاً`,
  judgment: 'الحكم مطابق لوصف المستوى المرصود في بطاقة المؤشر',
}]));
const all = (level) => Object.fromEntries(DOMAINS.map((d) => [d.code, level]));

test('domain floors: collapsed domain cannot hide behind a high total', () => {
  // PA (5%) at level 1 = 0, everything else 100 => overall 95, but
  // «المدرسة الرائدة» needs every domain >= 70 and «التميز» >= 55.
  const r = scoreAssessment(INDICATORS, byDomain({ ...all(6), PA: 1 }), CONFIRMED);
  assert.equal(r.overall, 95);
  assert.equal(r.rawBand, 'المدرسة الرائدة');
  assert.equal(r.band, 'متقن');
  assert.equal(r.downgraded, true);
  assert.ok(r.awardBlockers.some((b) => b.code === 'PA' && b.required === 70));
});

test('domain floors: التميز needs every domain at 55', () => {
  // Overall in the 70s with one domain at 40 (level 3) => متقن.
  const levels = { ...all(5), PA: 3 }; // PA=40, rest 80 => overall 78
  const r = scoreAssessment(INDICATORS, byDomain(levels), CONFIRMED);
  assert.equal(r.overall, 78);
  assert.equal(r.rawBand, 'التميز');
  assert.equal(r.band, 'متقن');
  assert.ok(r.awardBlockers.some((b) => b.code === 'PA' && b.required === 55));
});

test('domain floors: core domains SS/EO need 75 for المدرسة الرائدة', () => {
  const domains = DOMAINS.map((d) => ({ code: d.code, name: d.name, score: d.code === 'EO' ? 72 : 95 }));
  const a = awardBand(90, domains, false);
  assert.equal(a.band, 'التميز');
  assert.ok(a.blockers.some((b) => b.code === 'EO' && b.required === 75));
  const ok = awardBand(90, DOMAINS.map((d) => ({ code: d.code, name: d.name, score: 80 })), false);
  assert.equal(ok.band, 'المدرسة الرائدة');
  assert.equal(ok.downgraded, false);
});

test('assessor declaration gates issuance; known risk blocks band and certificate', () => {
  const entries = byDomain(all(5));
  const noDecl = scoreAssessment(INDICATORS, entries);
  assert.equal(noDecl.reportable, false);
  assert.ok(noDecl.blockers.some((b) => b.includes('تأكيد المقيّم')));
  assert.equal(noDecl.certificate.eligible, false);
  const risk = scoreAssessment(INDICATORS, entries,
    { declaration: { knownRisk: true, note: 'مخرج طوارئ مغلق في المبنى ب' } });
  assert.equal(risk.dangerGate, true);
  assert.match(risk.band, /بوابة خطر/);
  assert.equal(risk.certificate.eligible, false);
  assert.ok(risk.dangerCauses.some((c) => c.includes('مخرج طوارئ')));
  const ok = scoreAssessment(INDICATORS, entries, CONFIRMED);
  assert.equal(ok.reportable, true);
  assert.equal(ok.certificate.eligible, true);
});

test('confidence is a plain level from completeness, variety, specificity', () => {
  const rich = confidenceOf(INDICATORS, byDomain(all(4)));
  assert.equal(rich.level, 'عالية');
  assert.ok(rich.distinctSources >= 20);
  const oneText = Object.fromEntries(INDICATORS.map((i) => [i.c,
    { level: 4, evidence: 'دليل', judgment: 'حكم' }]));
  assert.equal(confidenceOf(INDICATORS, oneText).level, 'متوسطة'); // complete but one short text
  const sparse = Object.fromEntries(INDICATORS.slice(0, 40).map((i) => [i.c,
    { level: 4, evidence: 'دليل', judgment: 'حكم' }]));
  assert.equal(confidenceOf(INDICATORS, sparse).level, 'محدودة');
});

test('level validity is one year from assessment date', () => {
  assert.equal(validUntil('2026-12-26'), '2027-12-26');
  assert.equal(validUntil('2028-02-29'), '2029-02-28');
  assert.equal(validUntil(''), null);
  assert.equal(validUntil(null), null);
});

test('certificate: granted with safe wording, number, validity, logo; draft otherwise', () => {
  const entries = byDomain(all(5));
  const school = { name: 'مدرسة النور الافتراضية — بيانات تجريبية', city: 'الرياض', students: 850 };
  const assessment = { id: 'a1b2c3', date: '2026-12-26', entries };
  const result = scoreAssessment(INDICATORS, entries, CONFIRMED);
  const html = buildCertificate({ school, assessment, indicators: INDICATORS, domains: DOMAINS, result });
  for (const s of ['شهادة تقدير', 'التميز', 'ليست شهادة ISO ولا اعتماداً رسمياً ولا اعترافاً حكومياً',
    'بيانات افتراضية تجريبية', '2027-12-26', 'ثقة الحكم', certificateNumber({ school, assessment })]) {
    assert.ok(html.includes(s), `missing: ${s}`);
  }
  assert.ok(html.includes('data:image/png;base64,'));
  // Long name must use the shrunken, safely-spaced certificate class.
  assert.ok(html.includes('class="cert-school cert-school-long"'));
  assert.equal(certSchoolClass('مدرسة النور'), 'cert-school');
  assert.equal(certSchoolClass('مدرسة النور الافتراضية — بيانات تجريبية'), 'cert-school cert-school-long');
  assert.equal(certSchoolClass('مدارس المنارات المستقبلية الأهلية للبنين والبنات — فرع شمال الرياض التجريبي'),
    'cert-school cert-school-xlong');
  assert.equal(certificateNumber({ school, assessment }), certificateNumber({ school, assessment }));
  const draft = buildCertificate({
    school, assessment, indicators: INDICATORS, domains: DOMAINS,
    result: scoreAssessment(INDICATORS, entries),
  });
  assert.ok(draft.includes('مسودة غير ممنوحة'));
  assert.ok(draft.includes('لم يؤكد المقيّم'));
});

test('certificate: every block below the school name is explicitly centered', () => {
  const css = readFileSync(new URL('../src/style.css', import.meta.url), 'utf8');
  for (const sel of ['.cert-inner', '.cert-body', '.cert-meta', '.cert-legal', '.cert-sign']) {
    const rule = css.match(new RegExp(`\\${sel}\\{[^}]*\\}`))?.[0] || '';
    assert.ok(rule.includes('text-align:center'), `${sel} not centered: ${rule}`);
  }
  // Meta and signatures use equal table columns so RTL order cannot shift them.
  assert.ok(css.includes('.cert-meta>div{display:table-cell;width:33.33%'));
  assert.ok(css.includes('.cert-sign>div{direction:rtl;display:table-cell;width:33.33%'));
});

test('report shows awarded band, downgrade reason, confidence, validity, logo', () => {
  const entries = byDomain({ ...all(6), PA: 1 });
  const result = scoreAssessment(INDICATORS, entries, CONFIRMED);
  const html = buildReport({
    school: { name: 'مدرسة افتراضية', city: 'الرياض', students: 500 },
    assessment: { id: 'x1', date: '2026-12-26', entries },
    indicators: INDICATORS, domains: DOMAINS, result,
  });
  for (const s of ['لماذا خُفّض المستوى؟', 'الشراكات والمجتمع', 'ثقة الحكم', 'صلاحية المستوى',
    'قاعدة المنح ببساطة', 'data:image/png;base64,', 'شهادة المستوى تقديرية صادرة من شركة VANTAGE 360']) {
    assert.ok(html.includes(s), `missing: ${s}`);
  }
});
