// Session expiry/refresh logic — pure and testable.
// A saved session must never fail silently with "JWT expired": it is
// refreshed before requests when near expiry, refreshed once and retried
// once on a 401, and otherwise surfaced as a clear Arabic re-login state
// that preserves all local data.
export const SESSION_EXPIRED_MESSAGE =
  'انتهت جلستك؛ سجّل الدخول مجدداً وبياناتك المحلية محفوظة في هذا المتصفح.';

export class SessionExpiredError extends Error {
  constructor() {
    super(SESSION_EXPIRED_MESSAGE);
    this.code = 'SESSION_EXPIRED';
    this.status = 401;
  }
}

export function sessionFromAuth(email, payload, now = Date.now()) {
  const expiresIn = Number(payload?.expires_in) || 3600;
  return {
    email: payload?.user?.email || email,
    token: payload?.access_token,
    refreshToken: payload?.refresh_token || null,
    expiresAt: payload?.expires_at ? payload.expires_at * 1000 : now + expiresIn * 1000,
    userId: payload?.user?.id,
  };
}

// Refresh a little before actual expiry so a request never starts dead.
export const isSessionExpiring = (session, now = Date.now(), skewMs = 60_000) =>
  Boolean(session?.token) && (!session.expiresAt || session.expiresAt - now <= skewMs);

export const isAuthError = (err) =>
  err?.status === 401 || /\(401\)|jwt expired|invalid jwt|token.*expired/i.test(err?.message || '');

export async function ensureFreshSession(session, refresh, now = Date.now()) {
  if (!session?.token) throw new SessionExpiredError();
  if (!isSessionExpiring(session, now)) return session;
  if (!session.refreshToken) throw new SessionExpiredError();
  try {
    return await refresh(session.refreshToken);
  } catch {
    throw new SessionExpiredError();
  }
}

// Run request(session); on a single 401 refresh once and retry once.
// A second failure, or a failed refresh, becomes SessionExpiredError —
// never a retry loop.
export async function withAuthRetry(session, request, refresh, now = Date.now()) {
  const fresh = await ensureFreshSession(session, refresh, now);
  try {
    return { session: fresh, result: await request(fresh) };
  } catch (err) {
    if (!isAuthError(err)) throw err;
    if (!fresh.refreshToken) throw new SessionExpiredError();
    let renewed;
    try {
      renewed = await refresh(fresh.refreshToken);
    } catch {
      throw new SessionExpiredError();
    }
    try {
      return { session: renewed, result: await request(renewed) };
    } catch (err2) {
      if (isAuthError(err2)) throw new SessionExpiredError();
      throw err2;
    }
  }
}
