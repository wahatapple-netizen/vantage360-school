import { test } from 'node:test';
import assert from 'node:assert/strict';
import { handleRestResponse, readJsonResponse } from '../src/db.js';

const res = (body, status) => new Response(body, { status });

test('201 with empty body (return=minimal) resolves null, no JSON crash', async () => {
  assert.equal(await handleRestResponse(res('', 201)), null);
});

test('204 empty resolves null', async () => {
  assert.equal(await handleRestResponse(res(null, 204)), null);
});

test('success JSON body is parsed', async () => {
  assert.deepEqual(await handleRestResponse(res('[{"id":"a"}]', 200)), [{ id: 'a' }]);
});

test('error with empty body gives Arabic message with status', async () => {
  await assert.rejects(handleRestResponse(res('', 500)), (err) => {
    assert.equal(err.status, 500);
    assert.match(err.message, /تعذر الاتصال بقاعدة البيانات \(500\)/);
    assert.doesNotMatch(err.message, /JSON/);
    return true;
  });
});

test('error JSON carries server reason', async () => {
  await assert.rejects(
    handleRestResponse(res(JSON.stringify({ message: 'JWT expired' }), 401)),
    (err) => err.status === 401 && /JWT expired/.test(err.message));
});

test('malformed body never crashes JSON parsing', async () => {
  assert.equal(await readJsonResponse(res('not json', 200)), null);
  await assert.rejects(handleRestResponse(res('<html>oops', 502)), /\(502\)/);
});
