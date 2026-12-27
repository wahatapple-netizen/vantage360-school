// VANTAGE 360 team, roles, assignments, performance, client agreement
// and send-to-client logic (pure, testable).
//
// Security honesty: everything here is interface-level filtering and
// workflow. Real isolation is the RLS migration
// (20261227030000_vantage360_team.sql): owner or assigned member only.
// Until the owner applies it, the app says so plainly and never calls
// interface hiding "security".

export const OWNER_EMAIL = 'm.owainy74@gmail.com';

export const ROLES = {
  owner: 'مالك/مدير',
  assessor: 'مقيّم',
  consultant: 'مستشار',
  assistant: 'مساعد',
  client: 'عميل (بوابة فقط)',
};

export const ASSIGNMENT_ROLES = {
  lead: 'مقيّم مسؤول',
  assessor: 'مقيّم',
  consultant: 'مستشار',
  assistant: 'مساعد',
};

// The signed-in member. Before the team migration is applied (or in
// pilot mode) the owner email is owner and everyone else is an
// assessor, matching today's team behaviour; once members load, the
// stored role and status govern.
export function currentMember(user, members) {
  if (!user?.email) return null;
  const email = user.email.toLowerCase();
  const found = (members || []).find((m) => (m.email || '').toLowerCase() === email);
  if (found) return { ...found, email };
  return {
    id: null, email, name: email,
    role: email === OWNER_EMAIL ? 'owner' : 'assessor',
    status: 'active', implicit: true,
  };
}

export const isOwner = (member) => member?.role === 'owner' && member?.status === 'active';
export const isActiveTeam = (member) =>
  member?.status === 'active' && ['owner', 'assessor', 'consultant', 'assistant'].includes(member?.role);

// What each role may do in the interface. The database enforces the
// same boundaries through RLS once the migration is applied.
export function can(member, action) {
  if (!isActiveTeam(member)) return false;
  if (isOwner(member)) return true;
  switch (action) {
    case 'manageTeam': case 'assign': case 'reviewPerformance':
      return false; // owner only
    case 'assess': case 'issue': case 'portalLink': case 'agreement':
      return member.role === 'assessor' || member.role === 'consultant';
    case 'sendClient':
      return true;
    case 'view':
      return true;
    default:
      return false;
  }
}

// Assignments link a member (by email, stable before/after account
// creation) to a school, optionally narrowed to one assessment.
export function assignedSchoolIds(member, assignments) {
  const email = (member?.email || '').toLowerCase();
  return new Set((assignments || [])
    .filter((x) => (x.member_email || '').toLowerCase() === email)
    .map((x) => x.school_id));
}

export function canSeeSchool(member, schoolId, assignments, { teamReady = false } = {}) {
  if (!isActiveTeam(member)) return false;
  if (isOwner(member)) return true;
  // Before the migration there are no assignments in the database, so
  // the whole invited team still sees the portfolio (today's state,
  // disclosed in the UI). Once assignments exist, unassigned = hidden.
  if (!teamReady) return true;
  return assignedSchoolIds(member, assignments).has(schoolId);
}

// The one filter every list goes through: dashboard, institutions,
// reports, follow-up. A client with no assignment gets an empty
// portfolio model, never another client's rows.
export function visibleData(member, schools, assessments, assignments, opts = {}) {
  const visSchools = (schools || []).filter((s) => canSeeSchool(member, s.id, assignments, opts));
  const ids = new Set(visSchools.map((s) => s.id));
  return {
    schools: visSchools,
    assessments: (assessments || []).filter((a) => ids.has(a.schoolId)),
  };
}

export function validateMemberInput({ name, email, role }) {
  const errors = [];
  if (!String(name || '').trim()) errors.push('اسم العضو مطلوب.');
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(String(email || '').trim()))
    errors.push('بريد إلكتروني صحيح مطلوب؛ هو اسم دخول العضو.');
  if (!ROLES[role]) errors.push('اختر دوراً صحيحاً.');
  return errors;
}

