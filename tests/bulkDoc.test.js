import { test } from 'node:test';
import assert from 'node:assert/strict';
import { groupUndocumented, buildProposals, validateProposals, applyProposals } from '../src/bulkDoc.js';
import { scoreAssessment } from '../src/scoring.js';

const inds = [
  { c: 'A-1', n: 'مؤشر أ', domain: 'A', domainName: 'مجال أ', domainWeight: 50, t: 'هيكل', L: ['١','٢','٣','٤','٥','٦'] },
  { c: 'A-2', n: 'مؤشر ب', domain: 'A', domainName: 'مجال أ', domainWeight: 50, t: 'ممارسة', L: ['١','٢','٣','٤','٥','٦'] },
  { c: 'B-1', n: 'مؤشر ج', domain: 'B', domainName: 'مجال ب', domainWeight: 50, t: 'نتائج', L: ['١','٢','٣','٤','٥','٦'] },
];

test('groups undocumented by domain then level, skips documented and unrated', () => {
  const entries = {
    'A-1': { level: 3 },
    'A-2': { level: 3, evidence: 'دليل', judgment: 'حكم' },
    'B-1': { level: 5, evidence: 'دليل فقط' },
  };
  const g = groupUndocumented(inds, entries);
  assert.equal(g.length, 2);
  assert.equal(g[0].levels[0].items[0].c, 'A-1');
  assert.equal(g[1].levels[0].level, 5);
});

test('proposals preserve existing text and template only the missing side', () => {
  const entries = { 'A-1': { level: 4, evidence: 'محضر اجتماع 12/1' }, 'B-1': { level: 2, judgment: 'حكمي الخاص' } };
  const p = buildProposals(inds, entries);
  assert.equal(p[0].evidence, 'محضر اجتماع 12/1');
  assert.match(p[0].judgment, /المستوى 4/);
  assert.equal(p[1].judgment, 'حكمي الخاص');
  assert.equal(p[1].evidence, '');
});

test('general evidence requires explicit confirmation', () => {
  const p = buildProposals(inds, { 'A-1': { level: 3 } });
  const no = validateProposals(p, { generalEvidence: 'وثائق معتمدة', evidenceConfirmed: false });
  assert.deepEqual(no.incomplete, ['A-1']);
  const yes = validateProposals(p, { generalEvidence: 'وثائق معتمدة', evidenceConfirmed: true });
  assert.equal(yes.ready.length, 1);
  assert.equal(yes.ready[0].evidence, 'وثائق معتمدة');
});

test('applying proposals completes documentation and unblocks report only when all done', () => {
  const entries = { 'A-1': { level: 3 }, 'A-2': { level: 4 }, 'B-1': { level: 5 } };
  assert.equal(scoreAssessment(inds, entries).reportable, false);
  const { ready } = validateProposals(buildProposals(inds, entries),
    { generalEvidence: 'شواهد موثقة', evidenceConfirmed: true });
  const next = applyProposals(entries, ready);
  assert.equal(next['A-1'].level, 3);
  assert.equal(scoreAssessment(inds, next, { declaration: { confirmed: true } }).reportable, true);
});

import { domainEvidenceSession, fillDomainEvidence, validateDomainEvidence, DOMAIN_EVIDENCE_TEMPLATE } from '../src/bulkDoc.js';
import { DOMAINS, INDICATORS } from '../src/data.js';

test('domain session orders eight domains by weight, student results first', () => {
  const entries = {};
  for (const i of INDICATORS) entries[i.c] = { level: 3 };
  const s = domainEvidenceSession(DOMAINS, INDICATORS, entries);
  assert.equal(s.length, 8);
  assert.equal(s[0].domain, 'SS');
  assert.equal(s[0].weight, 20);
  assert.equal(s[0].count, 20);
  assert.deepEqual(s.map((x) => x.weight), [20, 15, 15, 15, 10, 10, 10, 5]);
  assert.ok(s.every((x) => x.hint && x.template.includes('[اسم المستند/السجل]')));
});

test('domain fill touches only empty evidence of selected indicators in that domain', () => {
  const items = [
    { code: 'SS-1', evidence: '' },
    { code: 'SS-2', evidence: 'دليل موجود' },
    { code: 'SS-3', evidence: '' },
    { code: 'LG-1', evidence: '' },
  ];
  const out = fillDomainEvidence(items, ['SS-1', 'SS-2', 'SS-3'], ['SS-1', 'SS-2', 'LG-1'], 'دليل المجال');
  assert.equal(out[0].evidence, 'دليل المجال');
  assert.equal(out[1].evidence, 'دليل موجود');
  assert.equal(out[2].evidence, ''); // deselected
  assert.equal(out[3].evidence, ''); // other domain
});

test('unfilled brackets and missing domain confirmation block application', () => {
  assert.equal(validateDomainEvidence(DOMAIN_EVIDENCE_TEMPLATE, true).ok, false);
  assert.equal(validateDomainEvidence('اطلعت على كشف النتائج بتاريخ 1/12 عن فصل، ووجدت 92%', false).ok, false);
  assert.equal(validateDomainEvidence('اطلعت على كشف النتائج بتاريخ 1/12 عن فصل، ووجدت 92%', true).ok, true);
  const p = [{ code: 'SS-1', domain: 'SS', judgment: 'حكم', evidence: DOMAIN_EVIDENCE_TEMPLATE }];
  assert.deepEqual(validateProposals(p, { domainEvidence: { SS: { text: DOMAIN_EVIDENCE_TEMPLATE, confirmed: true } } }).incomplete, ['SS-1']);
  const filled = [{ code: 'SS-1', domain: 'SS', judgment: 'حكم', evidence: 'دليل فعلي موثق' }];
  assert.deepEqual(validateProposals(filled, { domainEvidence: { SS: { text: 'دليل فعلي موثق', confirmed: false } } }).incomplete, ['SS-1']);
  assert.equal(validateProposals(filled, { domainEvidence: { SS: { text: 'دليل فعلي موثق', confirmed: true } } }).ready.length, 1);
  const empty = [{ code: 'SS-1', domain: 'SS', judgment: 'حكم', evidence: '' }];
  assert.deepEqual(validateProposals(empty, { domainEvidence: { SS: { text: 'دليل فعلي موثق', confirmed: false } } }).incomplete, ['SS-1']);
});

test('domain evidence application never changes levels', () => {
  const entries = { 'A-1': { level: 2, dangerGate: true }, 'B-1': { level: 6 } };
  const proposals = buildProposals(inds, entries);
  const { ready } = validateProposals(proposals, {
    domainEvidence: { A: { text: 'دليل أ موثق', confirmed: true }, B: { text: 'دليل ب موثق', confirmed: true } },
  });
  const next = applyProposals(entries, ready);
  assert.equal(next['A-1'].level, 2);
  assert.equal(next['A-1'].dangerGate, true);
  assert.equal(next['B-1'].level, 6);
});
