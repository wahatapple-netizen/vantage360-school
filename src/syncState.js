// Sync/import decision logic — pure and testable.
// Local pilot data must never be silently treated as saved in the database,
// and a failed sync must surface as an explicit state, never as silence.

export const entryCount = (list) => (list || []).reduce(
  (n, a) => n + Object.values(a.entries || {}).filter((e) => e.level || e.evidence || e.judgment).length, 0);

const normName = (s) => String(s || '').trim().replace(/\s+/g, ' ').toLowerCase();

// The richest local snapshot: current local state or the pre-sync backup,
// whichever carries more entries (ties keep current, which is what user sees).
export function richestLocal(current, backup) {
  const cur = { schools: current?.schools || [], assessments: current?.assessments || [] };
  if (!backup) return cur;
  const bak = { schools: backup.schools || [], assessments: backup.assessments || [] };
  return entryCount(bak.assessments) > entryCount(cur.assessments) ? bak : cur;
}

// Decide whether local data still needs uploading.
// remote === null means database state is UNKNOWN (sync failed): any local
// school/assessment/entry is unconfirmed and must offer upload + warning.
// When remote is known, match schools by id or name and assessments by id,
// or by matched school carrying at least as many entries (already uploaded
// under a database id), so re-pressing upload never duplicates.
export function planUpload(local, remote) {
  const schools = local?.schools || [];
  const assessments = local?.assessments || [];
  const entries = entryCount(assessments);
  if (!schools.length && !assessments.length)
    return { needsUpload: false, entries: 0, schoolsToCreate: [], assessmentsToCreate: [], schoolMap: {}, reason: 'no-local-data' };

  if (!remote)
    return {
      needsUpload: true, entries, unknownRemote: true,
      schoolsToCreate: schools, assessmentsToCreate: assessments,
      schoolMap: {}, reason: 'remote-unknown',
    };

  const remoteSchools = remote.schools || [];
  const remoteAssessments = remote.assessments || [];
  const schoolMap = {};
  const schoolsToCreate = [];
  for (const s of schools) {
    const match = remoteSchools.find((r) => r.id === s.id)
      || remoteSchools.find((r) => normName(r.name) === normName(s.name));
    if (match) schoolMap[s.id] = match.id;
    else schoolsToCreate.push(s);
  }
  const assessmentsToCreate = [];
  for (const a of assessments) {
    const byId = remoteAssessments.find((r) => r.id === a.id);
    if (byId) continue;
    const mappedSchool = schoolMap[a.schoolId];
    const alreadyThere = mappedSchool && remoteAssessments.some(
      (r) => r.schoolId === mappedSchool && entryCount([r]) >= entryCount([a]) && entryCount([a]) > 0);
    if (!alreadyThere) assessmentsToCreate.push(a);
  }
  const needsUpload = schoolsToCreate.length > 0 || assessmentsToCreate.length > 0;
  return {
    needsUpload, entries, unknownRemote: false,
    schoolsToCreate, assessmentsToCreate, schoolMap,
    reason: needsUpload ? 'local-not-in-db' : 'already-in-db',
  };
}

// UI state from a sync attempt. Failure is a visible state with a reason.
export function syncStateAfter({ ok, error, plan }) {
  if (!ok)
    return { state: 'error', message: `تعذرت المزامنة مع قاعدة البيانات: ${error?.message || error || 'سبب غير معروف'} — بياناتك المحلية محفوظة في هذا المتصفح ولم تُرفع بعد.` };
  if (plan?.needsUpload)
    return { state: 'local-only', message: 'بيانات محلية غير محفوظة في القاعدة بعد.' };
  return { state: 'synced', message: 'محفوظ في القاعدة.' };
}
