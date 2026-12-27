// VANTAGE 360 scoring — methodology v1, approved for internal launch after
// synthetic-card trials (2026-12-25), to be calibrated after real assessments.
// Not an official certification and not an international standard.
// Level 1..6 maps to 0..100 with (level-1)/5: no inflation floor.
// Each indicator counts exactly once in the overall score. Sub-scores are
// views over disjoint indicator types, never added back into the total.
export const METHODOLOGY_VERSION =
  'منهجية v1 — معتمدة للإطلاق الداخلي بعد تجربة افتراضية، قابلة للمعايرة بعد تقييمات حقيقية؛ ليست شهادة رسمية ولا معياراً دولياً';

export const levelScore = (level) => ((level - 1) / 5) * 100;

// Overall band names are the owner's originals (ممارس، متقن، التميز،
// المدرسة الرائدة); lowest band renamed «ناشئ» 2026-12-27 at his decision
// (was «بداية الطريق»). Naming only — thresholds unchanged. A breached danger gate never grants a band.
export function bandForOverall(overall, dangerGate = false) {
  if (overall === null || overall === undefined) return null;
  if (dangerGate) return 'مقيّد ببوابة خطر — لا يُمنح مستوى تميز مرتفع، وتُنصح المدرسة من خارج الخدمة بخدمة التحليل والإنقاذ';
  if (overall >= 85) return 'المدرسة الرائدة';
  if (overall >= 70) return 'التميز';
  if (overall >= 55) return 'متقن';
  if (overall >= 40) return 'ممارس';
  return 'ناشئ';
}

// Award rules (owner decision 2026-12-27), stated simply for any assessor:
// the overall score alone never grants a high band. «التميز» (70+) also
// needs every domain at 55+; «المدرسة الرائدة» (85+) also needs every
// domain at 70+ and الطالب والنتائج / العمليات التعليمية at 75+. When a
// floor fails, the band drops to the highest level whose conditions all
// hold, and the blocking domain is named. Weights/thresholds unchanged.
export const AWARD_RULES = [
  { band: 'المدرسة الرائدة', minOverall: 85, minDomain: 70, coreDomains: { SS: 75, EO: 75 } },
  { band: 'التميز', minOverall: 70, minDomain: 55, coreDomains: {} },
  { band: 'متقن', minOverall: 55, minDomain: 0, coreDomains: {} },
  { band: 'ممارس', minOverall: 40, minDomain: 0, coreDomains: {} },
  { band: 'ناشئ', minOverall: 0, minDomain: 0, coreDomains: {} },
];

export function awardBand(overall, domainScores = [], dangerGate = false) {
  const rawBand = bandForOverall(overall, false);
  if (overall === null || overall === undefined) return { band: null, rawBand, downgraded: false, blockers: [] };
  if (dangerGate) return { band: bandForOverall(overall, true), rawBand, downgraded: true, blockers: [] };
  const failedFor = (rule) => domainScores
    .filter((d) => d.score !== null && d.score !== undefined)
    .map((d) => ({ domain: d, required: Math.max(rule.minDomain, rule.coreDomains[d.code] || 0) }))
    .filter(({ domain, required }) => domain.score < required)
    .map(({ domain, required }) => ({
      code: domain.code, name: domain.name, score: domain.score, required, forBand: rule.band,
      reason: `مجال «${domain.name}» درجته ${domain.score}، و«${rule.band}» يشترط ${required} فأعلى في هذا المجال`,
    }));
  for (const rule of AWARD_RULES) {
    if (overall < rule.minOverall) continue;
    const blockers = failedFor(rule);
    if (!blockers.length) {
      const rawRule = AWARD_RULES.find((r) => r.band === rawBand);
      return {
        band: rule.band, rawBand,
        downgraded: rule.band !== rawBand,
        blockers: rule.band !== rawBand ? failedFor(rawRule) : [],
      };
    }
  }
  return { band: 'ناشئ', rawBand, downgraded: rawBand !== 'ناشئ', blockers: [] };
}

