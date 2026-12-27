import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { DOMAINS, INDICATORS } from '../src/data.js';
import { scoreAssessment } from '../src/scoring.js';
import {
  generatePortalToken, isPortalTokenFormat, hashPortalToken,
  portalUrl, parsePortalToken, followUpStatus,
  buildPortalModel, renderPortalHtml,
} from '../src/portal.js';

test('portal token is 43-char base64url from 32 random bytes', () => {
  const token = generatePortalToken(new Uint8Array(32).fill(7));
  assert.equal(token.length, 43);
  assert.ok(isPortalTokenFormat(token));
  assert.notEqual(generatePortalToken(), generatePortalToken());
  assert.equal(isPortalTokenFormat('short'), false);
  assert.equal(isPortalTokenFormat('has spaces and/slashes........'), false);
});

test('stored hash matches the SQL sha256 hex of the token', async () => {
  const token = generatePortalToken(new Uint8Array(32).fill(3));
  const expected = createHash('sha256').update(token, 'utf8').digest('hex');
  assert.equal(await hashPortalToken(token), expected);
  assert.match(expected, /^[0-9a-f]{64}$/);
});

test('portal link carries the token in the fragment only', () => {
  const token = generatePortalToken(new Uint8Array(32).fill(9));
  const url = portalUrl('https://vantage360-school.vercel.app', token);
  assert.equal(url, `https://vantage360-school.vercel.app/#portal=${token}`);
  assert.equal(parsePortalToken(`#portal=${token}`), token);
  assert.equal(parsePortalToken('', `?portal=${token}`), token);
  assert.equal(parsePortalToken('#portal=short'), null);
  assert.equal(parsePortalToken(''), null);
});

test('follow-up status derives from horizon and date', () => {
  assert.equal(followUpStatus('2026-12-26', '90 يوماً', '2027-01-15').key, 'planned');
  assert.equal(followUpStatus('2026-12-26', '90 يوماً', '2027-03-10').key, 'soon');
  assert.equal(followUpStatus('2026-12-26', '90 يوماً', '2027-04-01').key, 'due');
  assert.equal(followUpStatus('2026-12-26', 'سنة دراسية', '2027-04-01').key, 'planned');
});

function portalFixture() {
  const school = { id: 's1', name: 'مدارس الاختبار', city: 'الرياض', students: 600 };
  const entries = Object.fromEntries(INDICATORS.map((i, idx) => [i.c, {
    level: idx % 5 === 0 ? 2 : 4,
    evidence: `سجل موثق للمؤشر ${i.c} عن فترة كافية برقم محدد`,
    judgment: 'حكم مبرر بمقارنة الدليل بوصف المستوى',
  }]));
  const declaration = { confirmed: true, knownRisk: false, note: 'ملاحظة داخلية سرية', by: 'assessor@example.com' };
  const assessment = { id: 'a1', schoolId: 's1', date: '2026-12-26', entries, declaration };
  const result = scoreAssessment(INDICATORS, entries, { declaration });
  return { school, assessment, result };
}

test('portal model is a whitelist: no assessor, note, audit or save state', () => {
  const { school, assessment, result } = portalFixture();
  const model = buildPortalModel({
    school, assessment, indicators: INDICATORS, domains: DOMAINS, result, todayStr: '2026-12-27',
  });
  const json = JSON.stringify(model);
  assert.ok(!json.includes('assessor@example.com'));
  assert.ok(!json.includes('ملاحظة داخلية سرية'));
  assert.equal(model.schoolName, 'مدارس الاختبار');
  assert.equal(model.domains.length, 8);
  assert.ok(model.followUp.length > 0);
  assert.equal(model.validUntil, '2027-12-26');
});

test('portal page shows result, domains, follow-up and no internal elements', () => {
  const { school, assessment, result } = portalFixture();
  const model = buildPortalModel({
    school, assessment, indicators: INDICATORS, domains: DOMAINS, result, todayStr: '2026-12-27',
  });
  const html = renderPortalHtml(model);
  assert.match(html, /بوابة العميل/);
  assert.match(html, /مدارس الاختبار/);
  assert.match(html, /ملخص المجالات الثمانية/);
  assert.match(html, /خطة المتابعة/);
  assert.match(html, /عرض التقرير الكامل/);
  assert.ok(!html.includes('سجل التدقيق'));
  assert.ok(!html.includes('حالة الحفظ'));
  assert.ok(!html.includes('assessor@example.com'));
  assert.ok(!html.includes('ملاحظة داخلية سرية'));
  assert.ok(!html.includes('تأكيد المقيّم قبل الإصدار'));
});
