/* ============================================================================
   SADKO product page — turns a spec sheet into buying guidance.
   ----------------------------------------------------------------------------
   The catalogue gives us a title, a price and a free-text description. This page
   reads that through skSpecs and answers the questions a buyer actually has:
   is it right for my household, will it physically fit, what will it cost to
   run, and what should I know before I commit.

   Two rules run through everything here:
   • Never invent a number. Anything we could not read from the product data is
     shown as "غير متوفر" with a nudge to confirm with the seller.
   • Every running-cost figure is labelled an ESTIMATE, with the assumptions
     visible and the tariff editable — an appliance bill depends on tiered
     tariffs and real usage, and pretending otherwise would be dishonest.
   ========================================================================== */
(function () {
  'use strict';
  // Which reviews / questions folds are open, kept across the re-render that follows a submit.
  const FOLD_OPEN = {}, REVIEWS = {}, QA_SENT = {};      // REVIEWS: published reviews by product id; QA_SENT: reference of the question just sent

  /* ---- typical annual consumption models -------------------------------------
     Rule-of-thumb models, not manufacturer figures. Each returns kWh/year and
     the assumption string shown to the user, so the estimate can always be
     audited by the person reading it. */
  const ENERGY_MODELS = {
    fridge: (s) => {
      const L = (s.headline && s.headline.u === 'لتر') ? s.headline.v : 250;
      let k = 200 + 0.55 * L;
      if (s.energy.cls === 'A' || s.energy.inverter) k *= 0.78;
      else if (s.energy.saving) k *= 0.88;
      return { kwh: Math.round(k), why: { ar: 'تشغيل مستمر ٢٤ ساعة على مدار السنة، محسوب من سعة ' + L + ' لتر.', en: 'Running continuously all year, based on ' + L + ' L capacity.' } };
    },
    freezer: (s) => {
      const L = (s.headline && s.headline.u === 'لتر') ? s.headline.v : 200;
      let k = 250 + 0.6 * L;
      if (s.energy.cls === 'A' || s.energy.inverter) k *= 0.78;
      return { kwh: Math.round(k), why: { ar: 'تشغيل مستمر على مدار السنة، محسوب من سعة ' + L + ' لتر.', en: 'Running continuously all year, based on ' + L + ' L capacity.' } };
    },
    washer: (s) => {
      let k = 200;
      if (s.energy.cls === 'A' || s.energy.inverter) k *= 0.8;
      return { kwh: Math.round(k), why: { ar: 'تقدير على أساس ٤ غسلات فى الأسبوع بمياه دافئة.', en: 'Assumes about 4 warm washes a week.' } };
    },
    ac: (s) => {
      const hp = s.cap.hp || 1.5;
      let k = hp * 1250;                       // ~4 hot months, ~6 h/day
      if (s.energy.inverter) k *= 0.7;
      return { kwh: Math.round(k), why: { ar: 'تقدير على أساس ٤ شهور صيف، ٦ ساعات يومياً، لتكييف ' + hp + ' حصان.', en: 'Assumes 4 summer months at 6 h/day for a ' + hp + ' HP unit.' } };
    },
    tv: (s) => {
      const inch = s.cap.inch || 43;
      const k = Math.round(inch * 1.1 * 4 * 365 / 1000);
      return { kwh: k, why: { ar: 'تقدير على أساس ٤ ساعات مشاهدة يومياً لشاشة ' + inch + ' بوصة.', en: 'Assumes 4 hours a day on a ' + inch + '" screen.' } };
    },
    waterheater: () => ({ kwh: 1400, why: { ar: 'تقدير لسخان كهربائى لأسرة متوسطة.', en: 'Estimate for an electric heater in an average household.' } }),
    microwave: () => ({ kwh: 60, why: { ar: 'تقدير على أساس استخدام يومى قصير.', en: 'Assumes short daily use.' } }),
    watercooler: () => ({ kwh: 320, why: { ar: 'تشغيل مستمر على مدار السنة.', en: 'Running continuously all year.' } }),
  };
  const DEFAULT_TARIFF = 1.55;   // EGP/kWh — mid residential band, editable by the user

  function mountProduct(root) {
    const A = window.skApp, t = A.t, esc = A.esc, S = window.skSpecs, St = window.skStore;
    const id = A.qs('id', '');
    if (!id) { root.innerHTML = A.empty(t('لم يُحدَّد منتج.', 'No product selected.'), t('تصفّح المتجر', 'Browse the shop'), A.P('shop.html')); return; }

    /* Three reads, and only the first is required.

       detail() fetches /api/product/:id for the fields the catalogue list
       deliberately withholds — chiefly the rich description, which would add
       about a megabyte to the products.json every page of the site loads. It
       resolves to null when the Ecwid flag is off or the server is static, and
       the page then renders from the list entry exactly as it did before.

       pays() (the Ecwid payment and instalment methods) is no longer read
       here: the payment panel was taken off the product page, and checkout
       shows the same methods where the shopper actually picks one. */
    Promise.all([A.byId(id), A.products(), detail(id)]).then(([p, all, extra]) => {
      if (!p) { root.innerHTML = A.empty(t('هذا المنتج غير موجود.', 'That product was not found.'), t('تصفّح المتجر', 'Browse the shop'), A.P('shop.html')); return; }
      /* The detail is the same mapped record, freshly read, so it wins on
         every field it carries — a price or a stock flag that changed in Ecwid
         since the list was cached should not be shown stale on the one page
         the shopper is deciding from. */
      const prod = extra ? Object.assign({}, p, extra) : p;
      const spec = S.of(prod);
      const peers = all.filter(x => String(x.categoryId) === String(prod.categoryId) && String(x.id) !== String(prod.id));
      render(prod, spec, peers);
    });

    /* Both reads fail SOFT. A product page that renders without its rich
       description is a smaller failure than one that renders not at all. */
    function detail(pid) {
      return fetch(A.P('api/product/') + encodeURIComponent(pid))
        .then(r => (r.ok ? r.json() : null))
        .then(d => (d && d.product) || null)
        .catch(() => null);
    }

    /* ================= render ================= */
    function render(p, s, peers) {
      const U = window.skShopUI;
      // EN shoppers arrive here from a translated shop/category card — route the
      // title through the same rule-based translator so the PDP title, tab
      // title and image alt all agree with what they just clicked. Computed
      // once here and threaded into head() so the two never diverge.
      // U.clean() first: 193 of the 471 catalogue titles carry HTML entities as
      // literal text, and esc()ing those without decoding rendered "&nbsp;" and
      // "&amp;" on the page. The cards go through the same helper.
      const rawTitle = U.clean(p.title);
      const dispTitle = (!!(window.skLang && window.skLang.get() === 'en') && window.skCatalogI18n && window.skCatalogI18n.translateTitle)
        ? window.skCatalogI18n.translateTitle(rawTitle) : rawTitle;
      document.title = dispTitle.slice(0, 70) + ' | ' + t('صادكو جروب', 'SADKO Group');
      if (window.skEmit && render.seen !== p.id) {           // once per product, not per redraw
        render.seen = p.id;
        window.skEmit('view_item', { id: p.id, title: rawTitle, price: p.price, category: A.catName(p.categoryId), brand: (s && s.brand && (s.brand.en || s.brand.ar)) || p.brand });
      }
      root.innerHTML =
        U.breadcrumb([
          { label: t('الرئيسية', 'Home'), href: A.P('index.html') },
          { label: t('المتجر', 'Shop'), href: A.P('shop.html') },
          { label: A.catName(p.categoryId), href: A.catHref(p.categoryId) },
          { label: t('تفاصيل المنتج', 'Product details') }
        ]) +
        '<div class="pdp">' +
          '<div class="pdp__media">' + gallery(p, dispTitle) + '</div>' +
          '<div class="pdp__buy">' + head(p, s, dispTitle) + '</div>' +
        '</div>' +
        /* "Who is it for?", "Will it fit?", "Good to know", "Running cost" and
           the payment/instalment panel are deliberately NOT on the product
           page: they distracted from the product itself. Household size and
           space live in the finder (finder.html), payment and instalments in
           checkout. The panel functions below are kept, unused, so any of
           them can be brought back with one line. */
        specsPanel(p, s) +
        '<div class="grid2 mt16"><div>' + reviewsPanel(p) + '</div><div>' + qaPanel(p) + '</div></div>' +
        '<div id="guidesBox"></div>' +
        U.rail(t('منتجات مشابهة', 'Related products'), peers.slice(0, 8), A.catHref(p.categoryId), { more: t('عرض الكل', 'See all') });
      wire(p, s, peers);
      guides(p);
      U.afterGrid(root);
    }

    /* ---- the gallery ----------------------------------------------------
       427 products in the store carry between 2 and 7 images and the page
       rendered only the first, which is a large part of why Ecwid's own
       product page looked more complete than ours.

       Rendered as real <button>s in a list, not a script-built carousel: the
       whole set is in the DOM at first paint, every thumbnail is reachable by
       keyboard, and a product with one image simply gets no thumbnail strip.
       Only the main image is eager — the thumbnails are small and below it. */
    function gallery(p, dispTitle) {
      const imgs = (Array.isArray(p.images) && p.images.length ? p.images : [p.image]).filter(Boolean);
      const main = imgs[0] || '';
      const frame = '<div class="panel pdp__frame">' +
        (main
          ? '<img id="pdpMain" src="' + esc(main) + '" alt="' + esc(dispTitle) + '">'
          : '<span class="pdp__noimg">' + t('لا توجد صورة', 'No image') + '</span>') +
        '</div>';
      if (imgs.length < 2) return frame;
      return frame +
        '<ul class="pdp__thumbs" role="list">' + imgs.map((src, i) =>
          '<li><button type="button" class="pdp__thumb' + (i === 0 ? ' is-on' : '') + '"' +
            ' data-src="' + esc(src) + '" aria-label="' +
            esc(t('صورة ' + (i + 1) + ' من ' + imgs.length, 'Image ' + (i + 1) + ' of ' + imgs.length)) + '">' +
            '<img loading="lazy" decoding="async" src="' + esc(src) + '" alt=""></button></li>').join('') +
        '</ul>';
    }

    /* ---- payment and instalment plans, straight from Ecwid --------------
       Staff maintain these in the Ecwid control panel; nothing here is
       hardcoded. Two of the plans are restricted to one manufacturer's
       products and Ecwid cannot enforce that on a manual method, so the
       restriction is SAID rather than silently applied — the same rule
       checkout follows, for the same reason.

       No figures: a monthly instalment depends on the term and the provider's
       own approval, and inventing one on a product page would be a quoted
       price we have no basis for. */
    function payPanel(methods) {
      const list = (methods || []).filter(m => m && m.title);
      if (!list.length) return '';
      const plans = list.filter(m => /تقسيط|مبادرة|valu|souhoola|forsa|mogo|seven|aman/i.test(m.title));
      const rest = list.filter(m => plans.indexOf(m) === -1);
      const row = m =>
        '<li><span class="k">' + esc(m.title) +
          (m.restricted ? ' <em class="badge badge--warn">' +
            esc(t('منتجات ' + (m.brand || '') + ' فقط', (m.brandEn || m.brand || '') + ' products only')) + '</em>' : '') +
        '</span><span class="v">' + esc(m.instructions || t('تؤكده خدمة العملاء', 'confirmed by customer care')) + '</span></li>';
      return '<div class="panel mt16"><h2 class="panel__h">' + t('طرق الدفع والتقسيط', 'Payment and instalment options') + '</h2>' +
        '<p class="panel__sub">' + t('المتاح فعلياً على هذا الطلب، كما تسجله صادكو، وتختاره وقت تأكيد الطلب.',
          'What is actually available on this order, as SADKO records it. You choose at checkout.') + '</p>' +
        (plans.length ? '<h3 class="small" style="font-weight:800;margin:4px 0 6px">' + t('تقسيط', 'Instalments') + '</h3>' +
          '<ul class="specs">' + plans.map(row).join('') + '</ul>' : '') +
        (rest.length ? '<h3 class="small" style="font-weight:800;margin:14px 0 6px">' + t('دفع مباشر', 'Pay outright') + '</h3>' +
          '<ul class="specs">' + rest.map(row).join('') + '</ul>' : '') +
        '<div class="note note--soft small mt16">' + t(
          'لا تُدفع أى أموال على الموقع ولا نطلب بيانات بطاقة. تُحدَّد قيمة القسط ومدته مع جهة التقسيط نفسها بعد تأكيد الطلب.',
          'No money is taken on the site and we never ask for card details. The instalment amount and term are set with the provider itself after you place the order.') +
        '</div></div>';
    }

    /* ---- headline + actions ---- */
    function head(p, s, dispTitle) {
      const saved = St.saved.has(p.id);
      /* Ecwid reports stock and a staff-entered compare-at price; the July seed
         catalogue had neither, so a product missing these fields behaves
         exactly as it always did. */
      const out = p.inStock === false;
      const was = Number(p.compareToPrice), now = Number(p.price);
      const hasWas = isFinite(was) && isFinite(now) && was > now && was > 0;
      const offPct = hasWas ? Math.round((was - now) / was * 100) : 0;
      return '<h1 class="pdp__title" style="font:900 clamp(1.3rem,3vw,1.9rem) Cairo,sans-serif;margin:0 0 10px;line-height:1.4">' + esc(dispTitle) + '</h1>' +
        '<p class="pdp__price" style="font:900 1.8rem Cairo,sans-serif;color:var(--accent-ink);margin:16px 0">' + A.money(p.price) +
          (hasWas ? ' <s class="pdp__was" style="font-size:.62em;font-weight:600;color:var(--muted)">' + A.money(was) + '</s>' +
                    ' <em class="pdp__off">-' + offPct + '%</em>' : '') +
        '</p>' +
        stockLine(p) +
        (out ? '<p class="note note--warn" style="margin:0 0 16px">' +
                 t('هذا المنتج غير متوفر حالياً. يمكنك حفظه أو الاتصال بخدمة العملاء على 19140 للسؤال عن موعد توفره.',
                   'This product is out of stock. You can save it, or call customer care on 19140 to ask when it will be available.') +
               '</p>' : '') +
        '<div class="chips">' +
          /* Out of stock keeps Compare, Save and Add-to-plan — all still useful —
             but loses the buy button, because the shop cannot ship it. */
          /* This was an outbound link to p.url — Ecwid's own storefront —
             so the page that gives the buying guidance handed the buyer to a
             different shop to complete the purchase. It adds to the site's own
             cart now, and checkout pushes the order into Ecwid. */
          (out ? '' : '<button class="btn btn--primary" id="btnAdd" type="button">' + t('أضف للسلة', 'Add to cart') + '</button>') +
          (out ? '' : '<a class="btn btn--teal" id="btnBuy" href="' + A.P('checkout.html') + '">' + t('اشترِ الآن', 'Buy now') + '</a>') +
          '<a class="btn btn--teal" href="' + A.P('compare.html') + '?q=' + encodeURIComponent(cleanTitle(p.title)) + '">' + t('قارن الأسعار', 'Compare prices') + '</a>' +
          '<button class="btn btn--ghost" id="btnSave">' + (saved ? t('محفوظ ✓', 'Saved ✓') : t('احفظ', 'Save')) + '</button>' +
          '<a class="btn btn--ghost" href="' + A.P('plan.html') + '?add=' + encodeURIComponent(p.id) + '">' + t('أضفه إلى خطة', 'Add to a plan') + '</a>' +
        '</div>';
    }
    function cleanTitle(x) { return String(x).replace(/&nbsp;/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 60); }

    /* ---- availability, as Ecwid actually records it ----------------------
       Three genuinely different states, and the page used to show none of
       them. A remaining count is printed ONLY when Ecwid is tracking the
       quantity, because an untracked product's "quantity" field is not a
       stock figure and printing it would invent scarcity. The low-stock nudge
       is likewise a fact being reported, not a countdown. */
    function stockLine(p) {
      if (p.inStock === false) return '';
      const tracked = p.stockTracked === true;
      const q = Number(p.quantity);
      if (tracked && isFinite(q) && q > 0 && q <= 5) {
        return '<p class="pdp__stock pdp__stock--low small" style="margin:0 0 12px;font-weight:800;color:var(--warn,#a4551b)">' +
          esc(t('باقى ' + A.num(q) + ' فقط فى المخزن', 'Only ' + q + ' left in stock')) + '</p>';
      }
      if (p.inStock === true) {
        return '<p class="pdp__stock small" style="margin:0 0 12px;font-weight:800;color:var(--ok,#2f6b46)">' +
          t('متوفر', 'In stock') + '</p>';
      }
      return '';
    }

    /* ---- 1. suitable for ---- */
    function suitability(p, s) {
      const rows = [];
      const prof = St.profile.get();
      const fam = s.family;
      const cap = s.headline;

      if ((fam === 'fridge' || fam === 'freezer' || fam === 'washer') && cap) {
        // Invert the sizing table: which household does this capacity suit?
        const bands = [2, 4, 6, 8].map(n => ({ n, b: S.sizeFor(fam, n) })).filter(x => x.b);
        const fits = bands.filter(x => cap.v >= x.b.min && cap.v <= x.b.max).map(x => x.n);
        rows.push([t('حجم الأسرة المناسب', 'Suits a household of'),
          fits.length ? (fits.length === 1 ? t('حوالى ' + fits[0] + ' أفراد', 'about ' + fits[0] + ' people')
                                           : t('من ' + Math.min.apply(null, fits) + ' إلى ' + Math.max.apply(null, fits) + ' أفراد', Math.min.apply(null, fits) + '–' + Math.max.apply(null, fits) + ' people'))
                      : (cap.v < bands[0].b.min ? t('استخدام فردى أو خفيف', 'single person / light use') : t('أسرة كبيرة', 'a large household')), true]);
      }
      if (fam === 'ac') {
        const hp = s.cap.hp;
        rows.push([t('مساحة الغرفة المناسبة', 'Suitable room size'),
          hp ? t('حوالى ' + Math.round(hp * 12) + ' – ' + Math.round(hp * 16) + ' متر مربع', 'about ' + Math.round(hp * 12) + '–' + Math.round(hp * 16) + ' m²') : null, !!hp]);
        if (s.f.coverM2) rows.push([t('التغطية حسب الشركة', 'Manufacturer coverage'), s.f.coverM2 + t(' متر مربع', ' m²'), true]);
      }
      if (fam === 'tv' && s.cap.inch) {
        const i = s.cap.inch;
        rows.push([t('مسافة المشاهدة المناسبة', 'Best viewing distance'), t('حوالى ' + (i * 0.05).toFixed(1) + ' – ' + (i * 0.075).toFixed(1) + ' متر', 'about ' + (i * 0.05).toFixed(1) + '–' + (i * 0.075).toFixed(1) + ' m'), true]);
      }
      if (cap) rows.push([t('السعة', 'Capacity'), A.num(cap.v) + ' ' + t(cap.u, cap.uEn), true]);
      rows.push([t('كفاءة الطاقة', 'Energy efficiency'),
        s.energy.cls ? t('درجة ' + s.energy.cls, 'Class ' + s.energy.cls)
        : s.energy.inverter ? t('انفرتر (موفر)', 'Inverter (efficient)')
        : s.energy.saving ? t('يذكر الوصف توفيراً', 'Description mentions saving') : null, !!(s.energy.cls || s.energy.saving)]);
      if (s.f.doors) rows.push([t('عدد الأبواب', 'Doors'), A.num(s.f.doors), true]);
      if (s.f.rpm) rows.push([t('سرعة العصر', 'Spin speed'), A.num(s.f.rpm) + ' rpm', true]);

      const oversized = (() => {
        if (!prof.people || !cap) return null;
        const b = S.sizeFor(fam, Number(prof.people));
        if (b && cap.v > b.max * 1.25) return t('بناءً على ما ذكرته سابقاً (' + prof.people + ' أفراد)، هذا الجهاز أكبر من حاجتك، ستدفع فى ثمنه وفى كهربائه دون أن تستفيد من الفارق.',
          'Based on what you told us (' + prof.people + ' people), this is larger than you need: you would pay for capacity and power you will not use.');
        return null;
      })();

      return '<div class="panel"><h2 class="panel__h">' + t('لمن يناسب؟', 'Who is it for?') + '</h2>' +
        '<p class="panel__sub">' + t('قراءة عملية للمواصفات، لا قائمة أرقام.', 'A practical read of the specification, not a list of numbers.') + '</p>' +
        '<ul class="specs">' + rows.map(r =>
          '<li><span class="k">' + esc(r[0]) + '</span><span class="v' + (r[2] ? '' : ' unknown') + '">' +
          esc(r[1] || t('غير متوفر', 'not stated')) + '</span></li>').join('') + '</ul>' +
        (oversized ? '<div class="note note--warn mt16">' + esc(oversized) + '</div>' : '') +
        '</div>';
    }

    /* ---- 2. space check (numeric only — no rendering) ---- */
    function spaceCheck(p, s) {
      const d = s.dims || {};
      const prof = St.profile.get();
      const known = d.w || d.h || d.d;
      return '<div class="panel"><h2 class="panel__h">' + t('هل يتسع له المكان؟', 'Will it fit?') + '</h2>' +
        '<p class="panel__sub">' + t('اكتب المقاسات المتاحة لديك وسنقارنها بمقاس الجهاز. اترك ٥ سم على الأقل للتهوية.',
          'Enter the space you have and we will compare it with the appliance. Leave at least 5 cm for ventilation.') + '</p>' +
        (known
          ? '<ul class="specs mt8"><li><span class="k">' + t('مقاس الجهاز', 'Appliance size') + '</span><span class="v">' +
              [d.w ? t('عرض ', 'W ') + d.w : '', d.h ? t('ارتفاع ', 'H ') + d.h : '', d.d ? t('عمق ', 'D ') + d.d : ''].filter(Boolean).join(' × ') + ' ' + t('سم', 'cm') + '</span></li></ul>'
          : '<div class="note note--warn">' + t('أبعاد الجهاز غير واردة فى بيانات المنتج، اطلبها من المعرض أو من خدمة العملاء قبل الشراء.',
              'This product\'s dimensions are not in the catalogue data. Ask the showroom or customer care before buying.') + '</div>') +
        '<div class="row mt16">' +
          ['maxW,' + t('العرض المتاح', 'Width available'), 'maxH,' + t('الارتفاع المتاح', 'Height available'), 'maxD,' + t('العمق المتاح', 'Depth available')]
            .map(x => { const [k, l] = x.split(','); return '<label class="field" style="margin:0"><span class="field__l">' + esc(l) + ' <span class="muted small">' + t('سم', 'cm') + '</span></span>' +
              '<input class="input sc" type="number" inputmode="numeric" min="10" max="400" data-k="' + k + '" value="' + (prof[k] || '') + '"></label>'; }).join('') +
        '</div>' +
        '<div id="scOut" class="mt16"></div></div>';
    }

    function spaceVerdict(s) {
      const d = s.dims || {};
      const prof = St.profile.get();
      const pairs = [['maxW', 'w', t('العرض', 'Width')], ['maxH', 'h', t('الارتفاع', 'Height')], ['maxD', 'd', t('العمق', 'Depth')]];
      const given = pairs.filter(x => Number(prof[x[0]]) > 0);
      if (!given.length) return '';
      const unknown = given.filter(x => !d[x[1]]);
      const fails = given.filter(x => d[x[1]] && d[x[1]] > Number(prof[x[0]]));
      const tight = given.filter(x => d[x[1]] && d[x[1]] <= Number(prof[x[0]]) && (Number(prof[x[0]]) - d[x[1]]) < 5);
      if (fails.length) {
        return '<div class="note" style="border-color:var(--bad);background:color-mix(in srgb,var(--bad) 8%,#fff)"><b>' +
          t('لن يناسب المساحة', 'It will not fit') + '</b><br>' +
          fails.map(x => esc(x[2] + t(' الجهاز ' + d[x[1]] + ' سم والمتاح لديك ' + prof[x[0]] + ' سم.', ' is ' + d[x[1]] + ' cm but you have ' + prof[x[0]] + ' cm.'))).join('<br>') + '</div>';
      }
      if (tight.length) {
        return '<div class="note note--warn"><b>' + t('يناسب، لكن بالكاد', 'It fits, but only just') + '</b><br>' +
          t('الفارق أقل من ٥ سم، وهذه الأجهزة تحتاج مساحة تهوية حولها. راجع تعليمات التركيب.',
            'The gap is under 5 cm and these appliances need ventilation space around them. Check the installation instructions.') + '</div>';
      }
      return '<div class="note" style="border-color:var(--ok);background:color-mix(in srgb,var(--ok) 8%,#fff)"><b>' +
        t('يناسب المساحة', 'It fits your space') + '</b>' +
        // the list separator is itself localised — an Arabic comma between English
        // dimension names ("Width، Depth") is the same leak as an untranslated label.
        (unknown.length ? '<br>' + t('ملاحظة: ', 'Note: ') + unknown.map(x => esc(x[2])).join(t('، ', ', ')) + t(' غير متوفر فى بيانات المنتج.', ' not available in the product data.') : '') + '</div>';
    }

    /* ---- 3. good to know ---- */
    function goodToKnow(p, s, peers) {
      const items = [];
      (s.notes || []).forEach(n => items.push({ k: 'hm', text: t(n.ar, n.en) }));
      if (s.family === 'ac') items.push({ k: 'hm', text: t('يحتاج التكييف إلى تركيب متخصص وقاعدة خارجية، وغالباً ما يكون التركيب بتكلفة منفصلة.', 'An AC needs professional installation and an outdoor bracket. Installation is usually charged separately.') });
      if (s.family === 'fridge' || s.family === 'freezer') items.push({ k: 'hm', text: t('اترك مسافة تهوية ٥–١٠ سم خلف الجهاز وفوقه، واتركه قائماً ٤ ساعات قبل تشغيله بعد النقل.', 'Leave 5–10 cm of ventilation behind and above it, and let it stand for 4 hours after transport before switching on.') });
      if (s.family === 'washer') items.push({ k: 'hm', text: t('تحتاج إلى خرطوم مياه وصرف قريب، ويجب نزع مسمار الأمان قبل أول غسلة.', 'Needs a water inlet and drain nearby, and the transit bolts must be removed before the first wash.') });
      if (s.family === 'cooker') items.push({ k: 'hm', text: t('يحتاج البوتاجاز إلى وصلة غاز وفنى معتمد، فلا تركّبه بنفسك.', 'A cooker needs a gas connection fitted by an approved technician. Do not install it yourself.') });
      if (s.warranty) items.push({ k: 'ok', text: t('يذكر الوصف ضماناً لمدة ' + s.warranty.ar + '، فاطلب بطاقة الضمان والفاتورة عند الاستلام.', 'The description mentions a warranty: ' + s.warranty.en + '. Ask for the warranty card and invoice on delivery.') });
      else items.push({ k: 'hm', text: t('مدة الضمان غير مذكورة هنا، اسأل عنها قبل الشراء واحتفظ بالفاتورة.', 'Warranty length is not stated here. Ask before buying and keep the invoice.') });

      // "a cheaper model does nearly the same job" — only when it is genuinely true
      const alt = cheaperTwin(p, s, peers);
      if (alt) items.push({ k: 'ok', text: t(
        'يوجد طراز أرخص بالسعة نفسها تقريباً: ' + cleanTitle(alt.p.title) + ' بـ ' + A.money(alt.p.price) + '، يوفّر ' + A.money(p.price - alt.p.price) + '.',
        'A cheaper model with almost the same capacity: ' + cleanTitle(alt.p.title) + ' at ' + A.money(alt.p.price) + ', saving ' + A.money(p.price - alt.p.price) + '.'),
        href: A.P('product.html') + '?id=' + encodeURIComponent(alt.p.id) });

      return '<div class="panel"><h2 class="panel__h">' + t('أمور تودّ معرفتها', 'Good to know') + '</h2>' +
        '<p class="panel__sub">' + t('معلومات صريحة قبل أن تدفع، لا كلام تسويقى.', 'Straight information before you pay, not marketing copy.') + '</p>' +
        '<ul class="why">' + items.map(i =>
          '<li><i class="' + (i.k === 'ok' ? 'ok' : 'hm') + '">' + (i.k === 'ok' ? '✓' : 'i') + '</i><span>' + esc(i.text) +
          (i.href ? ' <a href="' + i.href + '">' + t('اعرضه', 'View') + '</a>' : '') + '</span></li>').join('') + '</ul></div>';
    }

    function cheaperTwin(p, s, peers) {
      if (!s.headline) return null;
      let best = null;
      peers.forEach(x => {
        const xs = S.of(x);
        if (!xs.headline || xs.headline.u !== s.headline.u) return;
        if (x.price >= p.price * 0.95) return;                    // must be meaningfully cheaper
        if (xs.headline.v < s.headline.v * 0.9) return;            // and not a big step down
        if (s.energy.saving && !xs.energy.saving) return;          // don't trade away efficiency
        if (!best || x.price < best.p.price) best = { p: x, s: xs };
      });
      return best && (p.price - best.p.price) > p.price * 0.08 ? best : null;
    }

    /* ---- 4. running cost ---- */
    function energyPanel(p, s, peers) {
      const model = ENERGY_MODELS[s.family];
      if (!model) return '';
      const prof = St.profile.get();
      const tariff = Number(prof.tariff) || DEFAULT_TARIFF;
      const est = model(s);
      const year = est.kwh * tariff;
      const five = year * 5;

      // category benchmark, from the same model applied to peers
      const peerCosts = peers.map(x => { const xs = S.of(x); const m = ENERGY_MODELS[xs.family]; return m ? m(xs).kwh : null; }).filter(Boolean);
      const avg = peerCosts.length ? peerCosts.reduce((a, b) => a + b, 0) / peerCosts.length : null;
      const diff = avg ? Math.round((avg - est.kwh) * tariff) : 0;

      return '<div class="panel"><h2 class="panel__h">' + t('تكلفة التشغيل', 'Running cost') + '</h2>' +
        '<p class="panel__sub">' + esc(t(est.why.ar, est.why.en)) + '</p>' +
        '<ul class="specs">' +
          '<li><span class="k">' + t('استهلاك تقديرى', 'Estimated use') + '</span><span class="v">' + A.num(est.kwh) + ' ' + t('ك.و.س / سنة', 'kWh / year') + '</span></li>' +
          '<li><span class="k">' + t('تقريباً فى السنة', 'Roughly per year') + '</span><span class="v">' + A.money(year) + '</span></li>' +
          '<li><span class="k">' + t('على مدى ٥ سنوات', 'Over 5 years') + '</span><span class="v">' + A.money(five) + '</span></li>' +
          '<li><span class="k">' + t('سعر الشراء + كهرباء ٥ سنوات', 'Purchase + 5 years of power') + '</span><span class="v">' + A.money(p.price + five) + '</span></li>' +
        '</ul>' +
        (avg ? '<div class="note ' + (diff > 0 ? 'note--info' : 'note--soft') + ' mt16">' +
          (diff > 0 ? t('أوفر من متوسط الفئة بحوالى ' + A.money(diff) + ' فى السنة.', 'About ' + A.money(diff) + ' a year cheaper to run than the category average.')
                    : t('استهلاكه أعلى من متوسط الفئة بحوالى ' + A.money(-diff) + ' فى السنة.', 'About ' + A.money(-diff) + ' a year more expensive to run than the category average.')) +
          '</div>' : '') +
        '<label class="field mt16" style="max-width:230px"><span class="field__l">' + t('سعر الكيلوواط لديك', 'Your electricity rate') + '</span>' +
          '<input class="input" id="tariff" type="number" step="0.05" min="0.2" max="10" value="' + tariff + '">' +
          '<span class="field__hint">' + t('جنيه لكل ك.و.س، غيّره حسب شريحتك.', 'EGP per kWh. Change it to match your tariff band.') + '</span></label>' +
        '<div class="note note--soft mt16 small">' + t(
          'تقدير إرشادى بناءً على معدل استهلاك نموذجى للفئة والتعريفة التى حددتها، وليس قيمة مضمونة للفاتورة. فَفاتورة الكهرباء فى مصر تُحتسب بشرائح، والاستهلاك الفعلى يختلف بحسب الاستخدام والطقس.',
          'A guide estimate based on a typical consumption rate for this category and the tariff you entered, not a guaranteed bill. Egyptian electricity is billed in tiers and real usage varies with habits and weather.') + '</div></div>';
    }

    /* ---- 5. raw specs, with honest gaps ---- */
    /* Every side is named, because "60 × 85 × 59" leaves the shopper to work out
       which one is the width. When the store gave three numbers and never said
       which is which, they are printed as written and no side is claimed. */
    function dimsText(d) {
      if (!d) return null;
      const cm = ' ' + t('سم', 'cm');
      if (d.raw) return d.raw.join(' × ') + cm;
      const sides = [[t('العرض', 'W'), d.w], [t('العمق', 'D'), d.d], [t('الارتفاع', 'H'), d.h]].filter(x => x[1]);
      return sides.length ? sides.map(x => x[0] + ' ' + x[1]).join(' × ') + cm : null;
    }
    function dimsTag(d) {
      return d.part === 'indoor' ? t(' (الوحدة الداخلية)', ' (indoor unit)')
        : d.part === 'nostand' ? t(' (بدون القاعدة)', ' (without stand)') : '';
    }
    /* A description line that is nothing but the warranty term, now that the
       term has its own row. A line that adds something ("الهيئة العربية
       للتصنيع") is kept. */
    function onlyWarranty(x) {
      const line = ((x.k || '') + ' ' + (x.v || '')).trim();
      return /ضمان/.test(line) && !S.norm(line)
        .replace(/ضمان|سنوات|سنين|[أا]?عوام|سن[ةه]|سنتين|سنتان|عامين|واحد[ةه]|شامل|مجان[يى]|لمد[ةه]|years?|\d+|ال|[\s:.()\-]/gi, '');
    }

    function specsPanel(p, s) {
      const d = s.dims || {};
      const rows = [
        [t('الماركة', 'Brand'), s.brand ? t(s.brand.ar, s.brand.en) : null],
        [t('السعة', 'Capacity'), s.headline ? A.num(s.headline.v) + ' ' + t(s.headline.u, s.headline.uEn) : null],
        [t('الأبعاد', 'Dimensions') + dimsTag(d), dimsText(d)],
        [t('أبعاد الوحدة الخارجية', 'Outdoor unit dimensions'), dimsText(s.dimsOut)],
        [t('كفاءة الطاقة', 'Energy class'), s.energy.cls || null],
        [t('انفرتر', 'Inverter'), s.energy.inverter ? t('نعم', 'Yes') : null],
        [t('اللون', 'Finish'), s.color ? t(s.color.ar, s.color.key) : null],
        [t('عدد الأبواب', 'Doors'), s.f.doors || null],
        [t('الدقة', 'Resolution'), s.f.resolution || null],
        [t('قدرة التبريد', 'Cooling capacity'), s.cap.btu ? A.num(s.cap.btu) + ' BTU' : null],
        [t('الضمان', 'Warranty'), s.warranty ? t(s.warranty.ar, s.warranty.en) : null],
      ];
      /* One "Specifications" list. The facts read from the product (brand,
         capacity, ...) and Ecwid's own fields (code, weight) come first, then
         every line of SADKO's description, all as plain bullets. The
         description used to sit in its own "Original SADKO description" box
         under the table, which read as two competing spec sections.

         Only rows that actually have a value are shown, so the list is never
         a column of blanks. A weight is shown only when staff entered one: 0
         is Ecwid's "unset", and the mapper has already turned that into null. */
      const sku = String(p.sku || '').trim();
      const facts = rows.filter(r => r[1] != null && String(r[1]).trim() !== '')
        .map(r => ({ k: r[0], v: String(r[1]) }));
      if (sku) facts.push({ k: t('كود المنتج', 'Product code'), v: sku, ltr: true });
      if (p.weight) facts.push({ k: t('الوزن', 'Weight'), v: A.num(p.weight) + ' ' + t('كجم', 'kg') });
      /* A description line that only repeats a fact above ("الماركة سامسونج")
         is dropped, so the list does not say the same thing twice. */
      const said = new Set(facts.map(f => (f.k + ' ' + f.v).replace(/\s+/g, ' ').trim()));
      const lines = descLines(p).filter(x => !(s.warranty && onlyWarranty(x))).filter(x => !x.v || !said.has(((x.k ? x.k + ' ' : '') + x.v).replace(/\s+/g, ' ').trim()));
      const li = x => x.h
        ? '<li class="spec-list__h">' + esc(x.h) + '</li>'
        : '<li>' + (x.k ? '<b>' + esc(x.k) + ':</b> ' : '') + '<span' + (x.ltr ? ' class="ltr"' : '') + '>' + esc(x.v) + '</span></li>';
      const all = facts.concat(lines);
      return '<div class="panel mt16"><h2 class="panel__h">' + t('المواصفات', 'Specifications') + '</h2>' +
        (all.length ? '<ul class="spec-list">' + all.map(li).join('') + '</ul>'
                    : '<p class="small muted">' + t('لا توجد مواصفات مسجلة لهذا المنتج بعد.', 'No specifications listed for this product yet.') + '</p>') +
        '</div>';
    }

    /* SADKO's description as a list of short lines. descriptionHtml is
       sanitised server-side by safeHtml() (structural tags only, no
       attributes) and is only parsed here into an inert <template>; the text
       is re-escaped on output, so none of its markup reaches the page. Ecwid
       copy is mostly <ul><li>, sometimes <p>/<br>/<div>; every block and every
       line break becomes its own bullet. The plain description is the
       fallback when the detail endpoint is absent (static host, flag off). */
    function descLines(p) {
      const out = [], seen = new Set();
      const push = txt => String(txt || '').split('\n').forEach(raw => {
        const x = raw.replace(/\s+/g, ' ').replace(/^[\s•·*\-–]+/, '').trim();
        if (!x || seen.has(x)) return;
        seen.add(x);
        if (/[:：]\s*-?$/.test(x) && x.length < 60) { out.push({ h: x.replace(/\s*[:：]\s*-?$/, '') }); return; }
        const m = x.match(/^([^:：]{2,40}?)\s*[:：]\s*(.+)$/);
        out.push(m ? { k: m[1], v: m[2] } : { v: x });
      });
      if (p.descriptionHtml) {
        const tpl = document.createElement('template');
        tpl.innerHTML = p.descriptionHtml;
        tpl.content.querySelectorAll('br').forEach(b => b.replaceWith('\n'));
        tpl.content.querySelectorAll('tr').forEach(r => { r.textContent = [...r.children].map(c => c.textContent.trim()).filter(Boolean).join(': '); });
        const BLOCK = 'li,p,div,h2,h3,h4,h5,h6,tr,blockquote,ul,ol,table,tbody,thead';
        const walk = el => {
          let buf = '';
          el.childNodes.forEach(n => {
            const blk = n.nodeType === 1 && (n.matches(BLOCK) || n.querySelector(BLOCK));
            if (!blk) { buf += n.nodeType === 3 || n.nodeType === 1 ? n.textContent : ''; return; }
            push(buf); buf = '';
            if (n.querySelector(BLOCK)) walk(n); else push(n.textContent);
          });
          push(buf);
        };
        walk(tpl.content);
      } else {
        push(String(S.norm(p.description) || '').replace(/([.!؟])\s+/g, '$1\n'));
      }
      return out;
    }

    /* ---- 6 + 7. reviews and questions, folded ----
       Both used to open in full: an explanation, a moderation note, a long
       form (seven fields) and seed questions, all at once, which made the
       bottom of every product page bulky. Each is now ONE compact row (title,
       a one-line status, a button) that opens to the form. The optional review
       details sit in a second fold inside it. Which folds are open survives
       the page re-render that follows a submit or a delete (FOLD_OPEN), so the
       visitor sees what they just sent. */
    function fold(key, title, meta, cta, body) {
      return '<details class="panel fold" data-fold="' + key + '"' + (FOLD_OPEN[key] ? ' open' : '') + '>' +
        '<summary class="fold__sum"><span class="fold__t"><span class="panel__h">' + title + '</span>' +
          '<span class="fold__meta">' + meta + '</span></span>' +
          '<span class="fold__cta"><span class="fold__open">' + cta + '</span><span class="fold__close">' + t('إخفاء', 'Hide') + '</span>' +
          '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m6 9 6 6 6-6"/></svg></span></summary>' +
        '<div class="fold__body">' + body + '</div></details>';
    }
    const optOne = (a, e) => '<option value="' + esc(a) + '">' + esc(t(a, e)) + '</option>';
    const optList = list => '<option value=""></option>' + list.map(o => { const [a, e] = o.split('|'); return optOne(a, e); }).join('');

    /* Published reviews come from the server (engine/order-care.mjs). Only a
       customer whose order was delivered can write one, from their own order. */
    function reviewsPanel(p) {
      const R = REVIEWS[p.id], n = R ? R.count : 0;
      const stars = v => '<span class="rv-stars" role="img" aria-label="' + t(v + ' من 5', v + ' out of 5') + '">' + '★'.repeat(Math.round(v)) + '<i>' + '★'.repeat(5 - Math.round(v)) + '</i></span>';
      const meta = n ? stars(R.average) + ' <b class="ltr">' + R.average + '</b> · ' + t(n === 1 ? 'تقييم واحد' : n === 2 ? 'تقييمان' : n + (n <= 10 ? ' تقييمات' : ' تقييماً'), n === 1 ? '1 review' : n + ' reviews')
        : t('لا توجد تقييمات بعد.', 'No reviews yet.');
      const body = (n ? R.items.map(r => '<div class="rv"><div class="rv__h">' + stars(r.stars) + ' <b>' + esc(r.name || t('عميل صادكو', 'SADKO customer')) + '</b> <span class="muted small">' + esc(A.date(r.at)) + '</span></div>' +
          (r.text ? '<p dir="auto">' + esc(r.text) + '</p>' : '') + '</div>').join('') : '') +
        '<p class="muted small" style="margin:0">' + t('التقييمات من عملاء استلموا المنتج من صادكو، وتُراجَع قبل النشر. اشتريته؟ ', 'Reviews come from customers who received the product from SADKO, and are checked before they are published. Bought it? ') +
        '<a href="' + A.P('orders.html') + '#trackForm">' + t('قيّمه من صفحة طلبك', 'Review it from your order') + '</a>.</p>';
      return fold('rev', t('تقييمات العملاء', 'Customer reviews'), meta, n ? t('اعرض التقييمات', 'Show reviews') : t('اكتب تقييماً', 'Write a review'), body);
    }
    async function loadReviews(p) {
      if (REVIEWS[p.id]) return;
      try { const r = await fetch('/api/reviews?product=' + encodeURIComponent(p.id)); if (!r.ok) return; REVIEWS[p.id] = await r.json(); } catch (e) { return; }
      const el = root.querySelector('details[data-fold="rev"]'); if (!el || !REVIEWS[p.id].count) return;
      el.outerHTML = reviewsPanel(p);
      const d = root.querySelector('details[data-fold="rev"]'); d.addEventListener('toggle', () => { FOLD_OPEN.rev = d.open; });
    }

    function qaPanel(p) {
      /* Sent to SADKO's Customer messages. Questions typed before this only ever
         stayed on the visitor's own device (St.qa): they are offered again. */
      const old = St.qa.for(p.id), sent = QA_SENT[p.id];
      const meta = sent ? t('وصل سؤالك إلى صادكو.', 'Your question reached SADKO.') : t('اكتب سؤالك ويرد عليك فريق صادكو.', 'Write your question and the SADKO team will reply.');
      const body = sent
        ? '<div class="note note--soft" role="status" tabindex="-1" id="qaDone">' + t('وصل سؤالك إلى صادكو. رقمه المرجعى ', 'Your question reached SADKO. Its reference number is ') + '<b class="ltr">' + esc(sent) + '</b>' +
          t('، وسنرد عليك على رقم هاتفك.', '. We will reply on your phone number.') + '</div>' +
          '<button class="btn btn--quiet btn--sm mt8" type="button" id="qaMore">' + t('اسأل سؤالاً آخر', 'Ask another question') + '</button>'
        : (old.length ? '<div class="note note--soft">' + t('هذا السؤال كتبته من قبل ولم يصل إلينا. أضف رقم هاتفك وأرسله.', 'You wrote this question before and it did not reach us. Add your phone number and send it.') +
            ' <button class="btn btn--quiet btn--sm" type="button" id="qaDrop">' + t('احذف', 'Delete') + '</button></div>' : '') +
        '<form id="qaForm" novalidate><label class="field"><span class="field__l">' + t('سؤالك', 'Your question') + '</span>' +
          '<textarea class="textarea" name="q" maxlength="1000" style="min-height:70px;font-size:16px" placeholder="' + t('اكتب سؤالك هنا…', 'Type your question…') + '">' + esc(old.length ? old[0].text : '') + '</textarea></label>' +
          '<label class="field"><span class="field__l">' + t('رقم هاتفك لنرد عليك', 'Your phone number, so we can reply') + '</span>' +
          '<input class="input" name="phone" type="tel" inputmode="tel" autocomplete="tel" maxlength="40" dir="ltr" style="font-size:16px"></label>' +
          '<label class="field"><span class="field__l">' + t('اسمك (اختيارى)', 'Your name (optional)') + '</span>' +
          '<input class="input" name="name" type="text" autocomplete="name" maxlength="120" style="font-size:16px"></label>' +
          '<input name="website" type="text" tabindex="-1" autocomplete="off" aria-hidden="true" hidden>' +
          '<p class="small" id="qaStatus" role="status" style="margin:0;font-weight:800"></p>' +
          '<div class="fold__send"><button class="btn btn--teal" type="submit">' + t('أرسل السؤال', 'Send question') + '</button>' +
            '<span class="tiny muted">' + t('للرد الفورى اتصل على 19140.', 'For an immediate answer call 19140.') + '</span></div></form>';
      return fold('qa', t('اسألنا عن هذا المنتج', 'Ask us about this product'), meta, t('اسأل سؤالاً', 'Ask a question'), body);
    }

    /* Only the question fold is redrawn, never the whole page. */
    function redrawQa(p) {
      const el = root.querySelector('details[data-fold="qa"]'); if (!el) return;
      FOLD_OPEN.qa = true; el.outerHTML = qaPanel(p);
      const d = root.querySelector('details[data-fold="qa"]'); d.addEventListener('toggle', () => { FOLD_OPEN.qa = d.open; });
      wireQa(p);
    }
    function wireQa(p) {
      const d = root.querySelector('details[data-fold="qa"]'), qf = d && d.querySelector('#qaForm'); if (!d) return;
      const on = (sel, f) => { const b = d.querySelector(sel); if (b) b.addEventListener('click', f); };
      on('#qaMore', () => { delete QA_SENT[p.id]; redrawQa(p); });
      on('#qaDrop', () => { const o = St.qa.for(p.id)[0]; if (o) St.qa.remove(p.id, o.id); redrawQa(p); });
      if (!qf) return;
      const el = qf.elements, st = qf.querySelector('#qaStatus'), btn = qf.querySelector('button[type=submit]');
      /* a signed-in customer's own name and phone, never over what they typed */
      const fill = async () => {
        if (!window.skAuth) return;
        try { const u = await window.skAuth.me(); if (!u) return; if (!el.phone.value) el.phone.value = u.phone || ''; if (!el.name.value) el.name.value = u.name || ''; } catch (e) {}
      };
      if (d.open) fill(); else d.addEventListener('toggle', fill, { once: true });
      let busy = false;
      qf.addEventListener('submit', async e => {
        e.preventDefault(); if (busy) return;
        const stop = (input, m) => { st.style.color = '#A32020'; st.textContent = m; if (input) { input.setAttribute('aria-invalid', 'true'); input.focus(); } };
        el.q.removeAttribute('aria-invalid'); el.phone.removeAttribute('aria-invalid');
        const q = el.q.value.trim(), phone = el.phone.value.trim(), old = St.qa.for(p.id)[0];
        if (q.length < 5) return stop(el.q, t('اكتب سؤالك أولاً.', 'Please write your question first.'));
        if (phone.replace(/[^0-9٠-٩۰-۹]/g, '').length < 8) return stop(el.phone, t('اكتب رقم هاتف صحيحاً حتى نرد عليك.', 'Enter a valid phone number so we can reply.'));
        busy = true; btn.disabled = true; st.style.color = ''; st.textContent = t('جارٍ الإرسال…', 'Sending…');
        let r = null, j = {};
        try { r = await fetch('/api/messages', { method: 'POST', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ kind: 'question', product: String(p.id), subject: p.title, body: q, phone, name: el.name.value.trim(), website: el.website.value }) }); j = await r.json(); } catch (x) {}
        busy = false; btn.disabled = false;
        if (r && r.ok && j.ref) {
          if (old) St.qa.remove(p.id, old.id);
          QA_SENT[p.id] = j.ref; redrawQa(p);
          const done = root.querySelector('#qaDone'); if (done) done.focus({ preventScroll: true });
        } else if (j.error === 'need-contact') stop(el.phone, t('اكتب رقم هاتف صحيحاً حتى نرد عليك.', 'Enter a valid phone number so we can reply.'));
        else if (j.error === 'too-many') stop(null, t('رسائل كثيرة من هذا الاتصال. من فضلك اتصل على 19140.', 'Too many messages from this connection. Please call 19140.'));
        else stop(null, t('لم يُرسَل السؤال. حاول مرة أخرى أو اتصل على 19140.', 'The question was not sent. Try again or call 19140.'));
      });
    }

    /* ---- related guides ---- */
    function guides(p) {
      const box = root.querySelector('#guidesBox');
      if (!box || !window.skGuides || !window.skGuides.forCategory) return;
      if (window.skFeature && !window.skFeature.on('guides')) return;   // Buying guides switched off (nav.js)
      Promise.resolve(window.skGuides.forCategory(String(p.categoryId))).then(list => {
        if (!list || !list.length) return;
        box.innerHTML = '<div class="panel mt16"><h2 class="panel__h">' + t('اقرأ أيضاً قبل الشراء', 'Read this before you buy') + '</h2>' +
          '<div class="chips mt8">' + list.map(g => '<a class="chip" href="' + A.P('guides.html') + '?g=' + encodeURIComponent(g.slug) + '">' +
            esc(t(g.title.ar, g.title.en)) + '</a>').join('') + '</div></div>';
      }).catch(() => {});
    }

    /* ================= wiring ================= */
    function wire(p, s, peers) {
      /* ---- gallery ----
         One listener on the strip rather than one per thumbnail. */
      const thumbs = root.querySelector('.pdp__thumbs');
      if (thumbs) {
        thumbs.addEventListener('click', e => {
          const b = e.target.closest('.pdp__thumb');
          if (!b) return;
          const main = root.querySelector('#pdpMain');
          if (main) main.src = b.getAttribute('data-src');
          thumbs.querySelectorAll('.pdp__thumb').forEach(x => x.classList.remove('is-on'));
          b.classList.add('is-on');
        });
      }

      /* ---- add to cart ----
         skCart.add refuses a product Ecwid reports out of stock, so the
         button reports that rather than pretending it worked. */
      const add = root.querySelector('#btnAdd');
      if (add) {
        add.addEventListener('click', () => {
          if (window.skCart.add(p) === false) {
            add.textContent = t('غير متوفر', 'Out of stock');
            add.disabled = true;
            return;
          }
          add.textContent = t('✓ أُضيف للسلة', '✓ Added to cart');
          add.classList.add('is-done');
          setTimeout(() => { add.textContent = t('أضف للسلة', 'Add to cart'); add.classList.remove('is-done'); }, 1600);
        });
      }

      /* ---- buy now ----
         Adds, then goes to checkout. The href is a real link so it works
         without JS; this only makes sure the item is in the cart first, and
         does not double-add when it is already there. */
      const buy = root.querySelector('#btnBuy');
      if (buy) {
        buy.addEventListener('click', e => {
          const have = (window.skCart.items() || []).some(i => String(i.id) === String(p.id));
          if (!have && window.skCart.add(p) === false) { e.preventDefault(); return; }
        });
      }

      const $ = sel => root.querySelector(sel);

      $('#btnSave') && $('#btnSave').addEventListener('click', () => {
        const on = St.saved.toggle(p);
        $('#btnSave').textContent = on ? t('محفوظ ✓', 'Saved ✓') : t('احفظ', 'Save');
      });

      const paint = () => { const o = $('#scOut'); if (o) o.innerHTML = spaceVerdict(s); };
      root.querySelectorAll('.sc').forEach(inp => inp.addEventListener('input', () => {
        const patch = {}; patch[inp.getAttribute('data-k')] = inp.value ? Number(inp.value) : undefined;
        St.profile.set(patch); paint();
      }));
      paint();

      const tf = $('#tariff');
      tf && tf.addEventListener('change', () => {
        St.profile.set({ tariff: Number(tf.value) || DEFAULT_TARIFF });
        render(p, s, peers);                       // recompute the cost panel
      });

      root.querySelectorAll('details[data-fold]').forEach(d => d.addEventListener('toggle', () => { FOLD_OPEN[d.dataset.fold] = d.open; }));
      loadReviews(p);

      wireQa(p);
    }
  }

  window.mountProduct = mountProduct;
})();
