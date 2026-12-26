// Supabase REST data layer for the separate vantage360 schema.
// Falls back to browser-local pilot storage when no project is configured.
import { sessionFromAuth } from './session.js';

let config = null;
export async function loadConfig() {
  if (config) return config;
  try {
    const r = await fetch('/api/config');
    config = r.ok ? await r.json() : {};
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
  if (!r.ok) {
    let detail = '';
    try { const j = await r.json(); detail = j.message || j.hint || ''; } catch {}
    const err = new Error(`تعذر الاتصال بقاعدة البيانات (${r.status})${detail ? ': ' + detail : ''}`);
    err.status = r.status;
    throw err;
  }
  return r.status === 204 ? null : r.json();
}

export async function signInRemote(email, password) {
  const r = await fetch(`${config.supabaseUrl}/auth/v1/token?grant_type=password`, {
    method: 'POST',
    headers: { apikey: config.supabaseAnonKey, 'Content-Type': 'application/json' },
    body: JSON.stringify({ email, password }),
  });
  if (!r.ok) throw new Error('بيانات الدخول غير صحيحة. تحقق من البريد وكلمة المرور.');
  return sessionFromAuth(email, await r.json());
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
  return sessionFromAuth(null, await r.json());
}

export async function requestPasswordRecovery(email) {
  const r = await fetch(`${config.supabaseUrl}/auth/v1/recover`, {
    method: 'POST',
    headers: { apikey: config.supabaseAnonKey, 'Content-Type': 'application/json' },
    body: JSON.stringify({ email }),
  });
  if (!r.ok) throw new Error('تعذر إرسال رسالة الاستعادة الآن.');
}

export const db = {
  listSchools: (token) => rest('schools?select=*&order=created_at', { token }),
  createSchool: (token, school) => rest('schools', { method: 'POST', token, body: school, prefer: 'return=representation' }).then((r) => r[0]),
  listAssessments: (token) => rest('assessments?select=*&order=created_at', { token }),
  createAssessment: (token, a) => rest('assessments', { method: 'POST', token, body: a, prefer: 'return=representation' }).then((r) => r[0]),
  listEntries: (token, assessmentId) => rest(`entries?select=*&assessment_id=eq.${assessmentId}`, { token }),
  upsertEntry: (token, entry) => rest('entries?on_conflict=assessment_id,indicator_code', {
    method: 'POST', token, body: entry, prefer: 'resolution=merge-duplicates,return=minimal',
  }),
  listAudit: (token) => rest('audit_log?select=*&order=created_at.desc&limit=200', { token }),
  insertAudit: (token, actor, action, detail) => rest('audit_log', {
    method: 'POST', token, body: { actor, action, detail }, prefer: 'return=minimal',
  }),
};
