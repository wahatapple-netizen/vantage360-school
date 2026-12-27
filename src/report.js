// VANTAGE 360 client report generator.
// Structure inspired by consulting-firm and quality/excellence-assessment
// reports: cover, executive judgement, visual dashboard, domain readings
// (strengths / improvement opportunities), impact-ranked priorities,
// roadmap, and an evidence appendix. Methodology v1 is internal; this
// report never claims official certification or an external standard.

import { bandForOverall, levelScore } from './scoring.js';

export const BANDS = [
  { name: 'بداية الطريق', min: 0, max: 39, meaning: 'الممارسات الأساسية ما تزال في طور التأسيس؛ الأولوية لبناء الأنظمة والانضباط قبل التوسع.' },
  { name: 'ممارس', min: 40, max: 54, meaning: 'توجد ممارسات قائمة لكنها غير مكتملة أو غير منتظمة؛ الأولوية للانتظام والتوثيق وقياس الأثر.' },
  { name: 'متقن', min: 55, max: 69, meaning: 'المدرسة تدير عملها بأنظمة وممارسات راسخة في أغلب المجالات، والفجوة المتبقية في تعميق الأثر وسد مجالات بعينها لبلوغ التميز.' },
  { name: 'التميز', min: 70, max: 84, meaning: 'أداء متميز موثق بالأدلة والنتائج في معظم المجالات؛ الأولوية للاستدامة والابتكار والقيادة المرجعية.' },
  { name: 'المدرسة الرائدة', min: 85, max: 100, meaning: 'مدرسة مرجعية في ممارساتها ونتائجها، تصلح نموذجاً يُحتذى وتقود التحسين في محيطها.' },
];

const DOMAIN_OWNERS = {
  LG: 'مدير المدرسة ومجلس الحوكمة',
  SS: 'وكيل الشؤون التعليمية ومسؤول النتائج',
  EO: 'المشرف التربوي وقادة المواد',
  PC: 'مسؤول الموارد البشرية والتطوير المهني',
  IT: 'قائد التحول والتحسين المؤسسي',
  RT: 'المسؤول الإداري والمالي ومسؤول التقنية',
  PA: 'مسؤول الشراكات والعلاقات المجتمعية',
  RI: 'مسؤول الجودة وقياس الأثر',
};

const esc = (s = '') => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const trunc = (s = '', n = 160) => { const t = String(s).trim(); return t.length > n ? t.slice(0, n - 1) + '…' : t; };
const fmt = (n, d = 2) => Number(n).toFixed(d).replace(/\.?0+$/, '');

export function bandOf(score) {
  if (score === null || score === undefined) return null;
  return BANDS.find((b) => score >= b.min && score <= b.max) || BANDS[BANDS.length - 1];
}

// Distance to the next band: { next, points } or null at the top band.
export function nextBand(overall) {
  if (overall === null || overall === undefined) return null;
  const idx = BANDS.findIndex((b) => overall >= b.min && overall <= b.max);
  if (idx < 0 || idx === BANDS.length - 1) return null;
  const next = BANDS[idx + 1];
  return { next: next.name, threshold: next.min, points: next.min - overall };
}

export function levelDistribution(indicators, entries) {
  const dist = [0, 0, 0, 0, 0, 0];
  for (const i of indicators) {
    const l = entries[i.c]?.level;
    if (l >= 1 && l <= 6) dist[l - 1]++;
  }
  return dist.map((count, idx) => ({ level: idx + 1, count }));
}

// Impact of raising one indicator by one level on the overall score:
// indicator +20 points, domain average +20/domainSize, weighted by domain.
export function indicatorImpact(domainWeight, domainSize) {
  return (20 / domainSize) * (domainWeight / 100);
}

