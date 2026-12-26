import test from 'node:test';
import assert from 'node:assert/strict';
import { DOMAINS, INDICATORS } from '../src/data.js';
import { scoreAssessment } from '../src/scoring.js';
import { nextBand, levelDistribution, rankedPriorities, indicatorImpact, buildReport } from '../src/report.js';

test('next band distance', () => {
  assert.deepEqual(nextBand(60), { next: 'التميز', threshold: 70, points: 10 });
  assert.deepEqual(nextBand(39), { next: 'ممارس', threshold: 40, points: 1 });
  assert.equal(nextBand(90), null);
  assert.equal(nextBand(null), null);
});

test('level distribution counts every assessed indicator once', () => {
  const entries = Object.fromEntries(INDICATORS.map((i, idx) => [i.c, { level: (idx % 6) + 1 }]));
  const dist = levelDistribution(INDICATORS, entries);
  assert.equal(dist.reduce((a, d) => a + d.count, 0), 160);
  assert.equal(dist.length, 6);
});

test('priorities rank by domain weight x gap, not lowest level alone', () => {
  const fake = [
    { c: 'PA-1', n: 'شراكة', domain: 'PA', domainName: 'الشراكات والمجتمع', domainWeight: 5, L: ['1','2','3','4','5','6'] },
    { c: 'SS-1', n: 'نتيجة طالب', domain: 'SS', domainName: 'الطالب والنتائج', domainWeight: 20, L: ['1','2','3','4','5','6'] },
  ];
  // PA at level 2 (gap 4, index 20) vs SS at level 3 (gap 3, index 60):
  // the heavier domain wins despite the higher level.
  const entries = { 'PA-1': { level: 2 }, 'SS-1': { level: 3 } };
  const ranked = rankedPriorities(fake, entries);
  assert.equal(ranked[0].code, 'SS-1');
  assert.equal(ranked[0].impactIndex, 60);
  assert.ok(Math.abs(indicatorImpact(20, 20) - 0.2) < 1e-9);
});

test('client report has consulting structure and no internal state', () => {
  const entries = Object.fromEntries(INDICATORS.map((i, idx) => [i.c, {
    level: i.c === 'SS-01-04' ? 4 : 3 + (idx % 3),
    evidence: 'بيانات افتراضية تجريبية: سجل موثق لفترة محددة برقم محدد',
    judgment: 'الحكم مطابق لوصف المستوى المرصود',
  }]));
  const result = scoreAssessment(INDICATORS, entries);
  const html = buildReport({
    school: { name: 'مدرسة النور الافتراضية — بيانات تجريبية', city: 'الرياض', students: 850 },
    assessment: { date: '2026-12-26', entries },
    indicators: INDICATORS, domains: DOMAINS, result,
  });
  for (const section of ['الملخص التنفيذي', 'الرسائل الثلاث', 'لوحة النتيجة', 'قراءة المجالات',
    'أولويات الرفع مرتبة بالأثر', 'خارطة الطريق', 'ملحق المنهجية', 'ملحق المؤشرات والأدلة',
    'بيانات افتراضية تجريبية', 'شركة VANTAGE 360']) {
    assert.ok(html.includes(section), `missing section: ${section}`);
  }
  for (const internal of ['حالة الحفظ', 'محفوظ في القاعدة', 'محلي فقط', 'Supabase']) {
    assert.ok(!html.includes(internal), `internal state leaked: ${internal}`);
  }
  // All 160 indicators appear in the appendix.
  for (const i of INDICATORS) assert.ok(html.includes(i.c), `missing indicator ${i.c}`);
});
