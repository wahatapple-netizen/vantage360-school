import { DOMAINS, INDICATORS } from './data.js';
import { scoreAssessment, METHODOLOGY_VERSION } from './scoring.js';
import { loadConfig, isConfigured, signInRemote, requestPasswordRecovery, db } from './db.js';

const $ = (s) => document.querySelector(s);
const esc = (s = '') => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const store = {
  get: (k, d) => JSON.parse(localStorage.getItem('v360:' + k) || JSON.stringify(d)),
  set: (k, v) => localStorage.setItem('v360:' + k, JSON.stringify(v)),
};
let user = store.get('user', null);
let view = { name: 'home' };

function audit(action, detail) {
  const log = store.get('audit', []);
  log.unshift({ at: new Date().toISOString(), actor: user?.email || '—', action, detail });
  store.set('audit', log);
  if (isConfigured() && user?.token) db.insertAudit(user.token, user.userId || null, action, detail).catch(() => {});
}
function nav() {
  $('#nav').innerHTML = user
    ? `<button data-v="home">المؤسسات</button><button data-v="audit">سجل التدقيق</button><button data-v="logout" class="ghost">خروج (${esc(user.email)})</button>`
    : '';
  document.querySelectorAll('nav button').forEach((b) => b.onclick = () => {
    if (b.dataset.v === 'logout') { audit('تسجيل خروج', ''); user = null; store.set('user', null); }
    view = { name: b.dataset.v === 'logout' ? 'home' : b.dataset.v }; render();
  });
}

async function signIn(email, password) {
  await loadConfig();
  if (isConfigured()) return signInRemote(email, password);
  // Pilot mode until the owner creates the separate Supabase project.
  if (!email || password.length < 6) throw new Error('أدخل بريداً وكلمة مرور من 6 أحرف فأكثر.');
  return { email, pilot: true };
}

async function syncFromDb() {
  if (!isConfigured() || !user?.token) return;
  const [schools, assessments] = await Promise.all([db.listSchools(user.token), db.listAssessments(user.token)]);
  store.set('schools', schools.map((x) => ({ id: x.id, name: x.name, city: x.city, students: x.students })));
  const withEntries = [];
  for (const a of assessments) {
    const rows = await db.listEntries(user.token, a.id);
    const entries = {};
    for (const e of rows) entries[e.indicator_code] = { level: e.level ?? undefined, evidence: e.evidence || '', judgment: e.judgment || '', dangerGate: e.danger_gate };
    withEntries.push({ id: a.id, schoolId: a.school_id, date: (a.created_at || '').slice(0, 10), entries });
  }
  store.set('assessments', withEntries);
}

function renderLogin() {
  $('#app').innerHTML = `<section class="card">
    <h1>دخول فريق التقييم</h1>
    <p class="muted">الحسابات بدعوة من مدير المنصة فقط؛ لا يوجد تسجيل ذاتي. خدمة تقييم تميز مستقلة عن خدمة التحليل والإنقاذ.</p>
    <form id="login"><label>البريد</label><input name="email" type="email" required>
    <label>كلمة المرور</label><input name="password" type="password" required>
    <p id="err" style="color:#b00020"></p><button>دخول</button>
    <button type="button" id="forgot" class="ghost">نسيت كلمة المرور؟</button></form>
    <p class="muted">${METHODOLOGY_VERSION}</p>
    <p class="muted" id="modeNote">وضع تجريبي داخلي حتى ربط مشروع Supabase المنفصل؛ البيانات تحفظ في هذا المتصفح.</p></section>`;
  loadConfig().then(() => { const n = $('#modeNote'); if (n && isConfigured()) n.textContent = 'متصل بقاعدة بيانات Supabase المنفصلة لخدمة التميز.'; });
  $('#forgot').onclick = async () => {
    const email = new FormData($('#login')).get('email');
    if (!email) { $('#err').textContent = 'أدخل بريدك أولاً ثم اضغط نسيت كلمة المرور.'; return; }
    await loadConfig();
    if (!isConfigured()) { $('#err').textContent = 'استعادة كلمة المرور تتاح بعد ربط مشروع Supabase المنفصل.'; return; }
    try { await requestPasswordRecovery(email); $('#err').style.color = '#146c2e'; $('#err').textContent = 'إن كان البريد مسجلاً لدينا فستصلك رسالة لاستعادة كلمة المرور.'; }
    catch (err) { $('#err').textContent = err.message; }
  };
  $('#login').onsubmit = async (e) => {
    e.preventDefault();
    const f = new FormData(e.target);
    try { user = await signIn(f.get('email'), f.get('password')); store.set('user', user); audit('تسجيل دخول', user.pilot ? 'وضع تجريبي' : 'Supabase'); await syncFromDb().catch(() => {}); render(); }
    catch (err) { $('#err').textContent = err.message; }
  };
}

