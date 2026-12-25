import { test } from 'node:test';
import assert from 'node:assert/strict';
import { INDICATORS } from '../src/data.js';
import { levelScore, scoreAssessment } from '../src/scoring.js';

const fill = (level, extra = {}) => Object.fromEntries(INDICATORS.map((i) => [i.c, { level, evidence: 'دليل بمرجع وطني موثق', judgment: 'حكم', ...extra }]));

test('160 indicators, 8 domains, 40 standards', () => {
  assert.equal(INDICATORS.length, 160);
  assert.equal(new Set(INDICATORS.map((i) => i.domain)).size, 8);
  assert.equal(new Set(INDICATORS.map((i) => i.standard)).size, 40);
});
test('no inflation: level 1 is 0, level 6 is 100', () => {
  assert.equal(levelScore(1), 0); assert.equal(levelScore(6), 100);
});
test('complete excellent case scores 100 and is reportable', () => {
  const r = scoreAssessment(INDICATORS, fill(6));
  assert.equal(r.overall, 100); assert.equal(r.reportable, true); assert.equal(r.band, 'تميز متقدم');
});
test('partial assessment never renormalizes into an overall score', () => {
  const entries = fill(6); delete entries[INDICATORS[0].c];
  const r = scoreAssessment(INDICATORS, entries);
  assert.equal(r.overall, null); assert.equal(r.reportable, false);
});
test('missing evidence or judgment blocks the report', () => {
  const entries = fill(5); entries[INDICATORS[3].c].evidence = '';
  const r = scoreAssessment(INDICATORS, entries);
  assert.equal(r.reportable, false); assert.ok(r.blockers.length);
});
test('danger gate caps excellence and refers out to rescue service', () => {
  const entries = fill(6); entries[INDICATORS[0].c].dangerGate = true;
  const r = scoreAssessment(INDICATORS, entries);
  assert.match(r.band, /بوابة خطر/); assert.match(r.band, /من خارج الخدمة/);
});
test('contrasting cases diverge radically', () => {
  assert.equal(scoreAssessment(INDICATORS, fill(1)).overall, 0);
  assert.ok(scoreAssessment(INDICATORS, fill(2)).overall < scoreAssessment(INDICATORS, fill(5)).overall);
});
test('gaps carry owner, horizon and verification measure', () => {
  const r = scoreAssessment(INDICATORS, fill(2));
  assert.ok(r.gaps.length && r.gaps.every((g) => g.owner && g.horizon && g.measure));
});
