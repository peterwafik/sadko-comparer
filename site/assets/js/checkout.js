/* ============================================================================
   SADKO checkout — turns the cart into a real, recorded order.
   ----------------------------------------------------------------------------
   PAYMENT, STATED PLAINLY: the methods come from Ecwid (GET /api/payment-methods)
   — cash on delivery plus the Egyptian instalment services SADKO has set up:
   ValU, Souhoola, Fawry, Mogo, SEVEN, Forsa and two National Bank plans. Every
   one is an OFFLINE method: the order records which the customer chose and
   staff follow up, per the Arabic instructions Ecwid carries for each. With
   Ecwid off the built-in three are used instead.
   It does NOT ask for a card number, and there is no
   hidden card form anywhere in this codebase. Accepting cards requires a
   PCI-compliant gateway (Paymob or Fawry, locally) that takes the customer to
   the provider's own hosted page; that integration does not exist yet, so a
   card form here would be collecting payment details under false pretences.
   The card option is therefore shown as unavailable, with the reason.

   The totals shown are the goods subtotal only. Delivery and installation
   depend on the product and the address, and customer care confirms them — so
   they are displayed as "تؤكده خدمة العملاء", never as 0.
   ========================================================================== */
(function () {
  'use strict';

  function mountCheckout(root) {
    const A = window.skApp, t = A.t, esc = A.esc, Au = window.skAuth;

    /* Ecwid's list, fetched once. If the request fails — offline, or the
       endpoint missing on an older server — the built-in three below are used,
       so checkout always works. */
    let LIVE = null;
    function loadPayments() {
      return fetch(A.P('api/payment-methods'))
        .then(r => (r.ok ? r.json() : null))
        .then(d => { LIVE = (d && Array.isArray(d.methods) && d.methods.length) ? d.methods : null; })
        .catch(() => { LIVE = null; });
    }

    /* Basket titles drive the eligibility hint on a restricted plan. The
       catalogue has no brand field, so this reads titles — guidance for the
       customer, never a block: customer care confirms on the call they
       already make. */
    function basketHint(m) {
      if (!m.restricted || !m.brandKey) return null;
      var titles = (window.skCart.items() || []).map(function (i) { return String(i.title || ''); }).join(' ');
      var norm = titles.replace(/[\u064B-\u065F\u0670]/g, '')
        .replace(/[\u0622\u0623\u0625\u0627]/g, '\u0627')
        .replace(/\u0649/g, '\u064A').replace(/\u0629/g, '\u0647');
      if (!norm.trim()) return null;
      return norm.indexOf(m.brandKey) === -1 ? 'unlikely' : null;
    }

    /* The names and notes are typed in Arabic in Ecwid. On the English page the
       known ones are put into English; anything new keeps Ecwid's own words. */
    const AR = /[\u0600-\u06FF]/;
    function enTitle(s) {
      s = String(s || '').trim();
      if (!A.EN() || !AR.test(s)) return s;
      if (/cash on delivery|عند الاستلام/i.test(s)) return 'Cash on delivery';
      if (/البنك الا?أ?هلي/.test(s)) {
        const m = /([0-9٠-٩]+)\s*ا?أ?شهر/.exec(s), months = m && m[1].replace(/[٠-٩]/g, d => '٠١٢٣٤٥٦٧٨٩'.indexOf(d));
        return 'National Bank of Egypt instalments' + (months ? ' (' + months + ' months' + (/بدون فوائد/.test(s) ? ', no interest' : '') + ')' : '') +
          (/كريازى|كريازي/.test(s) ? ', Kiriazi products only' : '');
      }
      if (/مبادرة العربى/.test(s)) return 'El Araby instalment offer (El Araby products only)';
      return s;
    }
    function enNote(s) {
      s = String(s || '').trim();
      if (!A.EN() || !AR.test(s)) return s;
      return /سيتم التواصل/.test(s) && /رابط/.test(s) ? 'We will contact you with the payment link.' : s;
    }

    /* Ecwid's methods, shaped like the built-in ones. */
    function fromLive() {
      return LIVE.map(function (m) {
        var hint = basketHint(m);
        var d = enNote(m.instructions);
        if (m.restricted) {
          d = (d ? d.replace(/\.\s*$/, '') + '. ' : '') + t('متاح على منتجات ' + (m.brand || '') + ' فقط، وتؤكده خدمة العملاء.',
                                       'Available on ' + (m.brandEn || m.brand || '') + ' products only; customer care confirms.');
        }
        if (hint === 'unlikely') {
          d += ' ' + t('لا يبدو أن سلتك تحتوى على منتجات ' + (m.brand || '') + '، راجع خدمة العملاء قبل الاختيار.',
                       'Your basket does not appear to contain ' + (m.brandEn || m.brand || '') + ' products, so check with customer care first.');
        }
        return { k: m.id, l: enTitle(m.title), d: d, ok: true, warn: hint === 'unlikely' };
      }).concat([CARD_NOTE()]);
    }

    /* The card row is not a method — it exists to say plainly that cards are
       not accepted, so nobody hunts for a field that is deliberately absent. */
    const CARD_NOTE = () => ({ k: 'card', l: t('بطاقة أونلاين', 'Online card payment'),
      d: t('غير متاح بعد فى هذه النسخة، فالدفع بالبطاقة يتطلب بوابة دفع معتمدة (مثل باي موب أو فورى)، ولذلك لا نطلب بيانات بطاقة هنا البتة.',
           'Not available on this version: card payment needs a certified gateway (such as Paymob or Fawry), which is why we do not ask for card details here at all.'), ok: false });

    const BUILTIN = () => [
      { k: 'cod', l: t('الدفع عند الاستلام', 'Cash on delivery'),
        d: t('تدفع للمندوب عند التسليم. متاح داخل مناطق التوصيل.', 'Pay the courier on delivery. Available inside our delivery areas.'), ok: true },
      { k: 'bank', l: t('تحويل بنكى', 'Bank transfer'),
        d: t('سترسل لك خدمة العملاء بيانات الحساب بعد تأكيد الطلب.', 'Customer care will send you the account details after confirming the order.'), ok: true },
      { k: 'showroom', l: t('الدفع فى المعرض', 'Pay at a showroom'),
        d: t('تعاين الجهاز وتدفع فى أقرب معرض، والتوصيل من هناك.', 'Inspect the appliance and pay at your nearest showroom; delivery follows from there.'), ok: true },
      CARD_NOTE(),
    ];

    const PAYMENTS = () => (LIVE ? fromLive() : BUILTIN());

    /* Delivery: the governorate list and the fee both come from the server,
       which prices the order with the same function (engine/delivery-order.mjs).
       This page never adds a delivery figure up itself. */
    /* QUOTE_SUB: the goods subtotal the server re-priced for that quote — the
       one it will store and push — so the total shown is the total charged. */
    let GOVS = null, QUOTE = null, QUOTE_SUB = null;
    /* Discount coupons live in Ecwid, and the server asks Ecwid with every
       quote (engine/coupons.mjs). CODE is what the customer typed; COUPON is
       Ecwid's verdict on it; TOTALS is the server's figures with the
       discount taken off, which every row below reads. */
    let CODE = '', COUPON = null, TOTALS = null;
    const couponOn = () => !!(CODE && COUPON && COUPON.ok);
    const discount = () => (couponOn() && TOTALS && TOTALS.discount) || 0;
    function loadGovernorates() {
      return fetch('/api/delivery/governorates').then(r => r.ok ? r.json() : null)
        .then(d => { GOVS = d && d.governorates; }).catch(() => { GOVS = null; });
    }
    function requestQuote(items, governorate, email) {
      if (!governorate && !CODE) { QUOTE = null; QUOTE_SUB = null; TOTALS = null; COUPON = null; return Promise.resolve(null); }
      return fetch('/api/delivery/quote?lang=' + (A.EN() ? 'en' : 'ar'), { method: 'POST', headers: { 'content-type': 'application/json' },
        credentials: 'same-origin', body: JSON.stringify({ governorate, coupon: CODE || undefined, email: email || undefined,
          items: items.map(i => ({ id: i.id, qty: i.qty })) }) })
        .then(r => r.ok ? r.json() : null)
        .then(d => {
          QUOTE = (d && d.quote) || null; QUOTE_SUB = d && d.subtotal != null ? d.subtotal : null;
          TOTALS = (d && d.totals) || null; COUPON = (d && d.coupon) || null;
          return QUOTE;
        })
        .catch(() => { QUOTE = null; QUOTE_SUB = null; TOTALS = null; COUPON = null; return null; });
    }

    Promise.all([Au.me(true), loadPayments(), loadGovernorates()]).then(function (r) { render(r[0]); });

    /* Set when a signed-out visitor chooses to carry on without an account.
       Starts TRUE: the account is the detour, not the default. */
    let GUEST = true;

    function render(user) {
      DRAW++;
      const items = window.skCart.items();
      if (!items.length) {
        root.innerHTML = '<div class="panel">' + A.empty(
          t('سلتك فارغة.', 'Your cart is empty.'), t('تفضّل بزيارة المتجر', 'Browse the shop'), A.P('shop.html')) + '</div>';
        return;
      }
      if (!Au.available) { root.innerHTML = offlineBox(items); return; }
      if (!user) {
        /* Guest by default. Requiring an account to buy a refrigerator loses
           the sale, and SADKO already takes orders from people with no
           account every day on 19140 — this is the same transaction. */
        if (GUEST) { root.innerHTML = form(null, items); wire(null, items); return; }
        root.innerHTML = needSignIn(items); wireSummaryOnly(); return;
      }
      /* The last order's address is a help, not a condition: 1.5 s, then on. */
      const turn = ++DRAW, show = () => { if (turn !== DRAW) return; root.innerHTML = form(user, items); wire(user, items); };
      Promise.race([lastDelivery(), new Promise(r => setTimeout(r, 1500))]).then(show);
    }

    /* ---- cart summary, reused by every state ----
       withCoupon: only the real form takes a code; the signed-out and
       offline states show the cart and nothing to act on. */
    function summary(items, withCoupon) {
      const subtotal = items.reduce((n, i) => n + (i.price || 0) * i.qty, 0);
      return '<div class="panel"><h2 class="panel__h">' + t('ملخص الطلب', 'Order summary') + '</h2>' +
        '<ul class="specs">' + items.map(i =>
          '<li><span class="k">' + esc(String(i.title).replace(/&nbsp;/g, ' ').slice(0, 60)) +
          (i.qty > 1 ? ' × ' + A.num(i.qty) : '') + '</span><span class="v">' + A.money((i.price || 0) * i.qty) + '</span></li>').join('') +
        '<li><span class="k"><b>' + t('إجمالى الأجهزة', 'Goods subtotal') + '</b></span><span class="v"><b>' + A.money(QUOTE_SUB != null ? QUOTE_SUB : subtotal) + '</b></span></li>' +
        discountRow() +
        deliveryRows(subtotal) +
        '</ul>' +
        (withCoupon ? couponBox() : '') +
        '<div class="note note--soft small mt16">' + (QUOTE && QUOTE.quotable
          ? t('رسوم التوصيل محسوبة من أسعار الشحن لمنطقتك وحجم كل جهاز. رسوم التركيب تُؤكَّد معك قبل التنفيذ.',
              'Delivery is calculated from the shipping rates for your area and the size of each appliance. Installation is confirmed with you before fulfilment.')
          : !CHOSEN_GOV
          ? t('اختر المحافظة لتظهر رسوم التوصيل هنا. رسوم التركيب تُؤكَّد معك قبل التنفيذ.',
              'Choose your governorate and the delivery fee appears here. Installation is confirmed with you before fulfilment.')
          : t('لا يمكن حساب رسوم التوصيل تلقائياً لهذا الطلب. تؤكدها معك خدمة العملاء مع رسوم التركيب قبل التنفيذ.',
              'The delivery fee cannot be calculated automatically for this order. Customer care confirms it with you, along with installation, before fulfilment.')) + '</div>' +
        '</div>';
    }

    /* The delivery, installation and total rows. Every figure is the SERVER's
       quote (engine/delivery-order.mjs) — this page never adds one up. With no
       governorate yet it asks for one; with no automatic fee (Sinai, or a
       product it cannot class) customer care confirms, as before. */
    let CHOSEN_GOV = '';
    const BAND = { small: ['منتجات صغيرة', 'Small items'], medium: ['منتجات متوسطة', 'Medium items'],
                   large: ['منتجات كبيرة', 'Large items'], xl: ['منتجات كبيرة جدا', 'Extra-large items'],
                   craft: ['حرف يدوية', 'Handicrafts'] };
    function deliveryRows(subtotal) {
      const install = '<li><span class="k">' + t('التركيب', 'Installation') + '</span><span class="v unknown">' + t('تؤكده خدمة العملاء', 'confirmed by customer care') + '</span></li>';
      if (!QUOTE || !QUOTE.quotable) {
        const why = !CHOSEN_GOV ? t('اختر المحافظة لحساب التوصيل', 'choose your governorate') : t('تؤكده خدمة العملاء', 'confirmed by customer care');
        /* No grand total without a delivery fee, but a discounted goods
           figure is still the server's and worth saying. */
        const after = discount() ? '<li><span class="k"><b>' + t('الأجهزة بعد الخصم', 'Goods after discount') + '</b></span><span class="v"><b>' +
          A.money(TOTALS.subtotal - (TOTALS.itemsDiscount || 0)) + '</b></span></li>' : '';
        return after + '<li><span class="k">' + t('التوصيل', 'Delivery') + '</span><span class="v unknown">' + why + '</span></li>' + install;
      }
      /* A breakdown the customer can read — the per-order charge, then each
         size band and what it adds — rather than Ecwid's full method titles,
         which carry product lists in brackets. The full title goes to Ecwid. */
      const byBand = {};
      (QUOTE.lines || []).forEach(l => { if (l.fee > 0) byBand[l.cls] = (byBand[l.cls] || 0) + l.fee; });
      const parts = (QUOTE.perOrder || []).filter(p => p.fee > 0).map(p =>
          (/حرف/.test(p.title) ? t('حرف يدوية', 'Handicrafts') : t('رسوم الطلب', 'Per order')) + ' ' + A.money(p.fee))
        .concat(Object.keys(byBand).map(c => (BAND[c] ? t(BAND[c][0], BAND[c][1]) : c) + ' ' + A.money(byBand[c])));
      return '<li><span class="k">' + t('التوصيل إلى ', 'Delivery to ') + esc(CHOSEN_GOV) +
          (parts.length ? '<br><small class="muted">' + esc(parts.join(' · ')) + '</small>' : '') +
          '</span><span class="v">' + A.money(QUOTE.fee) + '</span></li>' +
        (QUOTE.notes && QUOTE.notes[0] ? '<li><span class="k small muted">' + esc(QUOTE.notes[0]) + '</span><span class="v"></span></li>' : '') +
        install +
        '<li class="total"><span class="k"><b>' + t('الإجمالى', 'Total') + '</b></span><span class="v"><b>' + A.money(
          TOTALS && TOTALS.grandTotal != null ? TOTALS.grandTotal : (QUOTE_SUB != null ? QUOTE_SUB : subtotal) + QUOTE.fee) + '</b></span></li>';
    }

    /* The coupon's line, from the server's TOTALS. A free-shipping coupon
       says so, since its amount is the delivery fee and is 0 until a
       governorate is chosen. */
    function discountRow() {
      if (!couponOn()) return '';
      const free = COUPON.freeShipping ? ' <small class="muted">' + t('يشمل توصيل مجانى', 'includes free delivery') + '</small>' : '';
      return '<li class="co-disc"><span class="k">' + t('خصم الكوبون', 'Coupon discount') + ' <b class="ltr">' + esc(COUPON.code) + '</b>' + free +
        '</span><span class="v">' + (discount() ? '−' + A.money(discount()) : t('بعد اختيار المحافظة', 'once you choose a governorate')) + '</span></li>';
    }

    /* Typing a code asks the server, which asks Ecwid. Nothing here decides
       whether a code is good. */
    function couponBox() {
      if (couponOn()) {
        return '<div class="co-coupon mt16"><span class="chip">' + t('تم تطبيق الكوبون', 'Coupon applied') + ' <b class="ltr">' + esc(COUPON.code) + '</b></span> ' +
          '<button type="button" class="btn btn--ghost btn--sm" data-coupon-remove>' + t('إزالة', 'Remove') + '</button>' +
          '<div id="coCouponMsg"></div></div>';
      }
      const err = CODE && COUPON && !COUPON.ok ? COUPON.message : '';
      return '<form class="co-coupon mt16" id="coCoupon" novalidate>' +
        '<label class="field__l" for="coCode">' + t('هل لديك كود خصم؟', 'Have a coupon code?') + '</label>' +
        '<div class="co-coupon__row"><input class="input ltr" id="coCode" name="code" maxlength="40" autocomplete="off" spellcheck="false" value="' + esc(CODE) + '">' +
        '<button class="btn btn--teal btn--sm" type="submit">' + t('تطبيق', 'Apply') + '</button></div>' +
        '<div id="coCouponMsg">' + (err ? '<div class="note note--warn mt8 small">' + esc(err) + '</div>' : '') + '</div></form>';
    }

    function offlineBox(items) {
      return '<div class="panel"><h2 class="panel__h">' + t('الطلب عبر الإنترنت غير متاح حالياً', 'Online ordering is unavailable right now') + '</h2>' +
        '<div class="note note--warn">' + esc(Au.offlineMsg()) + '</div>' +
        '<p class="mt16">' + t('يمكنك الطلب الآن هاتفياً ونحن نُتم معك:', 'You can order by phone right now and we will take it from there:') + '</p>' +
        '<div class="chips"><a class="btn btn--primary" href="tel:19140">' + t('اتصل 19140', 'Call 19140') + '</a>' +
        '<a class="btn btn--ghost" href="' + A.P('cart.html') + '">' + t('ارجع للسلة', 'Back to cart') + '</a></div></div>' + summary(items);
    }

    function needSignIn(items) {
      return '<div class="grid2"><div class="panel"><h2 class="panel__h">' + t('سجّل دخولك لإتمام الطلب', 'Sign in to complete your order') + '</h2>' +
        '<p class="panel__sub">' + t('نحتاج حساباً لتسجيل الطلب باسمك ولتتمكن من متابعته، ولحفظ عنوان التوصيل للمرات القادمة.',
          'We need an account so the order is recorded in your name, you can follow it, and your delivery address is saved for next time.') + '</p>' +
        '<div class="chips"><a class="btn btn--primary" href="' + A.P('account.html') + '">' + t('دخول أو حساب جديد', 'Sign in or create an account') + '</a>' +
        '<a class="btn btn--ghost" href="tel:19140">' + t('أو اطلب هاتفياً 19140', 'Or order by phone 19140') + '</a></div>' +
        '<p class="muted small mt16">' + t('سلتك محفوظة، ولن تضيع.', 'Your cart is saved and will not be lost.') + '</p></div>' +
        summary(items) + '</div>';
    }

    /* ---- the real form ---- */
    function form(u, items) {
      /* u is null for a guest. Everything below reads through these, so the
         one form serves both and cannot drift into two. */
      const guest = !u;
      const p = (u && u.profile) || {};
      /* What we already know, so nothing is typed twice: the account first,
         then the customer's own last order, then what they asked this device
         to remember (an account only uses details remembered under its email). */
      const kept = remembered(), dev = kept && (!u || kept.email === u.email) ? kept : {}, last = LAST || {};
      const known = k => (u && u[k]) || last[k] || dev[k] || '';
      const gov = p.governorate || last.governorate || dev.governorate || '';
      const lift = p.hasLift != null ? !!p.hasLift : last.hasLift != null ? !!last.hasLift : !!dev.hasLift;
      return '<div class="grid2"><div>' +
        (guest ? '<div class="panel"><p class="panel__sub" style="margin:0">' +
            t('أنت تُكمل كزائر، دون حساب. وإن كان لديك حساب، ',
              'You are checking out as a guest, with no account. If you have an account, ') +
            '<a href="' + A.P('account.html') + '">' + t('سجّل دخولك', 'sign in') + '</a>' +
            t(' وستجد عنوانك محفوظاً وتستطيع متابعة طلباتك.',
              ' to have your address remembered and to follow your orders.') +
          '</p></div>' : '') +
        '<div class="panel"><h2 class="panel__h">' + t('بيانات التوصيل', 'Delivery details') + '</h2>' +
          '<form id="coForm">' +
            '<div class="row">' +
              lbl('name', t('الاسم', 'Name'), known('name'), 'autocomplete="name" maxlength="80"') +
              lbl('phone', t('الهاتف المحمول', 'Mobile'), known('phone'), PHONE_ATTRS + ' autocomplete="tel" placeholder="01XXXXXXXXX"') +
            '</div>' +
            /* Optional second mobile (admin ticket #5). Staff ring it when the
               first does not answer; it reaches Ecwid in the order notes. */
            '<label class="field"><span class="field__l">' + t('هاتف محمول آخر (اختيارى)', 'Second mobile (optional)') + '</span>' +
              '<input class="input" name="phone2" value="' + esc(last.phone2 || dev.phone2 || '') + '" ' + PHONE_ATTRS + ' autocomplete="off">' +
              '<span class="field__h">' + t('إن وُجد، نتصل عليه إذا لم نتمكن من الوصول إليك على الرقم الأول.',
                'If you have one, we call it when we cannot reach you on the first number.') + '</span></label>' +
            /* A guest has no account to take an email from, and Ecwid files
               the order — and the customer record staff search — under it. */
            (guest ? '<label class="field"><span class="field__l">' + t('البريد الإلكترونى', 'Email') +
                '</span><input class="input" type="email" inputmode="email" name="email" required autocomplete="email" autocapitalize="none" dir="ltr" value="' + esc(dev.email || '') + '">' +
                '<span class="field__h">' + t('يُرسَل عليه رقم الطلب وتأكيده.',
                  'The order number and its confirmation are sent to this address.') + '</span></label>' : '') +
            '<label class="field"><span class="field__l">' + t('المحافظة', 'Governorate') + '</span>' +
              /* All governorates, from the server (engine/shipping-regions.mjs).
                 A saved value no longer in the list — the old «أخرى» — leaves
                 nothing selected, so the customer picks a real one. If the list
                 could not load, the three metro areas keep checkout working. */
              '<select class="select" name="governorate" required autocomplete="address-level1"><option value="">' + t('اختر المحافظة', 'Choose governorate') + '</option>' +
              (GOVS || [{ ar: 'القاهرة', en: 'Cairo' }, { ar: 'الجيزة', en: 'Giza' }, { ar: 'الإسكندرية', en: 'Alexandria' }, { ar: 'أخرى', en: 'Other (fee confirmed by customer care)' }])
                .map(g => '<option value="' + esc(g.ar) + '"' + (gov === g.ar ? ' selected' : '') + '>' + esc(t(g.ar, g.en)) + '</option>').join('') +
              '</select></label>' +
            '<label class="field"><span class="field__l">' + t('العنوان بالتفصيل', 'Full address') + '</span>' +
              '<textarea class="textarea" name="address" maxlength="300" required autocomplete="street-address">' + esc(known('address')) + '</textarea></label>' +
            '<div class="row">' +
              lbl('floor', t('الدور', 'Floor'), p.floor || last.floor || dev.floor || '', 'autocomplete="off" maxlength="20"') +
              '<label class="field"><span class="field__l">' + t('هل يوجد مصعد؟', 'Is there a lift?') + '</span>' +
                '<select class="select" name="hasLift"><option value="yes"' + (lift ? ' selected' : '') + '>' + t('نعم', 'Yes') + '</option>' +
                '<option value="no"' + (lift ? '' : ' selected') + '>' + t('لا', 'No') + '</option></select></label>' +
            '</div>' +
            '<label class="field"><span class="field__l">' + t('ملاحظات للمندوب (اختيارى)', 'Notes for the courier (optional)') + '</span>' +
              '<textarea class="textarea" name="note" maxlength="500" style="min-height:66px" autocomplete="off"></textarea></label>' +
            '<label class="co-keep"><input type="checkbox" name="keep"' + (kept ? ' checked' : '') + '><span>' +
              t('احفظ هذه البيانات على هذا الجهاز للطلب القادم', 'Remember these details on this device for next time') +
              '<i>' + t('لا تختره على جهاز يستخدمه غيرك.', 'Leave it off on a shared device.') + '</i></span></label>' +

            '<h3 class="panel__h mt24">' + t('طريقة الدفع', 'Payment method') + '</h3>' +
            '<div class="stack">' + PAYMENTS().map((m, i) =>
              '<label class="co-pay' + (m.ok ? '' : ' is-off') + '">' +
                '<input type="radio" name="payment" value="' + m.k + '"' + (m.ok && i === 0 ? ' checked' : '') + (m.ok ? '' : ' disabled') + '>' +
                '<span><b>' + esc(m.l) + (m.ok ? '' : ' <em class="badge">' + t('غير متاح', 'unavailable') + '</em>') +
                  /* A restricted plan the basket does not appear to qualify for
                     stays selectable — customer care confirms on the call they
                     already make — but it says so, so the choice is informed. */
                  (m.warn ? ' <em class="badge badge--warn">' + t('راجع خدمة العملاء', 'check first') + '</em>' : '') + '</b>' +
                '<i>' + esc(m.d) + '</i></span></label>').join('') + '</div>' +

            '<div id="coErr"></div>' +
            '<button class="btn btn--primary btn--block mt16" type="submit">' + t('أكّد الطلب', 'Place the order') + '</button>' +
            '<p class="muted small mt8">' + t('فريق خدمة العملاء هيتصل بيك لتأكيد الطلب وميعاد التسليم.',
              'Our customer care team will call you to confirm the order and the delivery date.') + '</p>' +
          '</form></div></div>' +
        '<div id="coSummary">' + summary(items, true) + '</div></div>';
    }
    /* ---- details already known, and the phone check ---- */
    const KEEP = 'sadko-checkout-v1', PHONE_ATTRS = 'type="tel" inputmode="tel" dir="ltr" maxlength="30"';
    let LAST = null, DRAW = 0;                       // delivery details of the account's last order here
    function remembered() { try { const v = JSON.parse(localStorage.getItem(KEEP)); return v && typeof v === 'object' ? v : null; } catch (e) { return null; } }
    function remember(v) { try { if (v) localStorage.setItem(KEEP, JSON.stringify(v)); else localStorage.removeItem(KEEP); } catch (e) {} }
    async function lastDelivery() {
      try { const o = (await Au.orders()).find(x => x && x.origin !== 'ecwid' && x.delivery && x.delivery.address); LAST = o ? o.delivery : null; } catch (e) { LAST = null; }
    }
    /* An Egyptian mobile as 01XXXXXXXXX, or ''. Same rule as the server's
       (engine/accounts.mjs egyptMobile), Arabic digits and +20 included. */
    function mobileOf(v) {
      const s = String(v || '').replace(/[٠-٩]/g, d => d.charCodeAt(0) - 0x0660).replace(/[۰-۹]/g, d => d.charCodeAt(0) - 0x06F0)
        .replace(/[\s().\-\u200e\u200f\u202a-\u202e]/g, '');
      const m = /^(?:(?:\+|00)?20)?0?(1[0125]\d{8})$/.exec(s);
      return m ? '0' + m[1] : '';
    }
    function checkPhone(input, say) {
      const v = input.value.trim(), ok = v ? !!mobileOf(v) : !input.required, box = input.closest('.field');
      let e = box.querySelector('.field__err');
      if (ok || say) {
        input.classList.toggle('is-bad', !ok); input.setAttribute('aria-invalid', String(!ok));
        if (ok && e) e.remove();
        if (!ok) {
          if (!e) { e = document.createElement('span'); e.className = 'field__err'; e.id = 'err-' + input.name; e.setAttribute('role', 'alert'); input.after(e); input.setAttribute('aria-describedby', e.id); }
          const n = v.replace(/[^0-9٠-٩۰-۹]/g, '').length;
          e.textContent = !v ? t('اكتب رقم الهاتف المحمول.', 'Enter your mobile number.')
            : /^[0٠۰]?[1١۱]/.test(v) && n < 11 ? t('الرقم ناقص. رقم المحمول ١١ رقماً ويبدأ بـ 01.', 'This number is too short. A mobile number has 11 digits and starts with 01.')
            : t('هذا الرقم غير صحيح. رقم المحمول ١١ رقماً ويبدأ بـ 010 أو 011 أو 012 أو 015.', 'This number is not right. A mobile number has 11 digits and starts with 010, 011, 012 or 015.');
        }
      }
      return ok;
    }
    function lbl(name, label, value, attrs) {
      return '<label class="field" style="margin:0 0 14px"><span class="field__l">' + esc(label) + '</span>' +
        '<input class="input" name="' + name + '" value="' + esc(value || '') + '" required ' + (attrs || '') + '></label>';
    }

    function wireSummaryOnly() {}

    /* The guest post. Returns the same { ok, order } shape the account path
       returns, so done() renders one confirmation screen for both.

       A push that did not reach Ecwid is still ok:true — the order is queued
       and retries, and customer care rings either way. Telling a customer
       their order failed when it is safely recorded would lose a sale that
       was made. */
    async function placeGuestOrder(payload) {
      try {
        /* An ABSOLUTE path, like skAuth uses. A.P() would make it relative,
           which resolves wrongly from the generated /category/*.html pages. */
        const res = await fetch('/api/orders/guest?lang=' + (A.EN() ? 'en' : 'ar'), {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          credentials: 'same-origin',
          body: JSON.stringify(payload),
        });
        const d = await res.json().catch(() => ({}));
        if (!res.ok || !d.ok) return { ok: false, message: d.message || '', error: d.error, quote: d.quote, subtotal: d.subtotal,
                                       coupon: d.coupon, totals: d.totals };
        return { ok: true, order: { ref: d.ref, subtotal: d.subtotal, payment: payload.payment,
                                    totals: d.totals, inEcwid: d.inEcwid } };
      } catch (e) {
        return { ok: false, message: '' };
      }
    }

    /* The anonymous visitor id tags.js keeps, so the order is credited to the
       visit (and source) it came from. No personal data. */
    const visitorId = () => { try { return localStorage.getItem('sadko-vid') || undefined; } catch (e) { return undefined; } };
    const emit = (name, d) => { if (window.skEmit) window.skEmit(name, d); };

    function wire(user, items) {
      const f = root.querySelector('#coForm');
      if (!f) return;
      emit('begin_checkout', { items: items.map(i => ({ id: i.id, title: i.title, price: i.price, qty: i.qty })) });

      /* Re-quote whenever the governorate changes, and redraw only the summary
         so nothing the customer typed is lost. */
      const box = () => root.querySelector('#coSummary');
      const gov = f.querySelector('select[name=governorate]');
      /* Ecwid enforces once-per-customer by email, so the quote carries the
         one the order will be filed under. */
      const email = () => (user ? user.email : ((f.querySelector('input[name=email]') || {}).value || '').trim());
      const refresh = () => {
        CHOSEN_GOV = gov.value;
        return requestQuote(items, gov.value, email()).then(() => { if (box()) box().innerHTML = summary(items, true); });
      };
      gov.addEventListener('change', refresh);
      if (gov.value) refresh();

      /* The coupon box is inside the summary, which is redrawn on every
         quote, so its events are caught on the summary container. */
      box().addEventListener('submit', e => {
        if (!e.target || e.target.id !== 'coCoupon') return;
        e.preventDefault();
        const input = e.target.querySelector('#coCode'), msg = () => root.querySelector('#coCouponMsg');
        CODE = String(input.value || '').trim().toUpperCase();
        if (!CODE) { COUPON = null; return refresh(); }
        const b = e.target.querySelector('button'); b.disabled = true; b.textContent = t('جارى التحقق…', 'Checking…');
        refresh().then(() => {
          /* No verdict at all: the request failed, so say so instead of
             leaving the code looking accepted or rejected. */
          if (CODE && !COUPON && msg())
            msg().innerHTML = '<div class="note note--warn mt8 small">' +
              t('تعذّر التحقق من كود الخصم الآن. حاول مرة أخرى.', 'We could not check the coupon just now. Please try again.') + '</div>';
        });
      });
      box().addEventListener('click', e => {
        if (!e.target.closest || !e.target.closest('[data-coupon-remove]')) return;
        CODE = ''; COUPON = null;
        refresh();
      });

      /* A wrong number is said on leaving the field, cleared while it is being
         corrected, and never sent. */
      const phones = [f.elements.phone, f.elements.phone2];
      phones.forEach(i => {
        i.addEventListener('blur', () => { if (i.value.trim()) checkPhone(i, true); });
        i.addEventListener('input', () => checkPhone(i, i.classList.contains('is-bad')));
      });
      f.elements.keep.addEventListener('change', e => { if (!e.target.checked) remember(null); });

      f.addEventListener('submit', async e => {
        e.preventDefault();
        const wrong = phones.filter(i => !checkPhone(i, true))[0];
        if (wrong) { wrong.scrollIntoView({ block: 'center' }); wrong.focus({ preventScroll: true }); return; }
        const fd = new FormData(f);
        phones.forEach(i => fd.set(i.name, mobileOf(i.value)));
        remember(fd.get('keep') ? { email: user ? user.email : String(fd.get('email') || '').trim(), name: fd.get('name'), phone: fd.get('phone'), phone2: fd.get('phone2'),
          governorate: fd.get('governorate'), address: fd.get('address'), floor: fd.get('floor'), hasLift: fd.get('hasLift') === 'yes' } : null);
        const btn = f.querySelector('button[type=submit]');
        btn.disabled = true; btn.textContent = t('جارى التسجيل…', 'Recording…');
        const lines = items.map(i => ({ id: i.id, title: i.title, price: i.price, qty: i.qty, image: i.image }));
        const r = user
          ? await Au.placeOrder({
              items: lines,
              payment: fd.get('payment') || 'cod',
              delivery: { name: fd.get('name'), phone: fd.get('phone'), phone2: fd.get('phone2'), governorate: fd.get('governorate'),
                          address: fd.get('address'), floor: fd.get('floor'), hasLift: fd.get('hasLift') === 'yes' },
              note: fd.get('note'),
              quotedFee: QUOTE && QUOTE.quotable ? QUOTE.fee : null,
              quotedSubtotal: QUOTE_SUB,
              coupon: couponOn() ? CODE : undefined,
              quotedDiscount: discount(),
              vid: visitorId(),
            })
          : await placeGuestOrder({
              items: lines,
              payment: fd.get('payment') || 'cod',
              name: fd.get('name'), email: fd.get('email'), phone: fd.get('phone'), phone2: fd.get('phone2'),
              governorate: fd.get('governorate'), address: fd.get('address'),
              floor: fd.get('floor'), hasLift: fd.get('hasLift') === 'yes',
              note: fd.get('note'),
              quotedFee: QUOTE && QUOTE.quotable ? QUOTE.fee : null,
              quotedSubtotal: QUOTE_SUB,
              coupon: couponOn() ? CODE : undefined,
              quotedDiscount: discount(),
              vid: visitorId(),
            });
        btn.disabled = false; btn.textContent = t('أكّد الطلب', 'Place the order');
        /* Ecwid's answer on the coupon changed since it was applied (paused,
           used up, or a different discount). Show the server's figures and
           let the customer confirm, as for a changed fee. */
        if (!r.ok && /^coupon-/.test(r.error || '')) {
          if (r.error !== 'coupon-unavailable') {
            COUPON = r.coupon || null;
            if (!COUPON || !COUPON.ok) CODE = COUPON ? CODE : '';
            if (r.totals) TOTALS = r.totals;
          }
          if (box()) box().innerHTML = summary(items, true);
          root.querySelector('#coErr').innerHTML = '<div class="note note--warn mt8 small">' + esc(r.message || '') + '</div>';
          return;
        }
        /* The server's fee differs from the one shown (a rate changed, or this
           tab is older than the fee). Show the new one and let them confirm. */
        if (!r.ok && r.error === 'delivery-fee-changed') {
          QUOTE = r.quote || null;
          if (r.subtotal != null) QUOTE_SUB = r.subtotal;
          if (box()) box().innerHTML = summary(items, true);
          root.querySelector('#coErr').innerHTML = '<div class="note note--warn mt8 small">' + esc(r.message) + '</div>';
          return;
        }
        if (!r.ok) {
          root.querySelector('#coErr').innerHTML = '<div class="note note--warn mt8 small">' +
            esc(r.message || t('تعذّر تسجيل الطلب.', 'Could not record the order.')) + '</div>';
          return;
        }
        // Keep the address for next time — only meaningful for an account.
        if (user) Au.saveProfile({ address: fd.get('address'),
                         profile: { governorate: fd.get('governorate'), floor: fd.get('floor'), hasLift: fd.get('hasLift') === 'yes' } });
        const tot = r.order.totals || {};
        emit('purchase', { ref: r.order.ref, items: lines,
          value: lines.reduce((n, i) => n + (+i.price || 0) * (+i.qty || 1), 0) - (+tot.discount || 0),
          shipping: tot.deliveryFee, coupon: tot.coupon && tot.coupon.code });
        window.skCart.clear();
        done(r.order, user);
      });
    }

    function done(o, user) {
      /* My appliances belongs to an account, so a guest signs in first and
         account.js carries them on to it. */
      const appliancesHref = user ? A.P('appliances.html') : A.P('account.html?next=appliances.html');
      root.innerHTML = '<div class="panel" style="max-width:680px;margin:0 auto;text-align:center">' +
        '<h2 class="panel__h" style="justify-content:center">' + t('تم تسجيل طلبك', 'Your order is recorded') + '</h2>' +
        '<p style="font:900 1.6rem Cairo,sans-serif;color:var(--accent-ink);margin:14px 0" class="ltr">' + esc(o.ref) + '</p>' +
        '<p class="muted">' + (o.totals && o.totals.deliveryFee != null
          ? t('احتفظ برقم الطلب هذا. وستتواصل معك خدمة العملاء على الرقم الذى سجّلته لتأكيد المواعيد ورسوم التركيب.',
              'Keep this order reference. Customer care will contact you on the number you gave to confirm timing and any installation charge.')
          : t('احتفظ برقم الطلب هذا. وستتواصل معك خدمة العملاء على الرقم الذى سجّلته لتأكيد المواعيد ورسوم التوصيل والتركيب.',
              'Keep this order reference. Customer care will contact you on the number you gave to confirm timing and the delivery and installation charges.')) + '</p>' +
        '<ul class="specs mt16" style="text-align:start">' +
          '<li><span class="k">' + t('إجمالى الأجهزة', 'Goods subtotal') + '</span><span class="v">' + A.money(o.subtotal) + '</span></li>' +
          (o.totals && o.totals.coupon && o.totals.discount > 0
            ? '<li><span class="k">' + t('خصم الكوبون', 'Coupon discount') + ' <b class="ltr">' + esc(o.totals.coupon.code) + '</b></span><span class="v">−' + A.money(o.totals.discount) + '</span></li>'
            : '') +
          '<li><span class="k">' + t('طريقة الدفع', 'Payment') + '</span><span class="v">' + esc(payName(o.payment)) + '</span></li>' +
          (o.totals && o.totals.deliveryFee != null
            ? '<li><span class="k">' + t('التوصيل', 'Delivery') + '</span><span class="v">' + A.money(o.totals.deliveryFee) + '</span></li>' +
              '<li><span class="k">' + t('التركيب', 'Installation') + '</span><span class="v unknown">' + t('يُؤكَّد هاتفياً', 'confirmed by phone') + '</span></li>' +
              '<li><span class="k"><b>' + t('الإجمالى', 'Total') + '</b></span><span class="v"><b>' + A.money(o.totals.grandTotal) + '</b></span></li>'
            : '<li><span class="k">' + t('التوصيل والتركيب', 'Delivery & installation') + '</span><span class="v unknown">' + t('يُؤكَّد هاتفياً', 'confirmed by phone') + '</span></li>') +
        '</ul>' +
        '<div class="chips mt24" style="justify-content:center">' +
          '<a class="btn btn--teal" href="' + A.P('account.html') + '">' + t('اعرض طلباتى', 'View my orders') + '</a>' +
          (window.skFeature && !window.skFeature.on('appliances') ? '' :
            '<a class="btn btn--ghost" href="' + appliancesHref + '">' + t('أضفه إلى أجهزتى', 'Add to my appliances') + '</a>') +
          '<a class="btn btn--ghost" href="tel:19140">' + t('اتصل 19140', 'Call 19140') + '</a>' +
        '</div></div>';
    }
    function payName(k) {
      /* An Ecwid method id is not human-readable, so the receipt looks the
         chosen method up in whatever list was offered rather than printing a
         raw id at the customer. */
      var hit = (LIVE || []).find(function (m) { return m.id === k; });
      if (hit) return hit.title;
      return { cod: t('الدفع عند الاستلام', 'Cash on delivery'), bank: t('تحويل بنكى', 'Bank transfer'),
               showroom: t('الدفع فى المعرض', 'Pay at a showroom') }[k] || k;
    }
  }

  window.mountCheckout = mountCheckout;
})();