function renderHome() {
  const schools = store.get('schools', []);
  const assessments = store.get('assessments', []);
  $('#app').innerHTML = `
  <section class="card"><h1>مؤسسات تقييم التميز</h1>
  <form id="school"><div class="grid">
    <div><label>اسم المدرسة</label><input name="name" required></div>
    <div><label>المدينة</label><input name="city"></div>
    <div><label>عدد الطلاب</label><input name="students" type="number" min="0"></div>
  </div><button>إضافة مؤسسة</button></form></section>
  ${schools.map((s) => `<section class="card"><h2>${esc(s.name)}</h2>
    <p class="muted">${esc(s.city || '')} ${s.students ? '· ' + esc(s.students) + ' طالب' : ''}</p>
    <button data-new="${s.id}">بدء تقييم تميز جديد</button>
    ${assessments.filter((a) => a.schoolId === s.id).map((a) => {
      const r = scoreAssessment(INDICATORS, a.entries);
      return `<p><button class="ghost" data-open="${a.id}">تقييم ${esc(a.date)}</button>
        اكتمال ${r.completeness}% ${r.overall !== null ? '· مستوى التميز ' + r.overall : ''} ${r.band ? '· ' + esc(r.band) : ''}</p>`;
    }).join('')}
  </section>`).join('') || '<section class="card">لا مؤسسات بعد.</section>'}`;
  $('#school').onsubmit = async (e) => {
    e.preventDefault(); const f = new FormData(e.target);
    let school = { id: crypto.randomUUID(), name: f.get('name'), city: f.get('city'), students: f.get('students') || null };
    if (isConfigured() && user?.token) {
      const row = await db.createSchool(user.token, { name: school.name, city: school.city, students: school.students ? Number(school.students) : null });
      school = { id: row.id, name: row.name, city: row.city, students: row.students };
    }
    schools.push(school);
    store.set('schools', schools); audit('إنشاء مؤسسة', school.name); render();
  };
  document.querySelectorAll('[data-new]').forEach((b) => b.onclick = async () => {
    let a = { id: crypto.randomUUID(), schoolId: b.dataset.new, date: new Date().toISOString().slice(0, 10), entries: {} };
    if (isConfigured() && user?.token) {
      const row = await db.createAssessment(user.token, { school_id: a.schoolId, assessor: user.userId, methodology_version: 'v1' });
      a = { ...a, id: row.id };
    }
    assessments.push(a); store.set('assessments', assessments); audit('إنشاء تقييم تميز', a.id);
    view = { name: 'assessment', id: a.id }; render();
  });
  document.querySelectorAll('[data-open]').forEach((b) => b.onclick = () => { view = { name: 'assessment', id: b.dataset.open }; render(); });
}

