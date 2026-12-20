/* ============================================================================
   Which home markers have nothing to sell (window.skMarkerStock)
   ----------------------------------------------------------------------------
   Owner's rule (2026-12-20): a marker on an appliance the store has no
   products for is NOT shown. It used to open the "coming soon" page, or a
   shop page that then bounced there, which reads as a broken promise.

   A marker's link is one of:
     soon?c=<key> / soon?cat=…   nothing stocked by definition -> hidden
     "" or "#"                   goes nowhere -> hidden
     shop?cat=<id>[&q=word] /
     category/<id>               hidden when the shop would list 0 products
                                 for it (same filter shop.js uses: category
                                 plus its sub-categories, narrowed by q)
     anything else               left alone

   Loaded as a classic script in the browser and required by the Node tests,
   like shop-core.js. Pure: the caller supplies the catalogue.
   ========================================================================== */
(function (root, factory) {
  var api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (typeof window !== 'undefined') window.skMarkerStock = api;
})(this, function () {
  'use strict';

  /* Parse a marker href into what it points at. Leading "./", "/" and a
     ".html" suffix are tolerated, since saved copies have used each. */
  function linkOf(href) {
    var s = String(href || '').trim().replace(/^\.?\//, '');
    var c = /^category\/(\d{1,20})(?:\.html)?$/.exec(s);
    if (c) return { kind: 'shop', cat: c[1], q: '' };
    var m = /^([a-z-]+)(?:\.html)?(?:\?(.*))?$/i.exec(s);
    if (!m) return null;
    var page = m[1].toLowerCase();
    var params = {};
    (m[2] || '').split('&').forEach(function (kv) {
      if (!kv) return;
      var i = kv.indexOf('=');
      var k = i < 0 ? kv : kv.slice(0, i), v = i < 0 ? '' : kv.slice(i + 1);
      try { params[decodeURIComponent(k)] = decodeURIComponent(v.replace(/\+/g, ' ')); } catch (e) { params[k] = v; }
    });
    if (page === 'soon') return { kind: 'soon' };
    if (page === 'shop' && params.cat) return { kind: 'shop', cat: String(params.cat), q: params.q || '' };
    return null;
  }

  /* Known to be empty without looking at the catalogue: a soon link, or no
     link at all (an empty href or a bare "#" goes nowhere, so no marker). */
  function emptyByLink(href) {
    var raw = String(href == null ? '' : href).trim();
    if (!raw || raw === '#') return true;
    var l = linkOf(raw);
    return !!(l && l.kind === 'soon');
  }

  /* How many products the shop would list for this link, or null when the
     link is not a shop link. core = shop-core (window.skShopCore). */
  function countFor(href, products, cats, core, trTitle) {
    var l = linkOf(href);
    if (!l || l.kind !== 'shop') return null;
    var state = { cat: l.cat, q: l.q, brands: [], min: null, max: null,
                  catSet: core.catFamily(l.cat, cats || []) };
    return core.filter(products || [], state, null, trTitle).length;
  }

  /* Every marker (by section id + its stable Arabic key) with nothing to
     sell. With no catalogue (failed load) only the soon links count, so a
     network hiccup never wipes the markers off the house. */
  function emptyMarkers(sections, products, cats, core, trTitle) {
    var out = [];
    var haveCatalogue = !!(products && products.length && core);
    (sections || []).forEach(function (s) {
      (s.hotspots || []).forEach(function (h) {
        var empty = emptyByLink(h.href);
        if (!empty && haveCatalogue) empty = countFor(h.href, products, cats, core, trTitle) === 0;
        if (empty) out.push({ section: s.id, key: String(h._ar || h.label || '').trim(), href: h.href });
      });
    });
    return out;
  }

  return { linkOf: linkOf, emptyByLink: emptyByLink, countFor: countFor, emptyMarkers: emptyMarkers };
});
