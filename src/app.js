import { DOMAINS, INDICATORS } from './data.js';
import { scoreAssessment, METHODOLOGY_VERSION } from './scoring.js';
import { loadConfig, isConfigured, signInRemote, refreshSession, requestPasswordRecovery, fetchPortal, acceptAgreement, db } from './db.js';
import { ROLES, ASSIGNMENT_ROLES, currentMember, isOwner, can, visibleData, validateMemberInput, memberPerformance, CLIENT_FIELDS, validateClientProfile, agreementText, agreementNumber, validateAcceptance, PACKAGE_ITEMS, buildClientPackage } from './team.js';
import { BAND_NAMES, dashboardRows, summarizeDashboard, filterRows, followUpItems, followUpSummary, dashboardAlerts, isVirtualSchool } from './dashboard.js';
import { generatePortalToken, hashPortalToken, portalUrl, parsePortalToken, buildPortalModel, renderPortalHtml } from './portal.js';
import { withAuthRetry, isSessionExpiring, SESSION_EXPIRED_MESSAGE } from './session.js';
import { entryCount as syncEntryCount, richestLocal, planUpload, syncStateAfter } from './syncState.js';
import { buildReport, buildCertificate } from './report.js';
import { LOGO_DATA_URI } from './logo.js';
import { groupUndocumented, buildProposals, validateProposals, applyProposals, domainEvidenceSession, fillDomainEvidence, validateDomainEvidence } from './bulkDoc.js';

const $ = (s) => document.querySelector(s);
const esc = (s = '') => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const store = {
  get: (k, d) => JSON.parse(localStorage.getItem('v360:' + k) || JSON.stringify(d)),
  set: (k, v) => localStorage.setItem('v360:' + k, JSON.stringify(v)),
};
let user = store.get('user', null);
let view = { name: 'dashboard' };
let dashFilter = { query: '', state: '', band: '' };
const portalToken = parsePortalToken(location.hash, location.search);
let sessionNotice = null;
// Team/roles/assignments. teamReady=false until the team migration is
// applied and members load; until then the invited team still sees
// the portfolio (disclosed in the UI) and interface filtering alone
// is never called security.
let teamData = { members: [], assignments: [], reviews: [], ready: false, error: '' };
const me = () => currentMember(user, teamData.members);
const visible = () => visibleData(me(), store.get('schools', []), store.get('assessments', []), teamData.assignments, { teamReady: teamData.ready });
async function loadTeam() {
  if (!isConfigured() || !user?.token) return;
  try {
    const [members, assignments, reviews] = await Promise.all([
      dbCall((t) => db.listMembers(t)), dbCall((t) => db.listAssignments(t)),
      dbCall((t) => db.listReviews(t)).catch(() => [])]);
    teamData = { members: members || [], assignments: assignments || [], reviews: reviews || [], ready: true, error: '' };
  } catch (err) { teamData = { ...teamData, ready: false, error: err.message }; }
}

// Expired/unrefreshable session: return to the login page with a clear
// Arabic notice. Local schools/assessments/backup are never touched, so
// after signing in again the upload card comes back with the same data.
function expireSession() {
  backupLocal();
  sessionNotice = SESSION_EXPIRED_MESSAGE;
  user = null;
  store.set('user', null);
  view = { name: 'home' };
  render();
}
// Every database call goes through here: refresh before the request when
// the JWT is expiring, refresh once + retry once on a 401, persist the
// renewed session, and surface an unrefreshable session as re-login.
async function dbCall(fn) {
  try {
    const { session, result } = await withAuthRetry(user, (s) => fn(s.token), async (rt) => {
      const renewed = await refreshSession(rt);
      return { ...renewed, email: renewed.email || user.email, userId: renewed.userId || user.userId };
    });
    if (session !== user) { user = session; store.set('user', user); }
    return result;
  } catch (err) {
    if (err.code === 'SESSION_EXPIRED') expireSession();
    throw err;
  }
}

