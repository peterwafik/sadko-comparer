/* SADKO storefront — pure HTML-string renderers shared by the shop hub, the
   browse view, the 30 category pages and the product page. Holds no state and
   reads no URL, so every renderer is unit-testable under node --test.
   Dual export: window.skShopUI in the browser, module.exports for tests. */
(function (root, factory) {
  var api = factory();
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  if (typeof window !== 'undefined') window.skShopUI = api;
})(this, function () {
  'use strict';

  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }

  // The catalogue is scraped HTML, so 193 of the 471 products carry entities as
  // LITERAL text ("Giza &amp; Alex", "كولدير&nbsp;2 حنفية"). esc() would escape the
  // ampersand a second time and the card would read "Giza &amp;amp; Alex" — which is
  // exactly what shipped. Decode first, then esc() re-escapes the real characters
  // correctly. plan.js:25 and posters.js:33 already do this; storefront.js missed it.
  var ENTITIES = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' };
  function decodeEntities(s) {
    return String(s).replace(/&(?:#(\d+)|#[xX]([0-9a-fA-F]+)|([a-zA-Z][a-zA-Z0-9]*));/g,
      function (m, dec, hex, name) {
        if (dec) return String.fromCodePoint(parseInt(dec, 10));
        if (hex) return String.fromCodePoint(parseInt(hex, 16));
        var k = name.toLowerCase();
        // An unknown entity is left verbatim rather than guessed at — it is catalogue
        // text, not markup we control. Every consumer of clean() escapes its output,
        // so decoding can never introduce live markup.
        return Object.prototype.hasOwnProperty.call(ENTITIES, k) ? ENTITIES[k] : m;
      });
  }

  function clean(s) { return decodeEntities(String(s == null ? '' : s)).replace(/\s+/g, ' ').trim(); }

  // Same language convention as appshell.js's EN()/money(): read window.skLang when it
  // exists, default to Arabic otherwise. Guarded so this stays callable from node:test,
  // where `window` is undefined.
  function isEN() {
    return typeof window !== 'undefined' && !!(window.skLang && window.skLang.get() === 'en');
  }

  /* One formatter per language, reused: toLocaleString() builds a new
     Intl.NumberFormat on every call, and the shop prices hundreds of cards. */
  var FMT = {};
  function money(n) {
    var v = Number(n);
    if (!isFinite(v)) return '';
    var loc = isEN() ? 'en-EG' : 'ar-EG';
    if (!FMT[loc]) { try { FMT[loc] = new Intl.NumberFormat(loc, { maximumFractionDigits: 0 }); } catch (e) { return v.toLocaleString(loc, { maximumFractionDigits: 0 }); } }
    return FMT[loc].format(v);
  }

  // MUST keep every class nav.js/prefs.js query.
  //
  // The href is the site's OWN product page, not p.url — p.url is the Ecwid
  // storefront ("https://sadko-test.company.site/products/…"), and hrefing it
  // sent every shopper out of the site the moment they clicked a product. The
  // product page renders the same Ecwid data inside the site's own UI.
  //
  // This is why nav.js's enhanceCategoryCards() had to stop resolving a card's
  // product by URL pathname: with an internal href every lookup missed, so
  // add-to-cart silently disappeared from every card. It reads data-id now.
  // Same convention as nav.js's translateCategoryPage(): in EN the title runs
  // through the rule-based catalog translator (specs/teasers exist only in
  // Arabic, so the teaser is hidden rather than mistranslated), and the buy
  // label gets an English default. Guarded so this stays callable from
  // node:test, where window/skCatalogI18n do not exist.
  function translateForEN(s) {
    try {
      if (typeof window !== 'undefined' && window.skCatalogI18n && window.skCatalogI18n.translateTitle) {
        return window.skCatalogI18n.translateTitle(s);
      }
    } catch (e) {}
    return s;
  }

  // The 30 /category/*.html pages sit one level down, everything else at the
  // site root — the same test appshell.js:14 makes. Guarded like isEN() above,
  // so every renderer here stays callable from node --test where there is no
  // location.
  function root() {
    try {
      if (typeof location !== 'undefined' && /\/category\//.test(location.pathname)) return '../';
    } catch (e) {}
    return '';
  }

  // p.url (Ecwid's own storefront page) is the LAST resort, for a catalogue
  // entry with no id. It should not happen — the mapper marks such a product
  // incomplete — but a card with a dead '#' would be worse than one that
  // reaches Ecwid.
  function productHref(p) {
    if (p && p.id != null && p.id !== '') return root() + 'product.html?id=' + encodeURIComponent(p.id);
    return (p && p.url) || '#';
  }

  function card(p, opts) {
    opts = opts || {};
    var href = opts.href || productHref(p);
    var en = isEN();
    var title = en ? translateForEN(clean(p.title)) : clean(p.title);
    var teaser = clean(p.description).slice(0, 120);
    var img = p.image
      ? '<img loading="lazy" decoding="async" src="' + esc(p.thumb || p.image) + '" alt="' + esc(title) + '">'   /* ~800 px rendition when Ecwid gave one; a card is ~360 px */
      : '<span class="card__noimg" aria-hidden="true"></span>';
    // The arrow said "this leaves the site", which it no longer does.
    var buyLabel = opts.buyLabel || (en ? 'View product' : 'اعرض المنتج');

    // ---- availability -------------------------------------------------
    // Ecwid reports stock; the July seed catalogue did not. A product with no
    // inStock field is therefore treated as available, so behaviour with the
    // flag off is unchanged. Out of stock is SHOWN, never hidden — hiding it
    // would understate the range SADKO carries — but it is never offered for
    // sale, because the shop cannot ship it.
    var out = p.inStock === false;
    var soldOut = en ? 'Out of stock' : 'غير متوفر حالياً';

    // ---- a real was-price ---------------------------------------------
    // Only a staff-entered compareToPrice ABOVE the current price survives.
    // The mapper already nulls stale ones; re-checking here means the card
    // cannot claim a discount even if bad data reaches it.
    var was = Number(p.compareToPrice);
    var now = Number(p.price);
    var hasWas = isFinite(was) && isFinite(now) && was > now && was > 0;
    var offPct = hasWas ? Math.round((was - now) / was * 100) : 0;

    return '<article class="card" data-id="' + esc(p.id) + '" data-cat="' + esc(p.categoryId) + '"' +
      (out ? ' data-stock="out"' : '') + '>' +
      // The badge is the product's Ecwid ribbon ("عرض", "جديد"), set from the
      // admin portal. Only what staff wrote is shown; nothing is inferred.
      '<a class="card__imgwrap" href="' + esc(href) + '">' + img +
        (p.badge ? '<span class="card__badge">' + esc(String(p.badge).slice(0, 40)) + '</span>' : '') + '</a>' +
      '<div class="card__body">' +
        '<h3 class="card__title">' + esc(title) + '</h3>' +
        '<p class="card__teaser"' + (en ? ' hidden' : '') + '>' + esc(teaser) + '</p>' +
        // The price sits on its OWN line, above the actions. It used to share
        // .card__row with the buy link — and nav.js's enhanceCategoryCards() then
        // appended "Details" and "Add to cart" into that same flex row, so four
        // controls fought over ~306px: "Details & size" was squeezed to 65px (three
        // wrapped lines) and "Add to cart" to 49px (four). .card__row is now the
        // action block ALONE, which is also the element nav.js appends into.
        // The line may wrap to fit a narrow card, so the only break opportunity is
        // the ordinary space before .card__deal:   keeps an amount with its
        // currency, and the was-price with its saving.
        '<span class="card__price">' + money(p.price) + ' <small>' + esc(opts.currency || (en ? 'EGP' : 'جنيه')) + '</small>' +
          (hasWas ? ' <span class="card__deal"><s class="card__was">' + money(was) + '</s> <em class="card__off">-' + offPct + '%</em></span>' : '') +
        '</span>' +
        '<div class="card__row">' +
          (out
            ? '<span class="card__soldout">' + esc(soldOut) + '</span>'
            : '<a class="card__buy" href="' + esc(href) + '">' + esc(buyLabel) + '</a>') +
        '</div>' +
      '</div>' +
    '</article>';
  }

  function categoryTile(c) {
    // The picture is the category's Ecwid image, set from the admin portal's
    // Shop page screen. No image, no request: the tile stays text-only.
    return '<a class="ctile' + (c.image ? ' ctile--img' : '') + '" href="' + esc(c.href) + '">' +
      (c.image ? '<img class="ctile__img" src="' + esc(c.thumb || c.image) + '" alt="" loading="lazy" decoding="async">' : '') +
      '<span class="ctile__name">' + esc(c.name) + '</span>' +
      '<span class="ctile__count">' + esc(String(c.count)) + '</span></a>';
  }

  // Circular brand tile, the "shop by brand" pattern big retailers use. If a logo
  // file exists at assets/img/brands/<key>.(png|svg) it is shown; if it 404s the
  // <img> removes itself and the wordmark underneath shows through, so the row
  // looks deliberate whether or not the logos have been supplied yet. We ship no
  // third-party logo files — see assets/img/brands/README.md.
  // `i` arrives free from `brands.map(brandTile)`. The brand row sits high on the
  // page — on a phone it is the first band under the search box — and the first
  // few marks are on screen the moment it renders, so lazy-loading them only buys
  // a pop-in. The tiles past the visible three (the phone strip shows three and
  // swipes for the rest) keep loading lazily, which is where lazy actually pays.
  function brandTile(b, i) {
    var logo = b.logo
      ? '<img class="btile__logo" src="' + esc(b.logo) + '" alt="" decoding="async"' +
        ((i || 0) < 4 ? '' : ' loading="lazy"') +
        ' onerror="this.parentNode.classList.add(\'btile__mark--nologo\');this.remove()">'
      : '';
    return '<a class="btile" href="' + esc(b.href) + '" title="' + esc(b.name) + '">' +
      '<span class="btile__mark' + (logo ? '' : ' btile__mark--nologo') + '">' + logo +
        '<span class="btile__word">' + esc(b.name) + '</span></span>' +
      '<span class="btile__name">' + esc(b.name) + '</span>' +
      '<span class="btile__count">' + esc(String(b.count)) + '</span></a>';
  }

  // Contract: `bands` entries must be caller-built {key, label?, href} objects —
  // NOT raw PRICE_BANDS entries. shop-core's PRICE_BANDS is {key,min,max} with no
  // href, so passing it directly is not sufficient input on its own; Tasks 8/9
  // map each PRICE_BANDS entry through a bandHref() helper (adding a live href)
  // before calling this. `labels` is a parallel array of display strings, applied
  // by index — a band's own .label (if present) is not read here. If an entry's
  // .href is absent, esc(undefined) resolves to '' and the anchor renders
  // href="" rather than throwing; see the priceBands tests for that behaviour.
  function priceBands(bands, labels) {
    return '<div class="bands">' + bands.map(function (b, i) {
      return '<a class="band" href="' + esc(b.href) + '">' + esc(labels[i]) + '</a>';
    }).join('') + '</div>';
  }

  function rail(title, products, moreHref, labels) {
    if (!products || !products.length) return '';
    // The default follows the page language (same isEN() convention as card()'s buy
    // label and currency). A caller-supplied labels.more still wins, so the existing
    // overrides in shop.js/product.js behave exactly as before.
    var moreLabel = (labels && labels.more) || (isEN() ? 'See all' : 'عرض الكل');
    var en = isEN();
    // The arrows are PHYSICAL, not logical: "<" always sits on the left and moves
    // the strip leftwards, ">" always on the right, in Arabic and in English. A
    // reader reaches for the arrow on the side they want to travel towards; that
    // instinct does not flip with the script. The labels do flip, since a screen
    // reader announces them.
    var arrows =
      '<button type="button" class="rail__nav rail__nav--l" data-rail="-1" aria-label="' +
        esc(en ? 'Scroll left' : 'حرّك لليسار') + '"><i aria-hidden="true">‹</i></button>' +
      '<button type="button" class="rail__nav rail__nav--r" data-rail="1" aria-label="' +
        esc(en ? 'Scroll right' : 'حرّك لليمين') + '"><i aria-hidden="true">›</i></button>';
    return '<section class="rail">' +
      '<div class="rail__head"><h2 class="rail__title">' + esc(title) + '</h2>' +
      (moreHref ? '<a class="rail__more" href="' + esc(moreHref) + '">' + esc(moreLabel) + '</a>' : '') +
      '</div>' +
      '<div class="rail__slider">' +
        '<div class="rail__track">' +
          products.map(function (p) { return card(p, {}); }).join('') +
        '</div>' + arrows +
      '</div></section>';
  }

  // ---- rail arrows -------------------------------------------------------
  // Called from afterGrid(), so both surfaces that render rails (the shop hub and
  // the product page) get this without either having to know about it.
  //
  // RTL is the whole reason this is not two lines. `scrollLeft` runs 0..max
  // left-to-right in LTR, but 0..-max in RTL (negative going left) in every
  // current engine, so a hardcoded delta scrolls the wrong way in one of the two
  // languages. Everything below is expressed in a normalised 0..max "distance
  // from the visual left edge" and converted at the boundary.
  function wireRails(rootEl) {
    if (typeof document === 'undefined') return;
    var scope = rootEl && rootEl.querySelectorAll ? rootEl : document;
    /* First measurement of every rail, batched: all reads, then all writes, in
       one frame. Measuring each rail right after the previous one toggled its
       classes forced a full page layout per rail (profiled: ~1 s of the shop's
       load on a throttled phone). */
    var railBatch = [];
    requestAnimationFrame(function () {
      var vals = railBatch.map(function (r) { return r.read(); });
      railBatch.forEach(function (r, i) { r.write(vals[i]); });
    });
    [].slice.call(scope.querySelectorAll('.rail__slider')).forEach(function (slider) {
      if (slider.__skRail) return;      // afterGrid re-runs on every render
      slider.__skRail = true;
      var track = slider.querySelector('.rail__track');
      if (!track) return;

      var rtl = function () {
        return window.getComputedStyle(track).direction === 'rtl';
      };
      // distance from the visual left edge, always 0..max
      var pos = function () { return rtl() ? track.scrollWidth - track.clientWidth + track.scrollLeft : track.scrollLeft; };
      var max = function () { return track.scrollWidth - track.clientWidth; };
      // Animated by hand rather than with behavior:'smooth', for two reasons:
      // it honours prefers-reduced-motion explicitly, and it drives scrollLeft
      // directly, which behaves identically whichever sign convention the engine
      // uses for an RTL container (0..max one way, 0..-max the other).
      var anim = null;
      var to = function (x) {
        var m = max();
        var target = Math.max(0, Math.min(m, x));
        var from = pos();
        if (anim) { cancelAnimationFrame(anim); anim = null; }
        var reduce = false;
        try { reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches; } catch (e) {}
        var set = function (p) { track.scrollLeft = rtl() ? p - m : p; };
        if (reduce || from === target) { set(target); sync(); return; }
        var t0 = 0, dur = 320;
        var tick = function (now) {
          if (!t0) t0 = now;
          var k = Math.min(1, (now - t0) / dur);
          var e = k < 0.5 ? 2 * k * k : 1 - Math.pow(-2 * k + 2, 2) / 2;   // easeInOutQuad
          set(from + (target - from) * e);
          if (k < 1) anim = requestAnimationFrame(tick); else { anim = null; sync(); }
        };
        anim = requestAnimationFrame(tick);
      };
      // one card plus its gap, so a click lands the next card on the edge
      var step = function () {
        var c = track.querySelector('.card');
        var gap = parseFloat(window.getComputedStyle(track).columnGap || '16') || 16;
        return c ? c.getBoundingClientRect().width + gap : Math.round(track.clientWidth * 0.8);
      };

      // Read and write split, so the first pass over ALL rails can read every
      // rail's layout before any of them writes (see railBatch below).
      function read() { return { m: max(), p: pos() }; }
      function write(v) {
        // Nothing to scroll (a short rail): hide the arrows rather than show two
        // dead controls.
        slider.classList.toggle('rail__slider--static', v.m < 4);
        slider.querySelector('.rail__nav--l').disabled = v.p <= 1;
        slider.querySelector('.rail__nav--r').disabled = v.p >= v.m - 1;
      }
      function sync() { write(read()); }

      slider.addEventListener('click', function (ev) {
        var b = ev.target.closest('[data-rail]');
        if (!b) return;
        to(pos() + parseInt(b.getAttribute('data-rail'), 10) * step());
      });
      track.addEventListener('scroll', sync, { passive: true });
      window.addEventListener('resize', sync);
      railBatch.push({ read: read, write: write });
      // Cards arrive from an async catalogue fetch, so the first measurement can
      // predate them; re-measure once they have landed.
      setTimeout(sync, 400);
      setTimeout(sync, 1500);
    });
  }

  function facets(state, data, L) {
    var cats = data.cats.map(function (c) {
      var on = String(state.cat) === String(c.id);
      return '<label class="facet__row"><input type="radio" name="cat" value="' + esc(c.id) + '"' +
        (on ? ' checked' : '') + '><span>' + esc(c.name) + '</span><b>' + esc(String(c.count)) + '</b></label>';
    }).join('');
    var brands = data.brands.map(function (b) {
      var on = state.brands.indexOf(b.key) >= 0;
      return '<label class="facet__row"><input type="checkbox" name="brand" value="' + esc(b.key) + '"' +
        (on ? ' checked' : '') + '><span>' + esc(b.name) + '</span><b>' + esc(String(b.count)) + '</b></label>';
    }).join('');
    var bands = data.bands.map(function (b) {
      return '<a class="facet__band" href="' + esc(b.href) + '">' + esc(b.label) + '</a>';
    }).join('');
    return '<form class="facets" id="facets">' +
      '<fieldset class="facet"><legend>' + esc(L.cats) + '</legend>' + cats + '</fieldset>' +
      '<fieldset class="facet"><legend>' + esc(L.brands) + '</legend>' + brands + '</fieldset>' +
      '<fieldset class="facet"><legend>' + esc(L.price) + '</legend>' + bands +
        '<div class="facet__range"><input type="number" name="min" min="0" value="' + (state.min == null ? '' : esc(state.min)) + '">' +
        '<input type="number" name="max" min="0" value="' + (state.max == null ? '' : esc(state.max)) + '"></div>' +
      '</fieldset>' +
      '<button type="button" class="facet__clear" id="facetClear">' + esc(L.clear) + '</button>' +
    '</form>';
  }

  // Default sort-option labels in BOTH languages, keyed by shop-core's SORTS value
  // (not by array position) so a caller-supplied `labels.sorts` map can override any
  // subset without needing to know option order. The language is picked by isEN(),
  // the same convention card()/rail() use, so a page that supplies no `sorts` map
  // still renders a correct <select> in English.
  var DEFAULT_SORT_LABELS = {
    ar: {
      'default': 'الترتيب الافتراضى',
      'price-asc': 'السعر: من الأقل للأعلى',
      'price-desc': 'السعر: من الأعلى للأقل',
      'newest': 'الأحدث',
      'best': 'الأكثر مبيعاً'
    },
    en: {
      'default': 'Default order',
      'price-asc': 'Price: low to high',
      'price-desc': 'Price: high to low',
      'newest': 'Newest',
      'best': 'Best sellers'
    }
  };

  // Search is a first-class browse control (spec S7), not a URL you have to know
  // how to type. Bilingual defaults follow the same isEN() convention as every
  // other default in this module, and a caller may override them through
  // L.search. The input is deliberately id="q"/name="q": that is the parameter
  // shop-core.parseState()/stateToSearch() already round-trip, so the URL stays
  // the single source of truth for the search term exactly as it is for every
  // other facet.
  var DEFAULT_SEARCH_LABELS = {
    ar: { placeholder: 'ابحث فى منتجات صادكو…', label: 'ابحث فى المنتجات', submit: 'بحث' },
    en: { placeholder: 'Search SADKO products…', label: 'Search products', submit: 'Search' }
  };

  function searchBox(value, L) {
    var d = DEFAULT_SEARCH_LABELS[isEN() ? 'en' : 'ar'];
    var lab = (L && L.search) || {};
    /* The input is a combobox: it owns a listbox of suggestions that shop.js
       fills as the shopper types. The ARIA wiring is here rather than added by
       script so the control is never briefly a plain text field for a screen
       reader — `aria-expanded` is the only part that changes at runtime. */
    return '<form class="ssearch" role="search" id="searchForm">' +
      '<input type="search" class="ssearch__input" id="q" name="q" autocomplete="off"' +
        ' role="combobox" aria-expanded="false" aria-controls="qPop" aria-autocomplete="list"' +
        ' value="' + esc(value == null ? '' : value) + '"' +
        ' placeholder="' + esc(lab.placeholder || d.placeholder) + '"' +
        ' aria-label="' + esc(lab.label || d.label) + '">' +
      '<button type="submit" class="ssearch__btn">' + esc(lab.submit || d.submit) + '</button>' +
      '<div class="ssearch__pop" id="qPop" role="listbox" hidden' +
        ' aria-label="' + esc(lab.label || d.label) + '"></div>' +
    '</form>';
  }

  /* One suggestion row. `kind` decides the leading chip, because "ثلاجات" as an
     AISLE and "ثلاجة كريازى 625 لتر" as a PRODUCT are different offers and a list
     that renders them identically makes the shopper read every line to find out
     which is which.
     The matched run of text is emphasised, but only when it can be located in the
     RAW label: matching happens on normalised text (harakat stripped, ة→ه), whose
     offsets do not always map back onto the original string, and a highlight that
     lands one character out is worse than none. */
  var SUGGEST_KIND_LABEL = {
    ar: { cat: 'قسم', brand: 'ماركة', product: 'منتج', all: 'ابحث عن' },
    en: { cat: 'Category', brand: 'Brand', product: 'Product', all: 'Search for' }
  };
  function mark(label, raw) {
    // clean() first, for the same reason card() does: 193 of the 471 catalogue
    // titles carry entities as LITERAL text ("علوى&nbsp;11&nbsp;ك"), and a
    // suggestion row that prints "&nbsp;" is unreadable.
    var text = clean(label);
    var needle = String(raw == null ? '' : raw).trim();
    if (!needle) return esc(text);
    var at = text.toLowerCase().indexOf(needle.toLowerCase());
    if (at < 0) return esc(text);
    return esc(text.slice(0, at)) + '<b>' + esc(text.slice(at, at + needle.length)) + '</b>' +
           esc(text.slice(at + needle.length));
  }
  function suggestList(items, raw, L) {
    if (!items || !items.length) return '';
    var kinds = SUGGEST_KIND_LABEL[isEN() ? 'en' : 'ar'];
    var lab = (L && L.suggest) || {};
    return items.map(function (it, i) {
      var count = (it.count != null && it.kind !== 'all')
        ? '<em class="sgt__n">' + esc(String(it.count)) + '</em>' : '';
      return '<button type="button" class="sgt" role="option" aria-selected="false"' +
          ' id="sgt-' + i + '" data-i="' + i + '">' +
        '<span class="sgt__kind sgt__kind--' + esc(it.kind) + '">' +
          esc((lab[it.kind] || kinds[it.kind] || '')) + '</span>' +
        '<span class="sgt__label">' + mark(it.label, raw) + '</span>' + count +
      '</button>';
    }).join('');
  }

  // ---- advertising ------------------------------------------------------
  // Every ad is REAL SADKO campaign artwork taken from the company's own homepage
  // (see data/promos.json for the source and capture date). The message is baked
  // into each image in Arabic, so the markup deliberately renders the artwork and
  // nothing else — overlaying our own headline on top would print the same words
  // twice. The transcribed text becomes the accessible name instead.
  // The caller passes promos already run through shop-core's localizePromos(), so
  // `alt` and `title` are in the page's language by the time they arrive here.
  function adAlt(x) { return x.alt || x.title || ''; }

  function adFigure(x, cls) {
    if (!x || !x.image) return '';
    return '<a class="' + cls + '" href="' + esc(x.href || '#') + '">' +
      '<img src="' + esc(x.image) + '" alt="' + esc(adAlt(x)) + '" loading="lazy" decoding="async">' +
    '</a>';
  }

  // The hero sits INSIDE the page container (it is not full-bleed): the rest of the
  // shop is capped at the same width, and an ad that breaks that line reads as a
  // takeover rather than as part of the page. shop.js owns the rotation timer.
  // Renders the banners it is HANDED. It used to also drop anything whose
  // `slot` was not 'hero', which quietly made this the second place deciding what
  // may be advertised — and the two disagreed the moment a category page started
  // choosing its own banners by category and artwork shape rather than by slot:
  // shop.js selected the air-conditioner campaign for the air-conditioner page,
  // and this filter threw it away because promos.json files that campaign under
  // slot 'slot'. Selection belongs to the caller (shop.js's adsFor); this only
  // still drops promos with no artwork, which it cannot render at all.
  function adHero(promos) {
    var items = (promos || []).filter(function (x) { return x && x.image; });
    if (!items.length) return '';
    var en = isEN();
    var many = items.length > 1;
    var dots = many ? '<div class="shero__dots" role="tablist" aria-label="' +
      esc(en ? 'Choose a banner' : 'اختر لافتة') + '">' + items.map(function (x, i) {
        return '<button type="button" class="shero__dot' + (i === 0 ? ' is-on' : '') + '"' +
          ' role="tab" data-go="' + i + '" aria-selected="' + (i === 0 ? 'true' : 'false') + '"' +
          ' aria-label="' + esc((en ? 'Banner ' : 'لافتة ') + (i + 1)) + '"></button>';
      }).join('') + '</div>' : '';
    var arrows = many
      ? '<button type="button" class="shero__nav shero__nav--prev" data-step="-1" aria-label="' +
          esc(en ? 'Previous banner' : 'اللافتة السابقة') + '"><i aria-hidden="true">‹</i></button>' +
        '<button type="button" class="shero__nav shero__nav--next" data-step="1" aria-label="' +
          esc(en ? 'Next banner' : 'اللافتة التالية') + '"><i aria-hidden="true">›</i></button>'
      : '';
    return '<section class="shero" id="heroStrap" aria-roledescription="carousel" aria-label="' +
        esc(en ? 'Offers' : 'عروض') + '">' +
      '<div class="shero__slides">' + items.map(function (x, i) {
        return '<a class="shero__slide' + (i === 0 ? ' is-on' : '') + '" href="' + esc(x.href || '#') + '"' +
          ' role="group" aria-roledescription="slide" aria-label="' + esc(adAlt(x)) + '"' +
          (i === 0 ? '' : ' aria-hidden="true" tabindex="-1"') + '>' +
          '<img src="' + esc(x.image) + '" alt="' + esc(adAlt(x)) + '"' +
            (i === 0 ? ' fetchpriority="high"' : ' loading="lazy"') + ' decoding="async">' +
        '</a>';
      }).join('') + '</div>' + arrows + dots +
    '</section>';
  }

  // One interleaved ad block. `layout` is 'duo' (two side by side) or 'solo' (one
  // wide). Called repeatedly down the page with different slices of the promo list,
  // so a shopper meets a new ad every screen or so instead of one banner up top.
  // Layouts: 'solo' — one wide banner across the container, the shape the hero
  // uses; 'grid' — the square tiles in one full-width row, so four pieces of
  // square artwork read as a deliberate block rather than two oversized panels;
  // 'duo' — a centred pair, kept for a promos.json with only two tiles left.
  function adSlot(promos, layout) {
    var items = (promos || []).filter(function (x) { return x && x.image; });
    if (!items.length) return '';
    var kind = (layout === 'solo' || layout === 'grid') ? layout : 'duo';
    var cls = 'sband sband--' + kind;
    return '<div class="' + cls + '">' +
      items.map(function (x) { return adFigure(x, 'sband__ad'); }).join('') +
    '</div>';
  }

  // ---- advanced search panel --------------------------------------------
  // The text box plus the filters a shopper would otherwise have to run a search
  // first to reach. Every option is built from LIVE catalogue data passed in by
  // the caller — no hardcoded category or brand lists.
  function advancedSearch(state, data, L) {
    var en = isEN();
    var s = state || {};
    var d = data || {};
    var opt = function (list, sel, blank) {
      return '<option value="">' + esc(blank) + '</option>' + (list || []).map(function (o) {
        return '<option value="' + esc(o.value) + '"' + (String(sel) === String(o.value) ? ' selected' : '') +
          '>' + esc(o.label) + (o.count != null ? ' (' + o.count + ')' : '') + '</option>';
      }).join('');
    };
    return '<section class="asearch">' +
      searchBox(s.q || '', L) +
      '<details class="asearch__more"' + (s.cat || s.min != null || s.max != null || (s.brands && s.brands.length) ? ' open' : '') + '>' +
        '<summary class="asearch__toggle">' + esc(en ? 'Advanced search' : 'بحث متقدم') + '</summary>' +
        '<div class="asearch__grid">' +
          '<label class="asearch__f"><span>' + esc(en ? 'Category' : 'الفئة') + '</span>' +
            '<select id="asCat">' + opt(d.cats, s.cat, en ? 'All categories' : 'كل الفئات') + '</select></label>' +
          '<label class="asearch__f"><span>' + esc(en ? 'Brand' : 'الماركة') + '</span>' +
            '<select id="asBrand">' + opt(d.brands, (s.brands || [])[0], en ? 'All brands' : 'كل الماركات') + '</select></label>' +
          '<label class="asearch__f"><span>' + esc(en ? 'Price from' : 'السعر من') + '</span>' +
            '<input type="number" id="asMin" inputmode="numeric" min="0" step="100" value="' + (s.min != null ? esc(s.min) : '') + '"></label>' +
          '<label class="asearch__f"><span>' + esc(en ? 'Price to' : 'السعر إلى') + '</span>' +
            '<input type="number" id="asMax" inputmode="numeric" min="0" step="100" value="' + (s.max != null ? esc(s.max) : '') + '"></label>' +
          '<label class="asearch__f"><span>' + esc(en ? 'Sort' : 'الترتيب') + '</span>' +
            '<select id="asSort">' + (d.sorts || []).map(function (o) {
              return '<option value="' + esc(o.value) + '"' + (s.sort === o.value ? ' selected' : '') + '>' + esc(o.label) + '</option>';
            }).join('') + '</select></label>' +
          '<div class="asearch__go">' +
            '<button type="button" class="btn btn--teal btn--sm" id="asApply">' + esc(en ? 'Search' : 'ابحث') + '</button>' +
            '<button type="button" class="btn btn--quiet btn--sm" id="asReset">' + esc(en ? 'Reset' : 'مسح') + '</button>' +
          '</div>' +
        '</div>' +
        '<p class="asearch__hint">' + esc(en
          ? 'Tips: type two words to require both · "in quotes" for an exact phrase · -word to exclude · English and Arabic both work.'
          : 'إرشادات: اكتب كلمتين ليظهر ما يجمع بينهما · "بين علامتى تنصيص" للعبارة بنصها · -كلمة لاستبعادها · ويعمل بالعربية والإنجليزية.') + '</p>' +
      '</details>' +
    '</section>';
  }

  function toolbar(state, total, L) {
    var sortLabels = (L && L.sorts) || {};
    var fallback = DEFAULT_SORT_LABELS[isEN() ? 'en' : 'ar'];
    var keys = (L && L.sortKeys) || ['default', 'price-asc', 'price-desc'];
    return '<div class="stoolbar">' +
      searchBox(state && state.q, L) +
      '<span class="stoolbar__count">' + esc(L.count(total)) + '</span>' +
      '<select class="stoolbar__sort" id="sortSel">' + keys.map(function (k) {
        var label = sortLabels[k] || fallback[k];
        return '<option value="' + k + '"' + (state.sort === k ? ' selected' : '') + '>' + esc(label) + '</option>';
      }).join('') + '</select></div>';
  }

  // Spec S7: numbered on desktop, but on <=860px "prev / صفحة N من M / next".
  // 20 numbered pills measured 347x130 on a 393px phone — three rows of thumb-sized
  // targets. ONE markup emits both forms and storefront.css shows the right one per
  // breakpoint, so there is still a single pagination mechanism (no infinite scroll,
  // no second code path that can disagree about which page you are on).
  var DEFAULT_PAGER_LABELS = {
    ar: { prev: 'السابق', next: 'التالى', status: function (p, n) { return 'صفحة ' + p + ' من ' + n; } },
    en: { prev: 'Previous', next: 'Next', status: function (p, n) { return 'Page ' + p + ' of ' + n; } }
  };

  function pager(page, pages, hrefFor, L) {
    if (pages <= 1) return '';
    var d = DEFAULT_PAGER_LABELS[isEN() ? 'en' : 'ar'];
    var lab = (L && L.pager) || {};
    function step(kind, target, label, live) {
      var cls = 'pager__step pager__step--' + kind;
      return live
        ? '<a class="' + cls + '" rel="' + kind + '" href="' + esc(hrefFor(target)) + '">' + esc(label) + '</a>'
        : '<span class="' + cls + ' is-off" aria-disabled="true">' + esc(label) + '</span>';
    }
    var out = [];
    for (var i = 1; i <= pages; i++) {
      out.push(i === page
        ? '<span class="pager__pg" aria-current="page">' + i + '</span>'
        : '<a class="pager__pg" href="' + esc(hrefFor(i)) + '">' + i + '</a>');
    }
    return '<nav class="pager">' +
      step('prev', page - 1, lab.prev || d.prev, page > 1) +
      '<span class="pager__status">' + esc((lab.status || d.status)(page, pages)) + '</span>' +
      '<span class="pager__pgs">' + out.join('') + '</span>' +
      step('next', page + 1, lab.next || d.next, page < pages) +
    '</nav>';
  }

  function breadcrumb(trail) {
    return '<nav class="scrumb">' + trail.map(function (x, i) {
      return i === trail.length - 1
        ? '<span>' + esc(x.label) + '</span>'
        : '<a href="' + esc(x.href) + '">' + esc(x.label) + '</a>';
    }).join(' <i>←</i> ') + '</nav>';
  }

  // Browser-only. After any grid renders, re-run the site-wide card hooks so
  // add-to-cart, the details link and filter-by-my-place appear on new cards.
  // Safe to call repeatedly: nav.js guards on card.__skProduct.
  function afterGrid(rootEl) {
    if (typeof document === 'undefined') return;
    // enhanceCategoryCards() fetches products.json, and only once that resolves
    // does it set card.__skProduct and call nav.js's mountPrefsBar(), which is
    // what actually mounts the bar and runs skPrefs.applyToCards(). Calling
    // applyToCards here as well looked like belt-and-braces but never did
    // anything: it runs before that fetch settles, so every card it sees still
    // has no __skProduct and the filter has nothing to reason about. Removed
    // rather than chained — mountPrefsBar() is the single owner of preference
    // filtering, and it deliberately no-ops where there is no `.grid` (the hub
    // and the PDP rail), which is why those surfaces are never filtered down.
    try { if (window.skNav && window.skNav.enhanceCategoryCards) window.skNav.enhanceCategoryCards(); } catch (e) {}
    try { wireRails(rootEl); } catch (e) {}
  }

  return { esc: esc, productHref: productHref, clean: clean, money: money, translateForEN: translateForEN, card: card, categoryTile: categoryTile, brandTile: brandTile, priceBands: priceBands, rail: rail, facets: facets, searchBox: searchBox, suggestList: suggestList, adHero: adHero, adSlot: adSlot, advancedSearch: advancedSearch, toolbar: toolbar, pager: pager, breadcrumb: breadcrumb, afterGrid: afterGrid, wireRails: wireRails };
});
