/* SADKO admin portal: customer reviews, and asking for them after delivery
   (engine/order-care.mjs). Needs the 'customers' permission. */
(function () {
  'use strict';
  const A = window.ADM, t = A.t, esc = A.esc;
  const ST = { new: ['بانتظار المراجعة', 'Waiting', 'warn'], on: ['منشور', 'Published', 'ok'], off: ['مخفى', 'Hidden', 'bad'] };
  const stars = n => '<span style="color:#B87900;white-space:nowrap" aria-label="' + n + '/5">' + '★'.repeat(n) + '<span style="color:#CFD6D5">' + '★'.repeat(5 - n) + '</span></span>';
  const MSG = o => 'أهلاً ' + (String(o.name || '').trim().split(/\s+/)[0] || 'بك') + '، شكراً لشرائك من صادكو. رأيك فى ما اشتريته يهمنا ويساعد غيرك. التقييم فى دقيقة من هنا: ' + o.link;
  A.page('reviews', {
    group: 'top', icon: 'ticket', perm: 'customers', label: ['تقييمات العملاء', 'Customer reviews'],
    sub: ['لا يظهر أى تقييم على الموقع قبل نشره من هنا.', 'No review appears on the site until it is published here.'],
    async render(el, ctx) {
      const tab = ctx.query.get('s') || 'new', edit = A.can('customers', true);
      const d = await A.api('GET', 'reviews'); if (ctx.stale()) return;
      if (!d.ok) { el.innerHTML = '<div class="note note--bad">' + esc(d.message || t('غير متاح الآن.', 'Unavailable right now.')) + '</div>'; return; }
      const n = s => d.items.filter(i => i.status === s).length;
      el.innerHTML = '<div class="toolbar">' + [['new', ST.new[0], ST.new[1], n('new')], ['on', ST.on[0], ST.on[1], n('on')], ['off', ST.off[0], ST.off[1], n('off')], ['ask', 'اطلب تقييماً', 'Ask for a review', null]]
        .map(x => '<a class="btn btn--sm ' + (x[0] === tab ? '' : 'btn--ghost') + '" href="#/reviews?s=' + x[0] + '">' + esc(t(x[1], x[2])) + (x[3] == null ? '' : ' (' + A.num(x[3]) + ')') + '</a>').join(' ') + '</div><div id="rvList">' + (tab === 'ask' ? A.loading() : '') + '</div>';
      const box = el.querySelector('#rvList');
      if (tab === 'ask') return ask(box, d.mail, edit, ctx);
      const list = d.items.filter(i => i.status === tab);
      box.innerHTML = (tab === 'new' && list.length ? '<p class="small muted">' + t('انشر التقييم السلبى الصادق أيضاً. أخفِ فقط ما فيه إساءة أو بيانات شخصية.', 'Publish honest negative reviews too. Hide only abuse or personal details.') + '</p>' : '') +
        (list.map(i => '<div class="card" style="margin-bottom:12px" data-id="' + i.id + '">' + stars(i.stars) + ' <b>' + esc(i.title || '') + '</b><div class="small muted">' + esc(i.name || t('عميل صادكو', 'SADKO customer')) + ' · ' + esc(A.date(i.at)) + ' · ' + t('طلب ', 'order ') + '<span class="ltr">' + esc(i.orderId) + '</span></div>' +
          (i.text ? '<p style="white-space:pre-wrap;overflow-wrap:anywhere">' + esc(i.text) + '</p>' : '<p class="muted small">' + t('بدون نص', 'No text') + '</p>') +
          (edit ? [['on', 'انشر', 'Publish'], ['off', 'أخفِ', 'Hide']].filter(b => b[0] !== i.status).map(b => '<button class="btn btn--sm' + (b[0] === 'on' ? '' : ' btn--ghost') + '" data-st="' + b[0] + '">' + t(b[1], b[2]) + '</button>').join(' ') : '') + '</div>').join('') || '<div class="card empty">' + t('لا توجد تقييمات هنا.', 'No reviews here.') + '</div>');
      box.querySelectorAll('[data-st]').forEach(b => { b.onclick = async () => { b.disabled = true; const r = await A.api('POST', 'reviews/' + b.closest('[data-id]').dataset.id, { status: b.dataset.st }); if (A.report(r, t('تم.', 'Done.'))) A.rerender(); else b.disabled = false; }; });
    },
  });
  async function ask(box, mail, edit, ctx) {
    const r = await A.api('GET', 'reviews/asks'); if (ctx.stale()) return;
    if (!r.ok) { box.innerHTML = '<div class="note note--bad">' + esc(r.message || '') + '</div>'; return; }
    box.innerHTML = '<div class="note">' + (mail ? t('يُرسل الموقع بريداً لكل عميل مرة واحدة بعد ٣ أيام من التسليم.', 'The site e-mails each customer once, 3 days after delivery.')
        : t('الإرسال التلقائى بالبريد جاهز لكنه متوقف حتى توفر صادكو بريداً للإرسال. حتى ذلك الحين أرسل الرابط بواتساب من هاتف الشركة.', 'Automatic e-mails are ready but off until SADKO provides a sending mailbox. Until then, send the link by WhatsApp from the company phone.')) + '</div>' +
      (r.orders.length ? '<div class="tbl-wrap" style="margin-top:12px"><table class="tbl"><tbody>' + r.orders.map((o, i) => '<tr data-i="' + i + '"><td><b class="ltr">' + esc(o.number) + '</b><div class="tiny muted">' + esc(A.date(o.createdAt)) + '</div></td><td>' + esc(o.name) + '<div class="tiny muted">' + esc(o.items.join('، ')) + '</div></td><td>' +
        (o.reviewed ? '<span class="chip chip--ok">' + t('قيّم', 'Reviewed') + '</span>' : o.askedAt ? '<span class="chip">' + t('طُلب ', 'Asked ') + esc(A.date(o.askedAt)) + '</span>' : '') + '</td><td>' +
        (edit && !o.reviewed ? (o.mobile ? '<a class="btn btn--sm" data-via="whatsapp" target="_blank" rel="noopener" href="https://wa.me/2' + esc(o.mobile) + '?text=' + encodeURIComponent(MSG(o)) + '">' + t('واتساب', 'WhatsApp') + '</a> ' : '') + '<button class="btn btn--ghost btn--sm" data-via="copy">' + t('انسخ الرابط', 'Copy link') + '</button>' : '') + '</td></tr>').join('') + '</tbody></table></div>'
        : '<div class="card empty">' + t('لا توجد طلبات مُسلَّمة فى آخر ٦٠ يوماً.', 'No orders were delivered in the last 60 days.') + '</div>');
    box.querySelectorAll('[data-via]').forEach(b => { b.addEventListener('click', async () => {
      const o = r.orders[b.closest('tr').dataset.i], via = b.dataset.via;
      if (via === 'copy') { try { await navigator.clipboard.writeText(o.link); A.toast(t('نُسخ الرابط.', 'Link copied.')); } catch (e) { A.toast(o.link); } }
      const x = await A.api('POST', 'reviews/asks/' + encodeURIComponent(o.id), { via });
      if (x.ok) b.closest('tr').children[2].innerHTML = '<span class="chip">' + t('طُلب الآن', 'Asked now') + '</span>';
    }); });
  }
})();