function audit(action, detail) {
  const log = store.get('audit', []);
  log.unshift({ at: new Date().toISOString(), actor: user?.email || '—', action, detail });
  store.set('audit', log);
  if (isConfigured() && user?.token) dbCall((token) => db.insertAudit(token, user.userId || null, action, detail)).catch(() => {});
}
function nav() {
  const h = document.querySelector('header strong');
  if (h && !h.querySelector('img')) h.innerHTML = `<img class="header-logo" src="${LOGO_DATA_URI}" alt="شعار VANTAGE 360">VANTAGE 360`;
  $('#nav').innerHTML = portalToken
    ? '<span>بوابة العميل</span>'
    : user
    ? `<button data-v="dashboard">لوحة التحكم</button><button data-v="home">المؤسسات</button><button data-v="reports">التقارير والشهادات</button><button data-v="followup">متابعة خطط الرفع</button><button data-v="team">${isOwner(me()) ? 'الفريق والصلاحيات' : 'أدائي وفريقي'}</button><button data-v="library">مكتبة الخدمة</button><button data-v="audit">سجل التدقيق</button><button data-v="logout" class="ghost">خروج (${esc(user.email)})</button>`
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

const entryCount = syncEntryCount;
let syncStatus = store.get('syncStatus', null);
let pendingPlan = null;
function setSyncStatus(st) { syncStatus = { ...st, at: new Date().toISOString() }; store.set('syncStatus', syncStatus); }
function backupLocal() {
  const assessments = store.get('assessments', []);
  if (!entryCount(assessments)) return;
  const prev = store.get('localBackup', null);
  if (!prev || entryCount(assessments) >= entryCount(prev.assessments))
    store.set('localBackup', { at: new Date().toISOString(), schools: store.get('schools', []), assessments });
}
function auditLevels() {
  const levels = {};
  for (const e of [...store.get('audit', [])].reverse()) {
    const m = String(e.detail || '').match(/^(\S+) level: .*← (\d)$/);
    if (m) levels[m[1]] = Number(m[2]);
  }
  return levels;
}
async function fetchRemote() {
  const [schools, assessments] = await Promise.all([dbCall((t) => db.listSchools(t)), dbCall((t) => db.listAssessments(t))]);
  const withEntries = [];
  for (const a of assessments) {
    const rows = await dbCall((t) => db.listEntries(t, a.id));
    const entries = {};
    for (const e of rows) entries[e.indicator_code] = { level: e.level ?? undefined, evidence: e.evidence || '', judgment: e.judgment || '', dangerGate: e.danger_gate };
    withEntries.push({ id: a.id, schoolId: a.school_id, date: (a.created_at || '').slice(0, 10), entries, declaration: a.assessor_declaration ? { confirmed: Boolean(a.assessor_declaration.confirmed), knownRisk: Boolean(a.assessor_declaration.knownRisk), note: a.assessor_declaration.note || '', at: a.assessor_declaration.at || '' } : undefined });
  }
  // isVirtual stays undefined when the is_virtual column does not exist
  // yet (migration pending), so a locally set flag can be preserved
  // across sync instead of being silently reset to real.
  return { schools: schools.map((x) => ({ id: x.id, name: x.name, city: x.city, students: x.students, isVirtual: x.is_virtual === undefined ? undefined : Boolean(x.is_virtual) })), assessments: withEntries };
}
function localSnapshot() {
  return richestLocal(
    { schools: store.get('schools', []), assessments: store.get('assessments', []) },
    store.get('localBackup', null));
}
// Upload local-only data. Idempotent: local UUIDs are reused as database ids
// and existing schools/assessments are matched first, so re-pressing the
// button or retrying after a partial failure never duplicates. Local data
// and its backup are kept until the database copy is verified by re-sync.
async function uploadLocal() {
  if (!isConfigured() || !user?.token) throw new Error('يلزم الدخول بحساب حقيقي أولاً.');
  const local = localSnapshot();
  const remote = await fetchRemote();
  const plan = planUpload(local, remote);
  const schoolMap = { ...plan.schoolMap };
  for (const s of plan.schoolsToCreate) {
    const base = { id: s.id, name: s.name, city: s.city || null, students: s.students ? Number(s.students) : null };
    let row;
    try { row = await dbCall((t) => db.createSchool(t, { ...base, is_virtual: Boolean(s.isVirtual) })); }
    catch (err) {
      if (!/is_virtual/.test(err.message)) throw err;
      row = await dbCall((t) => db.createSchool(t, base));
    }
    schoolMap[s.id] = row.id;
  }
  // A locally renamed/reflagged school matched by id must persist its
  // edit in the database too, not just its entries.
  for (const s of local.schools) {
    const remoteSchool = remote.schools.find((r) => r.id === s.id);
    if (!remoteSchool) continue;
    const patch = {};
    if (s.name && s.name !== remoteSchool.name) patch.name = s.name;
    if (remoteSchool.isVirtual !== undefined && Boolean(s.isVirtual) !== remoteSchool.isVirtual) patch.is_virtual = Boolean(s.isVirtual);
    if (Object.keys(patch).length) await dbCall((t) => db.updateSchool(t, s.id, patch));
  }
  const assessmentMap = {};
  for (const a of local.assessments) {
    const existing = remote.assessments.find((r) => r.id === a.id);
    if (existing) { assessmentMap[a.id] = existing.id; continue; }
    if (!plan.assessmentsToCreate.includes(a)) continue;
    const row = await dbCall((t) => db.createAssessment(t, { id: a.id, school_id: schoolMap[a.schoolId], assessor: user.userId, methodology_version: 'v1' }));
    assessmentMap[a.id] = row.id;
  }
  for (const a of local.assessments) {
    const target = assessmentMap[a.id];
    if (!target) continue;
    for (const [code, e] of Object.entries(a.entries || {}))
      if (e.level || e.evidence || e.judgment)
        await dbCall((t) => db.upsertEntry(t, { assessment_id: target, indicator_code: code, level: e.level ?? null, evidence: e.evidence || null, judgment: e.judgment || null, danger_gate: Boolean(e.dangerGate) }));
  }
  const verified = await fetchRemote();
  const check = planUpload(local, verified);
  if (check.needsUpload) throw new Error('لم يكتمل التحقق من الرفع في القاعدة؛ بياناتك المحلية محفوظة، أعد المحاولة.');
  store.set('schools', verified.schools);
  store.set('assessments', verified.assessments);
  store.set('localBackup', null);
  pendingPlan = null;
  setSyncStatus(syncStateAfter({ ok: true, plan: check }));
  audit('رفع بيانات محلية إلى القاعدة', `${entryCount(local.assessments)} مدخلاً`);
}
async function syncFromDb() {
  if (!isConfigured() || !user?.token) return;
  backupLocal();
  let remote;
  try { remote = await fetchRemote(); }
  catch (err) {
    pendingPlan = planUpload(localSnapshot(), null);
    setSyncStatus(syncStateAfter({ ok: false, error: err }));
    throw err;
  }
  const local = localSnapshot();
  const plan = planUpload(local, remote);
  pendingPlan = plan.needsUpload ? plan : null;
  setSyncStatus(syncStateAfter({ ok: true, plan }));
  if (plan.needsUpload) {
    // Keep the richer local data visible; never overwrite it with the
    // emptier database copy before the user uploads it.
    store.set('schools', local.schools);
    store.set('assessments', local.assessments);
    backupLocal();
  } else {
    // Keep a locally saved assessor declaration the database copy does
    // not carry yet (before the declaration migration is applied).
    const localDecl = Object.fromEntries(local.assessments.filter((x) => x.declaration).map((x) => [x.id, x.declaration]));
    const localVirtual = Object.fromEntries(local.schools.filter((x) => x.isVirtual).map((x) => [x.id, true]));
    store.set('schools', remote.schools.map((x) => x.isVirtual === undefined && localVirtual[x.id] ? { ...x, isVirtual: true } : x));
    store.set('assessments', remote.assessments.map((x) => x.declaration || !localDecl[x.id] ? x : { ...x, declaration: localDecl[x.id] }));
  }
}

function renderLogin() {
  $('#app').innerHTML = `${sessionNotice ? `<section class="card warn"><h2>${esc(sessionNotice)}</h2><p>بياناتك المحلية ونسختها الاحتياطية محفوظة في هذا المتصفح؛ بعد الدخول ستعود بطاقة رفعها إلى القاعدة.</p></section>` : ''}<section class="card">
    <img class="login-logo" src="${LOGO_DATA_URI}" alt="شعار VANTAGE 360 — نظام متكامل للتميز المؤسسي التعليمي"><h1>دخول فريق التقييم</h1>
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
    try { user = await signIn(f.get('email'), f.get('password')); sessionNotice = null; store.set('user', user); audit('تسجيل دخول', user.pilot ? 'وضع تجريبي' : 'Supabase'); await syncFromDb().catch(() => {}); await loadTeam(); render(); } // failure shown as banner via syncStatus
    catch (err) { $('#err').textContent = err.message; }
  };
}

function dashRowsHtml(rows) {
  if (!rows.length) return '<p class="muted">لا تقييمات مطابقة.</p>';
  return `<table><tr><th>المدرسة</th><th>التاريخ</th><th>الحالة</th><th>النتيجة</th><th>المستوى</th><th>ثقة الحكم</th><th>الصلاحية</th><th>فتح</th></tr>
  ${rows.map((r) => `<tr>
    <td>${esc(r.school.name)}${r.virtual ? ' <span class="tag-virtual">افتراضي تجريبي</span>' : ''}</td>
    <td>${esc(r.assessment.date || '')}</td>
    <td><span class="tag-state tag-${r.state.key}">${esc(r.state.label)}</span></td>
    <td>${r.result.overall ?? '—'}</td>
    <td>${esc(r.result.dangerGate ? 'مقيّد ببوابة خطر' : (r.result.band || '—'))}</td>
    <td>${esc(r.result.confidence.level)}</td>
    <td>${r.result.overall === null ? '—' : `<span class="${r.expiry.level !== 'ok' ? 'expiry-warn' : ''}">${esc(r.expiry.label)}</span>`}</td>
    <td class="dash-actions"><button class="ghost" data-dash-open="${r.assessment.id}">التقييم</button>
    <button class="ghost" data-dash-panel="report" data-dash-id="${r.assessment.id}">التقرير</button>
    <button class="ghost" data-dash-panel="cert" data-dash-id="${r.assessment.id}">الشهادة</button></td>
  </tr>`).join('')}</table>`;
}

function bindDashRows() {
  document.querySelectorAll('[data-dash-open]').forEach((b) => b.onclick = () => { view = { name: 'assessment', id: b.dataset.dashOpen }; render(); });
  document.querySelectorAll('[data-dash-panel]').forEach((b) => b.onclick = () => { view = { name: 'assessment', id: b.dataset.dashId, panel: b.dataset.dashPanel }; render(); });
}

function renderDashboard() {
  const { schools, assessments } = visible();
  const rows = dashboardRows(schools, assessments, INDICATORS, scoreAssessment);
  const s = summarizeDashboard(schools, rows);
  const card = (label, value, note = '') => `<div class="card dash-card"><small>${label}</small><div class="big">${value}</div>${note ? `<span class="muted">${note}</span>` : ''}</div>`;
  $('#app').innerHTML = `
  <section class="card"><h1>لوحة تحكم فريق التقييم</h1>
    <p class="muted">الأرقام الرئيسة للمدارس الحقيقية فقط؛ الافتراضي التجريبي منفصل وموسوم دائماً حتى لا يضخّم أي متوسط.</p>
    <div class="grid">
      ${card('المؤسسات', s.institutions.real, s.institutions.virtual ? `+ ${s.institutions.virtual} افتراضية تجريبية` : '')}
      ${card('التقييمات', s.assessments.real, s.assessments.virtual ? `+ ${s.assessments.virtual} افتراضية تجريبية` : '')}
      ${card('قابلة للإصدار', s.issuable)}
      ${card('قيد التوثيق', s.documentation)}
      ${card('غير مكتملة', s.incomplete)}
      ${card('بانتظار تأكيد مقيّم', s.declaration)}
      ${s.danger ? card('مقيّدة ببوابة خطر', s.danger) : ''}
      ${card('متوسط نتائج الحقيقية', s.averageOverall ?? '—', s.averageVirtual !== null ? `متوسط الافتراضية وحده ${s.averageVirtual}` : '')}
      ${s.expiringSoon ? card('صلاحيات تنتهي قريباً أو انتهت', s.expiringSoon, 'تحتاج جدولة إعادة تقييم') : ''}
    </div>
    ${(() => { const alerts = dashboardAlerts(rows); return alerts.length ? `<h2>تنبيهات تحتاج إجراء</h2><ul class="alerts">${alerts.map((al) => `<li><button class="ghost" data-dash-open="${al.assessmentId}">فتح</button> ${esc(al.text)}</li>`).join('')}</ul>` : '<p class="muted">لا تنبيهات صلاحية أو بوابة خطر أو تأكيد معلّق على المدارس الحقيقية.</p>'; })()}
    <h2>توزيع مستويات المدارس الحقيقية</h2>
    <div class="grid">${BAND_NAMES.map((b) => card(b, s.bandDistribution[b],
      s.bandDistributionVirtual[b] ? `+ ${s.bandDistributionVirtual[b]} افتراضية` : '')).join('')}</div>
  </section>
  <section class="card"><h2>أحدث التقييمات</h2>
    <div class="grid dash-filters">
      <div><label>بحث شامل</label><input id="dashQuery" value="${esc(dashFilter.query)}" placeholder="اسم أو مدينة أو حالة أو مستوى أو تاريخ"></div>
      <div><label>الحالة</label><select id="dashState">
        <option value="">كل الحالات</option>
        ${[['incomplete', 'غير مكتمل'], ['documentation', 'بانتظار توثيق'], ['declaration', 'بانتظار تأكيد مقيّم'], ['danger', 'مقيّد ببوابة خطر'], ['issuable', 'قابل للإصدار']]
          .map(([k, l]) => `<option value="${k}" ${dashFilter.state === k ? 'selected' : ''}>${l}</option>`).join('')}
      </select></div>
      <div><label>المستوى</label><select id="dashBand">
        <option value="">كل المستويات</option>
        ${BAND_NAMES.map((b) => `<option value="${b}" ${dashFilter.band === b ? 'selected' : ''}>${b}</option>`).join('')}
      </select></div>
    </div>
    <div id="dashRows">${dashRowsHtml(filterRows(rows, dashFilter))}</div>
  </section>`;
  const refresh = () => { $('#dashRows').innerHTML = dashRowsHtml(filterRows(rows, dashFilter)); bindDashRows(); };
  $('#dashQuery').oninput = (e) => { dashFilter.query = e.target.value; refresh(); };
  $('#dashState').onchange = (e) => { dashFilter.state = e.target.value; refresh(); };
  $('#dashBand').onchange = (e) => { dashFilter.band = e.target.value; refresh(); };
  bindDashRows();
}

// Public client portal: reached only with a valid per-assessment link.
// No login, no navigation, no other school reachable from here.
async function renderPortalPage() {
  nav();
  $('#app').innerHTML = '<section class="card"><h1>بوابة العميل</h1><p>جارٍ التحقق من رابط البوابة…</p></section>';
  await loadConfig();
  if (!isConfigured()) {
    $('#app').innerHTML = '<section class="card warn"><h1>بوابة العميل غير متاحة حالياً</h1><p>قاعدة البيانات غير مربوطة بعد؛ تواصل مع فريق VANTAGE 360.</p></section>';
    return;
  }
  let payload;
  try { payload = await fetchPortal(portalToken); }
  catch (err) {
    $('#app').innerHTML = `<section class="card warn"><h1>بوابة العميل غير مفعّلة بعد</h1><p>تعذر قراءة بيانات البوابة (${esc(err.message)}). قد يحتاج تفعيل البوابة خطوة إعداد لدى مدير المنصة؛ تواصل مع فريق VANTAGE 360.</p></section>`;
    return;
  }
  if (!payload) {
    $('#app').innerHTML = '<section class="card warn"><h1>رابط بوابة غير صالح</h1><p>هذا الرابط غير صحيح أو أُلغي أو انتهت صلاحيته. اطلب رابطاً جديداً من فريق VANTAGE 360.</p></section>';
    return;
  }
  const school = payload.school;
  const assessment = { id: payload.assessment.id, date: payload.assessment.date, entries: payload.entries || {}, declaration: payload.assessment.declaration || undefined };
  const result = scoreAssessment(INDICATORS, assessment.entries, { declaration: assessment.declaration });
  const model = buildPortalModel({ school, assessment, indicators: INDICATORS, domains: DOMAINS, result, profile: payload.profile || null, agreement: payload.agreement || null });
  $('#app').innerHTML = renderPortalHtml(model) + '<div id="reportBox"></div><div id="certBox"></div>';
  const printWith = (cls, fill) => {
    fill();
    document.body.classList.add(cls);
    const done = () => { document.body.classList.remove(cls); window.removeEventListener('afterprint', done); };
    window.addEventListener('afterprint', done);
    window.print();
  };
  const fillReport = () => { $('#reportBox').innerHTML = buildReport({ school, assessment, indicators: INDICATORS, domains: DOMAINS, result }); };
  const fillCert = () => { $('#certBox').innerHTML = buildCertificate({ school, assessment, indicators: INDICATORS, domains: DOMAINS, result }); };
  $('#portalReport').onclick = () => { fillReport(); $('#reportBox').scrollIntoView({ behavior: 'smooth' }); };
  $('#portalPrint').onclick = () => printWith('printing-report', fillReport);
  $('#portalCert').onclick = () => { fillCert(); $('#certBox').scrollIntoView({ behavior: 'smooth' }); };
  const agrBtn = $('#agrAccept');
  if (agrBtn) agrBtn.onclick = async () => {
    const name = $('#agrName').value, title = $('#agrTitle').value;
    const errors = validateAcceptance({ name, title, agreed: $('#agrAgree').checked });
    if (errors.length) { $('#agrState').textContent = errors.join(' '); return; }
    agrBtn.disabled = true; $('#agrState').textContent = 'جارٍ تسجيل القبول…';
    try {
      const res = await acceptAgreement(portalToken, name.trim(), title.trim());
      if (res?.ok) { $('#agrState').textContent = 'سُجل قبول الاتفاقية. شكراً لكم.'; setTimeout(renderPortalPage, 800); }
      else { agrBtn.disabled = false; $('#agrState').textContent = res?.error || 'تعذر تسجيل القبول.'; }
    } catch (err) { agrBtn.disabled = false; $('#agrState').textContent = 'تعذر تسجيل القبول: ' + err.message; }
  };
  $('#portalCertPrint').onclick = () => printWith('printing-cert', fillCert);
}

function currentRows() {
  const { schools, assessments } = visible();
  return dashboardRows(schools, assessments, INDICATORS, scoreAssessment);
}

// Reports & certificates: everything issuable in one place, with each
// assessment's client-portal link status. Portal status needs the
// database; before its migration the section says so plainly.
function renderReports() {
  const rows = currentRows();
  const issuable = rows.filter((r) => r.state.key === 'issuable' || r.result.certificate.eligible);
  const pending = rows.filter((r) => !issuable.includes(r));
  const rowHtml = (r) => `<tr>
    <td>${esc(r.school.name)}${r.virtual ? ' <span class="tag-virtual">افتراضي تجريبي</span>' : ''}</td>
    <td>${esc(r.assessment.date || '')}</td><td>${r.result.overall ?? '—'}</td>
    <td>${esc(r.result.dangerGate ? 'مقيّد ببوابة خطر' : (r.result.band || '—'))}</td>
    <td>${r.result.certificate.eligible ? 'مؤهلة للمنح' : 'غير ممنوحة: ' + esc(r.result.certificate.reasons.join('؛ '))}</td>
    <td>${r.result.overall === null ? '—' : esc(r.expiry.label)}</td>
    <td data-portal-status="${r.assessment.id}" class="muted">جارٍ التحقق…</td>
    <td class="dash-actions"><button class="ghost" data-dash-panel="report" data-dash-id="${r.assessment.id}">التقرير</button>
    <button class="ghost" data-dash-panel="cert" data-dash-id="${r.assessment.id}">الشهادة</button>
    <button class="ghost" data-dash-panel="portal" data-dash-id="${r.assessment.id}">رابط البوابة</button></td></tr>`;
  $('#app').innerHTML = `
  <section class="card"><h1>التقارير والشهادات</h1>
    <p class="muted">القابلة للإصدار أولاً. شهادة المستوى تقديرية من الشركة بمنهجيتها الداخلية، ليست ISO ولا اعتماداً رسمياً.</p>
    ${issuable.length ? `<table><tr><th>المدرسة</th><th>التاريخ</th><th>النتيجة</th><th>المستوى</th><th>الشهادة</th><th>الصلاحية</th><th>رابط بوابة العميل</th><th>فتح</th></tr>${issuable.map(rowHtml).join('')}</table>`
      : '<p>لا تقارير قابلة للإصدار بعد.</p>'}
  </section>
  ${pending.length ? `<section class="card"><h2>لم تصل للإصدار بعد</h2>
    <table><tr><th>المدرسة</th><th>الحالة</th><th>اكتمال التقييم</th><th>اكتمال الدليل والحكم</th><th>فتح</th></tr>
    ${pending.map((r) => `<tr><td>${esc(r.school.name)}${r.virtual ? ' <span class="tag-virtual">افتراضي تجريبي</span>' : ''}</td>
      <td>${esc(r.state.label)}</td><td>${r.result.completeness}%</td><td>${r.result.evidenceRate}%</td>
      <td><button class="ghost" data-dash-open="${r.assessment.id}">التقييم</button></td></tr>`).join('')}
    </table></section>` : ''}`;
  bindDashRows();
  const setStatus = (text) => document.querySelectorAll('[data-portal-status]').forEach((el) => { el.textContent = text; });
  if (!isConfigured() || !user?.token) { setStatus('يحتاج دخولاً بحساب حقيقي'); return; }
  dbCall((t) => db.listAllPortalLinks(t)).then((links) => {
    document.querySelectorAll('[data-portal-status]').forEach((el) => {
      const active = (links || []).find((l) => l.assessment_id === el.dataset.portalStatus && !l.revoked_at);
      el.textContent = active ? `رابط فعال منذ ${(active.created_at || '').slice(0, 10)}` : 'لا رابط بعد';
    });
  }).catch(() => setStatus('بوابة العميل غير مفعّلة بعد — يحتاج ترحيل البوابة في Supabase'));
}

function renderFollowup() {
  const items = followUpItems(currentRows(), INDICATORS);
  const s = followUpSummary(items);
  $('#app').innerHTML = `
  <section class="card"><h1>متابعة خطط الرفع</h1>
    <p class="muted">بنود أولويات كل تقييم مكتمل، المستحق أولاً. التحقق يكون بإعادة تقييم المؤشر بدليل جديد. الأرقام للمدارس الحقيقية؛ الافتراضي موسوم.</p>
    <div class="grid">
      <div class="card dash-card"><small>مستحقة الآن</small><div class="big">${s.due}</div></div>
      <div class="card dash-card"><small>يقترب موعدها</small><div class="big">${s.soon}</div></div>
      <div class="card dash-card"><small>قيد المتابعة</small><div class="big">${s.planned}</div></div>
      ${s.virtualDue ? `<div class="card dash-card"><small>مستحقة افتراضية تجريبية</small><div class="big">${s.virtualDue}</div></div>` : ''}
    </div>
    ${items.length ? `<table><tr><th>المدرسة</th><th>البند</th><th>المجال</th><th>الأفق</th><th>المسؤول</th><th>مقياس التحقق</th><th>الحالة</th><th>فتح</th></tr>
    ${items.map((i) => `<tr><td>${esc(i.school.name)}${i.virtual ? ' <span class="tag-virtual">افتراضي</span>' : ''}</td>
      <td>${esc(i.name)}</td><td>${esc(i.domainName)}</td><td>${esc(i.horizon)}</td><td>${esc(i.owner)}</td>
      <td>${esc(i.measure)}</td><td><span class="tag-state tag-${i.status.key === 'due' ? 'danger' : i.status.key === 'soon' ? 'documentation' : 'issuable'}">${esc(i.status.label)}</span></td>
      <td><button class="ghost" data-dash-open="${i.assessmentId}">التقييم</button></td></tr>`).join('')}</table>`
      : '<p>لا بنود متابعة بعد؛ تظهر بعد أول تقييم مكتمل.</p>'}
  </section>`;
  bindDashRows();
}

// Service library: the delivery kit and assessor guide in short form,
// inside the app, so any assessor finds the rules without hunting
// files. Full Word/PDF documents remain with the owner.
function renderLibrary() {
  const actors = [...new Set(store.get('audit', []).map((e) => e.actor).filter((x) => x && x !== '—'))];
  $('#app').innerHTML = `
  <section class="card"><h1>مكتبة الخدمة</h1>
    <p class="muted">مرجع سريع داخل البرنامج. الوثائق الكاملة (حقيبة تقديم الخدمة ودليل تأهيل المقيّمين Word/PDF) لدى مدير المنصة.</p>
    <div class="grid">
      <div class="card"><h2>حقيبة تقديم الخدمة</h2><ul>
        <li>قائمة متطلبات عميل مرمزة (54 متطلباً) تُرسل قبل الزيارة وتتابع الاستلام</li>
        <li>جدول زيارة مكثفة: يوم واحد أو يومان بالساعة</li>
        <li>ستة أدلة مقابلات بحسب الدور، ونموذج ملاحظة صفية وميدانية</li>
        <li>سجل أدلة مرمز EV-### ومحاضر افتتاح وختام وموافقة وسرية</li>
        <li>قائمة جودة قبل الإصدار وأجندة عرض النتائج ومتابعة خطة الرفع</li></ul></div>
      <div class="card"><h2>دليل تأهيل المقيّمين</h2><ul>
        <li>قراءة بطاقة المؤشر، جمع الأدلة وتثليثها، الحكم بالمستويات 1–6</li>
        <li>قواعد المنح والبوابات وثقة الحكم وصلاحية السنة</li>
        <li>6 حالات معايرة بأجوبة نموذجية واختبار تأهيل حدّه 80 من 100</li>
        <li>مسار الاعتماد: متدرب ← مقيّم مشارك ← مقيّم معتمد ← تجديد سنوي</li>
        <li>أخلاقيات وتضارب مصالح ومراجعة جودة قبل كل إصدار</li></ul></div>
      <div class="card"><h2>قواعد لا تُكسر</h2><ul>
        <li>لا تقرير نهائياً قبل 160 مؤشراً بدليل وحكم لكل مؤشر</li>
        <li>لا مستوى مرتفعاً مع بوابة خطر أو مجال دون حدّه الأدنى</li>
        <li>القالب صياغة مساعدة، لا دليل؛ ودليل لكل مجال، لا نص واحد للكل</li>
        <li>الشهادة تقديرية من الشركة؛ ليست ISO ولا اعتماداً رسمياً</li>
        <li>رابط بوابة العميل ككلمة مرور: لمدرسة واحدة، ويُلغى عند الحاجة</li></ul></div>
      <div class="card"><h2>فريق التقييم</h2>
        <p>الحسابات بدعوة مدير المنصة فقط، ولا تسجيل ذاتياً. من ظهر في سجل تدقيق هذا المتصفح:</p>
        ${actors.length ? `<ul>${actors.map((x) => `<li dir="ltr">${esc(x)}</li>`).join('')}</ul>` : '<p class="muted">لا نشاط مسجلاً بعد في هذا المتصفح.</p>'}
        <p class="muted">إدارة الحسابات والصلاحيات من Supabase لدى مدير المنصة.</p></div>
    </div>
    <p class="muted">مرحلة لاحقة عند الحاجة، لا الآن: إدارة علاقات عملاء كاملة وفوترة ومدفوعات.</p>
  </section>`;
}

function renderHome() {
  const allSchools = store.get('schools', []);
  const allAssessments = store.get('assessments', []);
  const { schools, assessments } = visible();
  const auditCount = Object.keys(auditLevels()).length;
  const local = localSnapshot();
  const plan = user?.token ? (pendingPlan || planUpload(local, syncStatus?.state === 'synced' ? { schools, assessments } : null)) : null;
  const showImport = Boolean(user?.token && plan?.needsUpload);
  const showAuditRestore = !showImport && auditCount && entryCount(assessments) === 0 && assessments.length;
  const sessionDead = Boolean(user?.token && isSessionExpiring(user) && !user.refreshToken);
  const syncBanner = sessionDead ? `<section class="card warn"><h2>${esc(SESSION_EXPIRED_MESSAGE)}</h2><p>جلستك المحفوظة قديمة ولا يمكن تجديدها تلقائياً. سجّل الدخول مجدداً ولن تُمس بياناتك المحلية أو نسختها الاحتياطية، وستعود بطاقة الرفع بعد الدخول.</p><button id="relogin">تسجيل الدخول مجدداً</button></section>`
    : !user?.token ? ''
    : syncStatus?.state === 'error' ? `<section class="card warn"><h2>تعذرت المزامنة مع قاعدة البيانات</h2><p>${esc(syncStatus.message)}</p></section>`
    : syncStatus?.state === 'synced' && !showImport ? `<section class="card"><p>حالة الحفظ: <strong>محفوظ في القاعدة</strong></p></section>` : '';
  $('#app').innerHTML = `
  ${syncBanner}
  ${showImport ? `<section class="card warn"><h2>بيانات محلية غير محفوظة في القاعدة</h2><p>في هذا المتصفح ${local.schools.length} مؤسسة و${local.assessments.length} تقييم (${entryCount(local.assessments)} مدخلاً) غير مؤكدة في قاعدة البيانات، فلن تظهر من متصفح آخر. لن تُحذف قبل نجاح الرفع والتحقق منه.</p><button id="importLocal">رفعها الآن إلى القاعدة</button> <span id="importState"></span></section>` : ''}
  ${showAuditRestore ? `<section class="card warn"><h2>استعادة مستويات من سجل التدقيق</h2><p>التقييم الحالي فارغ، لكن سجل التدقيق في هذا المتصفح يحمل ${auditCount} مستوى مؤشر سجلته سابقاً. يمكن استعادتها إلى التقييم الحالي؛ الدليل والحكم يعاد إدخالهما من قوالب المبررات.</p><button id="restoreAudit">استعادة المستويات من سجل التدقيق</button> <span id="importState"></span></section>` : ''}
  <section class="card"><h1>مؤسسات تقييم التميز</h1>
  <form id="school"><div class="grid">
    <div><label>اسم المدرسة</label><input name="name" required></div>
    <div><label>المدينة</label><input name="city"></div>
    <div><label>عدد الطلاب</label><input name="students" type="number" min="0"></div>
    ${isOwner(me()) ? '<div><label><input type="checkbox" name="isVirtual" style="width:auto"> افتراضي تجريبي (يُستبعد من أرقام المدارس الحقيقية)</label></div>' : ''}
  </div><button>إضافة مؤسسة</button></form></section>
  ${schools.map((s) => `<section class="card"><h2>${esc(s.name)}${isVirtualSchool(s) ? ' <span class="tag-virtual">افتراضي تجريبي</span>' : ''}</h2>
    <p class="muted">${esc(s.city || '')} ${s.students ? '· ' + esc(s.students) + ' طالب' : ''}</p>
    ${isOwner(me()) ? `<details class="noprint"><summary>تعديل بيانات المؤسسة</summary>
      <form class="schoolEdit" data-school="${s.id}"><div class="grid">
        <div><label>اسم المدرسة</label><input name="name" required value="${esc(s.name)}"></div>
        <div><label>المدينة</label><input name="city" value="${esc(s.city || '')}"></div>
        <div><label>عدد الطلاب</label><input name="students" type="number" min="0" value="${esc(s.students ?? '')}"></div>
        <div><label><input type="checkbox" name="isVirtual" style="width:auto" ${isVirtualSchool(s) ? 'checked' : ''}> افتراضي تجريبي (يُستبعد من أرقام المدارس الحقيقية ويظهر وسمه في التقرير والشهادة)</label></div>
      </div><button>حفظ التعديل في القاعدة</button> <span class="schoolEditState"></span></form></details>` : ''}
    <button data-new="${s.id}">بدء تقييم تميز جديد</button>
    ${assessments.filter((a) => a.schoolId === s.id).map((a) => {
      const r = scoreAssessment(INDICATORS, a.entries, { declaration: a.declaration });
      return `<p><button class="ghost" data-open="${a.id}">تقييم ${esc(a.date)}</button>
        اكتمال ${r.completeness}% ${r.overall !== null ? '· مستوى التميز ' + r.overall : ''} ${r.band ? '· ' + esc(r.band) : ''}</p>`;
    }).join('')}
  </section>`).join('') || '<section class="card">لا مؤسسات بعد.</section>'}`;
  const relogin = $('#relogin');
  if (relogin) relogin.onclick = () => expireSession();
  const imp = $('#importLocal');
  if (imp) imp.onclick = async () => { imp.disabled = true; $('#importState').textContent = 'جارٍ الرفع والتحقق…'; try { await uploadLocal(); render(); } catch (err) { if (!user) return; imp.disabled = false; setSyncStatus(syncStateAfter({ ok: false, error: err })); $('#importState').textContent = 'تعذر الرفع: ' + err.message + ' — بياناتك المحلية محفوظة في هذا المتصفح.'; } };
  const rst = $('#restoreAudit');
  if (rst) rst.onclick = async () => {
    rst.disabled = true; $('#importState').textContent = 'جارٍ الاستعادة…';
    try {
      const a = assessments[assessments.length - 1];
      for (const [code, level] of Object.entries(auditLevels())) {
        a.entries[code] = { ...(a.entries[code] || {}), level };
        if (isConfigured() && user?.token) await dbCall((t) => db.upsertEntry(t, { assessment_id: a.id, indicator_code: code, level, evidence: a.entries[code].evidence || null, judgment: a.entries[code].judgment || null, danger_gate: Boolean(a.entries[code].dangerGate) }));
      }
      store.set('assessments', assessments); audit('استعادة مستويات من سجل التدقيق', a.id);
      view = { name: 'assessment', id: a.id }; render();
    } catch (err) { rst.disabled = false; $('#importState').textContent = 'تعذرت الاستعادة: ' + err.message; }
  };
  $('#school').onsubmit = async (e) => {
    e.preventDefault(); const f = new FormData(e.target);
    let school = { id: crypto.randomUUID(), name: f.get('name'), city: f.get('city'), students: f.get('students') || null, isVirtual: Boolean(f.get('isVirtual')) };
    if (isConfigured() && user?.token) {
      const base = { id: school.id, name: school.name, city: school.city, students: school.students ? Number(school.students) : null };
      try {
        let row;
        try { row = await dbCall((t) => db.createSchool(t, { ...base, is_virtual: school.isVirtual })); }
        catch (err) {
          if (!/is_virtual/.test(err.message)) throw err;
          row = await dbCall((t) => db.createSchool(t, base));
        }
        school = { id: row.id, name: row.name, city: row.city, students: row.students, isVirtual: row.is_virtual === undefined ? school.isVirtual : Boolean(row.is_virtual) };
      } catch (err) { setSyncStatus(syncStateAfter({ ok: false, error: err })); pendingPlan = null; }
    }
    allSchools.push(school);
    store.set('schools', allSchools); audit('إنشاء مؤسسة', school.name); render();
  };
  document.querySelectorAll('.schoolEdit').forEach((form) => form.onsubmit = async (e) => {
    e.preventDefault();
    const state = form.querySelector('.schoolEditState');
    const f = new FormData(form);
    const target = allSchools.find((x) => x.id === form.dataset.school);
    if (!target) return;
    const patch = { name: String(f.get('name') || '').trim(), city: f.get('city') || null, students: f.get('students') ? Number(f.get('students')) : null, is_virtual: Boolean(f.get('isVirtual')) };
    if (!patch.name) { state.textContent = 'اسم المدرسة مطلوب.'; return; }
    state.textContent = 'جارٍ الحفظ في القاعدة…';
    let flagPending = false;
    if (isConfigured() && user?.token) {
      try {
        let row;
        try { row = await dbCall((t) => db.updateSchool(t, target.id, patch)); }
        catch (err) {
          if (!/is_virtual/.test(err.message)) throw err;
          // Name/city/students persist now; only the flag waits for the
          // is_virtual migration, kept locally and said plainly.
          const { is_virtual, ...rest } = patch;
          row = await dbCall((t) => db.updateSchool(t, target.id, rest));
          flagPending = true;
        }
        if (row.name !== patch.name) throw new Error('لم يثبت الاسم الجديد في القاعدة؛ أعد المحاولة.');
      } catch (err) { state.textContent = 'تعذر الحفظ في القاعدة: ' + err.message + ' — لم يتغير شيء.'; return; }
    }
    target.name = patch.name; target.city = patch.city; target.students = patch.students; target.isVirtual = patch.is_virtual;
    store.set('schools', allSchools);
    audit('تعديل بيانات مؤسسة', `${patch.name}${patch.is_virtual ? ' — افتراضي تجريبي' : ''}`);
    if (flagPending) { state.textContent = 'حُفظ الاسم في القاعدة؛ علم «افتراضي تجريبي» محفوظ في هذا المتصفح فقط حتى تطبيق ترحيل is_virtual في Supabase.'; return; }
    render();
  });
  document.querySelectorAll('[data-new]').forEach((b) => b.onclick = async () => {
    let a = { id: crypto.randomUUID(), schoolId: b.dataset.new, date: new Date().toISOString().slice(0, 10), entries: {} };
    if (isConfigured() && user?.token) {
      try {
        const row = await dbCall((t) => db.createAssessment(t, { id: a.id, school_id: a.schoolId, assessor: user.userId, methodology_version: 'v1' }));
        a = { ...a, id: row.id };
      } catch (err) { setSyncStatus(syncStateAfter({ ok: false, error: err })); pendingPlan = null; }
    }
    allAssessments.push(a); store.set('assessments', allAssessments); audit('إنشاء تقييم تميز', a.id);
    view = { name: 'assessment', id: a.id }; render();
  });
  document.querySelectorAll('[data-open]').forEach((b) => b.onclick = () => { view = { name: 'assessment', id: b.dataset.open }; render(); });
}

function renderAssessment(id) {
  const assessments = store.get('assessments', []);
  const a = assessments.find((x) => x.id === id);
  const school = store.get('schools', []).find((s) => s.id === a?.schoolId);
  if (!a || !visible().assessments.some((x) => x.id === id)) {
    $('#app').innerHTML = '<section class="card warn"><h1>لا صلاحية وصول</h1><p>هذا التقييم غير مسند إليك. اطلب من مدير المنصة إسناده إن كان من مهامك.</p></section>';
    return;
  }
  const r = scoreAssessment(INDICATORS, a.entries, { declaration: a.declaration });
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
    <p>ثقة الحكم: <strong>${esc(r.confidence.level)}</strong> <span class="muted">(${esc(r.confidence.basis)})</span></p>
    ${r.downgraded && !r.dangerGate ? `<p class="warn card">خفّضت قاعدة المنح المستوى من «${esc(r.rawBand)}» إلى «${esc(r.band)}»: ${r.awardBlockers.map((b) => esc(b.reason)).join('؛ ')}. القاعدة ببساطة: «التميز» لا مجال دون 55، و«المدرسة الرائدة» لا مجال دون 70 ولا الطالب والنتائج والعمليات التعليمية دون 75.</p>` : ''}
    <p class="muted">${esc(r.methodology)}</p><p>حالة الحفظ: <strong>${syncStatus?.state === 'synced' && !pendingPlan ? 'محفوظ في القاعدة' : 'محلي فقط — غير مؤكد في القاعدة'}</strong>${syncStatus?.state === 'error' ? ' · ' + esc(syncStatus.message) : ''}</p>
    <div class="noprint card ${a.declaration?.confirmed ? '' : 'warn'}"><h2>تأكيد المقيّم قبل الإصدار</h2>
    <p>قبل إصدار التقرير والشهادة أكّد واحداً من اثنين ببساطة:</p>
    <label><input type="radio" name="decl" value="ok" ${a.declaration?.confirmed ? 'checked' : ''} style="width:auto"> أؤكد أنه لا خطر سلامة أو حماية طفل أو مخالفة قانونية جوهرية معروفة غير مسجلة في هذا التقييم.</label><br>
    <label><input type="radio" name="decl" value="risk" ${a.declaration?.knownRisk ? 'checked' : ''} style="width:auto"> يوجد خطر معروف غير مسجل، وسأسجله هنا (يمنع المستوى المرتفع والشهادة حتى يعالج ويعاد التقييم).</label>
    <textarea id="declNote" placeholder="وصف الخطر المعروف باختصار إن وُجد">${esc(a.declaration?.note || '')}</textarea>
    <p><button id="declSave">حفظ التأكيد</button> <span id="declState">${a.declaration?.at ? 'آخر تأكيد: ' + esc(a.declaration.at.slice(0, 10)) : ''}</span></p></div>
    <p class="noprint"><button id="report">تقرير مستوى التميز</button>
    <button id="excel" class="ghost">تصدير Excel</button>
    <button id="print" class="ghost">طباعة التقرير</button>
    <button id="cert" class="ghost">شهادة المستوى التقديرية</button>
    <button id="certPrint" class="ghost">طباعة الشهادة</button></p>
    ${r.certificate.eligible ? '' : `<p class="muted noprint">الشهادة غير ممنوحة بعد: ${r.certificate.reasons.map(esc).join('؛ ')}.</p>`}
    <div class="noprint card" id="portalCard"><h2>بوابة العميل</h2>
    <p>رابط خاص بهذا التقييم وحده ترسله للمدرسة لترى تقريرها وشهادتها وخطة الرفع ومتابعتها، دون دخول لفريق التقييم ودون رؤية أي مدرسة أخرى. الرابط ككلمة مرور: لا تنشره، ويمكنك إلغاؤه أو تجديده في أي وقت فيموت الرابط القديم فوراً. لا يُخزَّن الرابط نفسه في القاعدة، بل بصمته فقط، فلا يظهر للنسخ إلا لحظة توليده.</p>
    <p id="portalState" class="muted">جارٍ التحقق من رابط البوابة…</p>
    <p id="portalLinkBox" hidden><input id="portalLink" readonly dir="ltr" aria-label="رابط بوابة العميل">
    <button id="portalCopy" class="ghost">نسخ الرابط</button></p>
    <p><button id="portalGen">توليد رابط بوابة</button>
    <button id="portalRevoke" class="ghost" hidden>إلغاء الرابط الفعال</button></p></div>
    <div class="noprint card" id="clientCard"><h2>بيانات العميل والاتفاقية الإلكترونية</h2>
    <p class="muted">بيانات المدرسة الأساسية، ثم اتفاقية عمل وتفويض يقبلها المخول إلكترونياً من بوابة العميل باسمه ومنصبه ووقت القبول. موافقة موثقة بالاسم والوقت والرابط، ليست توقيعاً رقمياً معتمداً نظاماً.</p>
    <form id="profileForm"><div class="grid">
      ${CLIENT_FIELDS.map(([k, label]) => `<div><label>${label}</label><input name="${k}" value="${esc(school?.profile?.[k] || (k === 'school_name' ? school?.name || '' : k === 'city' ? school?.city || '' : ''))}"></div>`).join('')}
    </div><button>حفظ بيانات العميل</button> <span id="profileState"></span></form>
    <p id="agreementState" class="muted">جارٍ التحقق من الاتفاقية…</p>
    <p><button id="agreementSave" class="ghost">إعداد الاتفاقية من البيانات أعلاه</button>
    <button id="agreementPrint" class="ghost">عرض الاتفاقية وطباعتها</button></p>
    <div id="agreementBox"></div></div>
    <div class="noprint card" id="sendCard"><h2>إرسال للعميل</h2>
    <p class="muted">اختر في كل مرة ما تريد إرساله فقط — لا شيء مختار افتراضياً، والرسالة والسجل يشملان اختيارك وحده. ثم افتح بريدك بالرسالة جاهزة وأرفق ملفات PDF المختارة، وأكّد الإرسال هنا ليُسجل. البرنامج نفسه لا يرسل بريداً، فلا يُدّعى إرسال لم يحدث.</p>
    ${Object.entries(PACKAGE_ITEMS).map(([k, label]) => `<label><input type="checkbox" class="pkgItem" value="${k}" style="width:auto"> ${label}</label><br>`).join('')}
    <p><button id="pkgBuild" disabled>تجهيز الرسالة بالمختار فقط</button> <span id="sendState">اختر عنصراً واحداً على الأقل.</span></p>
    <div id="pkgBox"></div>
    <div id="sendLogBox"></div></div>
  </section>
  <section class="card"><h2>المجالات الثمانية</h2><table>
    <tr><th>المجال</th><th>الوزن</th><th>المقيّم</th><th>الدرجة</th></tr>
    ${r.domainScores.map((d) => `<tr><td>${esc(d.name)}</td><td>${d.weight}%</td><td>${d.count}/${d.total}</td><td>${d.score ?? (d.partialScore !== null ? d.partialScore + ' (جزئي)' : '—')}</td></tr>`).join('')}
  </table></section>
  <div id="reportBox"></div><div id="certBox"></div>
  <div class="domainnav noprint">${DOMAINS.map((d) => { const inds = INDICATORS.filter((i) => i.domain === d.code); const done = inds.filter((i) => a.entries[i.c]?.level).length; return `<a href="#dom-${d.code}">${esc(d.name)} ${done}/${inds.length}</a>`; }).join('')}
    <button class="ghost" id="nextMissing">التالي غير المقيّم</button><span class="saved" id="saveState"></span></div>
  <section class="card noprint"><h2>النواقص مجمعة</h2>
    ${(() => { const noLevel = INDICATORS.filter((i) => !a.entries[i.c]?.level); const noEv = INDICATORS.filter((i) => a.entries[i.c]?.level && !(a.entries[i.c].evidence?.trim() && a.entries[i.c].judgment?.trim())); return `<p>غير مقيّم: <strong>${noLevel.length}</strong> · مقيّم بلا دليل/حكم مكتمل: <strong>${noEv.length}</strong></p><p class="muted">الحكم والمبرر والدليل شرط إصدار التقرير النهائي، لا شرط حفظ كل خطوة؛ قيّم بسرعة الآن وأكمل التوثيق لاحقاً.</p><div class="progress"><i style="width:${r.completeness}%"></i></div>${noEv.length ? '<p><button id="bulkOpen">توثيق النواقص بقوالب</button></p>' : ''}`; })()}
  </section>
  <div id="bulkBox" class="noprint"></div>
  ${DOMAINS.map((d) => `<section class="card noprint" id="dom-${d.code}"><h2>${esc(d.name)} (${d.weight}%)</h2>
    ${INDICATORS.filter((i) => i.domain === d.code).map((i) => {
      const e = a.entries[i.c] || {};
      const incomplete = e.level && !(e.evidence?.trim() && e.judgment?.trim());
      return `<div class="ind ${incomplete || !e.level ? 'missing' : ''}" id="ind-${i.c}">
      <strong>${i.c} — ${esc(i.n)}</strong> <span class="muted">(${esc(i.t)} · ${esc(i.standardName)})</span>
      <div class="lvls" role="group" aria-label="المستوى">${[1,2,3,4,5,6].map((n) => `<button type="button" data-lvl="${n}" data-c="${i.c}" class="${e.level === n ? 'on' : ''}" title="${esc(i.L[n-1])}">${n}</button>`).join('')}
      <span class="muted">${e.level ? esc(i.L[e.level-1]) : 'اختر المستوى بنقرة واحدة'}</span></div>
      <details ${incomplete ? '' : ''}><summary>الدليل والحكم ومبرره ${incomplete ? '(ناقص — يلزم قبل إصدار التقرير)' : e.level ? '(مكتمل)' : ''}</summary>
      <div class="chips">${['شواهد ميدانية ووثائق معتمدة تؤكد هذا المستوى.','ممارسة قائمة جزئياً وتحتاج استكمالاً وتوثيقاً.','لا توجد ممارسة منظمة بعد؛ الحكم مبني على غياب الدليل.','أداء مستقر ومقاس بنتائج موثقة عبر فترة كافية.'].map((t) => `<button type="button" data-template="${esc(t)}" data-c="${i.c}">${esc(t.slice(0,28))}…</button>`).join('')}</div>
      <label>الدليل</label><textarea data-f="evidence" data-c="${i.c}" placeholder="مرجع الدليل أو وصفه باختصار">${esc(e.evidence || '')}</textarea>
      <label>الحكم ومبرره</label><textarea data-f="judgment" data-c="${i.c}" placeholder="لماذا هذا المستوى؟ اختر قالباً ثم عدّله">${esc(e.judgment || '')}</textarea>
      <label><input type="checkbox" data-f="dangerGate" data-c="${i.c}" ${e.dangerGate ? 'checked' : ''} style="width:auto"> بوابة خطر مخترقة (سلامة/سيولة تهدد البقاء)</label>
      </details>
      <details><summary>وصف المستويات وبطاقة المؤشر</summary><ol>${i.L.map((l) => `<li>${esc(l)}</li>`).join('')}</ol><pre>${esc(i.card)}</pre></details>
      </div>`;
    }).join('')}</section>`).join('')}`;

  const save = () => { store.set('assessments', assessments); const el = $('#saveState'); if (el) el.textContent = 'حُفظ تلقائياً ' + new Date().toLocaleTimeString('ar-SA'); };
  let saveTimer;
  const persistEntry = (c) => {
    save(); clearTimeout(saveTimer);
    saveTimer = setTimeout(() => {
      if (isConfigured() && user?.token) {
        const e2 = a.entries[c];
        dbCall((t) => db.upsertEntry(t, { assessment_id: a.id, indicator_code: c, level: e2.level ?? null, evidence: e2.evidence || null, judgment: e2.judgment || null, danger_gate: Boolean(e2.dangerGate) }))
          .catch((err) => { backupLocal(); const el = $('#saveState'); if (el) el.textContent = 'حُفظ محلياً؛ تعذر الحفظ في القاعدة: ' + err.message; });
      }
    }, 600);
  };
  document.querySelectorAll('[data-lvl]').forEach((b) => b.onclick = () => {
    const c = b.dataset.c; a.entries[c] ??= {};
    const old = a.entries[c].level;
    a.entries[c].level = Number(b.dataset.lvl);
    b.parentElement.querySelectorAll('button').forEach((x) => x.classList.toggle('on', x === b));
    audit('تغيير قيمة مؤشر', `${c} level: ${old ?? '—'} ← ${a.entries[c].level}`);
    persistEntry(c);
  });
  document.querySelectorAll('[data-template]').forEach((b) => b.onclick = () => {
    const c = b.dataset.c; a.entries[c] ??= {};
    a.entries[c].judgment = b.dataset.template;
    const ta = document.querySelector(`textarea[data-f="judgment"][data-c="${c}"]`);
    if (ta) { ta.value = b.dataset.template; ta.focus(); }
    persistEntry(c);
  });
  document.querySelectorAll('[data-c]').forEach((el) => {
    if (el.dataset.lvl || el.dataset.template) return;
    el.oninput = el.onchange = () => {
      const c = el.dataset.c, f = el.dataset.f; if (!f) return;
      a.entries[c] ??= {};
      a.entries[c][f] = f === 'dangerGate' ? el.checked : el.value;
      persistEntry(c);
    };
  });
  const nm = $('#nextMissing');
  if (nm) nm.onclick = () => {
    const next = INDICATORS.find((i) => !a.entries[i.c]?.level) || INDICATORS.find((i) => !(a.entries[i.c]?.evidence?.trim() && a.entries[i.c]?.judgment?.trim()));
    if (next) document.getElementById('ind-' + next.c)?.scrollIntoView({ behavior: 'smooth', block: 'center' });
  };
  const bulkBtn = $('#bulkOpen');
  if (bulkBtn) bulkBtn.onclick = () => {
    const groups = groupUndocumented(INDICATORS, a.entries);
    const proposals = Object.fromEntries(buildProposals(INDICATORS, a.entries).map((p) => [p.code, p]));
    const session = domainEvidenceSession(DOMAINS, INDICATORS, a.entries);
    $('#bulkBox').innerHTML = `<section class="card warn"><h2>مراجعة توثيق النواقص بقوالب</h2>
    <p><strong>تنبيه منهجي:</strong> القالب صياغة مساعدة لا دليل؛ لا تعتمد نصاً لا يصف ما رأيته فعلاً، ولا قالب واحداً لكل المجالات. لن يُطبق شيء قبل معاينتك وموافقتك الصريحة، ويبقى التقرير محظوراً حتى يكتمل الدليل والحكم لكل مؤشر.</p>
    <h3>جلسة أدلة المجالات الثمانية (مرتبة بالوزن)</h3>
    <p class="muted">لكل مجال دليل واحد من مصدر اطلعت عليه فعلاً: املأ الأقواس، أكّد أن النص يصف الدليل الفعلي، ثم عبّئ حقول الدليل الفارغة لمؤشرات المجال المحددة فقط. لا يُطبق دليل ما زالت فيه أقواس غير مملوءة، ولا دون تأكيد المجال. قاعدة النوع: مؤشر هيكل تسمّى وثيقته وجهة اعتمادها؛ مؤشر ممارسة يسمّى ما لاحظته أو المحضر/العينة؛ مؤشر نتائج يذكر الرقم والفترة والمصدر.</p>
    ${session.map((s) => `<div class="ind ${s.count ? 'missing' : ''}">
      <strong>${esc(s.domainName)} (${s.weight}%)</strong> · نواقص المجال: <strong>${s.count}</strong>
      <p class="muted">مصدر الدليل المقترح: ${esc(s.hint)}</p>
      <label>دليل المجال (املأ الأقواس فقط)</label>
      <textarea class="domainEvidence" data-domain="${s.domain}" ${s.count ? '' : 'disabled'}>${esc(s.template)}</textarea>
      <label><input type="checkbox" class="domainConfirm" data-domain="${s.domain}" style="width:auto" ${s.count ? '' : 'disabled'}> أؤكد أن نص دليل هذا المجال يصف الدليل الفعلي الذي اطلعت عليه</label>
      <p><button type="button" class="ghost domainFill" data-domain="${s.domain}" ${s.count ? '' : 'disabled'}>تعبئة حقول الدليل الفارغة لمؤشرات هذا المجال المحددة</button> <span class="domainState" data-domain="${s.domain}"></span></p>
    </div>`).join('')}
    ${groups.map((g) => `<h3>${esc(g.domainName)}</h3>${g.levels.map((b) => `<h4>المستوى ${b.level} (${b.items.length})</h4>
      ${b.items.map((i) => { const p = proposals[i.c]; return `<div class="ind missing">
        <label><input type="checkbox" class="bulkInclude" data-c="${i.c}" checked style="width:auto"> <strong>${i.c} — ${esc(i.n)}</strong></label>
        <label>الحكم ومبرره (قالب قابل للتعديل)</label>
        <textarea class="bulkJudgment" data-c="${i.c}">${esc(p.judgment)}</textarea>
        <label>الدليل المختصر</label>
        <textarea class="bulkEvidence" data-c="${i.c}" placeholder="مرجع الدليل الفعلي أو وصفه باختصار">${esc(p.evidence)}</textarea>
      </div>`; }).join('')}`).join('')}`).join('')}
    <p id="bulkPreview" class="muted"></p>
    <label><input type="checkbox" id="bulkApprove" style="width:auto"> عاينت المقترحات المحددة وأوافق صراحة على تطبيقها</label>
    <p><button id="bulkApply">تطبيق التوثيق المعتمد</button> <span id="bulkState"></span></p></section>`;
    $('#bulkBox').scrollIntoView({ behavior: 'smooth' });
    const domainOf = Object.fromEntries(INDICATORS.map((i) => [i.c, i.domain]));
    const collect = () => [...document.querySelectorAll('.bulkInclude:checked')].map((box) => ({
      code: box.dataset.c,
      domain: domainOf[box.dataset.c],
      judgment: document.querySelector(`.bulkJudgment[data-c="${box.dataset.c}"]`).value,
      evidence: document.querySelector(`.bulkEvidence[data-c="${box.dataset.c}"]`).value,
    }));
    const collectDomainEvidence = () => Object.fromEntries(session.map((s) => [s.domain, {
      text: document.querySelector(`.domainEvidence[data-domain="${s.domain}"]`).value,
      confirmed: document.querySelector(`.domainConfirm[data-domain="${s.domain}"]`).checked,
    }]));
    const preview = () => {
      const list = collect();
      const { ready, incomplete } = validateProposals(list, { domainEvidence: collectDomainEvidence() });
      $('#bulkPreview').textContent = `معاينة: محدد ${list.length} · جاهز للتطبيق ${ready.length} · ناقص دليل أو حكم ${incomplete.length}${incomplete.length ? ' (' + incomplete.slice(0, 8).join('، ') + (incomplete.length > 8 ? '…' : '') + ')' : ''}`;
      return ready;
    };
    $('#bulkBox').addEventListener('input', preview);
    $('#bulkBox').addEventListener('change', preview);
    preview();
    document.querySelectorAll('.domainFill').forEach((btn) => btn.onclick = () => {
      const s = session.find((x) => x.domain === btn.dataset.domain);
      const text = document.querySelector(`.domainEvidence[data-domain="${s.domain}"]`).value;
      const confirmed = document.querySelector(`.domainConfirm[data-domain="${s.domain}"]`).checked;
      const state = document.querySelector(`.domainState[data-domain="${s.domain}"]`);
      const check = validateDomainEvidence(text, confirmed);
      if (!check.ok) {
        state.textContent = check.errors.includes('unfilled-template')
          ? 'املأ كل الأقواس في دليل المجال أولاً؛ لا يُعبأ قالب غير مملوء.'
          : check.errors.includes('empty') ? 'اكتب دليل المجال أولاً.'
          : 'أكّد أولاً أن النص يصف الدليل الفعلي الذي اطلعت عليه.';
        return;
      }
      const items = [...document.querySelectorAll('.bulkEvidence')].map((ta) => ({ code: ta.dataset.c, evidence: ta.value }));
      const selected = [...document.querySelectorAll('.bulkInclude:checked')].map((box) => box.dataset.c);
      let filled = 0;
      for (const p of fillDomainEvidence(items, s.codes, selected, text)) {
        const ta = document.querySelector(`.bulkEvidence[data-c="${p.code}"]`);
        if (ta && ta.value !== p.evidence) { ta.value = p.evidence; filled++; }
      }
      state.textContent = filled ? `عُبئ ${filled} حقل دليل فارغ للمعاينة؛ عدّل فردياً ما مصدره مختلف.` : 'لا حقول فارغة بين مؤشرات المجال المحددة.';
      preview();
    });
    $('#bulkApply').onclick = async () => {
      if (!$('#bulkApprove').checked) { $('#bulkState').textContent = 'يلزم تأكيد المعاينة والموافقة الصريحة أولاً.'; return; }
      const ready = preview();
      if (!ready.length) { $('#bulkState').textContent = 'لا مقترحات جاهزة؛ أكمل دليل كل مجال بلا أقواس وأكّده، أو أكمل الدليل والحكم فردياً.'; return; }
      const btn = $('#bulkApply'); btn.disabled = true; $('#bulkState').textContent = 'جارٍ التطبيق والحفظ…';
      a.entries = applyProposals(a.entries, ready);
      save(); backupLocal();
      let dbError = '';
      if (isConfigured() && user?.token) {
        for (const p of ready) {
          const e2 = a.entries[p.code];
          try {
            await dbCall((t) => db.upsertEntry(t, { assessment_id: a.id, indicator_code: p.code, level: e2.level ?? null, evidence: p.evidence, judgment: p.judgment, danger_gate: Boolean(e2.dangerGate) }));
          } catch (err) { dbError = err.message; break; }
        }
      }
      audit('توثيق جماعي بقوالب معتمد من المقيم', `${ready.length} مؤشراً في التقييم ${a.id}؛ المجالات: ${[...new Set(ready.map((p) => domainOf[p.code]))].join('، ')}`);
      if (dbError) { btn.disabled = false; $('#bulkState').textContent = 'حُفظ محلياً؛ تعذر الحفظ في القاعدة: ' + dbError; return; }
      renderAssessment(a.id);
    };
  };
  const reportHtml = () => buildReport({ school, assessment: a, indicators: INDICATORS, domains: DOMAINS, result: r });
  $('#report').onclick = () => { $('#reportBox').innerHTML = reportHtml(); audit('عرض تقرير التميز', a.id); };
  $('#print').onclick = () => { $('#reportBox').innerHTML = reportHtml(); audit('طباعة التقرير', a.id); document.body.classList.add('printing-report'); const done = () => { document.body.classList.remove('printing-report'); window.removeEventListener('afterprint', done); }; window.addEventListener('afterprint', done); window.print(); };
  const certHtml = () => buildCertificate({ school, assessment: a, indicators: INDICATORS, domains: DOMAINS, result: r });
  $('#cert').onclick = () => { $('#certBox').innerHTML = certHtml(); audit('عرض شهادة المستوى', a.id); $('#certBox').scrollIntoView({ behavior: 'smooth' }); };
  $('#certPrint').onclick = () => { $('#certBox').innerHTML = certHtml(); audit('طباعة شهادة المستوى', a.id); document.body.classList.add('printing-cert'); const done = () => { document.body.classList.remove('printing-cert'); window.removeEventListener('afterprint', done); }; window.addEventListener('afterprint', done); window.print(); };
  $('#declSave').onclick = async () => {
    const choice = document.querySelector('input[name="decl"]:checked')?.value;
    if (!choice) { $('#declState').textContent = 'اختر التأكيد أو تسجيل الخطر أولاً.'; return; }
    const note = $('#declNote').value.trim();
    if (choice === 'risk' && !note) { $('#declState').textContent = 'اكتب وصف الخطر المعروف باختصار.'; return; }
    a.declaration = { confirmed: choice === 'ok', knownRisk: choice === 'risk', note, at: new Date().toISOString(), by: user?.email || '' };
    save(); backupLocal();
    audit(choice === 'ok' ? 'تأكيد مقيّم قبل الإصدار: لا خطر معروف غير مسجل' : 'تسجيل خطر معروف قبل الإصدار', a.id + (note ? ': ' + note : ''));
    let dbNote = '';
    if (isConfigured() && user?.token) {
      try { await dbCall((t) => db.updateDeclaration(t, a.id, a.declaration)); }
      catch (err) { dbNote = ' حُفظ محلياً؛ حفظه في القاعدة يحتاج ترحيل عمود التأكيد (' + err.message + ').'; }
    }
    $('#declState').textContent = 'حُفظ التأكيد.' + dbNote;
    setTimeout(() => renderAssessment(a.id), dbNote ? 2500 : 400);
  };
  // Client-portal link management for this assessment only.
  (() => {
    const state = $('#portalState'), gen = $('#portalGen'), revoke = $('#portalRevoke');
    if (!state) return;
    if (!isConfigured() || !user?.token) {
      state.textContent = 'بوابة العميل تحتاج الدخول بحساب حقيقي وقاعدة بيانات مربوطة.';
      gen.disabled = true; return;
    }
    let active = null;
    const migrationNote = (err) => `بوابة العميل غير مفعّلة بعد: طبّق ترحيل البوابة في Supabase أولاً (${err.message}).`;
    const refreshLinks = async () => {
      try {
        const links = await dbCall((t) => db.listPortalLinks(t, a.id));
        active = (links || []).find((l) => !l.revoked_at) || null;
        state.textContent = active
          ? `يوجد رابط بوابة فعال منذ ${(active.created_at || '').slice(0, 10)}. الرابط نفسه لا يُخزَّن ولا يمكن استرجاعه؛ إن ضاع فجدّده بزر التوليد فيموت القديم.`
          : 'لا رابط بوابة فعال لهذا التقييم بعد.';
        revoke.hidden = !active;
        gen.textContent = active ? 'تجديد الرابط (يلغي القديم)' : 'توليد رابط بوابة';
      } catch (err) { state.textContent = migrationNote(err); gen.disabled = true; }
    };
    gen.onclick = async () => {
      gen.disabled = true; state.textContent = 'جارٍ توليد الرابط…';
      try {
        if (active) await dbCall((t) => db.revokePortalLink(t, active.id));
        const token = generatePortalToken();
        const tokenHash = await hashPortalToken(token);
        await dbCall((t) => db.createPortalLink(t, {
          assessment_id: a.id, token_hash: tokenHash, created_by: user.userId || null,
        }));
        audit('توليد رابط بوابة عميل', a.id);
        $('#portalLink').value = portalUrl(location.origin, token);
        $('#portalLinkBox').hidden = false;
        state.textContent = 'انسخ الرابط الآن وأرسله للمدرسة وحدها؛ لن يظهر مرة أخرى لأن القاعدة تحفظ بصمته فقط.';
        await refreshLinks();
        $('#portalLinkBox').hidden = false;
      } catch (err) { state.textContent = migrationNote(err); }
      gen.disabled = false;
    };
    revoke.onclick = async () => {
      if (!active) return;
      revoke.disabled = true;
      try {
        await dbCall((t) => db.revokePortalLink(t, active.id));
        audit('إلغاء رابط بوابة عميل', a.id);
        $('#portalLinkBox').hidden = true;
        await refreshLinks();
      } catch (err) { state.textContent = migrationNote(err); }
      revoke.disabled = false;
    };
    $('#portalCopy').onclick = async () => {
      const input = $('#portalLink');
      input.select();
      try { await navigator.clipboard.writeText(input.value); state.textContent = 'نُسخ الرابط. أرسله للمدرسة وحدها وعامله ككلمة مرور.'; }
      catch { document.execCommand('copy'); state.textContent = 'حُدد الرابط؛ انسخه الآن.'; }
    };
    refreshLinks();
  })();
  // Client profile, electronic agreement and send-to-client package.
  (() => {
    const profileForm = $('#profileForm');
    if (!profileForm) return;
    const readProfile = () => ({ school_id: school.id, ...Object.fromEntries(new FormData(profileForm)) });
    let agreement = null;
    const agrState = $('#agreementState');
    const showAgreement = () => {
      const profile = readProfile();
      const text = agreementText(profile, { number: agreement?.number, date: a.date });
      $('#agreementBox').innerHTML = `<section class="card"><h2>${esc(text.title)}</h2>
        <p class="muted">رقم الاتفاقية: ${esc(text.number)}${agreement?.status === 'accepted' ? ` · قُبلت إلكترونياً من ${esc(agreement.accepted_by || '')} (${esc(agreement.accepted_title || '')}) في ${esc(String(agreement.accepted_at || '').slice(0, 10))}` : ''}</p>
        <p>${esc(text.parties)}</p>
        ${text.clauses.map(([h, b]) => `<h3>${esc(h)}</h3><p>${esc(b)}</p>`).join('')}</section>`;
      return text;
    };
    const refreshAgreement = async () => {
      if (!isConfigured() || !user?.token) { agrState.textContent = 'الاتفاقية تحتاج الدخول بحساب حقيقي.'; return; }
      try {
        const [profile, agreements, log] = await Promise.all([
          dbCall((t) => db.getClientProfile(t, school.id)).catch(() => null),
          dbCall((t) => db.listAgreements(t, school.id)),
          dbCall((t) => db.listSendLog(t, school.id)).catch(() => []),
        ]);
        if (profile) for (const [k] of CLIENT_FIELDS) {
          const input = profileForm.elements[k];
          if (input && profile[k]) input.value = profile[k];
        }
        agreement = (agreements || [])[0] || null;
        agrState.textContent = agreement
          ? (agreement.status === 'accepted'
            ? `الاتفاقية ${agreement.number} مقبولة إلكترونياً من ${agreement.accepted_by} في ${String(agreement.accepted_at || '').slice(0, 10)}.`
            : `الاتفاقية ${agreement.number} معدة وبانتظار قبول المخول من بوابة العميل.`)
          : 'لا اتفاقية معدة بعد؛ أكمل بيانات العميل ثم اضغط إعداد الاتفاقية.';
        $('#sendLogBox').innerHTML = (log || []).length
          ? `<h3>سجل ما أُرسل للعميل</h3><ul>${log.map((x) => `<li>${esc(String(x.confirmed_at || '').slice(0, 10))} — إلى ${esc(x.recipient)}: ${esc(x.items)} (أكّده ${esc(x.sent_by || '')})</li>`).join('')}</ul>`
          : '<p class="muted">لا إرسال مؤكداً مسجلاً لهذا العميل بعد.</p>';
      } catch (err) {
        agrState.textContent = 'بيانات العميل والاتفاقية غير مفعّلة بعد: طبّق ترحيل الفريق والصلاحيات في Supabase (' + err.message + ').';
      }
    };
    profileForm.onsubmit = async (e) => {
      e.preventDefault();
      const profile = readProfile();
      const errors = validateClientProfile(profile);
      if (errors.length) { $('#profileState').textContent = errors.join(' '); return; }
      try {
        await dbCall((t) => db.upsertClientProfile(t, profile));
        audit('حفظ بيانات عميل', school.name);
        $('#profileState').textContent = 'حُفظت بيانات العميل في القاعدة.';
      } catch (err) { $('#profileState').textContent = 'تعذر الحفظ: طبّق ترحيل الفريق أولاً (' + err.message + ')'; }
    };
    $('#agreementSave').onclick = async () => {
      const profile = readProfile();
      const errors = validateClientProfile(profile);
      if (errors.length) { agrState.textContent = errors.join(' '); return; }
      try {
        await dbCall((t) => db.upsertClientProfile(t, profile));
        agreement = await dbCall((t) => db.upsertAgreement(t, {
          school_id: school.id,
          number: agreement?.number || agreementNumber(school.id, a.date),
          status: agreement?.status === 'accepted' ? 'accepted' : 'sent',
          profile,
        }));
        audit('إعداد اتفاقية عمل وتفويض', `${school.name} — ${agreement.number}`);
        showAgreement();
        await refreshAgreement();
      } catch (err) { agrState.textContent = 'تعذر إعداد الاتفاقية: طبّق ترحيل الفريق أولاً (' + err.message + ')'; }
    };
    $('#agreementPrint').onclick = () => { showAgreement(); $('#agreementBox').scrollIntoView({ behavior: 'smooth' }); };
    const syncPkgChoice = () => {
      const n = document.querySelectorAll('.pkgItem:checked').length;
      $('#pkgBuild').disabled = n === 0;
      $('#sendState').textContent = n ? `المختار: ${n} — الرسالة والسجل لهذا الاختيار فقط.` : 'اختر عنصراً واحداً على الأقل.';
      $('#pkgBox').innerHTML = '';
    };
    document.querySelectorAll('.pkgItem').forEach((x) => x.onchange = syncPkgChoice);
    $('#pkgBuild').onclick = () => {
      const profile = readProfile();
      const items = [...document.querySelectorAll('.pkgItem:checked')].map((x) => x.value);
      if (!items.length) { $('#sendState').textContent = 'اختر عنصراً واحداً على الأقل من الحزمة.'; return; }
      const link = $('#portalLink')?.value || '';
      const pkg = buildClientPackage({ school, profile, items, portalLink: link, result: r });
      $('#pkgBox').innerHTML = `<p>إلى: <strong dir="ltr">${esc(pkg.to || '— أكمل البريد المعتمد في بيانات العميل')}</strong></p>
        <label>الرسالة الجاهزة</label><textarea id="pkgBody" rows="10">${esc(pkg.body)}</textarea>
        <p><a href="${pkg.mailto}"><button type="button">فتح بريدي بالرسالة جاهزة</button></a>
        <button class="ghost" id="pkgCopy">نسخ الرسالة</button>
        <button class="ghost" id="pkgConfirm">أرسلتها فعلاً — سجّل الإرسال</button></p>
        <p class="muted">${pkg.items.some((i) => ['report', 'certificate'].includes(i)) ? 'أرفق ملفات PDF المختارة قبل الإرسال. ' : ''}لا يُسجل شيء حتى تؤكد أنك أرسلت، والسجل للمختار فقط: ${pkg.items.map((i) => PACKAGE_ITEMS[i]).join('، ')}.</p>`;
      $('#pkgCopy').onclick = async () => {
        try { await navigator.clipboard.writeText($('#pkgBody').value); $('#sendState').textContent = 'نُسخت الرسالة.'; }
        catch { $('#pkgBody').select(); document.execCommand('copy'); }
      };
      $('#pkgConfirm').onclick = async () => {
        try {
          await dbCall((t) => db.insertSendLog(t, {
            school_id: school.id, assessment_id: a.id,
            recipient: pkg.to, items: pkg.items.map((i) => PACKAGE_ITEMS[i]).join('، '),
            sent_by: user.email,
          }));
          audit('إرسال للعميل مؤكد من المرسل', `${school.name} — ${pkg.to}: ${pkg.items.join(', ')}`);
          $('#sendState').textContent = 'سُجل الإرسال المؤكد في سجل العميل.';
          refreshAgreement();
        } catch (err) { $('#sendState').textContent = 'تعذر تسجيل الإرسال: طبّق ترحيل الفريق أولاً (' + err.message + ')'; }
      };
    };
    refreshAgreement();
  })();
  if (view.panel === 'report') { view.panel = null; $('#report').click(); }
  if (view.panel === 'cert') { view.panel = null; $('#cert').click(); }
  if (view.panel === 'portal') { view.panel = null; $('#portalCard')?.scrollIntoView({ behavior: 'smooth' }); }
  $('#excel').onclick = () => {
    const rows = [['شركة VANTAGE 360 — خدمة تقييم تميز المدارس', ''], ['تقرير مستوى التميز', school?.name || ''], ['المستوى الكلي', r.overall ?? 'غير مكتمل'], ['التصنيف', r.band || ''], ['النضج', r.maturity ?? ''], ['النتائج', r.results ?? ''], ['اكتمال الأدلة %', r.evidenceRate], ['ثقة الحكم', r.confidence.level + ' — ' + r.confidence.basis], ['شهادة المستوى التقديرية', r.certificate.eligible ? 'مؤهلة للمنح' : 'غير ممنوحة: ' + r.certificate.reasons.join('؛ ')], ['قابل للإصدار النهائي', r.reportable ? 'نعم' : 'لا — مسودة'], ['المنهجية', r.methodology], [],
      ['الرمز','المجال','المعيار','المؤشر','النوع','المستوى','الدليل','الحكم'],
      ...INDICATORS.map((i) => [i.c, i.domainName, i.standardName, i.n, i.t, a.entries[i.c]?.level || '', a.entries[i.c]?.evidence || '', a.entries[i.c]?.judgment || ''])];
    const xml = `<?xml version="1.0"?><Workbook xmlns="urn:schemas-microsoft-com:office:spreadsheet" xmlns:ss="urn:schemas-microsoft-com:office:spreadsheet"><Worksheet ss:Name="VANTAGE360"><Table>${rows.map((row) => `<Row>${row.map((c) => `<Cell><Data ss:Type="String">${esc(c)}</Data></Cell>`).join('')}</Row>`).join('')}</Table></Worksheet></Workbook>`;
    const url = URL.createObjectURL(new Blob([xml], { type: 'application/vnd.ms-excel' }));
    const link = document.createElement('a'); link.href = url; link.download = 'vantage360.xls'; link.click();
    URL.revokeObjectURL(url); audit('تصدير Excel', a.id);
  };
}

// Team & permissions (owner) / my performance (member). Account
// creation itself stays an invitation from Supabase Auth: the app has
// no service key, by design, so it cannot create login accounts.
function renderTeam() {
  const member = me();
  const owner = isOwner(member);
  const schools = store.get('schools', []);
  const rows = dashboardRows(schools, store.get('assessments', []), INDICATORS, scoreAssessment);
  const followUps = followUpItems(rows, INDICATORS);
  const auditLog = store.get('audit', []);
  const perfOf = (m) => memberPerformance(m, {
    schools, assessments: store.get('assessments', []),
    assignments: teamData.assignments, rows, followUps,
    reviews: teamData.reviews, audit: auditLog,
  });
  const perfCard = (m) => {
    const p = perfOf(m);
    return `<div class="card"><h3>${esc(m.name || m.email)} — ${esc(ROLES[m.role] || m.role)}${m.status === 'suspended' ? ' (موقوف)' : ''}</h3>
    <p class="muted" dir="ltr">${esc(m.email)}</p>
    <p>مدارس مسندة: <strong>${p.assignedSchools}</strong> · تقييمات مسندة: <strong>${p.assignedAssessments}</strong> · مكتملة: <strong>${p.completed}</strong> · قابلة للإصدار: <strong>${p.issuable}</strong></p>
    <table><tr><th>البعد</th><th>المؤشر الآلي</th><th>الأساس</th></tr>
    ${p.dimensions.map((d) => `<tr><td>${esc(d.label)}</td><td>${d.value === null ? '—' : d.value + '%'}</td><td>${esc(d.note)}</td></tr>`).join('')}</table>
    ${p.latestReview ? `<p>آخر تقييم مدير (${esc(p.latestReview.period)}): <strong>${p.latestReview.score}/5</strong> — ${esc(p.latestReview.comment || '')}</p>` : '<p class="muted">لا تقييم مدير دوري بعد.</p>'}
    ${owner ? `<form class="reviewForm" data-email="${esc(m.email)}"><div class="grid">
      <div><label>الفترة</label><input name="period" placeholder="2026-Q1" required></div>
      <div><label>درجة المدير 1–5</label><input name="score" type="number" min="1" max="5" required></div>
      <div><label>تعليق</label><input name="comment"></div></div>
      <button class="ghost">حفظ تقييم المدير</button> <span class="reviewState"></span></form>` : ''}
    </div>`;
  };
  const members = teamData.members.length ? teamData.members : [member];
  $('#app').innerHTML = `
  <section class="card"><h1>${owner ? 'الفريق والصلاحيات' : 'أدائي وفريقي'}</h1>
  <p>دورك: <strong>${esc(ROLES[member.role] || member.role)}</strong>. الأدوار: مالك/مدير بكل الصلاحيات، مقيّم ومستشار يقودان التقييم والإصدار لما أُسند إليهما، مساعد يدعم التوثيق والمتابعة، وعميل عبر بوابته فقط بلا حساب دخول.</p>
  ${teamData.ready
    ? '<p>عزل البيانات مفعّل في قاعدة البيانات: كل عضو يرى المدارس المسندة إليه فقط، والمالك يرى الكل.</p>'
    : `<p class="warn card">عزل البيانات في قاعدة البيانات غير مفعّل بعد${teamData.error ? ' (' + esc(teamData.error) + ')' : ''}: طبّق ترحيل الفريق والصلاحيات في Supabase. حتى تطبيقه يرى فريق الدعوة كله المحفظة كما كان، وإخفاء الواجهة وحده ليس أماناً.</p>`}
  ${owner ? `<h2>إضافة عضو أو تعديل دوره</h2>
  <p class="muted">إنشاء حساب الدخول نفسه بدعوة من Supabase: Authentication ← Users ← Invite user ببريد العضو، فيصله رابط تعيين كلمة مروره. التطبيق لا يملك مفتاح خدمة فلا ينشئ حسابات دخول بنفسه، وهذا أأمن. أضف العضو هنا بنفس البريد وحدد دوره، ثم اسند إليه مدارسه.</p>
  <form id="memberForm"><div class="grid">
    <div><label>اسم العضو</label><input name="name" required></div>
    <div><label>البريد (اسم الدخول)</label><input name="email" type="email" required></div>
    <div><label>الدور</label><select name="role">${Object.entries(ROLES).map(([k, v]) => `<option value="${k}">${v}</option>`).join('')}</select></div>
    <div><label>الحالة</label><select name="status"><option value="active">نشط</option><option value="suspended">موقوف</option></select></div>
  </div><button>حفظ العضو</button> <span id="memberState"></span></form>
  <h2>توزيع المدارس والمهام</h2>
  <form id="assignForm"><div class="grid">
    <div><label>المدرسة</label><select name="school_id">${schools.map((s) => `<option value="${s.id}">${esc(s.name)}</option>`).join('')}</select></div>
    <div><label>العضو</label><select name="member_email">${members.filter((m) => m.role !== 'client').map((m) => `<option value="${esc(m.email)}">${esc(m.name || m.email)} — ${esc(ROLES[m.role] || m.role)}</option>`).join('')}</select></div>
    <div><label>دوره في هذه المدرسة</label><select name="assignment_role">${Object.entries(ASSIGNMENT_ROLES).map(([k, v]) => `<option value="${k}">${v}</option>`).join('')}</select></div>
  </div><button>إسناد المدرسة</button> <span id="assignState"></span></form>
  ${teamData.assignments.length ? `<table><tr><th>المدرسة</th><th>العضو</th><th>الدور</th><th></th></tr>
    ${teamData.assignments.map((x) => `<tr><td>${esc(schools.find((s) => s.id === x.school_id)?.name || x.school_id)}</td>
      <td dir="ltr">${esc(x.member_email)}</td><td>${esc(ASSIGNMENT_ROLES[x.assignment_role] || x.assignment_role)}</td>
      <td><button class="ghost" data-unassign="${x.id}">إزالة الإسناد</button></td></tr>`).join('')}</table>`
    : '<p class="muted">لا إسنادات بعد؛ بعد ترحيل الصلاحيات لن يرى العضو إلا ما يُسند إليه.</p>'}` : ''}
  </section>
  <section class="card"><h2>تقييم أداء الأعضاء — بطاقة متوازنة</h2>
  <p class="muted">المؤشرات آلية من بيانات البرنامج فعلاً (إنجاز، جودة توثيق، جاهزية إصدار، متابعة)، والحكم بشري بتقييم مدير دوري. لا ترتيب بين الأعضاء ولا رقم واحد يختزل الأداء.</p>
  <div class="grid">${(owner ? members : [member]).map(perfCard).join('')}</div></section>`;
  if (!owner) return;
  $('#memberForm').onsubmit = async (e) => {
    e.preventDefault();
    const f = Object.fromEntries(new FormData(e.target));
    f.email = f.email.trim().toLowerCase();
    const errors = validateMemberInput(f);
    if (errors.length) { $('#memberState').textContent = errors.join(' '); return; }
    try {
      await dbCall((t) => db.upsertMember(t, f));
      audit('حفظ عضو فريق', `${f.email} — ${ROLES[f.role]}`);
      await loadTeam(); renderTeam();
    } catch (err) { $('#memberState').textContent = 'تعذر الحفظ: طبّق ترحيل الفريق أولاً (' + err.message + ')'; }
  };
  $('#assignForm').onsubmit = async (e) => {
    e.preventDefault();
    const f = Object.fromEntries(new FormData(e.target));
    try {
      await dbCall((t) => db.upsertAssignment(t, { ...f, created_by: user.email }));
      audit('إسناد مدرسة لعضو', `${f.member_email} — ${f.school_id}`);
      await loadTeam(); renderTeam();
    } catch (err) { $('#assignState').textContent = 'تعذر الإسناد: طبّق ترحيل الفريق أولاً (' + err.message + ')'; }
  };
  document.querySelectorAll('[data-unassign]').forEach((b) => b.onclick = async () => {
    try {
      await dbCall((t) => db.deleteAssignment(t, b.dataset.unassign));
      audit('إزالة إسناد مدرسة', b.dataset.unassign);
      await loadTeam(); renderTeam();
    } catch (err) { alert('تعذرت الإزالة: ' + err.message); }
  });
  document.querySelectorAll('.reviewForm').forEach((form) => form.onsubmit = async (e) => {
    e.preventDefault();
    const f = Object.fromEntries(new FormData(form));
    try {
      await dbCall((t) => db.insertReview(t, {
        member_email: form.dataset.email, period: f.period,
        score: Number(f.score), comment: f.comment, reviewer: user.email,
      }));
      audit('تقييم أداء عضو', `${form.dataset.email} — ${f.period}: ${f.score}/5`);
      await loadTeam(); renderTeam();
    } catch (err) { form.querySelector('.reviewState').textContent = 'تعذر الحفظ: ' + err.message; }
  });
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
  if (portalToken) return renderPortalPage();
  if (!user) return renderLogin();
  if (view.name === 'assessment') return renderAssessment(view.id);
  if (view.name === 'audit') return renderAudit();
  if (view.name === 'reports') return renderReports();
  if (view.name === 'followup') return renderFollowup();
  if (view.name === 'team') return renderTeam();
  if (view.name === 'library') return renderLibrary();
  if (view.name === 'home') return renderHome();
  renderDashboard();
}
if (portalToken) renderPortalPage();
else loadConfig().then(() => syncFromDb().catch(() => {})).then(() => loadTeam()).finally(render); // sync failure renders as a visible banner, never silent