// ---- Member performance: balanced scorecard, indicators automatic,
// judgment human. No single misleading rank: four plain dimensions
// plus the manager's periodic review.
export function memberPerformance(member, { schools = [], assessments = [], assignments = [], rows = [], followUps = [], reviews = [], audit = [] } = {}) {
  const email = (member?.email || '').toLowerCase();
  const mySchoolIds = assignedSchoolIds(member, assignments);
  const myRows = rows.filter((r) => mySchoolIds.has(r.school.id)
    || (r.assessment.assessorEmail || '').toLowerCase() === email);
  const completed = myRows.filter((r) => r.result.completeness >= 100);
  const issuable = myRows.filter((r) => r.state.key === 'issuable');
  const documented = myRows.filter((r) => r.result.evidenceRate >= 100);
  const avgEvidence = myRows.length
    ? Math.round(myRows.reduce((n, r) => n + r.result.evidenceRate, 0) / myRows.length) : null;
  const myFollowUps = followUps.filter((i) => mySchoolIds.has(i.school.id));
  const due = myFollowUps.filter((i) => i.status.key === 'due').length;
  const activity = audit.filter((e) => (e.actor || '').toLowerCase() === email).length;
  const myReviews = reviews.filter((r) => (r.member_email || '').toLowerCase() === email)
    .sort((a, b) => String(b.created_at || '').localeCompare(String(a.created_at || '')));
  const latestReview = myReviews[0] || null;
  const pct = (n, d) => (d ? Math.round((n / d) * 100) : null);
  return {
    member,
    assignedSchools: mySchoolIds.size,
    assignedAssessments: myRows.length,
    completed: completed.length,
    issuable: issuable.length,
    documented: documented.length,
    dimensions: [
      { key: 'delivery', label: 'الإنجاز', value: pct(completed.length, myRows.length),
        note: `${completed.length} من ${myRows.length} تقييماً مكتمل المؤشرات` },
      { key: 'quality', label: 'جودة التوثيق', value: avgEvidence,
        note: avgEvidence === null ? 'لا تقييمات مسندة بعد' : `متوسط اكتمال الدليل والحكم ${avgEvidence}%` },
      { key: 'issue', label: 'الجاهزية للإصدار', value: pct(issuable.length, myRows.length),
        note: `${issuable.length} قابلاً للإصدار بتأكيد مقيّم` },
      { key: 'followup', label: 'متابعة خطط الرفع', value: myFollowUps.length ? pct(myFollowUps.length - due, myFollowUps.length) : null,
        note: due ? `${due} بند متابعة مستحق الآن` : 'لا بنود متابعة مستحقة' },
    ],
    dueFollowUps: due,
    activityEvents: activity,
    latestReview,
    reviews: myReviews,
  };
}

// ---- Client profile + electronic work & authorization agreement.
export const CLIENT_FIELDS = [
  ['school_name', 'اسم المدرسة'], ['city', 'المدينة'], ['address', 'العنوان'],
  ['principal_name', 'المدير المسؤول'], ['authorized_name', 'المخول بالتوقيع'],
  ['authorized_title', 'منصب المخول'], ['coordinator_name', 'المنسق'],
  ['approved_email', 'البريد المعتمد'], ['mobile', 'رقم الجوال'],
  ['website', 'الموقع الإلكتروني'], ['notes', 'بيانات أخرى'],
];

export function validateClientProfile(p = {}) {
  const errors = [];
  if (!String(p.school_name || '').trim()) errors.push('اسم المدرسة مطلوب.');
  if (!String(p.authorized_name || '').trim()) errors.push('اسم المخول بالتوقيع مطلوب لقبول الاتفاقية.');
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(String(p.approved_email || '').trim()))
    errors.push('بريد معتمد صحيح مطلوب للإرسال والبوابة.');
  if (!String(p.mobile || '').trim()) errors.push('رقم الجوال مطلوب.');
  return errors;
}

export function agreementNumber(schoolId, dateStr) {
  const year = String(dateStr || new Date().toISOString()).slice(0, 4);
  let h = 0;
  for (const ch of String(schoolId || '')) h = ((h << 5) - h + ch.charCodeAt(0)) | 0;
  return `V360-AGR-${year}-${Math.abs(h).toString(36).toUpperCase().padStart(6, '0').slice(0, 6)}`;
}

