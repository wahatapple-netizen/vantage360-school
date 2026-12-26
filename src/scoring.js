// VANTAGE 360 scoring — methodology v1, approved for internal launch after
// synthetic-card trials (2026-12-25), to be calibrated after real assessments.
// Not an official certification and not an international standard.
// Level 1..6 maps to 0..100 with (level-1)/5: no inflation floor.
// Each indicator counts exactly once in the overall score. Sub-scores are
// views over disjoint indicator types, never added back into the total.
export const METHODOLOGY_VERSION =
  'منهجية v1 — معتمدة للإطلاق الداخلي بعد تجربة افتراضية، قابلة للمعايرة بعد تقييمات حقيقية؛ ليست شهادة رسمية ولا معياراً دولياً';

export const levelScore = (level) => ((level - 1) / 5) * 100;

// Overall band names restored 2026-12-26 at the owner's decision; naming
// only — thresholds unchanged. A breached danger gate never grants a band.
export function bandForOverall(overall, dangerGate = false) {
  if (overall === null || overall === undefined) return null;
  if (dangerGate) return 'مقيّد ببوابة خطر — لا يُمنح مستوى تميز مرتفع، وتُنصح المدرسة من خارج الخدمة بخدمة التحليل والإنقاذ';
  if (overall >= 85) return 'المدرسة الرائدة';
  if (overall >= 70) return 'التميز';
  if (overall >= 55) return 'متقن';
  if (overall >= 40) return 'ممارس';
  return 'بداية الطريق';
}

// Safety/compliance indicators whose collapse (level 1) breaches the danger
// gate by itself, without relying on the assessor remembering a manual flag.
// Mirrors the EDUVANTAGE safety gate (>5 incidents/1000) as a floor, so a
// high excellence level can never mask a breached danger gate.
export const SAFETY_GATE_INDICATORS = {
  'LG-04-04': 'حوادث امتثالية أكثر من 5',
  'SS-03-04': 'معدل حوادث سلوكية جسيمة مرتفع جداً',
  'EO-05-04': 'معدل حوادث سلوكية صفية مرتفع جداً',
  'RT-02-03': 'مخالفات سلامة جسيمة في المباني دون معالجة',
  'RT-03-04': 'حوادث أمنية أكثر من 5 سنوياً',
};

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

  const dangerCauses = [
    ...Object.entries(SAFETY_GATE_INDICATORS)
      .filter(([code]) => entries[code]?.level === 1)
      .map(([code, cause]) => `${code}: ${cause}`),
    ...assessed
      .filter((i) => entries[i.c].dangerGate && !(i.c in SAFETY_GATE_INDICATORS && entries[i.c].level === 1))
      .map((i) => `${i.c}: بوابة خطر مؤكدة من المقيّم (${i.n})`),
  ];
  const dangerGate = dangerCauses.length > 0;
  const band = bandForOverall(overall, dangerGate);

  // SS-01-04 (external benchmark) is capped at level 4 until a named
  // national/international reference is documented in the evidence (DR-12).
  const benchmarkEntry = entries['SS-01-04'];
  const benchmarkUncapped = benchmarkEntry?.level > 4
    && !/مرجع|وطني|دولي|معيار|benchmark/i.test(benchmarkEntry.evidence || '');

  const gaps = assessed
    .map((i) => ({ code: i.c, name: i.n, domain: i.domainName, level: entries[i.c].level, score: levelScore(entries[i.c].level), nextDescriptor: i.L[Math.min(5, entries[i.c].level)] }))
    .sort((a, b) => a.score - b.score)
    .slice(0, 15)
    .map((g) => ({
      ...g,
      action: `رفع «${g.name}» من المستوى ${g.level} إلى ${Math.min(6, g.level + 1)}: ${g.nextDescriptor}`,
      owner: 'قائد المجال المعني بالمدرسة',
      horizon: g.level <= 2 ? '90 يوماً' : 'فصل دراسي',
      measure: 'إعادة تقييم المؤشر بدليل جديد وحكم موثق',
    }));

  const blockers = [
    ...(completeness < 100 ? [`اكتمال التقييم ${completeness}% — يلزم تقييم المؤشرات الـ160 كلها`] : []),
    ...(evidenceRate < 100 ? ['دليل وحكم إلزاميان لكل مؤشر قبل إصدار التقرير'] : []),
    ...(benchmarkUncapped ? ['SS-01-04 فوق المستوى 4 دون مرجع خارجي مسمى في الدليل (DR-12) — يُحصر الحكم في 4 حتى توثيق المرجع'] : []),
  ];

  return {
    completeness, evidenceRate, overall, band, dangerGate, dangerCauses, domainScores, gaps,
    methodology: METHODOLOGY_VERSION,
    maturity: (() => { const s = byType('هيكل'), p = byType('ممارسة'); return s !== null && p !== null ? Math.round((s + p) / 2) : null; })(),
    results: byType('نتائج'),
    reportable: blockers.length === 0,
    blockers,
  };
}
