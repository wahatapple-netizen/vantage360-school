// Supabase REST data layer for the separate vantage360 schema.
// Falls back to browser-local pilot storage when no project is configured.
import { sessionFromAuth } from './session.js';

let config = null;

// Read a response body as text first, then parse JSON only when there is
// a body. PostgREST answers successful writes with Prefer: return=minimal
// as 201/204 with an EMPTY body, and errors can be empty too; calling
// r.json() on either throws "Unexpected end of JSON input" and masks the
// real outcome. Empty/malformed body => null, never a JSON crash.
export async function readJsonResponse(r) {
  const text = await r.text();
  if (!text || !text.trim()) return null;
  try { return JSON.parse(text); } catch { return null; }
}

// Turn a REST response into data or an Arabic error carrying the HTTP
// status and the server's reason when it sent one.
export async function handleRestResponse(r) {
  const data = await readJsonResponse(r);
  if (!r.ok) {
    const detail = data?.message || data?.hint || data?.details || data?.error || '';
    const err = new Error(`تعذر الاتصال بقاعدة البيانات (${r.status})${detail ? ': ' + detail : ''}`);
    err.status = r.status;
    throw err;
  }
  return data;
}

export async function loadConfig() {
  if (config) return config;
  try {
    const r = await fetch('/api/config');
    config = r.ok ? (await readJsonResponse(r)) || {} : {};
  } catch { config = {}; }
  return config;
}
export const isConfigured = () => Boolean(config?.supabaseUrl && config?.supabaseAnonKey);

