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
      level: e.level,
      judgment: e.judgment?.trim() ? e.judgment : judgmentTemplate(ind, e.level),
      evidence: e.evidence?.trim() ? e.evidence : '',
      needsEvidence: !e.evidence?.trim(),
      needsJudgment: !e.judgment?.trim(),
    };
  });
}

// Validate a reviewed proposal set before applying. `generalEvidence` is an
// assessor-written text that fills still-empty evidence fields, allowed only
// with `evidenceConfirmed` (assessor attests it describes actual evidence).
export function validateProposals(proposals, { generalEvidence = '', evidenceConfirmed = false } = {}) {
  const errors = [];
  const ready = [];
  for (const p of proposals) {
    const evidence = p.evidence?.trim() || (evidenceConfirmed ? generalEvidence.trim() : '');
    const judgment = p.judgment?.trim() || '';
    if (!evidence || !judgment) { errors.push(p.code); continue; }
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
