import { test } from 'node:test';
import assert from 'node:assert/strict';
import { entryCount, richestLocal, planUpload, syncStateAfter } from '../src/syncState.js';

const local = {
  schools: [{ id: 's1', name: 'مدرسة الأفق' }],
  assessments: [{ id: 'a1', schoolId: 's1', entries: { 'LG-01-01': { level: 3 }, 'LG-01-02': { level: 4, evidence: 'دليل' } } }],
};

test('local visible and database empty => upload card', () => {
  const plan = planUpload(local, { schools: [], assessments: [] });
  assert.equal(plan.needsUpload, true);
  assert.equal(plan.entries, 2);
  assert.equal(plan.schoolsToCreate.length, 1);
  assert.equal(plan.assessmentsToCreate.length, 1);
});

test('sync failed (remote unknown) => upload offered, never silent', () => {
  const plan = planUpload(local, null);
  assert.equal(plan.needsUpload, true);
  assert.equal(plan.unknownRemote, true);
  const st = syncStateAfter({ ok: false, error: new Error('تعذر الاتصال بقاعدة البيانات (406)') });
  assert.equal(st.state, 'error');
  assert.match(st.message, /406/);
  assert.match(st.message, /لم تُرفع بعد/);
});

test('database already carries the data => no card, no duplication', () => {
  const remote = {
    schools: [{ id: 'db-s1', name: 'مدرسة الأفق' }],
    assessments: [{ id: 'db-a1', schoolId: 'db-s1', entries: { 'LG-01-01': { level: 3 }, 'LG-01-02': { level: 4, evidence: 'دليل' } } }],
  };
  const plan = planUpload(local, remote);
  assert.equal(plan.needsUpload, false);
  assert.equal(plan.schoolsToCreate.length, 0);
  assert.equal(plan.assessmentsToCreate.length, 0);
  assert.equal(syncStateAfter({ ok: true, plan }).state, 'synced');
});

test('same ids in database => matched, nothing recreated on re-press', () => {
  const plan = planUpload(local, local);
  assert.equal(plan.needsUpload, false);
});

test('richest local snapshot wins over an emptied current state', () => {
  const snap = richestLocal({ schools: [], assessments: [] }, local);
  assert.equal(entryCount(snap.assessments), 2);
  const snap2 = richestLocal(local, { schools: [], assessments: [] });
  assert.equal(entryCount(snap2.assessments), 2);
});

test('no local data => no upload card', () => {
  assert.equal(planUpload({ schools: [], assessments: [] }, null).needsUpload, false);
});