// Priorities ranked by impact index = domain weight x indicator gap,
// not by lowest level alone. Danger-gate indicators always lead.
export function rankedPriorities(indicators, entries, limit = 15) {
  const sizes = {};
  for (const i of indicators) sizes[i.domain] = (sizes[i.domain] || 0) + 1;
  return indicators
    .filter((i) => entries[i.c]?.level >= 1 && entries[i.c].level < 6)
    .map((i) => {
      const level = entries[i.c].level;
      const gap = 6 - level;
      return {
        code: i.c, name: i.n, domain: i.domain, domainName: i.domainName,
        weight: i.domainWeight, level, gap,
        impactIndex: i.domainWeight * gap,
        gain: indicatorImpact(i.domainWeight, sizes[i.domain]),
        danger: Boolean(entries[i.c].dangerGate) || level === 1,
        action: `رفع «${i.n}» من المستوى ${level} إلى ${level + 1}: ${i.L[level]}`,
        owner: DOMAIN_OWNERS[i.domain] || 'قائد المجال المعني بالمدرسة',
        horizon: level <= 2 ? '90 يوماً' : level === 3 ? 'فصل دراسي' : 'سنة دراسية',
        measure: 'إعادة تقييم المؤشر بدليل جديد وحكم موثق يثبت وصف المستوى التالي',
      };
    })
    .sort((a, b) => (b.danger - a.danger) || (b.impactIndex - a.impactIndex) || (a.level - b.level))
    .slice(0, limit);
}

function domainReading(domain, indicators, entries, overall) {
  const items = indicators.filter((i) => i.domain === domain.code)
    .map((i) => ({ ...i, level: entries[i.c]?.level || 0, evidence: entries[i.c]?.evidence || '', judgment: entries[i.c]?.judgment || '' }))
    .filter((i) => i.level >= 1);
  const score = items.length
    ? Math.round(items.reduce((a, i) => a + levelScore(i.level), 0) / items.length) : null;
  const sorted = [...items].sort((a, b) => b.level - a.level);
  const strengths = sorted.filter((i) => i.level >= 4).slice(0, 3);
  const improvements = [...items].sort((a, b) => a.level - b.level).filter((i) => i.level <= 3).slice(0, 3);
  const high = items.filter((i) => i.level >= 5).length;
  const low = items.filter((i) => i.level <= 2).length;
  const vsOverall = score !== null && overall !== null ? score - overall : 0;
  const position = vsOverall >= 5 ? 'يتقدم على المتوسط العام للمدرسة ويقود نتيجتها'
    : vsOverall <= -5 ? 'يتأخر عن المتوسط العام ويشدّ النتيجة الكلية إلى الأسفل'
    : 'يتحرك مع المتوسط العام للمدرسة دون تقدم أو تأخر حاسم';
  const interpretation = score === null ? 'لم يكتمل تقييم هذا المجال بعد.'
    : `درجة المجال ${score} (${bandOf(score).name}) بوزن ${domain.weight}%، وهو ${position}. `
      + (high ? `${high} من مؤشراته عند المستوى 5 فأعلى، ما يدل على ممارسات ناضجة قابلة للبناء عليها. ` : 'لا مؤشرات عند المستوى 5 فأعلى بعد، فالنضج المتقدم لم يتحقق في هذا المجال. ')
      + (low ? `في المقابل ${low} من مؤشراته عند المستوى 2 فأدنى، وهي مواضع الخطر والفرصة الأسرع للتحسين.` : 'ولا مؤشرات منهارة عند المستوى 2 فأدنى، فالقاعدة مستقرة.');
  return { ...domain, score, band: score === null ? null : bandOf(score).name, strengths, improvements, interpretation, count: items.length };
}

