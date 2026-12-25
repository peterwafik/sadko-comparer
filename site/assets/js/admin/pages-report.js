/* SADKO admin portal: the full report (التقرير الشامل). One period of everything
   the website records, laid out as an A4 document with the SADKO logo, to print
   or save as a PDF and hand to the company. Numbers: GET report, engine/report.mjs.
   Owner only, because it covers every ticket. */
(function () {
  'use strict';
  const A = window.ADM, t = A.t, esc = A.esc, num = A.num, money = A.money;
  const L = p => (Array.isArray(p) ? t(p[0], p[1]) : p);
  const KIND = { week: ['أسبوعى', 'Weekly'], month: ['شهرى', 'Monthly'], quarter: ['ربع سنوى', 'Quarterly'], year: ['سنوى', 'Yearly'] };
  const TITLE = { week: ['التقرير الأسبوعى للموقع', 'Weekly website report'], month: ['التقرير الشهرى للموقع', 'Monthly website report'], quarter: ['التقرير ربع السنوى للموقع', 'Quarterly website report'], year: ['التقرير السنوى للموقع', 'Yearly website report'] };
  const PARTS = [['summary', 'الملخص', 'Summary'], ['sales', 'المبيعات', 'Sales'], ['marketing', 'التسويق ومصادر الزوار', 'Marketing and traffic'], ['visitors', 'سلوك الزوار', 'Visitor behaviour'], ['products', 'المنتجات والمبيعات الضائعة', 'Products and lost sales'],
    ['operations', 'التشغيل', 'Operations'], ['support', 'الدعم الفنى والتذاكر', 'Website support and tickets'], ['next', 'خطوات مقترحة', 'Suggested next steps'], ['notes', 'ملاحظات عن الأرقام', 'About these numbers']];
  const WHY = { price: ['السعر مرتفع', 'Price is a bit high'], shipping: ['مصاريف الشحن أو التركيب', 'Delivery or installation cost'], thinking: ['ما زال يفكر', 'Still thinking it over'], comparing: ['يقارن بأماكن أخرى', 'Comparing other shops'], details: ['يحتاج تفاصيل أكثر', 'Needs more details'],
    payment: ['طريقة الدفع أو التوصيل', 'Payment or delivery method'], issue: ['واجه مشكلة فى الموقع', 'Hit a problem on the site'], other: ['سبب آخر', 'Something else'], none: ['لم يذكر السبب', 'Gave no reason'] };
  const CHECK = { gone: ['لم يعد فى المتجر', 'no longer in the shop'], hidden: ['مخفى', 'hidden'], stock: ['نفد', 'out of stock'], nophoto: ['بلا صورة', 'no photo'], onephoto: ['صورة واحدة فقط', 'only one photo'], details: ['الوصف قصير', 'short description'], price: ['أغلى من المعتاد', 'dearer than usual'] };
  const ORDER = { AWAITING_PROCESSING: ['بانتظار التجهيز', 'Awaiting processing'], PROCESSING: ['قيد التجهيز', 'Processing'], SHIPPED: ['تم الشحن', 'Shipped'], OUT_FOR_DELIVERY: ['خرج للتوصيل', 'Out for delivery'], DELIVERED: ['تم التوصيل', 'Delivered'], READY_FOR_PICKUP: ['جاهز للاستلام', 'Ready for pickup'], OFF: ['ملغى أو مرتجع', 'Cancelled or returned'] };
  const TICKET = { new: ['جديدة', 'New'], ack: ['تم الاطلاع', 'Acknowledged'], info: ['مطلوب توضيح', 'Needs info'], doing: ['قيد التنفيذ', 'In progress'], check: ['جاهزة للمراجعة', 'Ready to check'], done: ['تمت', 'Done'], wontdo: ['لن تُنفّذ', "Won't do"] };
  const TYPE = { bug: ['عطل', 'Bug'], enhancement: ['تحسين', 'Enhancement'], question: ['سؤال', 'Question'] };
  const PRIO = { low: ['منخفضة', 'Low'], normal: ['عادية', 'Normal'], high: ['عالية', 'High'], urgent: ['عاجلة', 'Urgent'] };
  const AREA = { products: ['المنتجات', 'Products'], orders: ['الطلبات', 'Orders'], banners: ['البانرات والإعلانات', 'Banners and ads'], coupons: ['الكوبونات', 'Coupons'], delivery: ['التوصيل والدفع', 'Delivery and payment'], shop: ['واجهة المتجر', 'Shop layout'], content: ['محتوى الموقع', 'Site content'], team: ['حسابات الفريق', 'Team accounts'], other: ['أخرى', 'Other'] };
  const DEV = { phone: ['موبايل', 'Phone'], tablet: ['تابلت', 'Tablet'], desktop: ['كمبيوتر', 'Computer'] };
  const FORM = { contact: ['نموذج التواصل', 'Contact form'], care: ['خدمة العملاء', 'Customer care'], question: ['سؤال عن منتج', 'Product question'] };
  const FAULT = { unavailable: ['الطلب كان غير متاح', 'Ordering was unavailable'], crash: ['خطأ فى الموقع', 'Error on the site'] };
  const WEEK = [['السبت', 'Sat'], ['الأحد', 'Sun'], ['الاثنين', 'Mon'], ['الثلاثاء', 'Tue'], ['الأربعاء', 'Wed'], ['الخميس', 'Thu'], ['الجمعة', 'Fri']];
  const SRC = { 'direct / none': ['دخول مباشر', 'Direct (typed or saved link)'], unknown: ['غير معروف', 'Unknown'] };
  const SITE = { google: ['جوجل', 'Google'], bing: ['بينج', 'Bing'], facebook: ['فيسبوك', 'Facebook'], instagram: ['إنستجرام', 'Instagram'], tiktok: ['تيك توك', 'TikTok'], youtube: ['يوتيوب', 'YouTube'], whatsapp: ['واتساب', 'WhatsApp'] };
  const HOW = { organic: ['بحث مجانى', 'free search'], cpc: ['إعلان مدفوع', 'paid ad'], paid: ['إعلان مدفوع', 'paid ad'], social: ['منشور أو رابط', 'post or link'], referral: ['رابط من موقع آخر', 'link from another site'], email: ['بريد', 'e-mail'], message: ['رسالة', 'message'] };
  // "google / organic" in words
  const from = k => { if (SRC[k]) return L(SRC[k]); const p = String(k).split(' / '); return word(SITE, p[0]) + (p[1] && p[1] !== 'none' ? ' (' + word(HOW, p[1]) + ')' : ''); };
  const word = (m, k) => (k == null || k === '' ? t('غير محدد', 'Not given') : m[k] ? L(m[k]) : k);

  const loc = () => (A.EN() ? 'en-GB' : 'ar-EG');
  const day = (key, o) => new Date(key + 'T12:00:00Z').toLocaleDateString(loc(), Object.assign({ timeZone: 'UTC' }, o));
  const share = (a, b) => (b ? (a / b).toLocaleString(A.EN() ? 'en-US' : 'ar-EG', { style: 'percent', maximumFractionDigits: a / b < 0.1 ? 1 : 0 }) : '-');
  const mins = s => (s == null ? '-' : s < 60 ? num(s) + t(' ث', ' sec') : num(Math.round(s / 6) / 10) + t(' د', ' min'));
  function spanName(P) {
    if (P.kind === 'year') return day(P.first, { year: 'numeric' });
    if (P.kind === 'month') return day(P.first, { month: 'long', year: 'numeric' });
    if (P.kind === 'quarter') return t('الربع ', 'Q') + num(Math.floor((+P.first.slice(5, 7) - 1) / 3) + 1) + ' ' + day(P.first, { year: 'numeric' });
    return day(P.first, { day: 'numeric', month: 'long' }) + ' - ' + day(P.last, { day: 'numeric', month: 'long', year: 'numeric' });
  }

  /* ---- pieces ---- */
  const none = s => '<p class="rep-none">' + esc(s || t('لا توجد بيانات مسجلة لهذه الفترة.', 'Nothing was recorded for this period.')) + '</p>';
  const kpi = (k, v, now, prev, sub, less) => '<div class="rep-kpi"><div class="k">' + esc(k) + '</div><div class="v">' + v + '</div><div class="s">' + A.delta(now, prev, less) + (sub ? ' ' + esc(sub) : '') + '</div></div>';
  const kpis = a => '<div class="rep-kpis">' + a.filter(Boolean).join('') + '</div>';
  const box = (h, body) => '<div class="rep-box"><h3>' + esc(h) + '</h3>' + body + '</div>';
  const table = (head, rows) => (rows.length ? '<table><thead><tr>' + head.map((h, i) => '<th' + (i ? ' class="n"' : '') + '>' + esc(h) + '</th>').join('') + '</tr></thead><tbody>' + rows.map(r => '<tr>' + r.map((c, i) => '<td' + (i ? ' class="n"' : '') + '>' + c + '</td>').join('') + '</tr>').join('') + '</tbody></table>' : none());
  // a name with a thin bar under it, sized against the biggest row
  const ranked = (rows, name, size) => { const max = Math.max(1, ...rows.map(size)); return r => esc(name(r)) + '<div class="rep-meter" style="width:' + Math.max(1, Math.round(size(r) / max * 100)) + '%"></div>'; };
  const listing = (head, rows, name, size, cells) => { const first = ranked(rows, name, size); return table(head, rows.map(r => [first(r), ...cells(r)])); };

  /* One measure per chart, one colour, the highest bar labelled; hover shows any other. */
  function bars(rows, label, show) {
    const W = 680, H = 150, base = H - 20, top = 20, n = rows.length, w = W / n, bw = Math.min(30, Math.max(2, w - 2)), max = Math.max(0, ...rows.map(r => r.v)), step = Math.ceil(n / 12), hi = rows.findIndex(r => r.v === max);
    if (!max) return none();
    return '<svg viewBox="0 0 ' + W + ' ' + H + '" role="img" direction="ltr" aria-label="' + esc(label) + '"><line x1="0" x2="' + W + '" y1="' + base + '" y2="' + base + '" stroke="#d9d4ca"/>' + rows.map((r, i) => {
      const h = r.v ? Math.max(2, (base - top) * r.v / max) : 0, x = i * w + (w - bw) / 2, y = base - h, c = Math.min(4, bw / 2, h), mid = Math.min(W - 40, Math.max(40, i * w + w / 2));
      return '<g><title>' + esc(r.name + ': ' + show(r.v)) + '</title><rect x="' + (i * w).toFixed(1) + '" y="0" width="' + w.toFixed(1) + '" height="' + base + '" fill="transparent"/>' +
        (h ? '<path d="M' + x.toFixed(1) + ' ' + base + 'V' + (y + c).toFixed(1) + 'Q' + x.toFixed(1) + ' ' + y.toFixed(1) + ' ' + (x + c).toFixed(1) + ' ' + y.toFixed(1) + 'H' + (x + bw - c).toFixed(1) + 'Q' + (x + bw).toFixed(1) + ' ' + y.toFixed(1) + ' ' + (x + bw).toFixed(1) + ' ' + (y + c).toFixed(1) + 'V' + base + 'Z" fill="#2E7E88"/>' : '') +
        (i === hi ? '<text x="' + mid.toFixed(1) + '" y="' + (y - 6).toFixed(1) + '" font-size="11.5" font-weight="700" fill="#14343a" text-anchor="middle">' + esc(show(r.v)) + '</text>' : '') +
        (i % step === 0 ? '<text x="' + (i * w + w / 2).toFixed(1) + '" y="' + (H - 5) + '" font-size="10.5" fill="#5b6b6e" text-anchor="middle">' + esc(r.tick) + '</text>' : '') + '</g>';
    }).join('') + '</svg>';
  }
  const timeline = (P, series, key) => series.map(s => ({ v: s[key], name: P.kind === 'year' ? day(s.key, { month: 'long' }) : day(s.key, { day: 'numeric', month: 'long' }),
    tick: P.kind === 'year' ? day(s.key, { month: 'short' }) : P.kind === 'week' ? day(s.key, { weekday: 'short' }) : day(s.key, { day: 'numeric', month: P.kind === 'quarter' ? 'numeric' : undefined }) }));
  const per = P => (P.kind === 'year' ? t('كل شهر', 'by month') : P.kind === 'quarter' ? t('كل أسبوع', 'by week') : t('كل يوم', 'by day'));

  /* ---- sections ---- */
  const SECTION = {
    summary(d, own) {
      const S = d.sales || {}, SP = S.prev || {}, M = d.marketing, MP = (M && M.prev) || {}, V = d.visitors, U = d.operations.users, K = d.support;
      const lines = [], say = (ar, en) => lines.push(t(ar, en));
      if (d.sales) say('بلغت المبيعات ' + money(S.revenue) + ' من ' + num(S.orders) + ' طلب.', 'Sales came to ' + money(S.revenue) + ' from ' + num(S.orders) + ' orders.');
      if (S.brands && S.brands[0] && S.brands[0].key) say('الماركة الأعلى مبيعاً: ' + S.brands[0].key + ' (' + money(S.brands[0].value) + ').', 'Best-selling brand: ' + S.brands[0].key + ' (' + money(S.brands[0].value) + ').');
      if (S.areas && S.areas[0] && S.areas[0].key) say('أكثر منطقة طلباً: ' + S.areas[0].key + ' (' + num(S.areas[0].n) + ' طلب).', 'Most orders came from ' + S.areas[0].key + ' (' + num(S.areas[0].n) + ').');
      if (M && M.sources[0]) { const n = from(M.sources[0].source); say('أكبر مصدر للزوار: ' + n + ' (' + num(M.sources[0].visitors) + ' زائر).', 'Largest source of visitors: ' + n + ' (' + num(M.sources[0].visitors) + ').'); }
      if (V && V.devices[0]) say(share(V.devices[0].n, V.views) + ' من المشاهدات من ' + word(DEV, V.devices[0].key) + '.', share(V.devices[0].n, V.views) + ' of page views were on a ' + word(DEV, V.devices[0].key).toLowerCase() + '.');
      if (d.products && d.products.left.n) say(num(d.products.left.n) + ' سلة تُركت دون شراء بقيمة نحو ' + money(d.products.left.value) + '.', num(d.products.left.n) + ' carts were left without buying, worth about ' + money(d.products.left.value) + '.');
      if (K) say('طلبات تطوير وصيانة: ' + num(K.opened) + ' جديدة، ' + num(K.closed) + ' أُغلقت، ' + num(K.open) + ' ما زالت مفتوحة.', 'Website tickets: ' + num(K.opened) + ' opened, ' + num(K.closed) + ' closed, ' + num(K.open) + ' still open.');
      return (own.msg ? '<div class="rep-say"><b>' + esc(t('رسالة من فريق الموقع', 'From the website team')) + '</b>' + esc(own.msg) + '</div>' : '') +
        kpis([d.sales && kpi(t('المبيعات', 'Sales'), money(S.revenue), S.revenue, SP.revenue), d.sales && kpi(t('الطلبات', 'Orders'), num(S.orders), S.orders, SP.orders), d.sales && kpi(t('متوسط قيمة الطلب', 'Average order'), money(S.average), S.average, SP.average),
          M && kpi(t('الزوار', 'Visitors'), num(M.visitors), M.visitors, MP.visitors), M && kpi(t('نسبة الشراء', 'Visitors who ordered'), share(M.orders, M.visitors), null, null, t('طلبات الموقع لكل زائر', 'website orders per visitor')),
          V && kpi(t('ضغطات الاتصال وواتساب', 'Call and WhatsApp taps'), num(V.phone + V.whatsapp), V.phone + V.whatsapp, V.prev ? V.prev.phone + V.prev.whatsapp : null), U && kpi(t('حسابات عملاء جديدة', 'New customer accounts'), num(U.now), U.now, U.prev, t('الإجمالى ', 'total ') + num(U.total)),
          K && kpi(t('تذاكر أُنجزت', 'Tickets completed'), num(K.fixed), null, null, num(K.open) + t(' مفتوحة', ' open'))]) + '<ul class="rep-list">' + lines.map(l => '<li>' + esc(l) + '</li>').join('') + '</ul>';
    },
    sales(d) {
      const S = d.sales, P = d.period; if (!S) return none(); const p = S.prev || {};
      if (S.source !== 'ecwid') return kpis([kpi(t('المبيعات', 'Sales'), money(S.revenue), S.revenue, p.revenue), kpi(t('الطلبات', 'Orders'), num(S.orders), S.orders, p.orders), kpi(t('متوسط قيمة الطلب', 'Average order'), money(S.average))]) + none(t('تعذر الاتصال بإكويد وقت إعداد التقرير، فالأرقام من سجل الموقع فقط وبلا تفاصيل.', 'Ecwid could not be reached when this report was made, so these are the website’s own records, without the details.'));
      const V = t('القيمة', 'Value'), N = t('طلبات', 'Orders'), U = t('قطع', 'Units');
      return '<p class="rep-lead">' + esc(t('كل الطلبات المسجلة فى إكويد، من الموقع وغيره، شاملة التوصيل وبعد الخصومات.', 'Every order recorded in Ecwid, from the website and elsewhere, with delivery and after discounts.')) + '</p>' +
        kpis([kpi(t('المبيعات', 'Sales'), money(S.revenue), S.revenue, p.revenue), kpi(t('الطلبات', 'Orders'), num(S.orders), S.orders, p.orders), kpi(t('متوسط قيمة الطلب', 'Average order'), money(S.average), S.average, p.average), kpi(t('القطع المباعة', 'Units sold'), num(S.units), S.units, p.units),
          kpi(t('عملاء اشتروا', 'Customers who bought'), num(S.buyers), S.buyers, p.buyers, num(S.repeat) + t(' اشتروا أكثر من مرة', ' bought more than once')), kpi(t('ملغى أو مرتجع', 'Cancelled or returned'), num(S.cancelled), S.cancelled, p.cancelled, money(S.cancelledValue), true), kpi(t('رسوم التوصيل', 'Delivery fees'), money(S.delivery)), kpi(t('خصومات الكوبونات', 'Coupon discounts'), money(S.coupons.reduce((n, c) => n + c.value, 0)))]) +
        box(t('المبيعات ', 'Sales ') + per(P) + t(' (جنيه)', ' (EGP)'), bars(timeline(P, S.series, 'revenue'), t('المبيعات', 'Sales'), money)) +
        box(t('المنتجات الأكثر مبيعاً', 'Best-selling products'), listing([t('المنتج', 'Product'), U, V], S.products, r => r.title, r => r.value, r => [num(r.units), money(r.value)])) +
        '<div class="rep-2">' + box(t('حسب الماركة', 'By brand'), listing([t('الماركة', 'Brand'), U, V], S.brands, r => word({}, r.key), r => r.value, r => [num(r.n), money(r.value)])) + box(t('حسب الفئة', 'By category'), listing([t('الفئة', 'Category'), U, V], S.categories, r => word({}, r.key), r => r.value, r => [num(r.n), money(r.value)])) +
        (S.reasons && S.reasons.length ? box(t('أسباب الإلغاء والإرجاع', 'Why orders were cancelled or returned'), listing([t('السبب', 'Reason'), N, V], S.reasons, r => (r.key ? L(A.CANCEL[r.key] || [r.key, r.key]) : t('لم يُسجَّل سبب', 'No reason recorded')), r => r.n, r => [num(r.n), money(r.value)])) : '') +
        box(t('حسب المنطقة', 'By area'), listing([t('المنطقة', 'Area'), N, V], S.areas, r => word({}, r.key), r => r.value, r => [num(r.n), money(r.value)])) + box(t('حسب طريقة الدفع', 'By payment method'), listing([t('الطريقة', 'Method'), N, V], S.methods, r => word({}, r.key), r => r.value, r => [num(r.n), money(r.value)])) +
        box(t('أين تم الطلب', 'Where the order was placed'), listing([t('القناة', 'Channel'), N, V], S.channels, r => (r.key === 'website' ? t('الموقع الجديد', 'This website') : t('قنوات إكويد الأخرى', 'Other Ecwid channels')), r => r.value, r => [num(r.n), money(r.value)])) +
        box(t('الكوبونات المستخدمة', 'Coupons used'), S.coupons.length ? listing([t('الكوبون', 'Coupon'), N, t('الخصم', 'Discount')], S.coupons, r => r.key, r => r.value, r => [num(r.n), money(r.value)]) : none(t('لم يُستخدم أى كوبون.', 'No coupons were used.'))) + '</div>';
    },
    marketing(d) {
      const M = d.marketing, P = d.period; if (!M) return none();
      const p = M.prev, steps = [[t('زاروا الموقع', 'Visited'), 'visitors'], [t('شاهدوا منتجاً', 'Viewed a product'), 'viewers'], [t('أضافوا للسلة', 'Added to cart'), 'carted'], [t('بدأوا الطلب', 'Started checkout'), 'checkouts'], [t('طلبوا', 'Ordered'), 'orders']], max = Math.max(1, ...steps.map(s => M[s[1]] || 0));
      return kpis([kpi(t('الزوار', 'Visitors'), num(M.visitors), M.visitors, p.visitors), kpi(t('الزيارات', 'Visits'), num(M.visits), M.visits, p.visits), kpi(t('أضافوا للسلة', 'Added to cart'), num(M.carted), M.carted, p.carted), kpi(t('حفظوا منتجاً', 'Saved a product'), num(M.savers), M.savers, p.savers)]) +
        box(t('الزوار ', 'Visitors ') + per(P), bars(timeline(P, M.series, 'visitors'), t('الزوار', 'Visitors'), num)) +
        box(t('رحلة الشراء', 'From visit to order'), '<div class="rep-steps">' + steps.map(s => '<div class="row"><span>' + esc(s[0]) + '</span><div class="bar" style="width:' + Math.round((M[s[1]] || 0) / max * 100) + '%"></div><span><b>' + num(M[s[1]]) + '</b> <span class="muted">' + share(M[s[1]], M.visitors) + '</span>' + A.delta(M[s[1]], p[s[1]]) + '</span></div>').join('') + '</div>') +
        box(t('من أين جاء الزوار والطلبات', 'Where visitors and orders came from'), listing([t('المصدر', 'Source'), t('زوار', 'Visitors'), t('طلبات', 'Orders'), t('القيمة', 'Value')], M.sources, r => from(r.source), r => r.visitors, r => [num(r.visitors), num(r.orders), money(r.revenue)])) +
        '<div class="rep-2">' + box(t('الحملات الإعلانية', 'Campaigns'), M.campaigns.length ? listing([t('الحملة', 'Campaign'), t('زوار', 'Visitors'), t('طلبات', 'Orders'), t('القيمة', 'Value')], M.campaigns, r => r.campaign, r => r.visitors, r => [num(r.visitors), num(r.orders), money(r.revenue)]) : none(t('لا توجد زيارات من روابط إعلانية متتبعة.', 'No visits came through tracked ad links.'))) +
        box(t('أول صفحة يفتحها الزوار', 'First page visitors open'), listing([t('الصفحة', 'Page'), t('زيارات', 'Visits')], M.landings, r => (r.key === '/' ? t('الصفحة الرئيسية', 'Home page') : r.key), r => r.visits, r => [num(r.visits)])) + '</div>';
    },
    visitors(d) {
      const V = d.visitors; if (!V || !V.views) return none(); const p = V.prev || {};
      const week = V.week.map((v, i) => ({ v, name: L(WEEK[i]), tick: L(WEEK[i]) })), hours = V.hours.map((v, i) => ({ v, name: num(i) + ':' + (A.EN() ? '00' : '٠٠'), tick: num(i) }));
      return kpis([kpi(t('مشاهدات الصفحات', 'Page views'), num(V.views), V.views, p.views), kpi(t('صفحات لكل زيارة', 'Pages per visit'), num(V.pagesPerVisit), V.pagesPerVisit, p.pagesPerVisit), kpi(t('مدة الزيارة', 'Time per visit'), mins(V.avgSecs)), kpi(t('زوار جدد', 'New visitors'), share(V.fresh, V.people), V.fresh, p.fresh),
          kpi(t('غادروا سريعاً', 'Left quickly'), share(V.bounced, V.sessions), null, null, t('صفحة واحدة وأقل من 10 ثوان', 'one page, under 10 seconds')), kpi(t('ضغطوا على رقم الهاتف', 'Tapped the phone number'), num(V.phone), V.phone, p.phone), kpi(t('ضغطوا على واتساب', 'Tapped WhatsApp'), num(V.whatsapp), V.whatsapp, p.whatsapp)]) +
        '<div class="rep-2">' + box(t('أيام الأسبوع (مشاهدات)', 'Days of the week (views)'), bars(week, '', num)) + box(t('ساعات اليوم بتوقيت القاهرة (مشاهدات)', 'Hours of the day, Cairo time (views)'), bars(hours, '', num)) +
        box(t('الأجهزة', 'Devices'), listing([t('الجهاز', 'Device'), t('مشاهدات', 'Views'), t('النسبة', 'Share')], V.devices, r => word(DEV, r.key), r => r.n, r => [num(r.n), share(r.n, V.views)])) + box(t('المتصفحات', 'Browsers'), listing([t('المتصفح', 'Browser'), t('مشاهدات', 'Views'), t('النسبة', 'Share')], V.browsers, r => r.key, r => r.n, r => [num(r.n), share(r.n, V.views)])) + '</div>' +
        box(t('أكثر الصفحات زيارة', 'Most visited pages'), listing([t('الصفحة', 'Page'), t('مشاهدات', 'Views'), t('أشخاص', 'People'), t('متوسط الوقت', 'Average time'), t('مدى التمرير', 'Scrolled to')], V.pages, r => (r.page === '/' ? t('الصفحة الرئيسية', 'Home page') : r.page), r => r.views, r => [num(r.views), num(r.people), mins(r.secs), r.depth == null ? '-' : share(r.depth, 100)])) +
        '<div class="rep-2">' + box(t('أكثر ما بحثوا عنه', 'Most searched'), listing([t('الكلمة', 'Word'), t('مرات', 'Times')], V.searches, r => r.key, r => r.n, r => [num(r.n)])) +
        box(t('بحثوا ولم يجدوا', 'Searched for and not found'), (V.missing && V.missing.rows.length ? '<p class="rep-none">' + esc(t(num(V.missing.none) + ' من ' + num(V.missing.all) + ' عملية بحث لم تجد شيئاً.', num(V.missing.none) + ' of ' + num(V.missing.all) + ' searches found nothing.')) + '</p>' + listing([t('الكلمة', 'Word'), t('مرات', 'Times')], V.missing.rows, r => r.key, r => r.n, r => [num(r.n)]) : none(t('كل عمليات البحث وجدت نتائج.', 'Every search found something.')))) + '</div>';
    },
    products(d) {
      const X = d.products; if (!X) return none(); const ans = X.reasons.reduce((n, r) => n + r.n, 0);
      return kpis([kpi(t('سلات تُركت', 'Carts left behind'), num(X.left.n)), kpi(t('قيمتها التقريبية', 'Worth about'), money(X.left.value)), kpi(t('وصلت لإتمام الطلب', 'Reached checkout'), num(X.left.atCheckout)), kpi(t('أجابوا عن السبب', 'Told us why'), num(ans))]) +
        box(t('الأكثر مشاهدة', 'Most viewed'), listing([t('المنتج', 'Product'), t('شاهدوه', 'Viewed'), t('حفظوه', 'Saved'), t('للسلة', 'To cart'), t('طلبات', 'Orders')], X.viewed, r => r.title + (r.out ? t(' (نفد)', ' (out of stock)') : ''), r => r.views, r => [num(r.views), num(r.saves), num(r.carts), num(r.orders)])) +
        box(t('يُشاهد كثيراً ولا يُباع', 'Viewed a lot, not bought'), X.stuck.length ? table([t('المنتج', 'Product'), t('شاهدوه', 'Viewed'), t('ما يجب مراجعته', 'What to check')], X.stuck.map(r => [esc(r.title), num(r.views), '<span style="white-space:normal">' + esc(r.check.map(c => L(CHECK[c])).join(t('، ', ', ')) || t('السعر مقارنة بالمتاجر الأخرى', 'price against other shops')) + '</span>'])) : none(t('لا يوجد منتج بهذه الحالة.', 'No product is in this state.'))) +
        '<div class="rep-2">' + box(t('لماذا لم يكملوا الشراء', 'Why they did not finish'), X.reasons.length ? listing([t('السبب', 'Reason'), t('إجابات', 'Answers'), t('قيمة السلات', 'Cart value')], X.reasons, r => word(WHY, r.reason), r => r.n, r => [num(r.n), money(r.value)]) : none(t('لم يُجب أحد فى هذه الفترة.', 'Nobody answered in this period.'))) +
        box(t('أكثر ما تُرك فى السلة', 'Most often left in the cart'), listing([t('المنتج', 'Product'), t('سلات', 'Carts'), t('القيمة', 'Value')], X.left.items, r => r.title || t('منتج محذوف', 'Deleted product'), r => r.n, r => [num(r.n), money(r.value)])) + '</div>' +
        (X.notes.length ? box(t('بكلمات العملاء', 'In customers’ words'), '<ul class="rep-list">' + X.notes.map(n => '<li>' + esc(n) + '</li>').join('') + '</ul>') : '');
    },
    operations(d) {
      const O = d.operations, C = O.catalogue, S = d.sales, M = O.messages;
      return kpis([O.late != null && kpi(t('طلبات تأخر تجهيزها', 'Orders waiting too long'), num(O.late), null, null, t('أكثر من يومين بلا تجهيز', 'over 2 days unprocessed')), M && kpi(t('رسائل العملاء', 'Customer messages'), num(M.got), null, null, num(M.waiting) + t(' لم تُفتح بعد', ' not handled yet')), C && kpi(t('منتجات معروضة', 'Products on sale'), num(C.live), null, null, num(C.hidden) + t(' مخفى', ' hidden')), C && kpi(t('نفد من المخزون', 'Out of stock'), num(C.out), null, null, share(C.out, C.live) + t(' من المعروض', ' of those on sale'))]) +
        '<div class="rep-2">' + (S && S.statuses ? box(t('حالة طلبات الفترة', 'Where this period’s orders stand'), listing([t('الحالة', 'Status'), t('طلبات', 'Orders'), t('القيمة', 'Value')], S.statuses, r => word(ORDER, r.key), r => r.n, r => [num(r.n), money(r.value)])) : '') +
        (C ? box(t('جودة بيانات المنتجات', 'Product information quality'), table([t('ملاحظة', 'Issue'), t('منتجات', 'Products')], [[esc(t('بلا صورة', 'No photo')), num(C.nophoto)], [esc(t('وصف قصير أو ناقص', 'Short or missing description')), num(C.thin)], [esc(t('نفد من المخزون', 'Out of stock')), num(C.out)]])) : '') +
        box(t('رسائل العملاء حسب النموذج', 'Customer messages by form'), M && M.kinds.length ? table([t('النموذج', 'Form'), t('رسائل', 'Messages')], M.kinds.map(k => [esc(word(FORM, k.key)), num(k.n)])) : none(t('لا رسائل فى هذه الفترة.', 'No messages in this period.'))) +
        box(t('أخطاء إتمام الطلب', 'Checkout errors'), O.problems && O.problems.length ? table([t('الخطأ', 'Error'), t('مرات', 'Times')], O.problems.map(p => [esc(FAULT[p.code] ? L(FAULT[p.code]) : t('بيانات غير صحيحة من العميل', 'Details the customer had to correct') + ' (' + p.code + ')'), num(p.n)])) : none(t('لم تُسجل أخطاء.', 'None recorded.'))) +
        box(t('تعديلات الفريق من لوحة الإدارة', 'Changes made by the team in the admin panel'), O.changes && O.changes.length ? listing([t('القسم', 'Area'), t('تعديلات', 'Changes')], O.changes, r => word(AREA, r.key), r => r.n, r => [num(r.n)]) : none(t('لا تعديلات فى هذه الفترة.', 'No changes in this period.'))) + '</div>';
    },
    support(d, own) {
      const K = d.support; if (!K && !own.done) return none();
      return (own.done ? '<div class="rep-say"><b>' + esc(t('ما تم تطويره فى هذه الفترة', 'Improvements delivered in this period')) + '</b>' + esc(own.done) + '</div>' : '') + (K ? kpis([kpi(t('تذاكر جديدة', 'Opened'), num(K.opened)), kpi(t('تمت معالجتها', 'Fixed or delivered'), num(K.fixed)), kpi(t('مفتوحة فى نهاية الفترة', 'Open at the end'), num(K.open), null, null, num(K.waiting) + t(' بانتظار رد الشركة', ' waiting for the company')), kpi(t('المدة المعتادة للإنجاز', 'Usual time to finish'), K.medianDays == null ? '-' : num(K.medianDays) + t(' يوم', ' days'))]) +
        (K.list.length ? '<table><thead><tr>' + [t('التذكرة', 'Ticket'), t('النوع', 'Type'), t('الأولوية', 'Priority'), t('فُتحت', 'Opened'), t('الحالة', 'Status'), t('أُغلقت', 'Closed'), t('أيام', 'Days')].map(h => '<th>' + esc(h) + '</th>').join('') + '</tr></thead><tbody>' + K.list.map(x => '<tr><td>#' + num(x.id) + ' ' + esc(x.title) + '</td><td>' + esc(word(TYPE, x.type)) + '</td><td>' + esc(word(PRIO, x.priority)) + '</td><td style="white-space:nowrap">' + esc(A.date(x.opened)) + '</td><td><span class="chip ' + (x.status === 'done' ? 'chip--ok' : x.status === 'wontdo' ? '' : 'chip--warn') + '">' + esc(word(TICKET, x.status)) + '</span></td><td style="white-space:nowrap">' + (x.closed ? esc(A.date(x.closed)) : '-') + '</td><td>' + (x.days == null ? '-' : num(x.days)) + '</td></tr>').join('') + '</tbody></table>' : none(t('لا تذاكر فى هذه الفترة.', 'No tickets in this period.'))) : '');
    },
    next(d) {
      const list = n => (n.items || []).join(t('، ', ', '));
      const T = { faults: n => t('افحص إتمام الطلب: الموقع لم يقبل ' + num(n.n) + ' محاولة طلب بسبب خطأ.', 'Check the checkout: an error stopped ' + num(n.n) + ' order attempts.'), late: n => t('جهّز الطلبات المتأخرة: ' + num(n.n) + ' طلب ينتظر منذ أكثر من يومين.', 'Process the late orders: ' + num(n.n) + ' have waited over 2 days.'),
        messages: n => t('رد على رسائل العملاء: ' + num(n.n) + ' رسالة لم تُفتح بعد.', 'Answer customer messages: ' + num(n.n) + ' have not been handled.'), restock: n => t('أعد توفير المنتجات المطلوبة التى نفدت: ' + list(n) + '.', 'Restock popular products that ran out: ' + list(n) + '.'),
        stuck: n => t('راجع صور ووصف وسعر منتجات يشاهدها العملاء ولا يشترونها: ' + list(n) + '.', 'Review the photos, description and price of products people view but do not buy: ' + list(n) + '.'), carts: n => t('استعد جزءاً من ' + money(n.value) + ' تُركت فى السلات' + (n.reason ? '. أكثر سبب ذُكر: ' + word(WHY, n.reason) : '') + '.', 'Win back part of the ' + money(n.value) + ' left in carts' + (n.reason ? '. Most common reason: ' + word(WHY, n.reason).toLowerCase() : '') + '.'),
        searches: n => t('فكر فى توفير ما يبحث عنه الناس ولا يجدونه: ' + list(n) + '.', 'Consider stocking what people search for and do not find: ' + list(n) + '.'), photos: n => t('أضف صوراً إلى ' + num(n.n) + ' منتج معروض بلا صورة.', 'Add photos to ' + num(n.n) + ' products on sale without one.'), tickets: n => t('راجع ' + num(n.n) + ' تذكرة تنتظر رداً أو موافقة من الشركة.', 'Review ' + num(n.n) + ' tickets waiting for the company’s answer or approval.') };
      return d.next.length ? '<p class="rep-lead">' + esc(t('مستخلصة تلقائياً من أرقام هذا التقرير، والأهم أولاً.', 'Drawn automatically from the numbers in this report, most pressing first.')) + '</p><div class="rep-next">' + d.next.map(n => '<div>' + esc(T[n.code](n)) + '</div>').join('') + '</div>' : none(t('لا شىء يحتاج إجراءً الآن.', 'Nothing needs action right now.'));
    },
    notes(d) {
      const P = d.period, M = d.marketing, V = d.visitors, late = s => s && Date.parse(s) > P.from, out = [];
      if (P.running) out.push(t('الفترة لم تنته بعد، والمقارنة مع نفس عدد الأيام من الفترة السابقة.', 'This period is still running; it is compared with the same number of days of the one before.'));
      if (M && late(M.since)) out.push(t('بدأ تسجيل الزوار والسلات يوم ' + A.date(M.since) + '، فأرقام الفترة قبل ذلك غير مكتملة.', 'Visitors and carts have been recorded since ' + A.date(M.since) + ', so earlier days in this period are missing.'));
      if (V && late(V.since)) out.push(t('بدأ تسجيل سلوك الزوار يوم ' + A.date(V.since) + '.', 'Visitor behaviour has been recorded since ' + A.date(V.since) + '.'));
      out.push(t('الأسهم تقارن بالفترة السابقة، ولا تظهر إذا لم تكن الفترة السابقة مسجلة بالكامل.', 'Arrows compare with the previous period, and are left out when that period was not fully recorded.'),
        t('المبيعات من إكويد بكل قنواته. أما «رحلة الشراء» والمصادر فتحسب طلبات الموقع فقط وقيمتها قبل التوصيل والكوبونات، فقد يختلف الرقمان.', 'Sales come from Ecwid across all channels. The visit-to-order steps and sources count website orders only, valued before delivery and coupons, so the two can differ.'),
        t('الزائر هو متصفح على جهاز، فمن يستخدم جهازين يُحسب مرتين. ومن رفض ملفات الارتباط تُحسب مشاهداته فقط.', 'A visitor is one browser on one device, so someone using two is counted twice. People who declined cookies count as page views only.'),
        t('قيمة السلات المتروكة تقديرية بأسعار اليوم. وأرقام المخزون وجودة البيانات ورسائل العملاء المنتظرة بحالتها وقت إعداد التقرير.', 'The value of carts left behind is an estimate at today’s prices. Stock, product information and waiting messages are as they stood when the report was made.'),
        t('لا يحتوى التقرير على أسماء العملاء أو أرقامهم أو عناوينهم.', 'This report contains no customer names, numbers or addresses.'));
      return '<ul class="rep-list">' + out.map(x => '<li>' + esc(x) + '</li>').join('') + '</ul>';
    },
  };

  function paint(d, own, hide) {
    const P = d.period, on = PARTS.filter(p => !hide.includes(p[0]));
    return '<article class="rep" id="rep"><header class="rep-head"><img src="/assets/img/sadko-logo.png" alt="SADKO"><div><h1>' + esc(L(TITLE[P.kind])) + '</h1><div class="when">' + esc(spanName(P)) + (P.running ? ' ' + esc(t('(حتى الآن)', '(so far)')) : '') + '</div><div class="small muted">sadko-group.com · ' +
      esc(t('أُعد فى ', 'Prepared ') + A.date(d.made)) + '</div></div></header>' + (d.sample ? '<div class="rep-sample">' + esc(t('نموذج: كل الأرقام فى هذا التقرير تجريبية وليست حقيقية', 'SAMPLE: every number in this report is made up')) + '</div>' : '') +
      '<nav class="rep-toc">' + on.map((p, i) => '<span>' + num(i + 1) + '. ' + esc(t(p[1], p[2])) + '</span>').join('') + '</nav>' +
      on.map((p, i) => '<section class="rep-sec"><h2><i>' + num(i + 1) + '</i>' + esc(t(p[1], p[2])) + '</h2>' + SECTION[p[0]](d, own) + '</section>').join('') +
      '<footer class="rep-foot"><span>' + esc(t('صادكو جروب · منذ ١٩٨٦', 'SADKO Group · Since 1986')) + '</span><span>' + esc(L(TITLE[P.kind]) + ' · ' + spanName(P)) + '</span></footer></article>';
  }

  const read = (k, v) => { try { return JSON.parse(localStorage.getItem(k)) || v; } catch (e) { return v; } }, keep = (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) {} };
  A.page('report', {
    group: 'top', icon: 'dash', perm: 'owner',
    label: ['التقرير الشامل', 'Full report'],
    sub: ['تقرير واحد بكل ما يسجله الموقع، جاهز للطباعة أو الحفظ PDF وتسليمه للشركة.', 'One report of everything the website records, ready to print or save as a PDF and hand to the company.'],
    async render(el, ctx) {
      const kind = KIND[ctx.query.get('kind')] ? ctx.query.get('kind') : 'month', back = ctx.query.has('back') ? Math.max(0, +ctx.query.get('back') || 0) : 1;
      const d = await A.api('GET', 'report?kind=' + kind + '&back=' + back);
      if (ctx.stale()) return;
      if (!d.ok) { el.innerHTML = '<div class="note note--bad">' + esc(d.message || t('تعذر إعداد التقرير.', 'The report could not be made.')) + '</div>'; return; }
      const own = d.own;
      /* saved on the server with the report, a moment after typing stops */
      const state = () => el.querySelector('#repState'), store = A.debounce(async () => { const r = await A.api('PUT', 'report/note', { kind, first: d.period.first, msg: own.msg, done: own.done }); if (state()) state().textContent = r.ok ? t('تم الحفظ', 'Saved') : t('لم يتم الحفظ، حاول مرة أخرى', 'Not saved, please try again'); }, 700);
      const typed = k => e => { own[k] = e.target.value.trim(); if (state()) state().textContent = t('جارٍ الحفظ...', 'Saving...'); store(); draw(); };
      let hide = read('sadko-report-hide', []);
      const go = (k, b) => { location.hash = '#/report?kind=' + k + '&back=' + b; };
      const names = d.periods.map(p => [p.back, spanName(p) + (p.running ? t(' (حتى الآن)', ' (so far)') : p.saved ? t(' ✓ محفوظ', ' ✓ saved') : '')]);
      el.innerHTML = '<div class="rep-tools"><div class="rep-bar"><div class="rep-seg">' + Object.keys(KIND).map(k => '<button type="button" data-kind="' + k + '"' + (k === kind ? ' class="on"' : '') + '>' + esc(L(KIND[k])) + '</button>').join('') + '</div>' +
        '<select id="repBack" aria-label="' + esc(t('الفترة', 'Period')) + '">' + names.map(n => '<option value="' + n[0] + '"' + (n[0] === back ? ' selected' : '') + '>' + esc(n[1]) + '</option>').join('') + '</select><button class="btn btn--primary" id="repPrint">' + esc(t('طباعة أو حفظ PDF', 'Print or save as PDF')) + '</button></div>' +
        '<p class="small ' + (d.saved ? '' : 'muted') + '" style="margin:0 0 10px">' + esc(d.saved ? t('✓ نسخة محفوظة يوم ' + A.date(d.saved) + '، ولن تتغير أرقامها.', '✓ Saved copy from ' + A.date(d.saved) + '. Its numbers will not change.') : d.period.running ? t('ستُحفظ نسخة تلقائياً بعد يوم من انتهاء هذه الفترة.', 'A copy will be saved automatically a day after this period ends.') : t('لا توجد نسخة محفوظة لهذه الفترة، فالأرقام محسوبة الآن.', 'There is no saved copy of this period, so the numbers were worked out just now.')) + '</p>' +
        '<div class="rep-parts small">' + PARTS.map(p => '<label><input type="checkbox" data-part="' + p[0] + '"' + (hide.includes(p[0]) ? '' : ' checked') + '>' + esc(t(p[1], p[2])) + '</label>').join('') + '</div>' +
        '<div class="rep-own"><label class="small">' + esc(t('رسالتك فى أول التقرير (اختيارى)', 'Your message at the top (optional)')) + '<textarea id="repMsg" maxlength="1500">' + esc(own.msg) + '</textarea></label><label class="small">' + esc(t('ما تم تطويره فى هذه الفترة (اختيارى)', 'Improvements delivered in this period (optional)')) + '<textarea id="repDone" maxlength="3000">' + esc(own.done) + '</textarea></label></div><p class="small muted" id="repState" aria-live="polite" style="min-height:1.6em;margin:-8px 0 8px"></p></div><div id="repOut"></div>';
      const out = el.querySelector('#repOut'), draw = () => { out.innerHTML = paint(d, own, hide); };
      draw();
      el.querySelectorAll('[data-kind]').forEach(b => { b.onclick = () => go(b.dataset.kind, 1); });
      el.querySelector('#repBack').onchange = e => go(kind, e.target.value);
      el.querySelector('#repMsg').oninput = typed('msg');
      el.querySelector('#repDone').oninput = typed('done');
      el.querySelectorAll('[data-part]').forEach(c => { c.onchange = () => { hide = [...el.querySelectorAll('[data-part]')].filter(x => !x.checked).map(x => x.dataset.part); keep('sadko-report-hide', hide); draw(); }; });
      // the file name a browser offers for the PDF is the page title
      el.querySelector('#repPrint').onclick = () => { const was = document.title; document.title = 'SADKO-report-' + kind + '-' + d.period.first; window.print(); document.title = was; };
    },
  });
})();
