import test from 'node:test';
import assert from 'node:assert/strict';
import { DOMAINS, INDICATORS } from '../src/data.js';
import { scoreAssessment } from '../src/scoring.js';
import {
  assessmentState, expiryInfo, dashboardRows, summarizeDashboard,
  filterRows, followUpItems, followUpSummary, dashboardAlerts,
} from '../src/dashboard.js';

const entriesAt = (level, documented = true) => Object.fromEntries(
  INDICATORS.map((i) => [i.c, {
    level,
    evidence: documented ? `سجل موثق للمؤشر ${i.c} عن فترة كافية برقم محدد` : '',
    judgment: documented ? 'حكم مبرر بمقارنة الدليل بوصف المستوى' : '',
  }]));
const confirmed = { confirmed: true, knownRisk: false, note: '', at: '2026-12-27T00:00:00Z' };

test('assessment states flow: incomplete, documentation, declaration, issuable', () => {
  const partial = scoreAssessment(INDICATORS, { [INDICATORS[0].c]: { level: 4 } });
  assert.equal(assessmentState(partial, null).key, 'incomplete');
  const undocumented = scoreAssessment(INDICATORS, entriesAt(4, false));
  assert.equal(assessmentState(undocumented, confirmed).key, 'documentation');
  const documented = scoreAssessment(INDICATORS, entriesAt(4), { declaration: confirmed });
  assert.equal(assessmentState(documented, null).key, 'declaration');
  assert.equal(assessmentState(documented, confirmed).key, 'issuable');
  const dangerEntries = entriesAt(5);
  dangerEntries['RT-02-03'] = { ...dangerEntries['RT-02-03'], level: 1 };
  const danger = scoreAssessment(INDICATORS, dangerEntries, { declaration: confirmed });
  assert.equal(assessmentState(danger, confirmed).key, 'danger');
});

test('expiry warns 60 days before and after the one-year validity', () => {
  assert.equal(expiryInfo('2026-12-26', '2026-12-27').level, 'ok');
  assert.equal(expiryInfo('2026-12-26', '2027-11-15').level, 'soon');
  assert.equal(expiryInfo('2026-12-26', '2027-12-27').level, 'expired');
  assert.equal(expiryInfo('2026-12-26', '2027-12-27').validUntil, '2027-12-26');
});

function fixture() {
  const schools = [
    { id: 's1', name: 'مدارس حقيقية أ', city: 'الرياض', students: 500 },
    { id: 's2', name: 'مدرسة النور الافتراضية — بيانات تجريبية', city: 'الرياض', students: 850 },
  ];
  const assessments = [
    { id: 'a1', schoolId: 's1', date: '2026-12-20', declaration: confirmed,
      entries: Object.fromEntries(INDICATORS.map((i, idx) => [i.c, {
        level: idx % 8 === 0 ? 2 : 4,
        evidence: `سجل موثق للمؤشر ${i.c} عن فترة كافية برقم محدد`,
        judgment: 'حكم مبرر بمقارنة الدليل بوصف المستوى',
      }])) },
    { id: 'a2', schoolId: 's2', date: '2026-12-26', entries: entriesAt(6), declaration: confirmed },
  ];
  return { schools, rows: dashboardRows(schools, assessments, INDICATORS, scoreAssessment, '2026-12-27') };
}

test('dashboard counts and average split real from virtual', () => {
  const { schools, rows } = fixture();
  const s = summarizeDashboard(schools, rows);
  assert.deepEqual(s.institutions, { total: 2, real: 1, virtual: 1 });
  assert.deepEqual(s.assessments, { total: 2, real: 1, virtual: 1 });
  assert.equal(s.issuable, 1);
  // Real school scores 55; virtual at level 6 = 100. The headline
  // average must stay 55, never inflated by the demo.
  assert.equal(s.averageOverall, 55);
  assert.equal(s.averageVirtual, 100);
  assert.equal(s.bandDistribution['متقن'], 1);
  assert.equal(s.bandDistribution['المدرسة الرائدة'], 0);
  assert.equal(s.bandDistributionVirtual['المدرسة الرائدة'], 1);
});

test('global search matches name, city, state, band and virtual flag', () => {
  const { rows } = fixture();
  assert.equal(filterRows(rows, { query: 'النور' }).length, 1);
  assert.equal(filterRows(rows, { query: 'الرياض' }).length, 2);
  assert.equal(filterRows(rows, { query: 'قابل للإصدار' }).length, 2);
  assert.equal(filterRows(rows, { query: 'افتراضي' }).length, 1);
  assert.equal(filterRows(rows, { band: 'متقن' }).length, 1);
  assert.equal(filterRows(rows, { state: 'issuable' }).length, 2);
});

test('follow-up items are due-first and virtual due never counts as real', () => {
  const { rows } = fixture();
  const items = followUpItems(rows, INDICATORS, '2027-06-01');
  assert.ok(items.length > 0);
  const s = followUpSummary(items);
  assert.ok(s.due > 0, '90-day items of the real school are due by June');
  assert.equal(s.virtualDue, 0, 'virtual school at level 6 has no priorities');
  const firstDue = items.findIndex((i) => i.status.key !== 'due');
  assert.ok(items.slice(0, firstDue === -1 ? items.length : firstDue)
    .every((i) => i.status.key === 'due'));
});

test('alerts cover expiry and declaration, real schools only', () => {
  const schools = [{ id: 's1', name: 'مدارس حقيقية أ' }, { id: 's2', name: 'مدرسة افتراضية' }];
  const assessments = [
    { id: 'a1', schoolId: 's1', date: '2025-12-01', entries: entriesAt(4), declaration: confirmed },
    { id: 'a2', schoolId: 's2', date: '2025-12-01', entries: entriesAt(4), declaration: null },
  ];
  const rows = dashboardRows(schools, assessments, INDICATORS, scoreAssessment, '2026-12-27');
  const alerts = dashboardAlerts(rows);
  assert.equal(alerts.length, 1);
  assert.equal(alerts[0].kind, 'expired');
  assert.match(alerts[0].text, /مدارس حقيقية أ/);
});