export function buildReportModel({ school, assessment, indicators, domains, result }) {
  const entries = assessment.entries || {};
  const readings = domains.map((d) => domainReading(d, indicators, entries, result.overall));
  const scored = readings.filter((d) => d.score !== null);
  const byScore = [...scored].sort((a, b) => b.score - a.score);
  const priorities = rankedPriorities(indicators, entries, 15);
  const next = nextBand(result.overall);
  const isVirtual = /افتراضي|تجريبي/.test(school?.name || '')
    || indicators.some((i) => /افتراضي|تجريبي/.test(entries[i.c]?.evidence || ''));
  const weakest = byScore[byScore.length - 1];
  // Fastest route is derived from the ranked priorities themselves: the
  // domain carrying the largest expected gain in the priorities table.
  const gainByDomain = {};
  for (const pr of priorities) {
    gainByDomain[pr.domain] ??= { name: pr.domainName, weight: pr.weight, gain: 0, count: 0 };
    gainByDomain[pr.domain].gain += pr.gain;
    gainByDomain[pr.domain].count += 1;
  }
  const fastest = Object.values(gainByDomain).sort((a, b) => b.gain - a.gain)[0] || null;
  const gapMessage = !weakest ? ''
    : fastest && fastest.name === weakest.name
      ? `الفجوة الأوضح في ${weakest.name} (${weakest.score}، وزن ${weakest.weight}%)، وهو أيضاً صاحب أعلى أثر متوقع في الأولويات (+${fmt(fastest.gain)} نقطة من ${fastest.count} أولويات)؛ تحسينه أسرع طريق لرفع النتيجة الكلية.`
      : fastest
        ? `الفجوة الأوضح في ${weakest.name} (${weakest.score}، وزن ${weakest.weight}%)، لكن أسرع طريق لرفع النتيجة الكلية هو ${fastest.name} (وزن ${fastest.weight}%) صاحب أعلى أثر متوقع في الأولويات (+${fmt(fastest.gain)} نقطة من ${fastest.count} أولويات)؛ فيُبدأ به ويُعالج ${weakest.name} ضمن خطته.`
        : `الفجوة الأوضح في ${weakest.name} (${weakest.score}، وزن ${weakest.weight}%).`;
  const messages = byScore.length ? [
    `قوة قيادية في ${byScore[0].name} (${byScore[0].score}) و${byScore[1].name} (${byScore[1].score})؛ هذان المجالان يحملان النتيجة ويصلحان قاعدة للانطلاق.`,
    gapMessage,
    result.dangerGate
      ? 'بوابة خطر مخترقة: لا يُمنح مستوى تميز مرتفع قبل معالجة أسبابها، وتُنصح المدرسة من خارج هذه الخدمة بخدمة التحليل والإنقاذ.'
      : next
        ? `المسافة إلى «${next.next}» هي ${next.points} نقطة؛ الأولويات المرتبة بالأثر في هذا التقرير مصممة لسدّها بترتيب العائد.`
        : 'المدرسة في أعلى مستوى؛ الأولوية للاستدامة وتوثيق الأثر والقيادة المرجعية.',
  ] : [];
  // Roadmap is derived from the full priorities list: every priority
  // appears in its own horizon phase, gains sum exactly, and the
  // cumulative expected score reconciles with the priorities table.
  let cumulativeGain = 0;
  const roadmap = [
    { phase: '90 يوماً — تثبيت ومعالجة عاجلة', horizon: '90 يوماً' },
    { phase: 'فصل دراسي — بناء الأنظمة والممارسات', horizon: 'فصل دراسي' },
    { phase: 'سنة دراسية — تعميق الأثر والاستدامة', horizon: 'سنة دراسية' },
  ].map((r) => {
    const items = priorities.filter((p) => p.horizon === r.horizon);
    const expectedGain = items.reduce((a, p) => a + p.gain, 0);
    cumulativeGain += expectedGain;
    return {
      ...r, items, expectedGain, cumulativeGain,
      expectedScore: result.overall === null ? null : result.overall + cumulativeGain,
    };
  });
  return {
    school, assessment, result, readings, byScore, priorities, roadmap, messages, fastest, weakest,
    next, isVirtual,
    distribution: levelDistribution(indicators, entries),
    band: result.overall === null ? null : bandOf(result.overall),
    date: assessment.date || new Date().toISOString().slice(0, 10),
  };
}

function bandStrip(model) {
  const overall = model.result.overall;
  const marker = overall === null ? '' : `<div class="rpt-band-marker" style="inset-inline-start:${overall}%"><span>${overall}</span></div>`;
  return `<div class="rpt-band-strip">${BANDS.map((b) => {
    const width = b.max - b.min + 1;
    const active = model.band && b.name === model.band.name;
    return `<div class="rpt-band-seg${active ? ' active' : ''}" style="width:${width}%"><strong>${b.name}</strong><small><bdi>${b.min}–${b.max}</bdi></small></div>`;
  }).join('')}${marker}</div>`;
}

function domainBars(model) {
  const threshold = model.next ? model.next.threshold : 85;
  return `<div class="rpt-bars">${[...model.readings].sort((a, b) => b.score - a.score).map((d) => `
    <div class="rpt-bar-row">
      <span class="rpt-bar-label">${esc(d.name)} <small>(${d.weight}%)</small></span>
      <span class="rpt-bar-track"><i style="width:${d.score ?? 0}%;background:${esc(d.col || '#0d2b55')}"></i><em style="inset-inline-start:${threshold}%"></em></span>
      <strong class="rpt-bar-score">${d.score ?? '—'}</strong>
    </div>`).join('')}
    <p class="rpt-note">الخط الذهبي عند ${threshold} هو عتبة المستوى التالي${model.next ? ` «${model.next.next}»` : ''}؛ الأعمدة مرتبة من الأعلى درجة، والوزن بين قوسين.</p></div>`;
}

