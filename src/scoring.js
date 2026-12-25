// VANTAGE 360 scoring — draft methodology pending owner approval and field testing.
// Level 1..6 maps to 0..100 with (level-1)/5: no inflation floor.
// Each indicator counts exactly once in the overall score. Sub-scores are
// views over disjoint indicator types, never added back into the total.
export const levelScore = (level) => ((level - 1) / 5) * 100;

export function scoreAssessment(indicators, entries) {
  const assessed = indicators.filter((i) => entries[i.c]?.level >= 1 && entries[i.c]?.level <= 6);
  const completeness = Math.round((assessed.length / indicators.length) * 100);
  const evidenced = assessed.filter((i) => entries[i.c].evidence?.trim() && entries[i.c].judgment?.trim());
  const evidenceRate = assessed.length ? Math.round((evidenced.length / assessed.length) * 100) : 0;

  const domains = {};
  for (const ind of indicators) {
    domains[ind.domain] ??= { code: ind.domain, name: ind.domainName, weight: ind.domainWeight, sum: 0, count: 0, total: 0 };
    domains[ind.domain].total += 1;
    const e = entries[ind.c];
    if (e?.level) { domains[ind.domain].sum += levelScore(e.level); domains[ind.domain].count += 1; }
  }
  const domainScores = Object.values(domains).map((d) => ({
    ...d,
    score: d.count === d.total ? Math.round(d.sum / d.count) : null,
    partialScore: d.count ? Math.round(d.sum / d.count) : null,
  }));

  // Overall only when complete: no redistribution over a partial selection.
  const overall = completeness === 100
    ? Math.round(domainScores.reduce((a, d) => a + d.score * d.weight, 0) / 100)
    : null;

  const byType = (type) => {
    const list = assessed.filter((i) => i.t === type);
    const total = indicators.filter((i) => i.t === type).length;
    return list.length === total && total
      ? Math.round(list.reduce((a, i) => a + levelScore(entries[i.c].level), 0) / total)
      : null;
  };

  const dangerGate = Object.values(entries).some((e) => e?.dangerGate);
  const band = overall === null ? null
    : dangerGate ? 'مقيّد ببوابة خطر — لا يُمنح مستوى تميز مرتفع، وتُنصح المدرسة من خارج الخدمة بخدمة التحليل والإنقاذ'
    : overall >= 85 ? 'تميز متقدم' : overall >= 70 ? 'تميز راسخ' : overall >= 55 ? 'نضج متنامٍ'
    : overall >= 40 ? 'نضج تأسيسي' : 'بداية الطريق';

  const gaps = assessed
    .map((i) => ({ code: i.c, name: i.n, domain: i.domainName, level: entries[i.c].level, score: levelScore(entries[i.c].level) }))
    .sort((a, b) => a.score - b.score)
    .slice(0, 15)
    .map((g) => ({
      ...g,
      action: `رفع «${g.name}» من المستوى ${g.level} إلى ${Math.min(6, g.level + 1)} وفق أوصاف البطاقة المرجعية`,
      owner: 'قائد المجال المعني بالمدرسة',
      horizon: g.level <= 2 ? '90 يوماً' : 'فصل دراسي',
      measure: 'إعادة تقييم المؤشر بدليل جديد وحكم موثق',
    }));

  return {
    completeness, evidenceRate, overall, band, dangerGate, domainScores, gaps,
    maturity: (() => { const s = byType('هيكل'), p = byType('ممارسة'); return s !== null && p !== null ? Math.round((s + p) / 2) : null; })(),
    results: byType('نتائج'),
    reportable: completeness === 100 && evidenceRate === 100,
    blockers: [
      ...(completeness < 100 ? [`اكتمال التقييم ${completeness}% — يلزم تقييم المؤشرات الـ160 كلها`] : []),
      ...(evidenceRate < 100 ? ['دليل وحكم إلزاميان لكل مؤشر قبل إصدار التقرير'] : []),
    ],
  };
}
