import test from 'node:test';
import assert from 'node:assert/strict';
import { DOMAINS, INDICATORS } from '../src/data.js';
import { scoreAssessment } from '../src/scoring.js';
import { nextBand, levelDistribution, rankedPriorities, indicatorImpact, buildReport, buildReportModel, renderAppendixHtml } from '../src/report.js';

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
  const result = scoreAssessment(INDICATORS, entries, { declaration: { confirmed: true } });
  const html = buildReport({
    school: { name: 'مدرسة النور الافتراضية — بيانات تجريبية', city: 'الرياض', students: 850 },
    assessment: { date: '2026-12-26', entries },
    indicators: INDICATORS, domains: DOMAINS, result,
  });
  for (const section of ['مقدمة', 'الملخص التنفيذي', 'الرسائل الثلاث', 'خاتمة وتوصيات', 'لا بنموذج ذكاء اصطناعي', 'لوحة النتيجة', 'قراءة المجالات',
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


// Synthetic case mimicking مدرسة النور الافتراضية: overall ~60 (متقن),
// weakest domain الشراكات والمجتمع (weight 5%) with no top priority.
function noorLike() {
  const target = { LG: 4, SS: 4, EO: 4, PC: 3, IT: 3, RT: 4, PA: 3, RI: 4 };
  const entries = {};
  INDICATORS.forEach((i, idx) => {
    let level = target[i.domain] + (idx % 4 === 0 ? 1 : idx % 5 === 0 ? -1 : 0);
    if (i.domain === 'PA') level = idx % 3 === 0 ? 2 : 3;
    level = Math.max(2, Math.min(6, level));
    if (i.c === 'SS-01-04') level = 4;
    entries[i.c] = {
      level,
      evidence: 'بيانات افتراضية تجريبية: اطلعت على سجل موثق عن فترة 2025-2026 ووجدت رقماً محدداً يصف الممارسة الفعلية في هذا المجال بالتفصيل الكافي للتحقق',
      judgment: 'الحكم بالمستوى المختار لأن الحالة المرصودة تطابق وصف هذا المستوى في بطاقة المؤشر مع مبرر موثق قابل للمراجعة',
    };
  });
  const result = scoreAssessment(INDICATORS, entries, { declaration: { confirmed: true } });
  const model = buildReportModel({
    school: { name: 'مدرسة النور الافتراضية — بيانات تجريبية', city: 'الرياض', students: 850 },
    assessment: { date: '2026-12-26', entries },
    indicators: INDICATORS, domains: DOMAINS, result,
  });
  return { entries, result, model };
}

test('roadmap derives from the full priorities list and reconciles', () => {
  const { model } = noorLike();
  const roadmapItems = model.roadmap.flatMap((r) => r.items);
  // Every priority appears exactly once, in its own horizon.
  assert.equal(roadmapItems.length, model.priorities.length);
  assert.deepEqual(
    roadmapItems.map((p) => p.code).sort(),
    model.priorities.map((p) => p.code).sort(),
  );
  for (const phase of model.roadmap) {
    assert.ok(phase.items.every((p) => p.horizon === phase.horizon));
    const sum = phase.items.reduce((a, p) => a + p.gain, 0);
    assert.ok(Math.abs(phase.expectedGain - sum) < 1e-9);
  }
  const totalGain = model.priorities.reduce((a, p) => a + p.gain, 0);
  const last = model.roadmap[model.roadmap.length - 1];
  assert.ok(Math.abs(last.cumulativeGain - totalGain) < 1e-9);
  assert.ok(Math.abs(last.expectedScore - (model.result.overall + totalGain)) < 1e-9);
});

test('fastest-route message derives from priorities impact, not weakest domain', () => {
  const { model } = noorLike();
  assert.equal(model.weakest.name, 'الشراكات والمجتمع');
  // Weakest domain carries no priority here, so the message must not
  // claim improving it is the fastest route; it names the top-impact domain.
  assert.ok(!model.priorities.some((p) => p.domainName === model.weakest.name)
    || model.fastest.name !== model.weakest.name);
  const gap = model.messages[1];
  assert.ok(gap.includes(model.fastest.name), gap);
  if (model.fastest.name !== model.weakest.name) {
    assert.ok(!gap.includes('تحسينه أسرع طريق'), gap);
    assert.ok(gap.includes('أسرع طريق لرفع النتيجة الكلية هو ' + model.fastest.name), gap);
  }
});

test('appendix is compact: truncated evidence/judgment, all 160 rows', () => {
  const { entries, model } = noorLike();
  const html = renderAppendixHtml(model, INDICATORS, entries);
  assert.equal((html.match(/<tr>/g) || []).length >= 160, true);
  for (const i of INDICATORS) assert.ok(html.includes(i.c));
  // No cell carries the full long evidence text: truncation cap applies.
  assert.ok(!html.includes('بالتفصيل الكافي للتحقق'));
  assert.ok(html.includes('rpt-appendix-domain'));
});

test('lowest band is ناشئ and intro/conclusion are data-generated', () => {
  const entries = Object.fromEntries(INDICATORS.map((i) => [i.c, {
    level: 2, evidence: 'سجل موثق لفترة محددة برقم محدد قابل للتحقق والمراجعة',
    judgment: 'الحكم مطابق لوصف المستوى الثاني في بطاقة المؤشر',
  }]));
  const result = scoreAssessment(INDICATORS, entries, { declaration: { confirmed: true } });
  assert.equal(result.band, 'ناشئ');
  const model = buildReportModel({
    school: { name: 'مدرسة اختبار', city: 'الرياض', students: 500 },
    assessment: { date: '2026-12-27', entries }, indicators: INDICATORS, domains: DOMAINS, result,
  });
  assert.ok(model.intro.join(' ').includes('مدرسة اختبار'));
  assert.ok(model.intro.join(' ').includes('ناشئ'));
  assert.ok(model.conclusion.join(' ').includes('أهم ثلاث خطوات'));
  assert.ok(model.conclusion.join(' ').includes('2027-12-27'));
});
