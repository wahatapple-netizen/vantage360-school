// Bulk documentation helper — methodology guardrails:
// Templates are wording aids only, never evidence. Nothing here applies
// anything by itself: proposals must be previewed and explicitly approved
// by the assessor, and a general evidence text may only be used when the
// assessor confirms it describes the actual evidence. The report stays
// blocked by scoring.js until every indicator has evidence + judgment.

export const isDocumented = (e) => Boolean(e?.evidence?.trim() && e?.judgment?.trim());

export function undocumented(indicators, entries) {
  return indicators.filter((i) => entries[i.c]?.level && !isDocumented(entries[i.c]));
}

export function judgmentTemplate(indicator, level) {
  const descriptor = indicator.L[level - 1] || '';
  return `الحكم بالمستوى ${level} لأن الحالة المرصودة في «${indicator.n}» تطابق وصف هذا المستوى: ${descriptor}`;
}

// Group undocumented indicators by domain, then by level, preserving the
// indicator order of the methodology.
export function groupUndocumented(indicators, entries) {
  const groups = [];
  for (const ind of undocumented(indicators, entries)) {
    const level = entries[ind.c].level;
    let domain = groups.find((g) => g.domain === ind.domain);
    if (!domain) { domain = { domain: ind.domain, domainName: ind.domainName, levels: [] }; groups.push(domain); }
    let bucket = domain.levels.find((b) => b.level === level);
    if (!bucket) { bucket = { level, items: [] }; domain.levels.push(bucket); }
    bucket.items.push(ind);
  }
  for (const g of groups) g.levels.sort((x, y) => x.level - y.level);
  return groups;
}

// Build editable proposals. Existing evidence/judgment are preserved as-is;
// only the missing side gets a template suggestion.
export function buildProposals(indicators, entries) {
  return undocumented(indicators, entries).map((ind) => {
    const e = entries[ind.c];
    return {
      code: ind.c,
      domain: ind.domain,
      domainName: ind.domainName,
      level: e.level,
      judgment: e.judgment?.trim() ? e.judgment : judgmentTemplate(ind, e.level),
      evidence: e.evidence?.trim() ? e.evidence : '',
      needsEvidence: !e.evidence?.trim(),
      needsJudgment: !e.judgment?.trim(),
    };
  });
}

// Validate a reviewed proposal set before applying. Evidence with unfilled
// template brackets is never ready. `domainEvidence` maps a domain code to
// { text, confirmed }: its text fills still-empty evidence fields of that
// domain only, and only with that domain's explicit confirmation; evidence
// copied from a domain text likewise requires that domain's confirmation.
// `generalEvidence` is kept for backward compatibility under the same rules.
export function validateProposals(proposals, { generalEvidence = '', evidenceConfirmed = false, domainEvidence = {} } = {}) {
  const errors = [];
  const ready = [];
  for (const p of proposals) {
    const dom = domainEvidence[p.domain] || {};
    const domText = String(dom.text || '').trim();
    let evidence = p.evidence?.trim() || '';
    if (evidence && domText && evidence === domText && !dom.confirmed) evidence = '';
    if (!evidence && domText && dom.confirmed) evidence = domText;
    if (!evidence && evidenceConfirmed) evidence = generalEvidence.trim();
    const judgment = p.judgment?.trim() || '';
    if (!evidence || hasUnfilledTemplate(evidence) || !judgment) { errors.push(p.code); continue; }
    ready.push({ code: p.code, evidence, judgment });
  }
  return { ready, incomplete: errors };
}

// Apply approved proposals to entries (pure: returns new entries object).
// Levels and danger gates are never touched.
export function applyProposals(entries, ready) {
  const next = { ...entries };
  for (const p of ready) next[p.code] = { ...next[p.code], evidence: p.evidence, judgment: p.judgment };
  return next;
}

// --- Domain evidence session (eight domains, ordered by weight) ---
// One evidence statement per domain, written by the assessor from a source
// they actually inspected. The template is phrasing only: unfilled brackets
// can never be applied, and each domain needs its own explicit confirmation.
export const DOMAIN_EVIDENCE_TEMPLATE =
  'اطلعت على [اسم المستند/السجل] بتاريخ [ ] عن فترة [ ]، ووجدت [الرقم أو الملاحظة المحددة]، وهو ما بُني عليه مستوى مؤشرات هذا المجال، عدا المؤشرات المعدّلة فردياً.';

export const DOMAIN_EVIDENCE_HINTS = {
  SS: 'كشف نتائج/نسب نجاح لفترة محددة، أو سجل متابعة طالب',
  LG: 'خطة تشغيلية معتمدة، محاضر اجتماعات قيادة، هيكل مسؤوليات',
  EO: 'خطط دروس/زيارات صفية/جداول متابعة مناهج',
  PC: 'ملفات توظيف وتقييم أداء وخطط تطوير مهني',
  IT: 'خطة تحسين موثقة ومؤشرات متابعتها',
  RT: 'سجل أصول/أنظمة مستخدمة فعلياً لا عقود شراء فقط',
  RI: 'تقارير نتائج دورية مقارنة بفترات سابقة',
  PA: 'اتفاقيات/محاضر لقاءات أولياء أمور وشركاء',
};

export const hasUnfilledTemplate = (text) => /\[|\]|_{3,}/.test(String(text || ''));

// Domains sorted by weight descending (stable for equal weights), each with
// its undocumented-indicator count and codes, hint and editable template.
export function domainEvidenceSession(domains, indicators, entries) {
  const missing = undocumented(indicators, entries);
  return domains
    .map((d, idx) => ({ d, idx }))
    .sort((x, y) => (y.d.weight - x.d.weight) || (x.idx - y.idx))
    .map(({ d }) => {
      const items = missing.filter((i) => i.domain === d.code);
      return {
        domain: d.code, domainName: d.name, weight: d.weight,
        hint: DOMAIN_EVIDENCE_HINTS[d.code] || '',
        template: DOMAIN_EVIDENCE_TEMPLATE,
        count: items.length, codes: items.map((i) => i.c),
      };
    });
}

// Fill only empty evidence fields of selected indicators in one domain.
// Existing text, other domains and deselected indicators are untouched.
export function fillDomainEvidence(items, domainCodes, selectedCodes, text) {
  const inDomain = new Set(domainCodes);
  const selected = new Set(selectedCodes);
  const value = String(text || '').trim();
  return items.map((p) =>
    inDomain.has(p.code) && selected.has(p.code) && !p.evidence?.trim()
      ? { ...p, evidence: value }
      : p);
}

export function validateDomainEvidence(text, confirmed) {
  const errors = [];
  if (!String(text || '').trim()) errors.push('empty');
  else if (hasUnfilledTemplate(text)) errors.push('unfilled-template');
  if (!confirmed) errors.push('unconfirmed');
  return { ok: errors.length === 0, errors };
}
