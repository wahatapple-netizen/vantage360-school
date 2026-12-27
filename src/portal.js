// VANTAGE 360 client portal.
// Access model, in plain words for the owner: the assessor generates a
// long random link for ONE assessment and sends it to that school only.
// The database stores only the token's SHA-256 hash; the readable token
// exists solely inside the link (in the URL fragment, so it is never
// sent to the web server). Revoking or regenerating kills the old link
// immediately. A visitor without a valid token sees nothing, and a
// valid token can only ever read its own assessment (enforced by the
// portal_get RPC in the migration, not by this code).
import { buildReportModel } from './report.js';
import { agreementText } from './team.js';
import { validUntil } from './scoring.js';
import { LOGO_DATA_URI } from './logo.js';

const esc = (s = '') => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

// 32 random bytes = 256 bits, base64url, 43 characters: unguessable.
export function generatePortalToken(randomBytes) {
  const bytes = randomBytes || crypto.getRandomValues(new Uint8Array(32));
  let bin = '';
  for (const b of bytes) bin += String.fromCharCode(b);
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

export const isPortalTokenFormat = (t) => typeof t === 'string' && /^[A-Za-z0-9_-]{32,}$/.test(t);

export async function hashPortalToken(token) {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(token));
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

export const portalUrl = (origin, token) => `${origin}/#portal=${token}`;

export function parsePortalToken(hash = '', search = '') {
  const fromHash = /(?:^#|&)portal=([A-Za-z0-9_-]+)/.exec(hash || '');
  if (fromHash && isPortalTokenFormat(fromHash[1])) return fromHash[1];
  const fromSearch = /[?&]portal=([A-Za-z0-9_-]+)/.exec(search || '');
  if (fromSearch && isPortalTokenFormat(fromSearch[1])) return fromSearch[1];
  return null;
}

// Follow-up status of one improvement item, derived only from the
// assessment date and the item horizon. The client cannot edit levels
// or statuses; verification happens by re-assessment with new evidence.
const HORIZON_DAYS = { '90 يوماً': 90, 'فصل دراسي': 180, 'سنة دراسية': 365 };
export function followUpStatus(dateStr, horizon, todayStr) {
  const days = HORIZON_DAYS[horizon];
  if (!dateStr || !days) return { key: 'planned', label: 'مخطط', due: null };
  const due = new Date(Date.parse(dateStr) + days * 86400000).toISOString().slice(0, 10);
  const today = todayStr || new Date().toISOString().slice(0, 10);
  if (today > due) return { key: 'due', label: 'حان موعد التحقق بإعادة تقييم المؤشر بدليل جديد', due };
  const left = Math.round((Date.parse(due) - Date.parse(today)) / 86400000);
  if (left <= 30) return { key: 'soon', label: `يقترب موعد التحقق (${due})`, due };
  return { key: 'planned', label: `قيد المتابعة — التحقق بحلول ${due}`, due };
}

// Whitelist model: only what the school itself may see. Assessor
// identity, declaration notes, audit log and save state never enter it,
// even if the payload handed in carries them.
export function buildPortalModel({ school, assessment, indicators, domains, result, todayStr, profile = null, agreement = null }) {
  const report = buildReportModel({ school, assessment, indicators, domains, result });
  const date = assessment.date || report.date;
  return {
    schoolName: school?.name || 'المدرسة',
    city: school?.city || '',
    students: school?.students || null,
    isVirtual: report.isVirtual,
    date,
    validUntil: validUntil(date),
    overall: result.overall,
    band: result.dangerGate ? null : result.band,
    dangerGate: Boolean(result.dangerGate),
    maturity: result.maturity,
    results: result.results,
    confidenceLevel: result.confidence?.level || '—',
    reportable: Boolean(result.reportable),
    certificateEligible: Boolean(result.certificate?.eligible),
    domains: report.readings.map((d) => ({
      name: d.name, weight: d.weight, score: d.score, band: d.band,
    })),
    priorities: report.priorities.map((p) => ({
      name: p.name, domainName: p.domainName, level: p.level,
      action: p.action, owner: p.owner, horizon: p.horizon, measure: p.measure,
    })),
    roadmap: report.roadmap.map((r) => ({
      phase: r.phase,
      items: r.items.map((p) => ({ name: p.name, domainName: p.domainName, owner: p.owner })),
    })),
    // Work & authorization agreement for this school only; the
    // authorized person reads and accepts it here electronically.
    agreement: agreement ? {
      number: agreement.number, status: agreement.status,
      acceptedBy: agreement.accepted_by || null,
      acceptedTitle: agreement.accepted_title || null,
      acceptedAt: agreement.accepted_at || null,
      text: agreementText({ ...(profile || {}), school_name: profile?.school_name || school?.name, city: profile?.city || school?.city },
        { number: agreement.number, date }),
    } : null,
    followUp: report.priorities.map((p) => ({
      name: p.name, domainName: p.domainName, horizon: p.horizon,
      owner: p.owner, measure: p.measure,
      status: followUpStatus(date, p.horizon, todayStr),
    })),
  };
}

export function renderPortalHtml(model) {
  return `<section class="portal-shell" dir="rtl">
    <div class="portal-head">
      <img class="portal-logo" src="${LOGO_DATA_URI}" alt="شعار VANTAGE 360">
      <div><p class="portal-kicker">بوابة العميل — شركة VANTAGE 360</p>
      <h1>${esc(model.schoolName)}</h1>
      <p class="muted">${esc(model.city)}${model.students ? ` · ${esc(model.students)} طالب` : ''} · تاريخ التقييم ${esc(model.date)}${model.validUntil ? ` · المستوى صالح حتى ${esc(model.validUntil)} ثم يلزم إعادة تقييم` : ''}</p></div>
    </div>
    ${model.isVirtual ? '<p class="warn card">بيانات افتراضية تجريبية — هذه البوابة للتجربة والعرض، وليست لمدرسة حقيقية.</p>' : ''}
    ${model.dangerGate ? '<p class="warn card">هذا التقييم مقيّد ببوابة خطر، فلا يُمنح مستوى تميز مرتفع قبل معالجة أسبابها. التفاصيل في التقرير.</p>' : ''}
    <div class="grid portal-kpis">
      <div class="card"><small>نتيجة التميز</small><div class="big">${model.overall ?? '—'}</div><span>${esc(model.band || 'غير مكتمل')}</span></div>
      <div class="card"><small>النضج (هيكل وممارسة)</small><div class="big">${model.maturity ?? '—'}</div></div>
      <div class="card"><small>النتائج</small><div class="big">${model.results ?? '—'}</div></div>
      <div class="card"><small>ثقة الحكم</small><div class="big">${esc(model.confidenceLevel)}</div><span class="muted">وصف لجودة الأدلة</span></div>
    </div>
    <section class="card"><h2>ملخص المجالات الثمانية</h2><table>
      <tr><th>المجال</th><th>الوزن</th><th>الدرجة</th><th>المستوى</th></tr>
      ${model.domains.map((d) => `<tr><td>${esc(d.name)}</td><td>${d.weight}%</td><td>${d.score ?? '—'}</td><td>${esc(d.band || '—')}</td></tr>`).join('')}
    </table></section>
    <section class="card"><h2>أولويات رفع الفجوات وخطة المتابعة</h2>
      <p class="muted">مرتبة بالأثر. التحقق من كل بند يكون بإعادة تقييم مؤشره بدليل جديد، لا بتقرير إنجاز وحده.</p>
      <table><tr><th>البند</th><th>المجال</th><th>الأفق</th><th>المسؤول</th><th>مقياس التحقق</th><th>حالة المتابعة</th></tr>
      ${model.followUp.map((f) => `<tr><td>${esc(f.name)}</td><td>${esc(f.domainName)}</td><td>${esc(f.horizon)}</td><td>${esc(f.owner)}</td><td>${esc(f.measure)}</td><td>${esc(f.status.label)}</td></tr>`).join('')}
      </table></section>
    <section class="card"><h2>خارطة الطريق</h2>
      ${model.roadmap.map((r) => `<h3>${esc(r.phase)}</h3>${r.items.length
        ? `<ul>${r.items.map((i) => `<li>${esc(i.name)} (${esc(i.domainName)}) — ${esc(i.owner)}</li>`).join('')}</ul>`
        : '<p class="muted">لا بنود في هذا الأفق.</p>'}`).join('')}
    </section>
    ${model.agreement ? `<section class="card" id="agreementCard"><h2>${esc(model.agreement.text.title)}</h2>
      <p class="muted">رقم الاتفاقية: ${esc(model.agreement.number)}</p>
      <p>${esc(model.agreement.text.parties)}</p>
      ${model.agreement.text.clauses.map(([h, b]) => `<h3>${esc(h)}</h3><p>${esc(b)}</p>`).join('')}
      ${model.agreement.status === 'accepted'
        ? `<p class="card"><strong>قُبلت إلكترونياً</strong> من ${esc(model.agreement.acceptedBy || '')} (${esc(model.agreement.acceptedTitle || '')}) في ${esc(String(model.agreement.acceptedAt || '').slice(0, 10))}. موافقة موثقة بالاسم والوقت والرابط، وليست توقيعاً رقمياً معتمداً نظاماً.</p>`
        : `<div class="noprint"><h3>قبول الاتفاقية إلكترونياً</h3>
          <p class="muted">القبول موافقة إلكترونية موثقة بالاسم والمنصب والوقت والرابط، وليس توقيعاً رقمياً معتمداً نظاماً.</p>
          <label>اسم المخول</label><input id="agrName">
          <label>منصب المخول</label><input id="agrTitle">
          <label><input type="checkbox" id="agrAgree" style="width:auto"> قرأت الاتفاقية وأوافق عليها باسم المدرسة، وأفوّض الشركة وموظفيها كما ورد فيها</label>
          <p><button id="agrAccept">قبول الاتفاقية</button> <span id="agrState"></span></p></div>`}
      <p class="noprint"><button class="ghost" onclick="window.print()">طباعة الاتفاقية</button></p>
    </section>` : ''}
    <section class="card noprint"><h2>التقرير والشهادة</h2>
      <p><button id="portalReport">عرض التقرير الكامل</button>
      <button id="portalPrint" class="ghost">طباعة التقرير</button>
      <button id="portalCert" class="ghost">عرض شهادة المستوى</button>
      <button id="portalCertPrint" class="ghost">طباعة الشهادة</button></p>
      ${model.certificateEligible ? '' : '<p class="muted">شهادة المستوى غير ممنوحة بعد؛ أسبابها مذكورة عند عرضها.</p>'}
      <p class="muted">رابط هذه البوابة خاص بمدرستكم؛ عاملوه ككلمة مرور ولا تنشروه. عند الحاجة يمكن لفريق التقييم إلغاؤه وإصدار رابط جديد.</p>
    </section>
  </section>`;
}