function distributionChart(model) {
  const max = Math.max(1, ...model.distribution.map((d) => d.count));
  return `<div class="rpt-dist">${model.distribution.map((d) => `
    <div class="rpt-dist-col"><strong>${d.count}</strong><span class="rpt-dist-wrap"><span class="rpt-dist-bar" style="height:${Math.max(3, Math.round((d.count / max) * 120))}px"></span></span><small>مستوى ${d.level}</small></div>`).join('')}</div>`;
}

export function renderReportHtml(model) {
  const { school, result } = model;
  const draft = !result.reportable;
  const verdict = result.overall === null
    ? 'لم يكتمل التقييم بعد، فلا حكم كلياً يمكن إصداره.'
    : result.dangerGate
      ? `النتيجة العددية ${result.overall}، لكن بوابة خطر مخترقة تمنع منح مستوى تميز مرتفع حتى تُعالج أسبابها.`
      : `مدرسة «${model.band.name}» بنتيجة ${result.overall} من 100${model.next ? `، على بعد ${model.next.points} نقطة من «${model.next.next}»` : ''}.`;
  return `<article class="rpt" dir="rtl">
  <section class="rpt-page rpt-cover">
    <div class="rpt-cover-brand"><span class="rpt-logo">VANTAGE 360</span><span>شركة VANTAGE 360 — خدمة تقييم تميز المدارس</span></div>
    <div class="rpt-cover-main">
      <p class="rpt-kicker">تقرير مستوى التميز</p>
      <h1>${esc(school?.name || 'المدرسة')}</h1>
      <p class="rpt-cover-meta">${esc(school?.city || '')}${school?.students ? ` · ${esc(school.students)} طالب` : ''} · تاريخ التقييم ${esc(model.date)}</p>
      <div class="rpt-cover-score"><strong>${result.overall ?? '—'}</strong><span>${esc(model.band?.name || 'غير مكتمل')}</span></div>
      ${model.isVirtual ? '<p class="rpt-virtual">بيانات افتراضية تجريبية — هذا التقرير للتجربة والعرض، وليس تقييماً لمدرسة حقيقية.</p>' : ''}
      ${draft ? '<p class="rpt-virtual">مسودة — غير قابل للإصدار النهائي حتى اكتمال متطلبات الإصدار.</p>' : ''}
    </div>
    <p class="rpt-cover-foot">منهجية VANTAGE 360 الإصدار الأول (v1) لتقييم تميز المدارس: 8 مجالات، 40 معياراً، 160 مؤشراً موثقاً بالدليل والحكم. هذا التقرير حكم تقييمي مستقل، وليس شهادة رسمية ولا اعتماداً من جهة خارجية.</p>
  </section>

  <section class="rpt-page">
    <h2 class="rpt-h">الملخص التنفيذي</h2>
    <p class="rpt-verdict">${esc(verdict)}</p>
    <div class="rpt-kpis">
      <div><small>النتيجة الكلية</small><strong>${result.overall ?? '—'}</strong><span>${esc(model.band?.name || '')}</span></div>
      <div><small>المسافة للمستوى التالي</small><strong>${model.next ? model.next.points : '—'}</strong><span>${model.next ? `نقطة إلى «${model.next.next}»` : 'أعلى مستوى'}</span></div>
      <div><small>النضج (هيكل وممارسة)</small><strong>${result.maturity ?? '—'}</strong><span>قوة الأنظمة وتطبيقها</span></div>
      <div><small>النتائج</small><strong>${result.results ?? '—'}</strong><span>ما تحقق فعلياً بالأرقام</span></div>
    </div>
    ${bandStrip(model)}
    <h3 class="rpt-h3">الرسائل الثلاث</h3>
    <ol class="rpt-messages">${model.messages.map((m) => `<li>${esc(m)}</li>`).join('')}</ol>
    <h3 class="rpt-h3">ماذا يعني تصنيف «${esc(model.band?.name || '')}»؟</h3>
    <p>${esc(model.band?.meaning || '')}</p>
    ${result.dangerCauses.length ? `<div class="rpt-danger"><strong>بوابة خطر مخترقة:</strong> ${result.dangerCauses.map(esc).join('؛ ')}. تُنصح المدرسة من خارج هذه الخدمة بخدمة التحليل والإنقاذ.</div>` : ''}
    ${draft ? `<div class="rpt-danger"><strong>متطلبات إصدار غير مكتملة:</strong> ${result.blockers.map(esc).join('؛ ')}</div>` : ''}
  </section>

  <section class="rpt-page">
    <h2 class="rpt-h">لوحة النتيجة</h2>
    <h3 class="rpt-h3">درجات المجالات الثمانية</h3>
    ${domainBars(model)}
    <h3 class="rpt-h3">توزيع مستويات المؤشرات الـ160</h3>
    ${distributionChart(model)}
    <p class="rpt-note">كل مؤشر يُقيّم من 1 إلى 6 بوصف مرجعي مكتوب في بطاقته، وبدليل وحكم موثقين. التوزيع يكشف إن كانت النتيجة الكلية مدعومة بقاعدة واسعة أم بمؤشرات قليلة مرتفعة.</p>
  </section>

  <section class="rpt-page">
    <h2 class="rpt-h">قراءة المجالات: نقاط القوة وفرص التحسين</h2>
    ${model.readings.map((d) => `<div class="rpt-domain">
      <div class="rpt-domain-head"><h3>${esc(d.name)}</h3><span class="rpt-domain-score" style="border-color:${esc(d.col || '#0d2b55')}">${d.score ?? '—'} · ${esc(d.band || '')} · وزن ${d.weight}%</span></div>
      <p>${esc(d.interpretation)}</p>
      <div class="rpt-two">
        <div><h4>نقاط قوة</h4>${d.strengths.length ? `<ul>${d.strengths.map((i) => `<li><strong>${esc(i.n)}</strong> (مستوى ${i.level})</li>`).join('')}</ul>` : '<p>لا مؤشرات عند المستوى 4 فأعلى بعد.</p>'}</div>
        <div><h4>فرص تحسين</h4>${d.improvements.length ? `<ul>${d.improvements.map((i) => `<li><strong>${esc(i.n)}</strong> (مستوى ${i.level}) — التالي: ${esc(trunc(i.L[i.level], 110))}</li>`).join('')}</ul>` : '<p>لا مؤشرات عند المستوى 3 فأدنى.</p>'}</div>
      </div>
    </div>`).join('')}
  </section>

  <section class="rpt-page">
    <h2 class="rpt-h">أولويات الرفع مرتبة بالأثر</h2>
    <p>رُتبت الأولويات بمؤشر الأثر (وزن المجال × فجوة المؤشر)، لا بأدنى مستوى فقط؛ فرفع مؤشر في مجال ثقيل الوزن يحرّك النتيجة الكلية أكثر. «الأثر المتوقع» هو زيادة النتيجة الكلية إن رُفع المؤشر درجة واحدة.</p>
    <table class="rpt-table rpt-table-priorities"><thead><tr><th>#</th><th>المؤشر والمجال</th><th>المستوى</th><th>الإجراء</th><th>المالك المقترح</th><th>الأفق</th><th>الأثر المتوقع</th></tr></thead>
    <tbody>${model.priorities.map((p, idx) => `<tr><td>${idx + 1}</td><td><strong>${esc(p.name)}</strong><br><small>${esc(p.domainName)} · وزن ${p.weight}% · ${p.code}</small></td><td>${p.level}</td><td>${esc(p.action)}<br><small>قياس التحقق: ${esc(p.measure)}</small></td><td>${esc(p.owner)}</td><td>${esc(p.horizon)}</td><td>+${fmt(p.gain)} نقطة</td></tr>`).join('')}</tbody></table>
  </section>

  <section class="rpt-page">
    <h2 class="rpt-h">خارطة الطريق</h2>
    ${model.roadmap.map((r) => `<div class="rpt-phase"><h3>${esc(r.phase)}</h3>
      ${r.items.length ? `<ul>${r.items.map((p) => `<li><strong>${esc(p.name)}</strong> (${esc(p.domainName)}) — ${esc(p.owner)} · أثر متوقع +${fmt(p.gain)} نقطة</li>`).join('')}</ul>
      <p class="rpt-note">أثر هذه المرحلة: +${fmt(r.expectedGain)} نقطة من ${r.items.length} أولوية؛ والأثر التراكمي حتى نهاية المرحلة +${fmt(r.cumulativeGain)} نقطة${r.expectedScore !== null ? ` لتصل النتيجة المتوقعة إلى ${fmt(r.expectedScore, 1)}` : ''}، وهو مجموع آثار أولويات الجدول في هذا الأفق وما قبله.</p>`
      : '<p>لا أولويات في هذا الأفق ضمن القائمة الحالية.</p>'}
    </div>`).join('')}
    <p>تُعاد إعادة تقييم المؤشرات المستهدفة بدليل جديد في نهاية كل مرحلة، ولا يُحتسب التحسن إلا بوصف المستوى التالي موثقاً بالدليل والحكم.</p>
  </section>

  <section class="rpt-page rpt-appendix">
    <h2 class="rpt-h">ملحق المنهجية وحدود الحكم</h2>
    <ul class="rpt-method">
      <li><strong>البنية:</strong> 8 مجالات موزونة، 40 معياراً، 160 مؤشراً (هيكل وممارسة ونتائج)، لكل مؤشر بطاقة بوصف مرجعي لستة مستويات.</li>
      <li><strong>الحساب:</strong> مستوى المؤشر 1–6 يحوّل إلى 0–100 بلا تضخيم (المستوى 1 = صفر)، ودرجة المجال متوسط مؤشراته، والنتيجة الكلية مجموع موزون بأوزان المجالات. لا نتيجة كلية قبل اكتمال المؤشرات الـ160، ولا إعادة توزيع عند النقص.</li>
      <li><strong>المستويات:</strong> بداية الطريق أقل من 40، ممارس 40–54، متقن 55–69، التميز 70–84، المدرسة الرائدة 85 فأعلى.</li>
      <li><strong>الدليل والحكم:</strong> لا يصدر التقرير النهائي حتى يوثّق كل مؤشر بدليل وحكم ومبرر؛ القوالب صياغة مساعدة لا دليل.</li>
      <li><strong>بوابة الخطر:</strong> انهيار مؤشرات سلامة/امتثال محددة أو تأكيد المقيّم يمنع منح مستوى تميز مرتفع مهما علت الدرجة، مع توصية خارج الخدمة بخدمة التحليل والإنقاذ.</li>
      <li><strong>النضج والنتائج:</strong> عرضان منفصلان لا يُجمعان في النتيجة: النضج من مؤشرات الهيكل والممارسة، والنتائج من مؤشرات النتائج؛ كل مؤشر يُحسب مرة واحدة في النتيجة الكلية.</li>
      <li><strong>الحدود:</strong> منهجية v1 معتمدة للإطلاق الداخلي وقابلة للمعايرة بعد تقييمات حقيقية؛ ليست شهادة رسمية ولا اعتماداً خارجياً ولا معياراً دولياً. الحكم مبني على الأدلة المقدمة والملاحظة وقت التقييم.</li>
    </ul>
  </section>
</article>`;
}

