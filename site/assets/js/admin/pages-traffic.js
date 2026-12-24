/* SADKO admin portal: Traffic & sales (حركة الزوار والمبيعات).
   Where visitors come from, how far they get, and which sources bring orders,
   from SADKO's own first-party analytics (GET /api/admin/analytics/traffic,
   'products' permission). The links to Google Analytics, Search Console and
   Clarity are for the owner alone: they open only with the owner's logins, and
   the server sends their state to nobody else. */
(function () {
  'use strict';
  const A = window.ADM, t = A.t, esc = A.esc;
  const PERIODS = [[7, '7 أيام', '7 days'], [30, '30 يوماً', '30 days'], [90, '90 يوماً', '90 days'], [365, 'سنة', '1 year']];
  const pct = (a, b) => (b ? Math.round((a / b) * 1000) / 10 + '%' : '-');
  const money = v => (A.money ? A.money(v) : A.num(v) + ' EGP');

  /* Friendly names for the common sources; anything else shows as recorded. */
  const SRC = {
    'direct / none': ['مباشر (كتب العنوان أو من إشارة مرجعية)', 'Direct (typed or bookmarked)'],
    'google / organic': ['جوجل (بحث مجانى)', 'Google search (free)'],
    'google / cpc': ['إعلانات جوجل', 'Google Ads'],
    'facebook / social': ['فيسبوك', 'Facebook'],
    'facebook / cpc': ['إعلانات فيسبوك', 'Facebook ads'],
    'instagram / social': ['إنستجرام', 'Instagram'],
    'bing / organic': ['بينج (بحث مجانى)', 'Bing search (free)'],
    'unknown': ['غير معروف (طلب بلا زيارة مسجلة)', 'Unknown (order with no recorded visit)'],
  };
  const srcName = k => (SRC[k] ? t(SRC[k][0], SRC[k][1]) + ' <span class="muted small ltr">' + esc(k) + '</span>' : '<span class="ltr">' + esc(k) + '</span>');

  /* Two small bar charts on one day axis: visitors, then orders. One measure
     per chart, so neither scale distorts the other. */
  function bars(rows, key, color, label) {
    if (!rows.length) return '';
    const W = 640, H = 120, pad = 22, n = rows.length, bw = Math.max(2, (W - pad * 2) / n - 2);
    const max = Math.max(1, ...rows.map(r => r[key] || 0));
    const out = rows.map((r, i) => {
      const v = r[key] || 0, h = Math.round((v / max) * (H - 30));
      const x = pad + i * ((W - pad * 2) / n);
      return '<rect x="' + x.toFixed(1) + '" y="' + (H - 16 - h) + '" width="' + bw.toFixed(1) + '" height="' + h + '" rx="2" fill="' + color + '">' +
        '<title>' + esc(r.day + ': ' + v) + '</title></rect>';
    }).join('');
    const first = rows[0].day, last = rows[rows.length - 1].day;
    return '<figure style="margin:0 0 10px"><figcaption class="small muted" style="margin-bottom:4px">' + esc(label) + ' · ' + t('الأعلى', 'max') + ' ' + A.num(max) + '</figcaption>' +
      '<svg viewBox="0 0 ' + W + ' ' + H + '" style="width:100%;height:auto;display:block" role="img" aria-label="' + esc(label) + '">' +
      '<line x1="' + pad + '" x2="' + (W - pad) + '" y1="' + (H - 16) + '" y2="' + (H - 16) + '" stroke="#ddd"/>' + out +
      '<text x="' + pad + '" y="' + (H - 2) + '" font-size="11" fill="#777" direction="ltr">' + esc(first) + '</text>' +
      '<text x="' + (W - pad) + '" y="' + (H - 2) + '" font-size="11" fill="#777" text-anchor="end" direction="ltr">' + esc(last) + '</text></svg></figure>';
  }

  function table(head, rows) {
    return '<div class="tbl-wrap"><table class="tbl"><thead><tr>' + head.map(h => '<th>' + esc(h) + '</th>').join('') + '</tr></thead><tbody>' +
      (rows.length ? rows.join('') : '<tr><td colspan="' + head.length + '" class="muted">' + esc(t('لا توجد بيانات بعد.', 'No data yet.')) + '</td></tr>') +
      '</tbody></table></div>';
  }

  function toolsCard(tags, google) {
    const row = (on, name, href, what) => '<li style="margin:6px 0">' + (on == null ? '' : '<span class="chip ' + (on ? 'chip--ok' : 'chip--warn') + '">' +
      esc(on ? t('يعمل', 'On') : t('غير مفعّل', 'Off')) + '</span> ') + '<b>' + esc(name) + '</b> · <span class="muted small">' + esc(what) + '</span>' +
      ' <a href="' + href + '" target="_blank" rel="noopener" class="small">' + esc(t('افتح', 'Open')) + ' ↗</a></li>';
    return '<div class="card"><h2>' + esc(t('أدوات القياس', 'Measurement tools')) + '<span class="chip">' + esc(t('لك وحدك', 'Only you see this')) + '</span></h2><ul style="list-style:none;padding:0;margin:0">' +
      row(!!tags.ga4, 'Google Analytics 4', 'https://analytics.google.com/', t('الزيارات والتحويلات والإعلانات بالتفصيل', 'visits, conversions and ads in depth')) +
      row(null, 'Google Search Console', 'https://search.google.com/search-console', t('كلمات البحث وترتيب الموقع فى جوجل', 'search terms and Google rankings')) +
      row(!!tags.clarity, 'Microsoft Clarity', 'https://clarity.microsoft.com/', t('خرائط النقر وتسجيلات الجلسات', 'click heatmaps and session recordings')) +
      '</ul><p class="small muted mt8">' + esc(t('هذه الصفحة تعدّ بنفسها كل زائر، سواء وافق على ملفات تعريف الارتباط أم لا، دون أى بيانات شخصية. أدوات جوجل ومايكروسوفت تعدّ فقط من وافق، فأرقامها أقل.',
        'This page counts every visitor itself, with or without cookie consent and with no personal data. The Google and Microsoft tools only see visitors who accept, so their numbers run lower.')) + '</p>' + (google && google.on ? '' : '<p class="small muted">' + esc(t('كلمات البحث فى جوجل والمدن غير موصولة بهذه الصفحة بعد.', 'Google search words and cities are not connected to this page yet.')) + '</p>') + '</div>';
  }

  const mins = v => (v == null ? '-' : v < 60 ? A.num(v) + t(' ث', ' s') : A.num(Math.floor(v / 60)) + t(' د ', ' min ') + A.num(v % 60) + t(' ث', ' s'));
  const pageName = p => (A.pageName ? A.pageName(p) : p);
  /* name · bar · number, for short lists */
  function rank(rows, name, unit) {
    const max = Math.max(1, ...rows.map(r => r.n)), all = rows.reduce((n, r) => n + r.n, 0);
    return rows.length ? '<table class="tbl"><tbody>' + rows.map(r => '<tr><td>' + esc(name ? name(r.key) : r.key) + '</td><td style="width:40%"><div style="background:var(--line-2);border-radius:6px"><div style="background:#2E7E88;height:9px;border-radius:6px;width:' +
      Math.round(r.n / max * 100) + '%"></div></div></td><td class="num">' + A.num(r.n) + (unit === '%' ? ' <span class="muted small">' + pct(r.n, all) + '</span>' : '') + '</td></tr>').join('') + '</tbody></table>'
      : '<p class="muted small">' + esc(t('لا توجد بيانات بعد.', 'No data yet.')) + '</p>';
  }
  function columns(values, labels, title) {
    const W = 640, H = 120, max = Math.max(1, ...values), w = W / values.length;
    return '<figure style="margin:0 0 12px"><figcaption class="small muted">' + esc(title) + '</figcaption><svg viewBox="0 0 ' + W + ' ' + H + '" style="width:100%;height:auto;display:block" role="img" aria-label="' + esc(title) + '">' +
      values.map((v, i) => { const h = Math.round(v / max * (H - 26)); return '<rect x="' + (i * w + 2).toFixed(1) + '" y="' + (H - 18 - h) + '" width="' + (w - 4).toFixed(1) + '" height="' + h + '" rx="2" fill="#2E7E88"><title>' + esc(labels[i] + ': ' + v) + '</title></rect>' +
        (values.length < 10 || i % 3 === 0 ? '<text x="' + (i * w + w / 2).toFixed(1) + '" y="' + (H - 3) + '" font-size="11" fill="#777" text-anchor="middle">' + esc(labels[i]) + '</text>' : ''); }).join('') + '</svg></figure>';
  }
  /* How visitors behave: SADKO's own counts, no Google or Microsoft login. */
  function behaviour(b, g) {
    if (!b) return '';
    const P = b.prev || {}, rate = (a, n) => (n ? Math.round(a / n * 1000) / 10 : null), had = k => (b.prev ? P[k] : null);
    const card = (h, body) => '<div class="card" style="margin-top:0"><h2>' + esc(h) + '</h2>' + body + '</div>';
    const tile = (k, v, s) => '<div class="tile"><div class="k">' + esc(k) + '</div><div class="v">' + v + '</div>' + (s ? '<div class="s">' + esc(s) + '</div>' : '') + '</div>';
    const pRows = (b.pages || []).map(p => '<tr><td><a href="#/heatmaps?p=' + encodeURIComponent(p.page) + '">' + esc(pageName(p.page)) + '</a></td><td class="num">' + A.num(p.views) + '</td><td class="num">' + A.num(p.people) + '</td><td class="num">' + mins(p.secs) + '</td><td class="num">' + (p.depth == null ? '-' : p.depth + '%') + '</td></tr>');
    const days = [['السبت', 'Sat'], ['الأحد', 'Sun'], ['الإثنين', 'Mon'], ['الثلاثاء', 'Tue'], ['الأربعاء', 'Wed'], ['الخميس', 'Thu'], ['الجمعة', 'Fri']].map(d => t(d[0], d[1]));
    let google = '';
    if (g && g.on) {
      if (g.queries || g.queriesError) google += card(t('كلمات البحث فى جوجل', 'Google search words'), g.queriesError ? '<p class="note note--warn small">' + esc(t('جوجل لم يرسل البيانات الآن.', 'Google did not send this right now.')) + '</p>' :
        table([t('الكلمة', 'Words'), t('ضغطوا', 'Clicked'), t('ظهرنا', 'Shown'), t('الترتيب', 'Position')], g.queries.map(r => '<tr><td>' + esc(r.key) + '</td><td class="num">' + A.num(r.clicks) + '</td><td class="num">' + A.num(r.shown) + '</td><td class="num">' + A.num(r.rank) + '</td></tr>')));
      if (g.cities || g.citiesError) google += card(t('المدن (من جوجل)', 'Cities (from Google)'), g.citiesError ? '<p class="note note--warn small">' + esc(t('جوجل لم يرسل البيانات الآن.', 'Google did not send this right now.')) + '</p>' : rank(g.cities.filter(c => c.key !== '(not set)'), null, '%'));
    }
    return '<h2 style="margin:22px 0 10px;font-size:17px">' + esc(t('سلوك الزوار', 'How visitors behave')) + '</h2>' +
      '<div class="grid grid--tiles">' +
        tile(t('على الموقع الآن', 'On the site now'), A.num(b.live.n), b.live.pages.length ? b.live.pages.slice(0, 2).map(p => pageName(p.page)).join(t('، ', ', ')) : t('آخر 5 دقائق', 'last 5 minutes')) +
        tile(t('متوسط مدة الزيارة', 'Average visit'), mins(b.avgSecs) + A.delta(b.avgSecs, had('avgSecs')), A.num(b.pagesPerVisit) + t(' صفحة فى الزيارة', ' pages per visit')) +
        tile(t('زوار جدد', 'New visitors'), pct(b.fresh, b.people) + A.delta(b.fresh, had('fresh')), A.num(b.returning) + t(' زائر سبق أن زارنا', ' had been here before')) +
        tile(t('خرجوا فوراً', 'Left straight away'), pct(b.bounced, b.sessions) + A.delta(rate(b.bounced, b.sessions), b.prev ? rate(P.bounced, P.sessions) : null, true), t('صفحة واحدة وأقل من 10 ثوان', 'one page, under 10 seconds')) +
        tile(t('اتصلوا بالخط الساخن', 'Tapped the hotline'), A.num(b.phone) + A.delta(b.phone, had('phone')), t('ضغطة على 19140', 'taps on 19140')) +
        tile(t('فتحوا واتساب', 'Opened WhatsApp'), A.num(b.whatsapp) + A.delta(b.whatsapp, had('whatsapp')), t('ضغطة', 'taps')) +
      '</div>' +
      '<div class="card" style="margin-top:14px"><h2>' + esc(t('أكثر الصفحات مشاهدة', 'Most viewed pages')) + '<a class="btn btn--sm btn--ghost" href="#/heatmaps">' + esc(t('افتح خرائط النقر', 'Open heat maps')) + '</a></h2>' +
        table([t('الصفحة', 'Page'), t('مشاهدات', 'Views'), t('زوار', 'Visitors'), t('مدة البقاء', 'Time on page'), t('عمق النزول', 'Scrolled')], pRows) + '<p class="small muted mt8">' + esc(t('اضغط على اسم الصفحة لترى خريطة النقر عليها.', 'Click a page name to see its heat map.')) + '</p></div>' +
      '<div class="grid grid--2" style="margin-top:14px">' +
        card(t('ماذا يبحثون عنه فى المتجر', 'What they search for in the shop'), rank(b.searches || [])) +
        card(t('متى يزوروننا (توقيت القاهرة)', 'When they visit (Cairo time)'), columns(b.hours, b.hours.map((_, i) => String(i)), t('ساعات اليوم', 'Hour of the day')) + columns(b.week, days, t('أيام الأسبوع', 'Day of the week'))) +
        card(t('الأجهزة', 'Devices'), rank(b.devices || [], A.deviceName, '%')) +
        card(t('المتصفح أو التطبيق', 'Browser or app'), rank(b.browsers || [], null, '%')) + google +
      '</div>' +
      '<p class="small muted mt8">' + esc(t('بدأ تسجيل السلوك وخرائط النقر يوم إطلاق هذه الصفحة، فلا توجد أرقام أقدم. من ضغط «رفض» يُعدّ كمشاهدة صفحة فقط، ولا يدخل فى أعداد الزوار فى هذا القسم.', 'Behaviour and heat maps are recorded from the day this page launched, so there are no older numbers. Visitors who pressed Decline are counted as page views only, and are not in this section\'s visitor numbers.')) + '</p>';
  }

  A.page('traffic', {
    group: 'top', icon: 'dash', perm: 'products',
    label: ['حركة الزوار والمبيعات', 'Traffic & sales'],
    sub: ['من أين يأتى الزوار، وإلى أين يصلون، وأى مصدر يجلب الطلبات.', 'Where visitors come from, how far they get, and which sources bring orders.'],
    async render(el, ctx) {
      const days = +(ctx.query.get('d') || 30);
      const d = await A.api('GET', 'analytics/traffic?days=' + encodeURIComponent(days));
      if (ctx.stale()) return;
      if (!d.ok) { el.innerHTML = '<div class="note note--bad">' + esc(d.message || 'error') + '</div>'; return; }
      if (!d.available) { el.innerHTML = '<div class="note note--warn">' + esc(t('التحليلات غير متاحة على هذا الخادم.', 'Analytics is not available on this server.')) + '</div>'; return; }
      const T = d.totals || {}, P = d.prev || {}, up = (k, less) => A.delta(T[k] || 0, P[k], less);
      const tabs = PERIODS.map(p => '<a class="btn btn--sm ' + (p[0] === d.days ? 'btn--primary' : 'btn--ghost') + '" href="#/traffic?d=' + p[0] + '">' + esc(t(p[1], p[2])) + '</a>').join(' ');
      const tile = (k, v, s) => '<div class="tile"><div class="k">' + esc(k) + '</div><div class="v">' + v + '</div>' + (s ? '<div class="s">' + s + '</div>' : '') + '</div>';
      const funnel = [
        [t('زوار', 'Visitors'), T.visitors, 'visitors'],
        [t('شاهدوا منتجاً', 'Viewed a product'), T.viewers, 'viewers'],
        [t('أضافوا للسلة', 'Added to cart'), T.carted, 'carted'],
        [t('بدأوا الطلب', 'Started checkout'), T.checkouts, 'checkouts'],
        [t('طلبات', 'Orders'), T.orders, 'orders'],
      ];
      const fRows = funnel.map(f => '<tr><td>' + esc(f[0]) + '</td><td class="num">' + A.num(f[1] || 0) + up(f[2]) + '</td><td class="num">' + pct(f[1] || 0, T.visitors) + '</td></tr>');
      const sRows = (d.sources || []).map(s => '<tr><td>' + srcName(s.source) + '</td><td class="num">' + A.num(s.visitors) + '</td><td class="num">' + A.num(s.orders) +
        '</td><td class="num">' + (s.source === 'unknown' ? '-' : pct(s.orders, s.visitors)) + '</td><td class="num">' + money(s.revenue) + '</td></tr>');
      const lRows = (d.landings || []).map(r => '<tr><td class="ltr"><a href="' + esc(r.key) + '" target="_blank" rel="noopener">' + esc(r.key) + '</a></td><td class="num">' + A.num(r.visits) + '</td></tr>');
      const cRows = (d.campaigns || []).map(r => '<tr><td><b>' + esc(r.campaign) + '</b></td><td class="num">' + A.num(r.visitors) + '</td><td class="num">' + A.num(r.orders) +
        '</td><td class="num">' + pct(r.orders, r.visitors) + '</td><td class="num">' + money(r.revenue) + '</td></tr>');
      const daily = d.daily || [];

      el.innerHTML = '<div class="row" style="gap:8px;margin-bottom:14px">' + tabs + '</div>' +
        '<div class="grid grid--tiles">' +
          tile(t('زوار', 'Visitors'), A.num(T.visitors || 0) + up('visitors'), A.num(T.visits || 0) + t(' زيارة', ' visits')) +
          tile(t('طلبات', 'Orders'), A.num(T.orders || 0) + up('orders'), t('معدل التحويل ', 'conversion ') + pct(T.orders || 0, T.visitors)) +
          tile(t('قيمة الطلبات', 'Order value'), money(T.revenue || 0) + up('revenue'), t('قبل التوصيل والخصم', 'before delivery and coupons')) +
          tile(t('أضافوا للسلة', 'Added to cart'), A.num(T.carted || 0) + up('carted'), pct(T.carted || 0, T.visitors) + t(' من الزوار', ' of visitors')) +
        '</div>' +
        '<p class="small muted mt8">' + esc(d.prev ? t('الأسهم تقارن بنفس المدة قبلها مباشرة.', 'Arrows compare with the same length of time just before.') : t('تظهر أسهم المقارنة عندما تكتمل فترة سابقة مسجلة بالكامل، حتى لا يبدو بدء العدّ كأنه نمو.', 'Comparison arrows appear once a full earlier period has been recorded, so that the start of counting does not look like growth.')) + '</p>' +
        '<div class="grid grid--2" style="margin-top:14px">' +
          '<div class="card"><h2>' + esc(t('كل يوم', 'Day by day')) + '</h2>' +
            (daily.length ? bars(daily, 'visitors', '#2E7E88', t('زوار فى اليوم', 'Visitors per day')) + bars(daily, 'orders', '#c98a2b', t('طلبات فى اليوم', 'Orders per day'))
              : '<p class="muted">' + esc(t('لا توجد بيانات بعد.', 'No data yet.')) + '</p>') + '</div>' +
          '<div class="card"><h2>' + esc(t('مسار الشراء', 'Buying funnel')) + '</h2>' +
            table([t('المرحلة', 'Stage'), t('أشخاص', 'People'), t('من الزوار', 'Of visitors')], fRows) +
            '<p class="small muted mt8">' + esc(t('المراحل الوسطى مجموع الأيام، فمن عاد فى يومين يُعدّ مرتين.', 'Middle stages add up the days, so someone who came back on two days counts twice.')) + '</p></div>' +
        '</div>' +
        behaviour(d.behaviour, d.google) +
        '<div class="card" style="margin-top:14px"><h2>' + esc(t('مصادر الزيارات والطلبات', 'Traffic and orders by source')) + '</h2>' +
          table([t('المصدر', 'Source'), t('زوار', 'Visitors'), t('طلبات', 'Orders'), t('التحويل', 'Conversion'), t('قيمة الطلبات', 'Order value')], sRows) +
          help(t('كيف نعرف المصدر؟', 'How is the source decided?'), [
            t('الموقع يعرف من أين جاء الزائر تلقائياً: من بحث جوجل، أو من فيسبوك، أو كتب العنوان بنفسه.', 'The site knows by itself where a visitor came from: Google search, Facebook, or typing the address.'),
            t('الطلب يُحسب لآخر مكان جاء منه العميل قبل أن يطلب.', 'An order counts for the last place the customer came from before ordering.'),
            t('مثال: دخل من فيسبوك يوم السبت، ثم رجع من جوجل يوم الاثنين واشترى. الطلب يُحسب لجوجل.', 'Example: came from Facebook on Saturday, came back from Google on Monday and bought. The order counts for Google.'),
            t('الموقع لا يستطيع وحده أن يفرّق بين إعلان ممول ومنشور عادى، ولا بين إعلان وآخر. لهذا استخدم «صانع روابط الإعلانات» أسفل الصفحة قبل نشر أى إعلان.', 'On its own the site cannot tell a paid ad from a normal post, or one ad from another. That is why you use the "Ad link maker" below before posting any ad.'),
          ]) + '</div>' +
        '<div class="card" style="margin-top:14px"><h2>' + esc(t('الحملات الإعلانية (من روابط صانع الإعلانات)', 'Ad campaigns (from Ad link maker links)')) + '</h2>' +
          table([t('اسم الحملة', 'Campaign name'), t('زوار', 'Visitors'), t('طلبات', 'Orders'), t('التحويل', 'Conversion'), t('قيمة الطلبات', 'Order value')], cRows) +
          help(t('ما هذا الجدول؟', 'What is this table?'), [
            t('كل سطر هنا هو اسم حملة كتبه فريق التسويق فى «صانع روابط الإعلانات» أسفل الصفحة.', 'Each row is a campaign name the marketing team typed into the "Ad link maker" below.'),
            t('يظهر الاسم هنا فقط عندما يدخل شخص من الرابط الذى صنعه الصانع. إذا نُشر الإعلان برابط الموقع العادى فلن يظهر هنا.', 'A name only shows here when someone comes in through the link the maker made. An ad posted with the plain site address will not show here.'),
            t('«زوار» = كم شخص فتح الرابط. «طلبات» = كم منهم اشترى. «التحويل» = نسبة من اشترى. «قيمة الطلبات» = مجموع أسعار ما اشتروه.', '"Visitors" = how many people opened the link. "Orders" = how many of them bought. "Conversion" = the share who bought. "Order value" = the total price of what they bought.'),
            t('الحملة التى تجلب طلبات أكثر بنفس الميزانية هى الأفضل؛ زوّد ميزانيتها.', 'The campaign that brings more orders for the same budget is the better one; give it more budget.'),
          ]) + '</div>' +
        linkMaker() +
        '<div class="grid grid--2" style="margin-top:14px">' +
          '<div class="card"><h2>' + esc(t('صفحات الدخول', 'Landing pages')) + '</h2>' + table([t('الصفحة', 'Page'), t('زيارات', 'Visits')], lRows) +
            '<p class="small muted mt8">' + esc(t('أول صفحة فتحها الزائر.', 'The first page the visitor opened.')) + '</p></div>' +
          (d.tags && A.me() && A.me().owner ? toolsCard(d.tags, d.google) : '') +
        '</div>';
      wireLinkMaker(el);
    },
  });

  /* A numbered, plain-language explanation under a table. */
  function help(title, steps) {
    return '<details class="mt8" open><summary class="small" style="cursor:pointer;font-weight:800">' + esc(title) + '</summary>' +
      '<ol class="small" style="margin:6px 0 0;padding-inline-start:20px;line-height:1.8">' + steps.map(s => '<li>' + esc(s) + '</li>').join('') + '</ol></details>';
  }

  /* ---- Ad link maker ----
     The team picks where the ad goes and types a name; this writes the utm
     tags for them, so nobody has to learn what utm_source means. */
  const PLACES = [
    ['facebook|cpc', 'إعلان ممول على فيسبوك', 'Paid Facebook ad'],
    ['facebook|social', 'منشور عادى على فيسبوك', 'Normal Facebook post'],
    ['instagram|cpc', 'إعلان ممول على إنستجرام', 'Paid Instagram ad'],
    ['instagram|social', 'منشور أو ستورى عادى على إنستجرام', 'Normal Instagram post or story'],
    ['tiktok|cpc', 'إعلان على تيك توك', 'TikTok ad'],
    ['google|cpc', 'إعلان على جوجل', 'Google ad'],
    ['whatsapp|social', 'رسالة أو حالة واتساب', 'WhatsApp message or status'],
    ['sms|sms', 'رسالة SMS', 'SMS message'],
    ['email|email', 'رسالة بريد إلكترونى', 'Email'],
    ['other|referral', 'مكان آخر', 'Somewhere else'],
  ];
  function linkMaker() {
    const opt = PLACES.map(p => '<option value="' + p[0] + '">' + esc(t(p[1], p[2])) + '</option>').join('');
    const step = (n, label, field) => '<div style="margin:10px 0"><label style="display:block;font-weight:800;margin-bottom:4px">' +
      '<span class="chip chip--teal" style="margin-inline-end:6px">' + n + '</span>' + esc(label) + '</label>' + field + '</div>';
    return '<div class="card" style="margin-top:14px" id="lm"><h2>' + esc(t('صانع روابط الإعلانات', 'Ad link maker')) + '</h2>' +
      '<p class="small">' + esc(t('قبل نشر أى إعلان أو منشور: اصنع رابطه هنا، وضع هذا الرابط فى الإعلان بدل رابط الموقع العادى. هكذا نعرف كم زائراً وكم طلباً جاء من كل إعلان.',
        'Before posting any ad or post: make its link here, and put this link in the ad instead of the plain site address. That is how we know how many visitors and orders each ad brought.')) + '</p>' +
      step(1, t('أين ستنشر؟', 'Where will you post it?'), '<select class="input" id="lmPlace" style="max-width:420px">' + opt + '</select>') +
      step(2, t('اكتب اسماً للحملة (مثال: عروض رمضان ثلاجات)', 'Type a campaign name (example: ramadan fridges)'),
        '<input class="input" id="lmName" style="max-width:420px" placeholder="' + esc(t('عروض رمضان ثلاجات', 'ramadan fridges')) + '">' +
        '<div class="small muted">' + esc(t('استخدم نفس الاسم بالضبط لكل إعلانات نفس الحملة، حتى تُجمع فى سطر واحد.', 'Use exactly the same name for every ad of the same campaign, so they add up in one row.')) + '</div>') +
      step(3, t('أى صفحة يفتحها الإعلان؟', 'Which page should the ad open?'),
        '<select class="input" id="lmPage" style="max-width:420px"><option value="/">' + esc(t('الصفحة الرئيسية', 'Home page')) + '</option>' +
        '<option value="/shop">' + esc(t('المتجر', 'Shop')) + '</option><option value="custom">' + esc(t('صفحة أخرى (منتج أو قسم)', 'Another page (a product or category)')) + '</option></select>' +
        '<input class="input mt8" id="lmUrl" style="max-width:420px;display:none" dir="ltr" placeholder="' + esc(t('الصق هنا رابط الصفحة من الموقع', 'Paste the page link from the site here')) + '">') +
      step(4, t('انسخ الرابط وضعه فى الإعلان', 'Copy the link and put it in the ad'),
        '<div style="display:flex;gap:8px;align-items:center;flex-wrap:wrap"><input class="input" id="lmOut" readonly dir="ltr" style="flex:1 1 320px;min-width:0">' +
        '<button class="btn btn--primary btn--sm" id="lmCopy" type="button" style="flex:0 0 auto;width:auto">' + esc(t('انسخ الرابط', 'Copy link')) + '</button>' +
        '<a class="btn btn--ghost btn--sm" id="lmTry" target="_blank" rel="noopener" style="flex:0 0 auto;width:auto">' + esc(t('جرّب الرابط', 'Try the link')) + '</a></div>' +
        '<div class="small" id="lmMsg" style="margin-top:6px"></div>') +
      '</div>';
  }
  function wireLinkMaker(el) {
    const $ = id => el.querySelector('#' + id);
    if (!$('lm')) return;
    const build = () => {
      const [src, med] = $('lmPlace').value.split('|');
      const name = $('lmName').value.trim().toLowerCase().replace(/\s+/g, '-').slice(0, 60);
      const custom = $('lmPage').value === 'custom';
      $('lmUrl').style.display = custom ? 'block' : 'none';
      let base;
      if (custom) {
        try {
          const u = new URL($('lmUrl').value.trim());
          if (!/(^|\.)sadko-group\.com$/.test(u.hostname) && u.host !== location.host) throw new Error('other site');
          base = new URL(u.pathname + u.search, location.origin);
        } catch (e) { base = null; }
      } else base = new URL($('lmPage').value, location.origin);
      let msg = '';
      if (!name) msg = t('اكتب اسم الحملة أولاً (الخطوة 2).', 'Type the campaign name first (step 2).');
      else if (!base) msg = t('الصق رابط صفحة من موقع صادكو (الخطوة 3).', 'Paste a link to a page on the SADKO site (step 3).');
      if (msg) { $('lmOut').value = ''; $('lmTry').removeAttribute('href'); $('lmMsg').textContent = msg; $('lmMsg').className = 'small note note--warn'; return; }
      ['utm_source', 'utm_medium', 'utm_campaign'].forEach(k => base.searchParams.delete(k));
      base.searchParams.set('utm_source', src);
      base.searchParams.set('utm_medium', med);
      base.searchParams.set('utm_campaign', name);
      $('lmOut').value = base.toString();
      $('lmTry').href = base.toString();
      $('lmMsg').textContent = t('الرابط جاهز. بعد نشر الإعلان، سترى اسم الحملة فى جدول «الحملات الإعلانية» أعلاه عندما يفتحه أول زائر.',
        'The link is ready. Once the ad is out, the campaign name appears in the "Ad campaigns" table above when the first visitor opens it.');
      $('lmMsg').className = 'small muted';
    };
    ['lmPlace', 'lmPage'].forEach(id => $(id).addEventListener('change', build));
    ['lmName', 'lmUrl'].forEach(id => $(id).addEventListener('input', build));
    $('lmCopy').onclick = async () => {
      if (!$('lmOut').value) return build();
      try { await navigator.clipboard.writeText($('lmOut').value); }
      catch (e) { $('lmOut').select(); document.execCommand('copy'); }
      A.toast(t('تم نسخ الرابط.', 'Link copied.'));
    };
    build();
  }
})();
