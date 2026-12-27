import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DOMAINS, INDICATORS } from '../src/data.js';
import { scoreAssessment, SAFETY_GATE_INDICATORS } from '../src/scoring.js';

const hash = (s) => [...s].reduce((a, c) => (a * 31 + c.charCodeAt(0)) >>> 0, 7);
const mk = (fn) => Object.fromEntries(INDICATORS.map((i) => [i.c, {
  level: fn(i),
  evidence: i.c === 'SS-01-04' ? 'مرجع وطني موثق' : 'دليل افتراضي موثق',
  judgment: 'حكم افتراضي مبرر',
}]));

test('structure: weights sum to 100, 20 indicators per domain, 4 per standard', () => {
  assert.equal(DOMAINS.reduce((a, d) => a + d.weight, 0), 100);
  for (const d of DOMAINS) {
    assert.equal(INDICATORS.filter((i) => i.domain === d.code).length, 20, d.code);
    assert.equal(d.stds.length, 5, d.code);
    for (const s of d.stds) assert.equal(s.inds.length, 4, s.code);
  }
});

test('all 160 cards present in-app with six distinct reference descriptors', () => {
  for (const i of INDICATORS) {
    assert.ok(i.card.includes(i.c), i.c);
    assert.ok(i.card.length > 500, i.c);
    assert.equal(i.L.length, 6, i.c);
    assert.equal(new Set(i.L).size, 6, i.c);
    assert.ok(i.L.every((l) => l.trim().length > 2), i.c);
  }
  assert.equal(new Set(INDICATORS.map((i) => i.c)).size, 160);
  assert.equal(new Set(INDICATORS.map((i) => i.n)).size, 160, 'no duplicated indicator names');
});

test('synthetic cohort diverges radically and bands follow the score', () => {
  const excellent = scoreAssessment(INDICATORS, mk((i) => 5 + (hash(i.c) % 2)), { declaration: { confirmed: true } });
  const medium = scoreAssessment(INDICATORS, mk((i) => 3 + (hash(i.c) % 2)), { declaration: { confirmed: true } });
  const weak = scoreAssessment(INDICATORS, mk((i) => 1 + (hash(i.c) % 2)));
  assert.equal(excellent.overall, 90); assert.equal(excellent.band, 'المدرسة الرائدة');
  assert.equal(medium.overall, 50); assert.equal(medium.band, 'ممارس');
  assert.equal(weak.overall, 10); assert.match(weak.band, /بوابة خطر/); // weak safety indicators breach the gate
  assert.ok(excellent.reportable && medium.reportable);
});

test('collapsed safety caps excellence even without a manual flag', () => {
  const entries = mk(() => 6);
  entries['RT-02-03'].level = 1;
  entries['LG-04-04'].level = 1;
  const r = scoreAssessment(INDICATORS, entries);
  assert.equal(r.dangerGate, true);
  assert.match(r.band, /بوابة خطر/);
  assert.ok(r.dangerCauses.some((c) => c.startsWith('RT-02-03')));
  assert.ok(r.dangerCauses.some((c) => c.startsWith('LG-04-04')));
  for (const code of Object.keys(SAFETY_GATE_INDICATORS)) {
    const e = mk(() => 6); e[code].level = 1;
    assert.equal(scoreAssessment(INDICATORS, e).dangerGate, true, code);
  }
});

test('SS-01-04 above level 4 needs a named external reference', () => {
  const entries = mk(() => 6);
  entries['SS-01-04'].evidence = 'نتائج داخلية فقط';
  const blocked = scoreAssessment(INDICATORS, entries);
  assert.equal(blocked.reportable, false);
  assert.ok(blocked.blockers.some((b) => b.includes('SS-01-04')));
  entries['SS-01-04'].evidence = 'مقارنة بمرجع وطني موثق بتاريخه';
  assert.equal(scoreAssessment(INDICATORS, entries, { declaration: { confirmed: true } }).reportable, true);
});

test('raising any single indicator never lowers the overall score', () => {
  const base = mk((i) => 3 + (hash(i.c) % 2));
  const baseOverall = scoreAssessment(INDICATORS, base).overall;
  for (const i of INDICATORS) {
    const e = structuredClone(base);
    e[i.c].level = Math.min(6, e[i.c].level + 1);
    assert.ok(scoreAssessment(INDICATORS, e).overall >= baseOverall, i.c);
  }
});

test('results without practice cannot masquerade as maturity', () => {
  const r = scoreAssessment(INDICATORS, mk((i) => (i.t === 'نتائج' ? 6 : 1)));
  assert.equal(r.results, 100);
  assert.equal(r.maturity, 0);
  assert.ok(r.overall <= 25);
});

test('every card carries the program descriptors verbatim as governing text', () => {
  for (const i of INDICATORS) {
    assert.ok(i.card.includes('أوصاف المستويات المعتمدة في البرنامج'), i.c);
    for (const l of i.L) assert.ok(i.card.includes(l), `${i.c}: ${l}`);
  }
});
