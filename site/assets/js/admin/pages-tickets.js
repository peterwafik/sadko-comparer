/* ============================================================================
   SADKO admin portal: tickets. Admins ask the developer (the OWNER account)
   for a fix, an enhancement or an answer, and follow it to the end.

   Design: docs/superpowers/specs/2026-11-24-admin-tickets-design.md
   The server decides who sees what (engine/admin-tickets.mjs viewerRole);
   this page only shows the controls the server lists in `allowed`.
   ========================================================================== */
(function () {
  'use strict';
  const A = window.ADM, t = A.t, esc = A.esc;

  const STATUS = {
    new:    { ar: 'جديدة',          en: 'New',            chip: 'chip--teal' },
    ack:    { ar: 'تم الاطلاع',     en: 'Acknowledged',   chip: '' },
    info:   { ar: 'مطلوب توضيح',    en: 'Needs info',     chip: 'chip--warn' },
    doing:  { ar: 'قيد التنفيذ',    en: 'In progress',    chip: 'chip--blue' },
    check:  { ar: 'جاهزة للمراجعة', en: 'Ready to check', chip: 'chip--warn' },
    done:   { ar: 'تمت',            en: 'Done',           chip: 'chip--ok' },
    wontdo: { ar: 'لن تُنفّذ',       en: "Won't do",       chip: '' },
  };
  const TYPE = { bug: ['عطل', 'Bug'], enhancement: ['تحسين', 'Enhancement'], question: ['سؤال', 'Question'] };
  const PRIO = { low: ['منخفضة', 'Low'], normal: ['عادية', 'Normal'], high: ['عالية', 'High'], urgent: ['عاجلة: الموقع متوقف', 'Urgent: site broken'] };
  const PRIO_CHIP = { low: '', normal: '', high: 'chip--warn', urgent: 'chip--bad' };
  const PRIO_RANK = { urgent: 0, high: 1, normal: 2, low: 3 };
  const lbl = pair => t(pair[0], pair[1]);
  const statusChip = s => '<span class="chip ' + (STATUS[s] ? STATUS[s].chip : '') + '">' + esc(STATUS[s] ? t(STATUS[s].ar, STATUS[s].en) : s) + '</span>';
  const prioChip = p => '<span class="chip ' + (PRIO_CHIP[p] || '') + '">' + esc(PRIO[p] ? lbl(PRIO[p]).split(':')[0] : p) + '</span>';
  const isOwner = () => !!(A.me() && A.me().owner);
  const opts = (map) => Object.keys(map).map(k => ({ value: k, label: Array.isArray(map[k]) ? lbl(map[k]) : t(map[k].ar, map[k].en) }));

  A.page('tickets', {
    group: 'top', icon: 'ticket', perm: 'any',
    label: () => (isOwner() ? ['التذاكر', 'Tickets'] : ['طلباتى للمطور', 'My requests']),
    async render(el, ctx) {
      const id = ctx.query.get('id');
      ctx.actions.innerHTML = '<button class="btn" id="newTicket">' + t('تذكرة جديدة', 'New ticket') + '</button>';
      ctx.actions.querySelector('#newTicket').onclick = newTicket;
      if (id) return detail(el, ctx, id);
      return list(el, ctx);
    },
  });

  /* ---------------- list ---------------- */
  async function list(el, ctx) {
    const owner = isOwner();
    const tab = ctx.query.get('tab') || 'open';
    const r = await A.api('GET', owner ? 'tickets?scope=all&status=' + encodeURIComponent(tab) : 'tickets');
    if (ctx.stale()) return;
    if (!r.ok) { el.innerHTML = '<div class="note note--bad">' + esc(r.message || t('تعذّر تحميل التذاكر.', 'Could not load the tickets.')) + '</div>'; return; }
    let rows = r.tickets || [];
    if (owner) rows = rows.slice().sort((a, b) => (PRIO_RANK[a.priority] - PRIO_RANK[b.priority]) || String(b.updated_at).localeCompare(String(a.updated_at)));
    const tabs = owner ? '<div class="tabs">' + [['open', 'مفتوحة', 'Open'], ['check', 'جاهزة للمراجعة', 'Ready to check'], ['closed', 'مغلقة', 'Closed'], ['all', 'الكل', 'All']]
      .map(([k, ar, en]) => '<button data-tab="' + k + '"' + (k === tab ? ' class="on"' : '') + '>' + esc(t(ar, en)) + '</button>').join('') + '</div>' : '';
    const intro = owner ? '' : '<p class="small muted" style="margin-top:0">' + t('اكتب للمطور عن أى عطل أو تحسين تريده. ستتابع حالة طلبك هنا، وعندما يصبح جاهزاً للمراجعة جرّبه على الموقع وأكّد النتيجة.',
      'Tell the developer about a bug or an improvement you want. You can follow your request here. When it is ready to check, try it on the site and confirm.') + '</p>';
    el.innerHTML = intro + tabs + (!rows.length
      ? '<div class="card empty">' + (owner ? t('لا توجد تذاكر هنا.', 'No tickets here.') : t('لم ترسل أى طلب بعد.', 'You have not sent any request yet.')) + '</div>'
      : '<div class="tbl-wrap"><table class="tbl tk-list"><thead><tr><th>#</th><th>' + t('العنوان', 'Title') + '</th><th>' + t('النوع', 'Type') + '</th><th>' + t('الأولوية', 'Priority') + '</th><th>' +
        t('الحالة', 'Status') + '</th>' + (owner ? '<th>' + t('من', 'From') + '</th>' : '') + '<th>' + t('آخر تحديث', 'Updated') + '</th></tr></thead><tbody>' +
        rows.map(x => '<tr class="tk-row" data-id="' + x.id + '"><td class="num">' + x.id + '</td><td><a href="#/tickets?id=' + x.id + '"><b>' + esc(x.title) + '</b></a></td><td class="small">' +
          esc(TYPE[x.type] ? lbl(TYPE[x.type]) : x.type) + '</td><td>' + prioChip(x.priority) + '</td><td>' + statusChip(x.status) + '</td>' +
          (owner ? '<td class="small ltr">' + esc(x.reporter) + '</td>' : '') + '<td class="small num">' + esc(A.date(x.updated_at, true)) + '</td></tr>').join('') +
        '</tbody></table></div>');
    el.querySelectorAll('[data-tab]').forEach(b => { b.onclick = () => { location.hash = '#/tickets?tab=' + b.dataset.tab; }; });
    el.querySelectorAll('.tk-row').forEach(tr => { tr.onclick = e => { if (!e.target.closest('a')) location.hash = '#/tickets?id=' + tr.dataset.id; }; });
  }

  /* ---------------- new ticket ---------------- */
  function newTicket() {
    const shots = [];
    const m = A.modal({
      title: t('تذكرة جديدة للمطور', 'New ticket for the developer'), wide: true,
      body:
        A.field(t('النوع', 'Type'), A.select('type', opts(TYPE), 'bug')) +
        A.field(t('العنوان', 'Title'), A.input('title', '', 'maxlength="120" placeholder="' + esc(t('مثال: حقل الكوبون فارغ فى صفحة الدفع', 'Example: the coupon field is empty at checkout')) + '"')) +
        A.field(t('الوصف', 'Description'), A.textarea('body', '', 'rows="6" maxlength="5000"'),
          t('ماذا فعلت، وماذا حدث، وماذا كنت تتوقع؟', 'What did you do, what happened, and what did you expect?')) +
        A.field(t('الأولوية المقترحة', 'Suggested priority'), A.select('priority', opts(PRIO), 'normal')) +
        A.field(t('رابط الصفحة (اختيارى)', 'Page link (optional)'), A.input('page', '', 'dir="ltr" maxlength="500" placeholder="https://"')) +
        '<div class="field"><span>' + t('صور الشاشة (حتى ٣، اختيارى)', 'Screenshots (up to 3, optional)') + '</span>' +
        A.dropZone({ title: t('أضف صورة شاشة', 'Add a screenshot'), hint: 'PNG, JPG, WebP · ' + t('حتى ٣ ميجا', 'up to 3 MB') }) +
        '<div class="tk-shots" id="shots"></div></div>',
      actions: [{ label: t('إلغاء', 'Cancel'), kind: 'btn--ghost' }, { label: t('إرسال', 'Send'), run: async b => {
        const f = A.formData(b);
        const r = await A.api('POST', 'tickets', { type: f.type, title: f.title, body: f.body, priority: f.priority, page: f.page });
        if (!A.report(r)) return false;
        let failed = 0;
        for (const s of shots) { const u = await A.api('POST', 'tickets/' + r.id + '/files', { data: s }); if (!u.ok) failed++; }
        A.toast(failed ? t('أُرسلت التذكرة، لكن تعذّر رفع بعض الصور.', 'Ticket sent, but some screenshots could not be uploaded.') : t('أُرسلت التذكرة.', 'Ticket sent.'), !!failed);
        A.refreshTicketBadge();
        location.hash = '#/tickets?id=' + r.id;
        A.rerender();
      } }],
    });
    const paint = () => {
      m.el.querySelector('#shots').innerHTML = shots.map((s, i) => '<span class="tk-shot"><img src="' + s + '" alt=""><button class="icon-btn" data-rm="' + i + '" aria-label="' + esc(t('حذف', 'Remove')) + '">' + A.ICON.x + '</button></span>').join('');
      m.el.querySelectorAll('[data-rm]').forEach(b => { b.onclick = e => { e.preventDefault(); shots.splice(Number(b.dataset.rm), 1); paint(); }; });
    };
    A.wireDrop(m.el, async file => {
      if (shots.length >= 3) return A.toast(t('الحد الأقصى ٣ صور.', 'At most 3 screenshots.'), true);
      const img = await A.readImage(file, 3_000_000);
      if (!img) return;
      if (img.error) return A.toast(img.error, true);
      shots.push(img.dataUrl); paint();
    });
  }

  /* ---------------- one ticket ---------------- */
  const EVENT_TEXT = {
    created: ['أنشأ التذكرة', 'raised the ticket'],
    info:    ['أضاف التوضيح', 'added the detail asked for'],
    file:    ['أضاف صورة شاشة', 'added a screenshot'],
  };
  function eventLine(e) {
    let what;
    if (e.kind === 'status') what = t('غيّر الحالة إلى ', 'changed the status to ') + statusChip(e.to_value);
    else if (e.kind === 'priority') what = t('غيّر الأولوية إلى ', 'changed the priority to ') + prioChip(e.to_value);
    else if (e.kind === 'type') what = t('غيّر النوع إلى ', 'changed the type to ') + esc(TYPE[e.to_value] ? lbl(TYPE[e.to_value]) : e.to_value);
    else if (e.kind === 'reply') what = t('رد', 'replied');
    else if (e.kind === 'verify') what = e.to_value === 'works' ? t('أكّد أنها تعمل الآن', 'confirmed it works now') : t('أفاد بأن المشكلة ما زالت موجودة', 'reported it is still a problem');
    else what = esc(EVENT_TEXT[e.kind] ? lbl(EVENT_TEXT[e.kind]) : e.kind);
    return '<li class="tk-ev tk-ev--' + esc(e.kind) + '"><div class="tk-ev__h"><b class="ltr">' + esc(e.actor) + '</b> ' + what +
      ' <span class="small muted num">' + esc(A.date(e.at, true)) + '</span></div>' +
      (e.text ? '<div class="tk-ev__text">' + esc(e.text) + '</div>' : '') + '</li>';
  }

  async function detail(el, ctx, id) {
    const r = await A.api('GET', 'tickets/' + encodeURIComponent(id));
    if (ctx.stale()) return;
    if (!r.ok) { el.innerHTML = '<p><a href="#/tickets">' + t('العودة إلى التذاكر', 'Back to tickets') + '</a></p><div class="note note--bad">' + esc(r.message || '') + '</div>'; return; }
    const tk = r.ticket, can = new Set(r.allowed || []), owner = r.role === 'owner';
    const fileUrl = f => '/api/admin/tickets/' + tk.id + '/files/' + f.id;
    el.innerHTML =
      '<p style="margin-top:0"><a href="#/tickets">' + t('العودة إلى التذاكر', 'Back to tickets') + '</a></p>' +
      '<div class="card tk-card"><div class="tk-head"><h2>#' + tk.id + ' ' + esc(tk.title) + '</h2><div class="tk-meta">' + statusChip(tk.status) + ' ' + prioChip(tk.priority) +
        ' <span class="chip">' + esc(TYPE[tk.type] ? lbl(TYPE[tk.type]) : tk.type) + '</span></div></div>' +
      '<div class="small muted">' + t('من ', 'From ') + '<span class="ltr">' + esc(tk.reporter) + '</span> · ' + esc(A.date(tk.created_at, true)) +
        (tk.page ? ' · <a class="ltr" href="' + esc(/^https?:\/\//i.test(tk.page) ? tk.page : '#') + '" target="_blank" rel="noopener">' + esc(tk.page) + '</a>' : '') + '</div>' +
      '<div class="tk-body">' + esc(tk.body) + '</div>' +
      (r.files.length ? '<div class="tk-shots">' + r.files.map(f => '<a class="tk-shot" href="' + fileUrl(f) + '" target="_blank" rel="noopener"><img src="' + fileUrl(f) + '" alt=""></a>').join('') + '</div>' : '') +
      '</div>' +
      '<div id="tkAct"></div>' +
      '<div class="card"><h3 style="margin-top:0">' + t('السجل', 'History') + '</h3><ul class="tk-tl">' + r.events.map(eventLine).join('') + '</ul></div>';

    const box = el.querySelector('#tkAct');
    const act = async (body, okMsg) => {
      const x = await A.api('POST', 'tickets/' + tk.id + '/act', body);
      if (!A.report(x, okMsg)) return false;
      A.refreshTicketBadge(); A.rerender(); return true;
    };
    let html = '';
    if (owner) {
      html += '<div class="card tk-owner"><h3 style="margin-top:0">' + t('إدارة التذكرة', 'Manage this ticket') + '</h3><div class="tk-grid">' +
        A.field(t('الحالة', 'Status'), A.select('status', opts(STATUS), tk.status)) +
        A.field(t('الأولوية', 'Priority'), A.select('priority', opts(PRIO), tk.priority)) +
        A.field(t('النوع', 'Type'), A.select('type', opts(TYPE), tk.type)) + '</div>' +
        A.field(t('رد على صاحب الطلب', 'Reply to the person who raised it'), A.textarea('reply', '', 'rows="3" maxlength="3000"'),
          t('مطلوب عند اختيار «مطلوب توضيح» أو «لن تُنفّذ».', 'Required for “Needs info” and “Won\'t do”.')) +
        '<button class="btn" id="ownerSave">' + t('حفظ', 'Save') + '</button></div>';
    }
    if (can.has('addInfo'))
      html += '<div class="card note--warn tk-ask"><h3 style="margin-top:0">' + t('المطور يحتاج توضيحاً', 'The developer needs more detail') + '</h3>' +
        A.field(t('أضف التوضيح المطلوب', 'Add the detail asked for'), A.textarea('info', '', 'rows="3" maxlength="3000"')) +
        '<button class="btn" id="sendInfo">' + t('إرسال التوضيح', 'Send the detail') + '</button></div>';
    if (can.has('verify'))
      html += '<div class="card note--warn tk-ask"><h3 style="margin-top:0">' + t('جاهزة للمراجعة: جرّبها على الموقع', 'Ready to check: try it on the site') + '</h3>' +
        '<p class="small muted">' + t('هل تعمل الآن كما طلبت؟', 'Does it work now the way you asked?') + '</p>' +
        '<button class="btn" id="works">' + t('تعمل الآن', 'Works') + '</button> <button class="btn btn--ghost" id="still">' + t('ما زالت المشكلة', 'Still a problem') + '</button></div>';
    if (can.has('file') && r.files.length < 3)
      html += '<div class="card"><h3 style="margin-top:0">' + t('إضافة صورة شاشة', 'Add a screenshot') + '</h3>' +
        A.dropZone({ title: t('صورة شاشة', 'Screenshot'), hint: 'PNG, JPG, WebP · ' + t('حتى ٣ ميجا', 'up to 3 MB') }) + '</div>';
    box.innerHTML = html;

    const q = s => box.querySelector(s);
    if (q('#ownerSave')) q('#ownerSave').onclick = async () => {
      const f = A.formData(box), reply = (f.reply || '').trim();
      const steps = [];
      if (f.priority !== tk.priority) steps.push({ action: 'priority', to: f.priority });
      if (f.type !== tk.type) steps.push({ action: 'type', to: f.type });
      if (f.status !== tk.status) steps.push({ action: 'status', to: f.status, text: reply });
      else if (reply) steps.push({ action: 'reply', text: reply });
      if (!steps.length) return A.toast(t('لا يوجد تغيير.', 'Nothing changed.'));
      if ((f.status === 'info' || f.status === 'wontdo') && f.status !== tk.status && !reply)
        return A.toast(t('اكتب الرد أولاً: سؤالك أو سبب الرفض.', 'Write the reply first: your question or the reason.'), true);
      q('#ownerSave').disabled = true;
      for (const s of steps) {
        const x = await A.api('POST', 'tickets/' + tk.id + '/act', s);
        if (!A.report(x)) { q('#ownerSave').disabled = false; return A.rerender(); }
      }
      A.toast(t('تم الحفظ.', 'Saved.')); A.refreshTicketBadge(); A.rerender();
    };
    if (q('#sendInfo')) q('#sendInfo').onclick = () => act({ action: 'addInfo', text: A.formData(box).info }, t('أُرسل التوضيح.', 'Detail sent.'));
    if (q('#works')) q('#works').onclick = () => act({ action: 'verify', works: true }, t('شكراً! أُغلقت التذكرة.', 'Thanks! The ticket is closed.'));
    if (q('#still')) q('#still').onclick = () => {
      A.modal({ title: t('ما زالت المشكلة', 'Still a problem'),
        body: A.field(t('ماذا ما زال لا يعمل؟', 'What still does not work?'), A.textarea('text', '', 'rows="4" maxlength="3000"')),
        actions: [{ label: t('إلغاء', 'Cancel'), kind: 'btn--ghost' }, { label: t('إرسال', 'Send'), run: async b => (await act({ action: 'verify', works: false, text: A.formData(b).text }, t('أُرسلت ملاحظتك.', 'Your note was sent.'))) ? undefined : false }] });
    };
    if (box.querySelector('.drop')) A.wireDrop(box, async file => {
      const img = await A.readImage(file, 3_000_000);
      if (!img) return;
      if (img.error) return A.toast(img.error, true);
      const x = await A.api('POST', 'tickets/' + tk.id + '/files', { data: img.dataUrl });
      if (A.report(x, t('أُضيفت الصورة.', 'Screenshot added.'))) A.rerender();
    });
  }
})();
