/* SADKO admin portal: customer messages from the contact and care forms
   and questions asked on product pages (fix8).
   The server (GET/POST /api/admin/messages) checks the 'customers' permission. */
(function () {
  'use strict';
  const A = window.ADM, t = A.t, esc = A.esc;
  const ST = { new: ['جديدة', 'New', 'chip--teal'], open: ['قيد المتابعة', 'In progress', 'chip--warn'], done: ['تم الرد', 'Answered', 'chip--ok'] };
  const chip = s => '<span class="chip ' + (ST[s] ? ST[s][2] : '') + '">' + esc(ST[s] ? t(ST[s][0], ST[s][1]) : s) + '</span>';
  const productLink = m => { const x = m.kind === 'question' && /\/product\?id=(\d+)\s*$/.exec(m.body || '');
    return x ? '<p class="small mt8"><a href="/product?id=' + x[1] + '" target="_blank" rel="noopener">' + esc(t('افتح صفحة المنتج', 'Open the product page')) + '</a></p>' : ''; };
  async function call(method, p, body) {
    const r = await fetch('/api/admin/messages' + p, { method, credentials: 'same-origin',
      headers: body ? { 'Content-Type': 'application/json' } : {}, body: body ? JSON.stringify(body) : undefined });
    const j = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(j.error || ('HTTP ' + r.status));
    return j;
  }
  A.page('messages', {
    group: 'top', icon: 'ticket', perm: 'customers',
    label: () => ['رسائل العملاء', 'Customer messages'],
    async render(el, ctx) {
      const f = ctx.query.get('s') || '';
      const d = await call('GET', f ? '?status=' + encodeURIComponent(f) : '');
      if (ctx.stale()) return;
      const loc = t('ar-EG', 'en-GB');
      const tabs = [['', 'الكل', 'All'], ['new', 'جديدة', 'New'], ['open', 'قيد المتابعة', 'In progress'], ['done', 'تم الرد', 'Answered']]
        .map(x => '<a class="btn btn--sm ' + (x[0] === f ? 'btn--primary' : 'btn--ghost') + '" href="#/messages' + (x[0] ? '?s=' + x[0] : '') + '">' + esc(t(x[1], x[2])) + '</a>').join(' ');
      const note = d.mail ? '' : '<p class="note note--warn mt16">' + esc(t('البريد غير مضبوط بعد، فالرسائل تُحفَظ هنا فقط.', 'E-mail is not set up yet, so messages are only kept here.')) + '</p>';
      const items = (d.items || []).map(m => '<article class="panel mt16" data-ref="' + esc(m.ref) + '">' +
        '<div class="row" style="justify-content:space-between;align-items:center;gap:8px"><strong dir="ltr">' + esc(m.ref) + '</strong>' + chip(m.status) +
          '<span class="small muted">' + esc(new Date(m.created_at).toLocaleString(loc)) + '</span></div>' +
        '<p class="mt8"><strong>' + esc(m.subject || '') + '</strong></p>' +
        '<p class="small">' + esc([m.kind === 'care' ? t('خدمة العملاء', 'Customer care') : m.kind === 'question' ? t('سؤال عن منتج', 'Product question') : t('تواصل', 'Contact'), m.name, m.phone, m.email].filter(Boolean).join(' · ')) + '</p>' +
        productLink(m) + '<details class="mt8"' + (m.kind === 'question' ? ' open' : '') + '><summary>' + esc(t('نص الرسالة', 'Message text')) + '</summary><pre style="white-space:pre-wrap;font:inherit">' + esc(m.body || '') + '</pre></details>' +
        (m.mail_error ? '<p class="small note note--bad mt8">' + esc(t('لم يُرسَل بالبريد: ', 'Not e-mailed: ') + m.mail_error) + '</p>' : '') +
        '<div class="row mt8" style="gap:8px">' + ['new', 'open', 'done'].filter(s => s !== m.status)
          .map(s => '<button class="btn btn--ghost btn--sm" data-st="' + s + '">' + esc(t('اجعلها: ' + ST[s][0], 'Mark: ' + ST[s][1])) + '</button>').join('') +
          (d.mail && !m.mailed ? '<button class="btn btn--ghost btn--sm" data-mail="1">' + esc(t('أرسلها بالبريد', 'E-mail it')) + '</button>' : '') +
          '<span class="small muted" data-err></span></div></article>').join('');
      el.innerHTML = '<div class="row" style="gap:8px">' + tabs + '</div>' + note +
        (items || '<p class="muted mt16">' + esc(t('لا توجد رسائل.', 'No messages.')) + '</p>');
      el.onclick = async e => {
        const b = e.target.closest('button[data-st],button[data-mail]'); if (!b) return;
        const card = b.closest('[data-ref]'), ref = card.getAttribute('data-ref'), err = card.querySelector('[data-err]');
        b.disabled = true;
        try { if (b.dataset.st) await call('POST', '/' + ref, { status: b.dataset.st }); else await call('POST', '/' + ref + '/mail'); A.rerender(); }
        catch (x) { b.disabled = false; if (err) err.textContent = x.message; }
      };
    }
  });
})();