function renderAssessment(id) {
  const assessments = store.get('assessments', []);
  const a = assessments.find((x) => x.id === id);
  const school = store.get('schools', []).find((s) => s.id === a.schoolId);
  const r = scoreAssessment(INDICATORS, a.entries);
  $('#app').innerHTML = `
  <section class="card"><h1>${esc(school?.name || '')} — تقييم التميز</h1>
    <div class="grid">
      <div>اكتمال التقييم<div class="big">${r.completeness}%</div></div>
      <div>مستوى التميز<div class="big">${r.overall ?? '—'}</div><span class="muted">${esc(r.band || 'يظهر بعد اكتمال المؤشرات الـ160')}</span></div>
      <div>النضج (هيكل وممارسة)<div class="big">${r.maturity ?? '—'}</div></div>
      <div>النتائج<div class="big">${r.results ?? '—'}</div></div>
      <div>اكتمال الدليل والحكم<div class="big">${r.evidenceRate}%</div></div>
    </div>
    ${r.dangerCauses.length ? `<p class="warn card">بوابة خطر مخترقة: ${r.dangerCauses.map(esc).join('؛ ')}. تُنصح المدرسة من خارج هذه الخدمة بخدمة التحليل والإنقاذ.</p>` : ''}
    ${r.blockers.map((b) => `<p class="warn card">${esc(b)}</p>`).join('')}
    <p class="muted">${esc(r.methodology)}</p>
    <p class="noprint"><button id="report">تقرير مستوى التميز</button>
    <button id="excel" class="ghost">تصدير Excel</button>
    <button id="print" class="ghost">طباعة التقرير</button></p>
  </section>
  <section class="card"><h2>المجالات الثمانية</h2><table>
    <tr><th>المجال</th><th>الوزن</th><th>المقيّم</th><th>الدرجة</th></tr>
    ${r.domainScores.map((d) => `<tr><td>${esc(d.name)}</td><td>${d.weight}%</td><td>${d.count}/${d.total}</td><td>${d.score ?? (d.partialScore !== null ? d.partialScore + ' (جزئي)' : '—')}</td></tr>`).join('')}
  </table></section>
  <div id="reportBox"></div>
  ${DOMAINS.map((d) => `<section class="card"><h2>${esc(d.name)} (${d.weight}%)</h2>
    ${INDICATORS.filter((i) => i.domain === d.code).map((i) => {
      const e = a.entries[i.c] || {};
      return `<details><summary>${i.c} — ${esc(i.n)} <span class="muted">(${esc(i.t)} · ${esc(i.standardName)})</span> ${e.level ? '· المستوى ' + e.level : ''}</summary>
      <p class="muted">${esc(i.cardStatus)}</p>
      <ol>${i.L.map((l) => `<li>${esc(l)}</li>`).join('')}</ol>
      <label>المستوى (1–6)</label>
      <select data-f="level" data-c="${i.c}"><option value="">غير مقيّم</option>
      ${[1,2,3,4,5,6].map((n) => `<option ${e.level === n ? 'selected' : ''}>${n}</option>`).join('')}</select>
      <label>الدليل (إلزامي)</label><textarea data-f="evidence" data-c="${i.c}">${esc(e.evidence || '')}</textarea>
      <label>الحكم ومبرره (إلزامي)</label><textarea data-f="judgment" data-c="${i.c}">${esc(e.judgment || '')}</textarea>
      <label><input type="checkbox" data-f="dangerGate" data-c="${i.c}" ${e.dangerGate ? 'checked' : ''} style="width:auto"> بوابة خطر مخترقة (سلامة/سيولة تهدد البقاء)</label>
      <details><summary>بطاقة المؤشر الكاملة</summary><pre>${esc(i.card)}</pre></details>
      </details>`;
    }).join('')}</section>`).join('')}`;

  const save = () => { store.set('assessments', assessments); };
  document.querySelectorAll('[data-c]').forEach((el) => el.onchange = () => {
    const c = el.dataset.c, f = el.dataset.f;
    a.entries[c] ??= {};
    const old = a.entries[c][f];
    a.entries[c][f] = f === 'level' ? Number(el.value) || undefined : f === 'dangerGate' ? el.checked : el.value;
    save(); audit('تغيير قيمة مؤشر', `${c} ${f}: ${old ?? '—'} ← ${a.entries[c][f] ?? '—'}`);
    if (isConfigured() && user?.token) {
      const e2 = a.entries[c];
      db.upsertEntry(user.token, { assessment_id: a.id, indicator_code: c, level: e2.level ?? null, evidence: e2.evidence || null, judgment: e2.judgment || null, danger_gate: Boolean(e2.dangerGate) }).catch(() => {});
    }
    if (f === 'level' || f === 'dangerGate') render();
  });
  const reportHtml = () => `<section class="card"><h2>تقرير مستوى التميز — ${esc(school?.name || '')}${r.reportable ? '' : ' (مسودة — غير قابل للإصدار النهائي)'}</h2>
    ${r.reportable ? '' : r.blockers.map((b) => `<p class="warn card">${esc(b)}</p>`).join('')}
    ${r.dangerCauses.length ? `<p class="warn card">بوابة خطر مخترقة: ${r.dangerCauses.map(esc).join('؛ ')}</p>` : ''}
    <p>المستوى الكلي: <strong>${r.overall ?? 'غير مكتمل'}</strong> · ${esc(r.band || '')}</p>
    <p>النضج ${r.maturity ?? '—'} · النتائج ${r.results ?? '—'} · اكتمال الأدلة ${r.evidenceRate}%</p>
    <h3>ما يلزم لرفع جوانب النقص</h3><table><tr><th>المؤشر</th><th>المستوى</th><th>الإجراء</th><th>المسؤول</th><th>الأفق</th><th>قياس التحقق</th></tr>
    ${r.gaps.map((g) => `<tr><td>${g.code} ${esc(g.name)}</td><td>${g.level}</td><td>${esc(g.action)}</td><td>${esc(g.owner)}</td><td>${esc(g.horizon)}</td><td>${esc(g.measure)}</td></tr>`).join('')}</table>
    <p class="muted">${esc(r.methodology)}</p></section>`;
  $('#report').onclick = () => { $('#reportBox').innerHTML = reportHtml(); audit('عرض تقرير التميز', a.id); };
  $('#print').onclick = () => { $('#reportBox').innerHTML = reportHtml(); audit('طباعة التقرير', a.id); window.print(); };
  $('#excel').onclick = () => {
    const rows = [['تقرير مستوى التميز', school?.name || ''], ['المستوى الكلي', r.overall ?? 'غير مكتمل'], ['التصنيف', r.band || ''], ['النضج', r.maturity ?? ''], ['النتائج', r.results ?? ''], ['اكتمال الأدلة %', r.evidenceRate], ['قابل للإصدار النهائي', r.reportable ? 'نعم' : 'لا — مسودة'], ['المنهجية', r.methodology], [],
      ['الرمز','المجال','المعيار','المؤشر','النوع','المستوى','الدليل','الحكم'],
      ...INDICATORS.map((i) => [i.c, i.domainName, i.standardName, i.n, i.t, a.entries[i.c]?.level || '', a.entries[i.c]?.evidence || '', a.entries[i.c]?.judgment || ''])];
    const xml = `<?xml version="1.0"?><Workbook xmlns="urn:schemas-microsoft-com:office:spreadsheet" xmlns:ss="urn:schemas-microsoft-com:office:spreadsheet"><Worksheet ss:Name="VANTAGE360"><Table>${rows.map((row) => `<Row>${row.map((c) => `<Cell><Data ss:Type="String">${esc(c)}</Data></Cell>`).join('')}</Row>`).join('')}</Table></Worksheet></Workbook>`;
    const url = URL.createObjectURL(new Blob([xml], { type: 'application/vnd.ms-excel' }));
    const link = document.createElement('a'); link.href = url; link.download = 'vantage360.xls'; link.click();
    URL.revokeObjectURL(url); audit('تصدير Excel', a.id);
  };
}

function renderAudit() {
  const log = store.get('audit', []);
  $('#app').innerHTML = `<section class="card"><h1>سجل التدقيق</h1><table>
  <tr><th>الوقت</th><th>الفاعل</th><th>الحدث</th><th>التفاصيل</th></tr>
  ${log.map((e) => `<tr><td>${esc(e.at)}</td><td>${esc(e.actor)}</td><td>${esc(e.action)}</td><td>${esc(e.detail)}</td></tr>`).join('')}
  </table></section>`;
}

function render() {
  nav();
  if (!user) return renderLogin();
  if (view.name === 'assessment') return renderAssessment(view.id);
  if (view.name === 'audit') return renderAudit();
  renderHome();
}
loadConfig().then(() => syncFromDb().catch(() => {})).finally(render);
