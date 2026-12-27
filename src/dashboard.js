// VANTAGE 360 assessor dashboard logic (pure, testable).
// Counts never mix virtual/demo cases into the real numbers silently:
// every total is reported split real vs virtual, and the headline
// average is the real one.
import { validUntil } from './scoring.js';
import { rankedPriorities } from './report.js';
import { followUpStatus } from './portal.js';

export const BAND_NAMES = ['ناشئ', 'ممارس', 'متقن', 'التميز', 'المدرسة الرائدة'];

// Explicit owner-set flag governs; the name pattern is only a legacy
// fallback for demo schools created before the flag existed.
export const isVirtualSchool = (school) =>
  school?.isVirtual === true || school?.is_virtual === true
  || /افتراضي|تجريبي/.test(school?.name || '');

// One plain state per assessment, in the order work actually flows:
// rate everything, document everything, confirm safety, then issue.
// A breached danger gate is its own state and never reads as issuable.
export function assessmentState(result, declaration) {
  if (!result || result.completeness < 100)
    return { key: 'incomplete', label: 'غير مكتمل' };
  if (result.evidenceRate < 100)
    return { key: 'documentation', label: 'بانتظار توثيق' };
  if (result.dangerGate)
    return { key: 'danger', label: 'مقيّد ببوابة خطر' };
  if (!declaration?.confirmed)
    return { key: 'declaration', label: 'بانتظار تأكيد مقيّم' };
  return { key: 'issuable', label: 'قابل للإصدار' };
}

// Level validity is one year from the assessment date; warn from 60
// days before expiry so re-assessment is scheduled, not discovered late.
export function expiryInfo(dateStr, todayStr) {
  const until = validUntil(dateStr);
  if (!until) return { validUntil: null, daysLeft: null, level: 'unknown', label: '—' };
  const today = todayStr || new Date().toISOString().slice(0, 10);
  const daysLeft = Math.round((Date.parse(until) - Date.parse(today)) / 86400000);
  if (daysLeft < 0)
    return { validUntil: until, daysLeft, level: 'expired', label: `انتهت صلاحية المستوى في ${until} — يلزم إعادة تقييم` };
  if (daysLeft <= 60)
    return { validUntil: until, daysLeft, level: 'soon', label: `تنتهي صلاحية المستوى في ${until} (بعد ${daysLeft} يوماً)` };
  return { validUntil: until, daysLeft, level: 'ok', label: `صالح حتى ${until}` };
}

export function dashboardRows(schools, assessments, indicators, scoreFn, todayStr) {
  const schoolById = Object.fromEntries((schools || []).map((s) => [s.id, s]));
  return (assessments || []).map((a) => {
    const school = schoolById[a.schoolId] || { id: a.schoolId, name: 'مؤسسة غير معروفة' };
    const result = scoreFn(indicators, a.entries || {}, { declaration: a.declaration });
    return {
      school, assessment: a, result,
      virtual: isVirtualSchool(school),
      state: assessmentState(result, a.declaration),
      expiry: expiryInfo(a.date, todayStr),
    };
  }).sort((x, y) => String(y.assessment.date || '').localeCompare(String(x.assessment.date || '')));
}

const avg = (nums) => (nums.length ? Math.round((nums.reduce((a, b) => a + b, 0) / nums.length) * 10) / 10 : null);