async function rest(path, { method = 'GET', body, token, prefer } = {}) {
  const r = await fetch(`${config.supabaseUrl}/rest/v1/${path}`, {
    method,
    headers: {
      apikey: config.supabaseAnonKey,
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
      'Accept-Profile': 'vantage360',
      'Content-Profile': 'vantage360',
      ...(prefer ? { Prefer: prefer } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  return handleRestResponse(r);
}

export async function signInRemote(email, password) {
  const r = await fetch(`${config.supabaseUrl}/auth/v1/token?grant_type=password`, {
    method: 'POST',
    headers: { apikey: config.supabaseAnonKey, 'Content-Type': 'application/json' },
    body: JSON.stringify({ email, password }),
  });
  if (!r.ok) throw new Error('بيانات الدخول غير صحيحة. تحقق من البريد وكلمة المرور.');
  const data = await readJsonResponse(r);
  if (!data) throw new Error('بيانات الدخول غير صحيحة. تحقق من البريد وكلمة المرور.');
  return sessionFromAuth(email, data);
}

// Exchange the saved refresh token for a fresh session (access + refresh
// token + expiry). Throws on any failure; callers turn that into the
// Arabic re-login state without touching local data.
export async function refreshSession(refreshToken) {
  const r = await fetch(`${config.supabaseUrl}/auth/v1/token?grant_type=refresh_token`, {
    method: 'POST',
    headers: { apikey: config.supabaseAnonKey, 'Content-Type': 'application/json' },
    body: JSON.stringify({ refresh_token: refreshToken }),
  });
  if (!r.ok) {
    const err = new Error('تعذر تجديد الجلسة.');
    err.status = r.status;
    throw err;
  }
  const data = await readJsonResponse(r);
  if (!data) { const err = new Error('تعذر تجديد الجلسة.'); err.status = r.status; throw err; }
  return sessionFromAuth(null, data);
}

export async function requestPasswordRecovery(email) {
  const r = await fetch(`${config.supabaseUrl}/auth/v1/recover`, {
    method: 'POST',
    headers: { apikey: config.supabaseAnonKey, 'Content-Type': 'application/json' },
    body: JSON.stringify({ email }),
  });
  if (!r.ok) throw new Error('تعذر إرسال رسالة الاستعادة الآن.');
}

// Public client-portal read: anonymous, one assessment only, through
// the portal_get RPC. Returns the payload or null for an invalid,
// revoked or expired token; throws with status when the portal
// migration has not been applied yet, so the page can say so plainly.
export async function fetchPortal(token) {
  const r = await fetch(`${config.supabaseUrl}/rest/v1/rpc/portal_get`, {
    method: 'POST',
    headers: {
      apikey: config.supabaseAnonKey,
      Authorization: `Bearer ${config.supabaseAnonKey}`,
      'Content-Type': 'application/json',
      'Accept-Profile': 'vantage360',
      'Content-Profile': 'vantage360',
    },
    body: JSON.stringify({ p_token: token }),
  });
  return handleRestResponse(r);
}

// Electronic agreement acceptance through the school's own portal
// link (anonymous, one school, documented by name/title/time).
export async function acceptAgreement(token, name, title) {
  const r = await fetch(`${config.supabaseUrl}/rest/v1/rpc/agreement_accept`, {
    method: 'POST',
    headers: {
      apikey: config.supabaseAnonKey,
      Authorization: `Bearer ${config.supabaseAnonKey}`,
      'Content-Type': 'application/json',
      'Accept-Profile': 'vantage360',
      'Content-Profile': 'vantage360',
    },
    body: JSON.stringify({ p_token: token, p_name: name, p_title: title }),
  });
  return handleRestResponse(r);
}

export const db = {
  listSchools: (token) => rest('schools?select=*&order=created_at', { token }),
  createSchool: (token, school) => rest('schools', { method: 'POST', token, body: school, prefer: 'return=representation' }).then((r) => r?.[0] || school),
  // Institution edit (name/city/students/is_virtual). return=representation
  // so the caller verifies the row actually changed: an empty array means
  // RLS matched no row and nothing persisted — never report success then.
  updateSchool: (token, id, patch) => rest(`schools?id=eq.${id}`, {
    method: 'PATCH', token, body: patch, prefer: 'return=representation',
  }).then((r) => {
    if (!r?.[0]) throw new Error('لم يُحدَّث أي صف في القاعدة؛ تحقق من صلاحيتك على هذه المؤسسة.');
    return r[0];
  }),
  listAssessments: (token) => rest('assessments?select=*&order=created_at', { token }),
  createAssessment: (token, a) => rest('assessments', { method: 'POST', token, body: a, prefer: 'return=representation' }).then((r) => r?.[0] || a),
  // Assessor pre-issue declaration; needs migration
  // 20261227010000_vantage360_declaration.sql applied in Supabase.
  updateDeclaration: (token, assessmentId, declaration) => rest(`assessments?id=eq.${assessmentId}`, {
    method: 'PATCH', token, body: { assessor_declaration: declaration }, prefer: 'return=minimal',
  }),
  listEntries: (token, assessmentId) => rest(`entries?select=*&assessment_id=eq.${assessmentId}`, { token }),
  upsertEntry: (token, entry) => rest('entries?on_conflict=assessment_id,indicator_code', {
    method: 'POST', token, body: entry, prefer: 'resolution=merge-duplicates,return=minimal',
  }),
  // Client portal links: the assessor stores only the token hash;
  // needs migration 20261227020000_vantage360_portal.sql in Supabase.
  listPortalLinks: (token, assessmentId) => rest(
    `portal_links?select=id,assessment_id,created_at,revoked_at,expires_at&assessment_id=eq.${assessmentId}&order=created_at.desc`, { token }),
  listAllPortalLinks: (token) => rest(
    'portal_links?select=id,assessment_id,created_at,revoked_at,expires_at&order=created_at.desc', { token }),
  createPortalLink: (token, row) => rest('portal_links', {
    method: 'POST', token, body: row, prefer: 'return=representation',
  }).then((r) => r?.[0] || row),
  revokePortalLink: (token, id) => rest(`portal_links?id=eq.${id}`, {
    method: 'PATCH', token, body: { revoked_at: new Date().toISOString() }, prefer: 'return=minimal',
  }),
  // Team, assignments, client profile, agreement, send log and
  // performance reviews; need migration
  // 20261227030000_vantage360_team.sql. Before it, reads fail and the
  // app says isolation is not active yet instead of pretending.
  listMembers: (token) => rest('members?select=*&order=created_at', { token }),
  upsertMember: (token, m) => rest('members?on_conflict=email', {
    method: 'POST', token, body: m, prefer: 'resolution=merge-duplicates,return=representation',
  }).then((r) => r?.[0] || m),
  deleteMember: (token, id) => rest(`members?id=eq.${id}`, { method: 'DELETE', token, prefer: 'return=minimal' }),
  listAssignments: (token) => rest('assignments?select=*&order=created_at', { token }),
  upsertAssignment: (token, x) => rest('assignments?on_conflict=school_id,member_email', {
    method: 'POST', token, body: x, prefer: 'resolution=merge-duplicates,return=representation',
  }).then((r) => r?.[0] || x),
  deleteAssignment: (token, id) => rest(`assignments?id=eq.${id}`, { method: 'DELETE', token, prefer: 'return=minimal' }),
  getClientProfile: (token, schoolId) => rest(`client_profiles?select=*&school_id=eq.${schoolId}`, { token }).then((r) => r?.[0] || null),
  upsertClientProfile: (token, p) => rest('client_profiles?on_conflict=school_id', {
    method: 'POST', token, body: p, prefer: 'resolution=merge-duplicates,return=representation',
  }).then((r) => r?.[0] || p),
  listAgreements: (token, schoolId) => rest(`agreements?select=*&school_id=eq.${schoolId}&order=created_at.desc`, { token }),
  upsertAgreement: (token, ag) => rest('agreements?on_conflict=number', {
    method: 'POST', token, body: ag, prefer: 'resolution=merge-duplicates,return=representation',
  }).then((r) => r?.[0] || ag),
  listSendLog: (token, schoolId) => rest(`send_log?select=*&school_id=eq.${schoolId}&order=confirmed_at.desc`, { token }),
  insertSendLog: (token, row) => rest('send_log', {
    method: 'POST', token, body: row, prefer: 'return=representation',
  }).then((r) => r?.[0] || row),
  listReviews: (token) => rest('performance_reviews?select=*&order=created_at.desc', { token }),
  insertReview: (token, row) => rest('performance_reviews', {
    method: 'POST', token, body: row, prefer: 'return=representation',
  }).then((r) => r?.[0] || row),
  listAudit: (token) => rest('audit_log?select=*&order=created_at.desc&limit=200', { token }),
  insertAudit: (token, actor, action, detail) => rest('audit_log', {
    method: 'POST', token, body: { actor, action, detail }, prefer: 'return=minimal',
  }),
};