// Confidence of the judgement, in plain words — never a fake precision
// number. Three simple checks an assessor can explain: evidence+judgment
// complete, evidence sources varied (distinct evidence texts), and
// evidence specific enough (not one-line placeholders).
export function confidenceOf(indicators, entries) {
  const assessed = indicators.filter((i) => entries[i.c]?.level >= 1);
  const evidenced = assessed.filter((i) => entries[i.c].evidence?.trim() && entries[i.c].judgment?.trim());
  const evidenceRate = indicators.length ? Math.round((evidenced.length / indicators.length) * 100) : 0;
  const distinct = new Set(evidenced.map((i) => entries[i.c].evidence.trim())).size;
  const specific = evidenced.length
    ? evidenced.filter((i) => entries[i.c].evidence.trim().length >= 30).length / evidenced.length : 0;
  const points = (evidenceRate === 100 ? 2 : evidenceRate >= 80 ? 1 : 0)
    + (distinct >= 20 ? 2 : distinct >= 8 ? 1 : 0)
    + (specific >= 0.8 ? 1 : 0);
  const level = points >= 4 ? 'عالية' : points >= 2 ? 'متوسطة' : 'محدودة';
  return {
    level, evidenceRate, distinctSources: distinct,
    basis: `اكتمال الدليل والحكم ${evidenceRate}%، و${distinct} نص دليل مختلفاً، و${Math.round(specific * 100)}% من الأدلة محددة بمرجع أو رقم أو فترة`,
  };
}

// A granted level is valid for one year from the assessment date; after
// that the school needs a fresh assessment. Returns ISO date or null.
export function validUntil(dateStr) {
  if (!dateStr || !/^\d{4}-\d{2}-\d{2}/.test(dateStr)) return null;
  const [y, m, d] = dateStr.slice(0, 10).split('-').map(Number);
  const dt = new Date(Date.UTC(y + 1, m - 1, d));
  if (dt.getUTCMonth() !== m - 1) dt.setUTCDate(0); // 29 Feb -> 28 Feb
  return dt.toISOString().slice(0, 10);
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

// options.declaration: assessor's pre-issue confirmation
// { confirmed, knownRisk, note }. Issuance requires the confirmation;
// a recorded known risk (safety / child protection / material legal
// breach) breaches the danger gate and blocks the certificate.
export function scoreAssessment(indicators, entries, options = {}) {
  const declaration = options.declaration || null;
  const assessed = indicators.filter((i) => entries[i.c]?.level >= 1 && entries[i.c]?.level <= 6);
  const completeness = Math.round((assessed.length / indicators.length) * 100);
  const evidenced = assessed.filter((i) => entries[i.c].evidence?.trim() && entries[i.c].judgment?.trim());
  const evidenceRate = indicators.length ? Math.round((evidenced.length / indicators.length) * 100) : 0;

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
    ...(declaration?.knownRisk
      ? [`خطر معروف سجّله المقيّم قبل الإصدار${declaration.note?.trim() ? ': ' + declaration.note.trim() : ''} — يمنع منح مستوى مرتفع والشهادة حتى يعالج ويعاد التقييم`]
      : []),
  ];
  const dangerGate = dangerCauses.length > 0;
  const award = awardBand(overall, domainScores, dangerGate);
  const band = award.band;
  const confidence = confidenceOf(indicators, entries);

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
    ...(!declaration?.confirmed && !declaration?.knownRisk
      ? ['تأكيد المقيّم قبل الإصدار: أكّد أنه لا خطر سلامة أو حماية طفل أو مخالفة قانونية جوهرية معروفة غير مسجلة، أو سجّل الخطر إن وُجد']
      : []),
  ];
  const reportable = blockers.length === 0;
  // Certificate of level (appreciation, from the company only): granted
  // only for a complete, evidenced, danger-free assessment whose awarded
  // band satisfies the domain floors, with the assessor confirmation.
  const certificateReasons = [
    ...(completeness < 100 ? ['التقييم غير مكتمل (يلزم 160 مؤشراً)'] : []),
    ...(evidenceRate < 100 ? ['الدليل والحكم غير مكتملين لكل مؤشر'] : []),
    ...(dangerGate ? ['بوابة خطر مخترقة أو خطر معروف مسجل'] : []),
    ...(!declaration?.confirmed ? ['لم يؤكد المقيّم خلو التقييم من خطر معروف غير مسجل'] : []),
    ...(overall === null ? ['لا نتيجة كلية بعد'] : []),
  ];

  return {
    completeness, evidenceRate, overall, band, rawBand: award.rawBand,
    downgraded: award.downgraded, awardBlockers: award.blockers,
    confidence, dangerGate, dangerCauses, domainScores, gaps,
    methodology: METHODOLOGY_VERSION,
    maturity: (() => { const s = byType('هيكل'), p = byType('ممارسة'); return s !== null && p !== null ? Math.round((s + p) / 2) : null; })(),
    results: byType('نتائج'),
    reportable,
    blockers,
    certificate: { eligible: certificateReasons.length === 0, reasons: certificateReasons },
  };
}
