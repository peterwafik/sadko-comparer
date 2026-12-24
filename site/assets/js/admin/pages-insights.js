/* SADKO admin portal: Products & lost sales (المنتجات والمبيعات الضائعة).
   What sells, what is looked at and not bought, why carts are left, and what
   people search for that the shop does not have (GET analytics/products,
   'products' permission; engine/insights.mjs). */
(function () {
  'use strict';
  const A = window.ADM, t = A.t, esc = A.esc;
  const PERIODS = [[7, '7 أيام', '7 days'], [30, '30 يوماً', '30 days'], [90, '90 يوماً', '90 days'], [365, 'سنة', '1 year']];
  const pct = (a, b) => (b ? Math.round(a / b * 100) + '%' : '-');
  const none = () => '<p class="muted small">' + esc(t('لا توجد بيانات بعد.', 'No data yet.')) + '</p>';
  // the answers offered by assets/js/track.js
  const WHY = { price: ['السعر مرتفع', 'Price is a bit high'], shipping: ['مصاريف الشحن أو التركيب', 'Delivery or installation cost'], thinking: ['ما زال يفكر', 'Still thinking it over'], comparing: ['يقارن بأماكن أخرى', 'Comparing other shops'],
    details: ['يحتاج تفاصيل أكثر', 'Needs more details'], payment: ['طريقة الدفع أو التوصيل', 'Payment or delivery method'], issue: ['واجه مشكلة فى الموقع', 'Hit a problem on the site'], other: ['سبب آخر', 'Something else'], none: ['لم يذكر السبب', 'Gave no reason'] };
  const CHECK = { gone: ['لم يعد فى المتجر', 'no longer in the shop'], hidden: ['مخفى عن العملاء', 'hidden from customers'], stock: ['نفد من المخزون', 'out of stock'], nophoto: ['بلا صورة', 'no photo'], onephoto: ['صورة واحدة فقط', 'only one photo'],
    details: ['الوصف قصير أو ناقص', 'short or missing description'], price: ['أغلى من المعتاد فى فئته', 'dearer than usual for its category'] };
  const SORTS = [['views', 'الأكثر مشاهدة', 'Most viewed'], ['stuck', 'يُشاهد ولا يُباع', 'Viewed, not bought'], ['orders', 'الأكثر مبيعاً', 'Best sellers'], ['carts', 'الأكثر إضافة للسلة', 'Most added to cart'], ['saves', 'الأكثر حفظاً', 'Most saved']];

  A.page('insights', {
    group: 'top', icon: 'box', perm: 'products',
    label: ['المنتجات والمبيعات الضائعة', 'Products & lost sales'],
    sub: ['ما الذى يُباع، وما الذى يُشاهد ولا يُشترى، ولماذا يترك العملاء السلة، وعمّ يبحثون ولا يجدونه.', 'What sells, what is viewed but not bought, why carts are left, and what people look for and do not find.'],
    async render(el, ctx) {
      const days = +(ctx.query.get('d') || 30), sort = (SORTS.find(s => s[0] === ctx.query.get('s')) || SORTS[0])[0], all = ctx.query.get('all') === '1';
      const d = await A.api('GET', 'analytics/products?days=' + days);
      if (ctx.stale()) return;
      if (!d.ok || !d.available) { el.innerHTML = '<div class="note note--warn">' + esc(d.message || t('التحليلات غير متاحة على هذا الخادم.', 'Analytics is not available on this server.')) + '</div>'; return; }
      const T = d.totals, P = d.prev || {}, L = d.left, S = d.searches;
      const link = (o, on, label) => '<a class="btn btn--sm ' + (on ? 'btn--primary' : 'btn--ghost') + '" style="flex:0 0 auto;width:auto" href="#/insights?' + new URLSearchParams(Object.assign({ d: days, s: sort }, o)) + '">' + esc(label) + '</a>';
      const bar = b => '<div style="display:flex;gap:8px;flex-wrap:wrap;margin-bottom:12px">' + b + '</div>';
      const tile = (k, v, s) => '<div class="tile"><div class="k">' + esc(k) + '</div><div class="v">' + v + '</div>' + (s ? '<div class="s">' + s + '</div>' : '') + '</div>';
      const card = (h, body) => '<div class="card" style="margin-top:0"><h2>' + esc(h) + '</h2>' + body + '</div>';
      const name = r => esc(r.title || t('منتج محذوف ', 'Deleted product ') + r.id);
      const table = (head, rows) => (rows.length ? '<div class="tbl-wrap"><table class="tbl"><thead><tr>' + head.map(h => '<th>' + esc(h) + '</th>').join('') + '</tr></thead><tbody>' + rows.join('') + '</tbody></table></div>' : none());

      const rows = sort === 'stuck' ? d.rows.filter(r => r.stuck) : d.rows.filter(r => r[sort] > 0).sort((a, b) => b[sort] - a[sort] || b.views - a.views);
      const shown = rows.slice(0, all ? 300 : 20);
      const pRows = shown.map(r => '<tr><td><div style="display:flex;gap:10px;align-items:center;min-width:220px">' + (r.image ? '<img src="' + esc(r.image) + '" alt="" width="40" height="40" loading="lazy" style="object-fit:contain;border-radius:6px;background:#fff;flex:0 0 auto">' : '') +
        '<div>' + (r.hidden ? name(r) : '<a href="/product?id=' + encodeURIComponent(r.id) + '" target="_blank" rel="noopener">' + name(r) + '</a>') + (r.price ? '<div class="small muted">' + A.money(r.price) + '</div>' : '') +
        (r.out ? ' <span class="chip chip--bad">' + esc(t('نفد', 'Out of stock')) + '</span>' : '') +
        (r.stuck ? '<div class="small" style="margin-top:3px"><span class="chip chip--warn">' + esc(t('يُشاهد ولا يُباع', 'Viewed, not bought')) + '</span> ' + esc(r.check.length ? t('راجع: ', 'Check: ') + r.check.map(c => t(CHECK[c][0], CHECK[c][1])).join(t('، ', ', ')) : t('الصور والوصف سليمة، فقارن السعر بالمتاجر الأخرى.', 'Photos and description look fine, so compare the price with other shops.')) + '</div>' : '') + '</div></div></td>' +
        '<td class="num">' + A.num(r.views) + '</td><td class="num">' + A.num(r.saves) + '</td><td class="num">' + A.num(r.carts) + ' <span class="muted small">' + pct(r.carts, r.views) + '</span></td><td class="num"><b>' + A.num(r.orders) + '</b></td><td class="num">' + A.money(r.revenue) + '</td></tr>');

      const answers = d.reasons.reduce((n, r) => n + r.n, 0);
      const wRows = d.reasons.map(r => '<tr><td>' + esc(WHY[r.reason] ? t(WHY[r.reason][0], WHY[r.reason][1]) : r.reason) + '</td><td class="num">' + A.num(r.n) + ' <span class="muted small">' + pct(r.n, answers) + '</span></td><td class="num">' + A.money(r.value) + '</td></tr>');
      const iRows = L.items.map(i => '<tr><td>' + name(i) + '</td><td class="num">' + A.num(i.n) + '</td><td class="num">' + A.money(i.value) + '</td></tr>');
      const sRows = S ? S.rows.map(r => '<tr><td>' + esc(r.key) + '</td><td class="num">' + A.num(r.n) + '</td><td><a class="small" href="/shop?q=' + encodeURIComponent(r.key) + '" target="_blank" rel="noopener">' + esc(t('جرّب الآن', 'Try it now')) + '</a></td></tr>') : [];

      el.innerHTML = '<div id="ins">' + bar(PERIODS.map(p => link({ d: p[0] }, p[0] === days, t(p[1], p[2]))).join('')) +
        '<div class="grid grid--tiles">' +
          tile(t('شاهدوا منتجاً', 'Viewed a product'), A.num(T.viewers) + A.delta(T.viewers, P.viewers), t('أشخاص', 'people')) +
          tile(t('حفظوا منتجاً', 'Saved a product'), A.num(T.savers) + A.delta(T.savers, P.savers), pct(T.savers, T.viewers) + t(' ممن شاهدوا', ' of viewers')) +
          tile(t('أضافوا للسلة', 'Added to cart'), A.num(T.carted) + A.delta(T.carted, P.carted), pct(T.carted, T.viewers) + t(' ممن شاهدوا', ' of viewers')) +
          tile(t('طلبات', 'Orders'), A.num(T.orders) + A.delta(T.orders, P.orders), A.money(T.revenue)) +
          tile(t('سلات تُركت', 'Carts left behind'), A.num(L.n), t('بقيمة نحو ', 'worth about ') + A.money(L.value)) +
        '</div><p class="small muted mt8">' + esc(d.prev ? t('الأسهم تقارن بنفس المدة قبلها مباشرة.', 'Arrows compare with the same length of time just before.') : t('تظهر أسهم المقارنة عندما تكتمل فترة سابقة مسجلة بالكامل.', 'Comparison arrows appear once a full earlier period has been recorded.')) + '</p>' +
        '<div class="card" style="margin-top:14px"><h2>' + esc(t('أداء المنتجات', 'Product performance')) + '</h2>' + bar(SORTS.map(s => link({ s: s[0] }, s[0] === sort, t(s[1], s[2]))).join('')) +
          (sort === 'stuck' && !rows.length ? '<p class="muted small">' + esc(t('لا يوجد منتج بهذه الحالة الآن.', 'No product is in this state right now.')) + '</p>' :
            table([t('المنتج', 'Product'), t('شاهدوه', 'Viewed'), t('حفظوه', 'Saved'), t('للسلة', 'To cart'), t('طلبات', 'Orders'), t('قيمة المبيعات', 'Sales')], pRows)) +
          (rows.length > shown.length ? '<p class="mt8">' + link({ all: 1 }, false, t('اعرض الكل ', 'Show all ') + A.num(rows.length)) + '</p>' : '') +
          '<p class="small muted mt8">' + esc(t('«يُشاهد ولا يُباع»: شاهده 20 شخصاً على الأقل، ولم يُطلب، ويُضاف للسلة أقل من نصف معدل المتجر.', '"Viewed, not bought": at least 20 people viewed it, nobody ordered it, and it goes in the cart less than half as often as the shop overall.')) + '</p></div>' +
        '<div class="grid grid--2" style="margin-top:14px">' +
          card(t('لماذا لا يشترون؟', 'Why don’t they buy?'), (wRows.length ? table([t('السبب', 'Reason'), t('إجابات', 'Answers'), t('قيمة السلات', 'Cart value')], wRows) : none()) +
            '<p class="small muted mt8">' + esc(t('نسأل من ترك سلته 20 دقيقة وما زال على الموقع: «ما الذى أوقفك؟». الإجابة اختيارية.', 'We ask anyone who left their cart alone for 20 minutes and is still on the site: "what stopped you?". Answering is optional.')) + '</p>' +
            (d.notes.length ? '<h3 class="small" style="margin:12px 0 4px">' + esc(t('ما كتبوه', 'In their words')) + '</h3>' + d.notes.map(n => '<div class="small" style="padding:6px 0;border-top:1px solid var(--line-2)">' + esc(n.note) + ' <span class="muted">· ' + esc(A.date(n.at)) + ' · ' + A.money(n.value) + '</span></div>').join('') : '')) +
          card(t('السلات المتروكة', 'Carts left behind'), (L.n ? '<p class="small"><b>' + A.num(L.n) + '</b> ' + esc(t('سلة بقيمة نحو ', 'carts worth about ')) + '<b>' + A.money(L.value) + '</b>. ' + esc(t('منها ' + A.num(L.atCheckout) + ' وصلت إلى صفحة إتمام الطلب.', A.num(L.atCheckout) + ' of them reached checkout.')) + '</p>' : '') +
            table([t('أكثر ما تُرك', 'Most often left'), t('سلات', 'Carts'), t('القيمة', 'Value')], iRows) +
            '<p class="small muted mt8">' + esc(t('سلة مر عليها يوم بلا طلب. القيمة تقديرية بأسعار اليوم، ولا نعرف إن أزال العميل شيئاً منها.', 'A cart with no order a day later. The value is an estimate at today’s prices; we cannot tell if something was taken out again.')) + '</p>') +
          card(t('بحثوا ولم يجدوا', 'Searched for and not found'), (S && S.all ? '<p class="small">' + esc(t(A.num(S.none) + ' من ' + A.num(S.all) + ' عملية بحث لم تجد شيئاً (' + pct(S.none, S.all) + ').', A.num(S.none) + ' of ' + A.num(S.all) + ' searches found nothing (' + pct(S.none, S.all) + ').')) + '</p>' : '') +
            table([t('بحثوا عن', 'Searched for'), t('مرات', 'Times'), ''], sRows) +
            '<p class="small muted mt8">' + esc(t('كلمة تتكرر هنا تعنى طلباً على شىء لا نبيعه، أو اسماً لا يتعرف عليه البحث.', 'A word that keeps coming up is demand for something we do not sell, or a name the search does not recognise.')) + '</p>') +
        '</div></div>';
    },
  });
})();
