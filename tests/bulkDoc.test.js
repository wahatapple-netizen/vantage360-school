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
  assert.equal(scoreAssessment(inds, next).reportable, true);
});