// Plain Arabic agreement: work scope + school authorization to provide
// documents, interviews, surveys and observation. States its own
// limits: internal methodology, appreciative certificate, electronic
// acceptance documented by name/time/link — not a certified digital
// signature and not official accreditation.
export function agreementText(profile = {}, { number, date } = {}) {
  const p = profile;
  return {
    number: number || agreementNumber(p.school_id, date),
    title: 'اتفاقية عمل وتفويض لتقييم مستوى تميز مدرسة — VANTAGE 360',
    parties: `بين شركة VANTAGE 360 (الشركة) و${p.school_name || 'المدرسة'}${p.city ? ' في ' + p.city : ''} (المدرسة)، ويمثلها المخول ${p.authorized_name || '—'}${p.authorized_title ? ' (' + p.authorized_title + ')' : ''}، والمدير المسؤول ${p.principal_name || '—'}، والمنسق ${p.coordinator_name || '—'}، والبريد المعتمد ${p.approved_email || '—'}، والجوال ${p.mobile || '—'}.`,
    clauses: [
      ['نطاق العمل', 'تقيّم الشركة مستوى تميز المدرسة بمنهجيتها الداخلية VANTAGE 360 (8 مجالات و160 مؤشراً)، وتصدر تقريراً بمستوى التميز وأولويات رفع الفجوات وخارطة طريق، وشهادة مستوى تقديرية عند استحقاقها.'],
      ['تفويض المدرسة', 'تفوّض المدرسة الشركة وموظفيها ومقيّميها المسندين إجراء التقييم، وتأذن لهم الاطلاع على الوثائق والمستندات والسجلات ذات الصلة، وإجراء المقابلات مع القيادات والمعلمين والعاملين، وتطبيق الاستبيانات على أولياء الأمور والطلاب والعاملين، والملاحظة الميدانية والصفية، وكل ما يفيد التقييم، وفق مواعيد تنسق مع منسق المدرسة.'],
      ['التزامات المدرسة', 'توفير البيانات والوثائق المطلوبة صحيحة وحديثة، وتيسير المقابلات والملاحظة، وتسمية منسق واحد للتواصل. صحة النتيجة رهينة بصحة ما يُقدَّم من أدلة.'],
      ['السرية', 'بيانات المدرسة وتقريرها سرية؛ لا يطلع عليها إلا فريق الشركة المسند لهذا العمل، ولا تُنشر أو تُشارك مع جهة أخرى إلا بموافقة المدرسة أو إلزام نظامي.'],
      ['حدود الشهادة والمستوى', 'شهادة المستوى تقديرية صادرة من الشركة بناءً على تقييمها الخاص بمنهجيتها الداخلية؛ ليست شهادة ISO ولا اعتماداً رسمياً ولا اعترافاً حكومياً، ولا تمنح بذاتها أي حق أو امتياز لدى أي جهة رسمية. صلاحية المستوى سنة من تاريخ التقييم.'],
      ['القبول الإلكتروني', 'قبول هذه الاتفاقية من المخول عبر رابط البوابة باسمه ومنصبه يُعد موافقة إلكترونية موثقة بالاسم والوقت والرابط، وليست توقيعاً رقمياً معتمداً نظاماً. يحتفظ كل طرف بنسخة قابلة للطباعة برقم الاتفاقية.'],
      ['الإنهاء', 'لأي طرف إنهاء الاتفاقية بإشعار كتابي قبل بدء الزيارة الميدانية؛ وما أُنجز من عمل قبل الإنهاء يبقى مستحقاً وفق ما اتفق عليه الطرفان خارج هذه الاتفاقية.'],
    ],
  };
}

export function validateAcceptance({ name, title, agreed } = {}) {
  const errors = [];
  if (!String(name || '').trim()) errors.push('اسم المخول مطلوب.');
  if (!String(title || '').trim()) errors.push('منصب المخول مطلوب.');
  if (!agreed) errors.push('يلزم تأكيد قراءة الاتفاقية والموافقة عليها.');
  return errors;
}

// ---- Send to client: prepare an honest package + ready Arabic
// message. The app has no mail service, so nothing is "sent" here:
// the owner opens their own mail with the message ready, attaches the
// printed report/certificate, and confirms; only then is it logged.
export const PACKAGE_ITEMS = {
  report: 'تقرير مستوى التميز (PDF من طباعة التقرير)',
  certificate: 'شهادة المستوى التقديرية (PDF من طباعة الشهادة)',
  requirements: 'قائمة متطلبات التقييم المطلوب توفيرها',
  portal: 'رابط بوابة العميل',
  agreement: 'اتفاقية العمل والتفويض لقبولها إلكترونياً',
  plan: 'خطة رفع الفجوات ومتابعتها',
};

export function buildClientPackage({ school, profile = {}, items = [], portalLink = '', result = null } = {}) {
  // Only what the sender explicitly chose this time; nothing is added
  // by default, and unchosen items never leak into subject or body.
  const chosen = [...new Set(items.filter((i) => PACKAGE_ITEMS[i]))];
  const labels = chosen.map((i) => PACKAGE_ITEMS[i].replace(/ \(PDF.*$/, ''));
  const lines = chosen.map((i) => `- ${PACKAGE_ITEMS[i]}${i === 'portal' && portalLink ? ': ' + portalLink : ''}`);
  const subject = `VANTAGE 360 — ${school?.name || profile.school_name || 'مدرستكم'}: ${labels.join('، ')}`;
  const showResult = chosen.some((i) => ['report', 'certificate', 'plan'].includes(i));
  const body = [
    `السلام عليكم ورحمة الله وبركاته،`,
    ``,
    `يسر شركة VANTAGE 360 أن ترسل إليكم ما يلي بشأن تقييم مستوى تميز ${school?.name || profile.school_name || 'مدرستكم'}:`,
    ...lines,
    ...(showResult && result?.overall !== null && result?.overall !== undefined
      ? ['', `نتيجة التقييم: مستوى التميز ${result.overall} من 100 — التصنيف «${result.band || ''}».`] : []),
    ``,
    ...(chosen.includes('portal')
      ? [`رابط البوابة خاص بمدرستكم وحدها، فنرجو عدم مشاركته. ولأي استفسار يسعدنا تواصلكم مع منسق التقييم.`]
      : [`لأي استفسار يسعدنا تواصلكم مع منسق التقييم.`]),
    ``,
    `مع خالص التقدير،`,
    `شركة VANTAGE 360 — خدمة تقييم تميز المدارس`,
  ].join('\n');
  return {
    to: profile.approved_email || '',
    subject, body, items: chosen,
    mailto: `mailto:${encodeURIComponent(profile.approved_email || '')}?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(body)}`,
  };
}