export function summarizeDashboard(schools, rows) {
  const real = rows.filter((r) => !r.virtual);
  const virtual = rows.filter((r) => r.virtual);
  const countState = (list, key) => list.filter((r) => r.state.key === key).length;
  const distribution = (list) => Object.fromEntries(
    BAND_NAMES.map((b) => [b, list.filter((r) => r.result.band === b).length]));
  return {
    institutions: {
      total: (schools || []).length,
      real: (schools || []).filter((s) => !isVirtualSchool(s)).length,
      virtual: (schools || []).filter((s) => isVirtualSchool(s)).length,
    },
    assessments: { total: rows.length, real: real.length, virtual: virtual.length },
    issuable: countState(real, 'issuable'),
    documentation: countState(real, 'documentation'),
    incomplete: countState(real, 'incomplete'),
    declaration: countState(real, 'declaration'),
    danger: countState(real, 'danger'),
    // Headline average is real schools only; virtual average is kept
    // separate so demo data can never inflate the portfolio figure.
    averageOverall: avg(real.map((r) => r.result.overall).filter((n) => n !== null && n !== undefined)),
    averageVirtual: avg(virtual.map((r) => r.result.overall).filter((n) => n !== null && n !== undefined)),
    bandDistribution: distribution(real),
    bandDistributionVirtual: distribution(virtual),
    expiringSoon: real.filter((r) => r.expiry.level === 'soon' || r.expiry.level === 'expired').length,
  };
}

// Global search: name, city, state, band or date — one box, no syntax
// for the assessor to learn.
export function filterRows(rows, { query = '', state = '', band = '' } = {}) {
  const q = String(query).trim();
  const haystack = (r) => [r.school.name, r.school.city, r.state.label,
    r.result.band, r.assessment.date, r.virtual ? 'افتراضي تجريبي' : 'حقيقي']
    .filter(Boolean).join(' ');
  return rows.filter((r) =>
    (!q || haystack(r).includes(q))
    && (!state || r.state.key === state)
    && (!band || r.result.band === band));
}

// Improvement-plan follow-up across the portfolio: every priority of
// every completed assessment, due items first. Virtual items are kept
// and flagged, never counted into the real due totals.
export function followUpItems(rows, indicators, todayStr) {
  const order = { due: 0, soon: 1, planned: 2 };
  const items = [];
  for (const r of rows) {
    if (r.result.overall === null) continue;
    for (const p of rankedPriorities(indicators, r.assessment.entries || {}, 15)) {
      items.push({
        school: r.school, assessmentId: r.assessment.id, virtual: r.virtual,
        name: p.name, domainName: p.domainName, horizon: p.horizon,
        owner: p.owner, measure: p.measure,
        status: followUpStatus(r.assessment.date, p.horizon, todayStr),
      });
    }
  }
  return items.sort((a, b) => (order[a.status.key] - order[b.status.key])
    || String(a.status.due || '').localeCompare(String(b.status.due || '')));
}

export function followUpSummary(items) {
  const real = items.filter((i) => !i.virtual);
  const count = (list, key) => list.filter((i) => i.status.key === key).length;
  return {
    due: count(real, 'due'), soon: count(real, 'soon'), planned: count(real, 'planned'),
    virtualDue: count(items.filter((i) => i.virtual), 'due'),
  };
}

// Alerts worth acting on now, real schools only: expiring/expired
// level validity, breached danger gates, missing assessor confirmation.
export function dashboardAlerts(rows) {
  const alerts = [];
  for (const r of rows) {
    if (r.virtual) continue;
    if (r.result.overall !== null && r.expiry.level === 'expired')
      alerts.push({ kind: 'expired', assessmentId: r.assessment.id, text: `${r.school.name}: ${r.expiry.label}` });
    else if (r.result.overall !== null && r.expiry.level === 'soon')
      alerts.push({ kind: 'soon', assessmentId: r.assessment.id, text: `${r.school.name}: ${r.expiry.label} — جدوِل إعادة التقييم` });
    if (r.state.key === 'danger')
      alerts.push({ kind: 'danger', assessmentId: r.assessment.id, text: `${r.school.name}: بوابة خطر مخترقة — لا مستوى مرتفع ولا شهادة قبل المعالجة` });
    if (r.state.key === 'declaration')
      alerts.push({ kind: 'declaration', assessmentId: r.assessment.id, text: `${r.school.name}: التقييم والتوثيق مكتملان وبانتظار تأكيد المقيّم للإصدار` });
  }
  const order = { danger: 0, expired: 1, soon: 2, declaration: 3 };
  return alerts.sort((a, b) => order[a.kind] - order[b.kind]);
}
