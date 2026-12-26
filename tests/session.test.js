import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  SessionExpiredError, SESSION_EXPIRED_MESSAGE, sessionFromAuth,
  isSessionExpiring, ensureFreshSession, withAuthRetry,
} from '../src/session.js';

const now = 1_700_000_000_000;
const fresh = { email: 'a@b.c', token: 't1', refreshToken: 'r1', expiresAt: now + 3600_000, userId: 'u1' };
const expiring = { ...fresh, expiresAt: now + 30_000 };
const renewed = { ...fresh, token: 't2', refreshToken: 'r2', expiresAt: now + 7200_000 };

test('sign-in payload saves refresh token and expiry', () => {
  const s = sessionFromAuth('a@b.c', {
    access_token: 't1', refresh_token: 'r1', expires_in: 3600,
    user: { id: 'u1', email: 'a@b.c' },
  }, now);
  assert.equal(s.token, 't1');
  assert.equal(s.refreshToken, 'r1');
  assert.equal(s.expiresAt, now + 3600_000);
  assert.equal(s.userId, 'u1');
});

test('expiring session refreshes before the request', async () => {
  assert.equal(isSessionExpiring(expiring, now), true);
  assert.equal(isSessionExpiring(fresh, now), false);
  let calls = 0;
  const s = await ensureFreshSession(expiring, async (rt) => {
    calls++;
    assert.equal(rt, 'r1');
    return renewed;
  }, now);
  assert.equal(calls, 1);
  assert.equal(s.token, 't2');
});

test('401 refreshes once and retries once', async () => {
  let requests = 0;
  let refreshes = 0;
  const { session, result } = await withAuthRetry(fresh, async (s) => {
    requests++;
    if (s.token === 't1') throw Object.assign(new Error('تعذر الاتصال بقاعدة البيانات (401): JWT expired'), { status: 401 });
    return 'ok';
  }, async () => { refreshes++; return renewed; }, now);
  assert.equal(result, 'ok');
  assert.equal(session.token, 't2');
  assert.equal(requests, 2);
  assert.equal(refreshes, 1);
});

test('legacy session without refresh token => clear Arabic re-login error, no loop', async () => {
  const legacy = { email: 'a@b.c', token: 'old', userId: 'u1' }; // no refreshToken, no expiresAt
  await assert.rejects(
    () => withAuthRetry(legacy, async () => { throw new Error('should not run'); }, async () => renewed, now),
    (err) => err instanceof SessionExpiredError && err.message === SESSION_EXPIRED_MESSAGE);
  // Even if expiry were unknown-but-future, a 401 without refresh ends cleanly.
  const legacy401 = { ...legacy, expiresAt: now + 3600_000 };
  let requests = 0;
  await assert.rejects(
    () => withAuthRetry(legacy401, async () => {
      requests++;
      throw Object.assign(new Error('(401): JWT expired'), { status: 401 });
    }, async () => renewed, now),
    (err) => err instanceof SessionExpiredError);
  assert.equal(requests, 1);
});

test('failed refresh or second 401 => session expired, exactly one retry', async () => {
  await assert.rejects(
    () => withAuthRetry(expiring, async () => 'ok', async () => { throw new Error('bad refresh'); }, now),
    (err) => err instanceof SessionExpiredError);
  let requests = 0;
  await assert.rejects(
    () => withAuthRetry(fresh, async () => {
      requests++;
      throw Object.assign(new Error('(401): JWT expired'), { status: 401 });
    }, async () => renewed, now),
    (err) => err instanceof SessionExpiredError);
  assert.equal(requests, 2);
});

test('non-auth errors pass through untouched', async () => {
  await assert.rejects(
    () => withAuthRetry(fresh, async () => { throw new Error('تعذر الاتصال بقاعدة البيانات (406)'); },
      async () => { throw new Error('must not refresh'); }, now),
    /406/);
});