export function renderAppendixHtml(model, indicators, entries) {
  const byDomain = model.readings.map((d) => ({
    domain: d,
    items: indicators.filter((i) => i.domain === d.code),
  }));
  return `<section class="rpt-page rpt-appendix rpt-appendix-indicators">
    <h2 class="rpt-h">ملحق المؤشرات والأدلة</h2>
    ${byDomain.map(({ domain, items }) => `<h3 class="rpt-h3 rpt-appendix-domain">${esc(domain.name)} — ${domain.score ?? '—'} (وزن ${domain.weight}%)</h3>
    <table class="rpt-table rpt-table-small"><thead><tr><th>الرمز</th><th>المؤشر</th><th>النوع</th><th>المستوى</th><th>الدليل (مختصر)</th><th>الحكم (مختصر)</th></tr></thead>
    <tbody>${items.map((i) => { const e = entries[i.c] || {}; return `<tr><td>${i.c}</td><td>${esc(i.n)}</td><td>${esc(i.t)}</td><td>${e.level ?? '—'}</td><td>${esc(trunc(e.evidence || '—', 80))}</td><td>${esc(trunc(e.judgment || '—', 80))}</td></tr>`; }).join('')}</tbody></table>`).join('')}
  </section>`;
}

export function buildReport({ school, assessment, indicators, domains, result }) {
  const model = buildReportModel({ school, assessment, indicators, domains, result });
  return renderReportHtml(model).replace(/<\/article>$/, renderAppendixHtml(model, indicators, assessment.entries || {}) + '</article>');
}
