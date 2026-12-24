/* ============================================================================
   SADKO marketing tags + traffic measurement (window.skTags).
   ----------------------------------------------------------------------------
   Loaded on every public page by nav.js. It does four things:

   1. Asks for cookie consent once (Arabic / English bar), as Egypt's data
      protection law expects. The choice is kept in localStorage.
   2. Loads Google Analytics 4 in Consent Mode v2: until the visitor accepts,
      GA4 sets no cookies and sends only anonymous pings. Microsoft Clarity
      (heatmaps, recordings) loads only after the visitor accepts.
      Both ids come from the server (/api/tags); an id not set = tool off.
   3. Records one "visit" per browser session in SADKO's own analytics, with
      where the visitor came from (utm tags, ad click ids, or the referring
      site), so the admin "Traffic & sales" page can show orders by source.
      Anonymous: a random visitor id, no personal data, no cookies.
   4. Turns the shop's own events into GA4 ecommerce events and funnel steps.
      Pages queue them with  (window.skEvQ = window.skEvQ || []).push([name, detail])
      so none is lost if this file loads after the page fires them:
        view_item       {id,title,price,category,brand}
        add_to_cart     {product:{id,title,price}, qty}
        begin_checkout  {items,value}
        purchase        {ref,value,items,shipping,coupon}
      plus hotline / WhatsApp / social clicks and shop searches.
   Dependency-free. Never throws into the page.
   ========================================================================== */
(function () {
  'use strict';
  if (window.skTags) return;
  var CONSENT_KEY = 'sadko-consent';           // 'granted' | 'denied'
  var VID_KEY = 'sadko-vid';                    // shared with track.js
  var VISIT_KEY = 'sadko-visit-sent';           // sessionStorage: one visit per session
  var CURRENCY = 'EGP';

  function ls(k, v) { try { if (v === undefined) return localStorage.getItem(k); localStorage.setItem(k, v); } catch (e) { return null; } }
  function ss(k, v) { try { if (v === undefined) return sessionStorage.getItem(k); sessionStorage.setItem(k, v); } catch (e) { return null; } }
  function EN() { return ls('sadko-lang') === 'en'; }
  function t(ar, en) { return EN() ? en : ar; }
  function vid() {
    var v = ls(VID_KEY);
    if (!v) { v = 'v' + Date.now().toString(36) + Math.random().toString(36).slice(2, 10); ls(VID_KEY, v); }
    return v;
  }

  /* ---- SADKO's own funnel beacons (/api/track) ---- */
  function beacon(type, productId, meta) {
    var body = { type: type, vid: vid() };
    if (productId != null) body.productId = String(productId);
    if (meta) body.meta = meta;
    var json = JSON.stringify(body);
    try { if (navigator.sendBeacon && navigator.sendBeacon('/api/track', new Blob([json], { type: 'application/json' }))) return; } catch (e) {}
    try { fetch('/api/track', { method: 'POST', headers: { 'content-type': 'application/json' }, body: json, keepalive: true, credentials: 'same-origin' }); } catch (e) {}
  }

  /* ---- where this visit came from ---- */
  var SEARCH = /(^|\.)(google|bing|yahoo|duckduckgo|yandex|baidu|ecosia|ask)\./;
  var SOCIAL = /(^|\.)(facebook\.com|fb\.com|instagram\.com|t\.co|x\.com|twitter\.com|tiktok\.com|youtube\.com|linkedin\.com|lnkd\.in|snapchat\.com|pinterest\.|whatsapp\.com|wa\.me|telegram\.|t\.me)/;
  var AI = /(^|\.)(chatgpt\.com|openai\.com|perplexity\.ai|claude\.ai|gemini\.google\.com|copilot\.microsoft\.com)$/;
  function sourceOf(loc, referrer) {
    var q = new URLSearchParams(loc.search || '');
    var cut = function (s) { return s ? String(s).toLowerCase().slice(0, 60) : ''; };
    var out = { src: cut(q.get('utm_source')), med: cut(q.get('utm_medium')), cmp: cut(q.get('utm_campaign')) };
    if (!out.src) {
      if (q.get('gclid') || q.get('gbraid') || q.get('wbraid')) { out.src = 'google'; out.med = out.med || 'cpc'; }
      else if (q.get('msclkid')) { out.src = 'bing'; out.med = out.med || 'cpc'; }
      else if (q.get('ttclid')) { out.src = 'tiktok'; out.med = out.med || 'cpc'; }
      else if (q.get('fbclid')) { out.src = 'facebook'; out.med = out.med || 'social'; }
    }
    if (!out.src) {
      var host = '';
      try { host = referrer ? new URL(referrer).hostname.replace(/^www\./, '').toLowerCase() : ''; } catch (e) {}
      var own = String(loc.hostname || '').replace(/^www\./, '').toLowerCase();
      if (!host || host === own) { out.src = 'direct'; out.med = 'none'; }
      else if (AI.test(host)) { out.src = host.split('.').slice(-2, -1)[0] || host; out.med = 'ai'; }
      else if (SEARCH.test(host)) { out.src = (host.match(SEARCH) || [])[2] || host; out.med = 'organic'; }
      else if (SOCIAL.test(host)) {
        var s = host.replace(/^(l|lm|m|web|mobile)\./, '');
        out.src = /facebook|fb\.com/.test(s) ? 'facebook' : /instagram/.test(s) ? 'instagram' : /t\.co|x\.com|twitter/.test(s) ? 'x'
          : /whatsapp|wa\.me/.test(s) ? 'whatsapp' : s.split('.')[0];
        out.med = 'social';
      }
      else { out.src = host.slice(0, 60); out.med = 'referral'; }
    }
    if (!out.med) out.med = 'none';
    var id = q.get('id');
    out.land = (loc.pathname || '/') + (id ? '?id=' + String(id).slice(0, 20) : '');
    if (!out.cmp) delete out.cmp;
    return out;
  }

  /* ---- Google Analytics 4 (Consent Mode v2) ---- */
  var GA = null, CLARITY = null, clarityLoaded = false;
  window.dataLayer = window.dataLayer || [];
  function gtag() { window.dataLayer.push(arguments); }
  function consentState() { return ls(CONSENT_KEY); }
  function grantedObj(on) {
    // the bar asks only about measuring visits, so advertising stays denied
    return { analytics_storage: on ? 'granted' : 'denied', ad_storage: 'denied', ad_user_data: 'denied', ad_personalization: 'denied' };
  }
  function loadScript(src) {
    var s = document.createElement('script'); s.async = true; s.src = src;
    document.head.appendChild(s);
  }
  function startGA(id) {
    GA = id;
    gtag('consent', 'default', Object.assign(grantedObj(consentState() === 'granted'), { wait_for_update: 500 }));
    gtag('set', 'ads_data_redaction', true);
    gtag('js', new Date());
    gtag('config', id, { currency: CURRENCY });
    loadScript('https://www.googletagmanager.com/gtag/js?id=' + encodeURIComponent(id));
  }
  function startClarity() {
    if (!CLARITY || clarityLoaded || consentState() !== 'granted') return;
    // hide all page text in recordings (names, phones, addresses), whatever the
    // masking mode in the Clarity project says; set before Clarity loads
    document.documentElement.setAttribute('data-clarity-mask', 'true');
    if (document.body) document.body.setAttribute('data-clarity-mask', 'true');
    clarityLoaded = true;
    window.clarity = window.clarity || function () { (window.clarity.q = window.clarity.q || []).push(arguments); };
    loadScript('https://www.clarity.ms/tag/' + encodeURIComponent(CLARITY));
  }
  /* Events wait until /api/tags has answered, then go to GA4 if it is on. */
  var READY = false, PENDING = [];
  function ga(name, params) {
    if (!READY) { PENDING.push([name, params]); return; }
    if (GA) gtag('event', name, params || {});
  }
  function flush() { READY = true; var q = PENDING; PENDING = []; q.forEach(function (x) { ga(x[0], x[1]); }); }

  /* ---- consent bar ---- */
  function setConsent(on) {
    ls(CONSENT_KEY, on ? 'granted' : 'denied');
    if (GA) gtag('consent', 'update', grantedObj(on));
    if (on) startClarity();
    else if (clarityLoaded && window.clarity) { try { window.clarity('consent', false); } catch (e) {} }
    var bar = document.getElementById('skConsent');
    if (bar) bar.remove();
  }
  function showConsent() {
    if (document.getElementById('skConsent') || !document.body) return;
    var bar = document.createElement('div');
    bar.id = 'skConsent';
    bar.setAttribute('role', 'dialog');
    bar.setAttribute('aria-label', t('ملفات تعريف الارتباط', 'Cookies'));
    bar.dir = EN() ? 'ltr' : 'rtl';
    bar.style.cssText = 'position:fixed;inset-inline:12px;bottom:12px;z-index:2147483000;max-width:640px;margin-inline:auto;' +
      'background:#fff;color:#1d2a2c;border:1px solid rgba(0,0,0,.12);border-radius:14px;box-shadow:0 10px 30px rgba(0,0,0,.18);' +
      'padding:14px 16px;font:500 14px/1.6 Cairo,system-ui,sans-serif;display:flex;flex-wrap:wrap;gap:10px;align-items:center';
    var btn = 'border-radius:10px;padding:8px 16px;font:700 14px Cairo,system-ui,sans-serif;cursor:pointer;';
    bar.innerHTML = '<p style="margin:0;flex:1 1 260px">' +
      t('نستخدم ملفات تعريف الارتباط لقياس زيارات الموقع وتحسين تجربتك. ', 'We use cookies to measure visits and improve the site. ') +
      '<a href="/privacy.html" style="color:#2E7E88;text-decoration:underline">' + t('سياسة الخصوصية', 'Privacy policy') + '</a></p>' +
      '<div style="display:flex;gap:8px">' +
      '<button type="button" data-c="1" style="' + btn + 'background:#2E7E88;color:#fff;border:0">' + t('موافق', 'Accept') + '</button>' +
      '<button type="button" data-c="0" style="' + btn + 'background:transparent;color:#1d2a2c;border:1px solid rgba(0,0,0,.25)">' + t('رفض', 'Decline') + '</button></div>';
    bar.addEventListener('click', function (e) {
      var b = e.target.closest && e.target.closest('button[data-c]');
      if (b) setConsent(b.getAttribute('data-c') === '1');
    });
    document.body.appendChild(bar);
  }

  /* ---- shop events -> GA4 + funnel ---- */
  function item(p, qty) {
    var it = { item_id: String(p.id), item_name: String(p.title || p.name || p.id).slice(0, 100) };
    if (p.price != null && !isNaN(+p.price)) it.price = +p.price;
    if (qty || p.qty) it.quantity = +(qty || p.qty) || 1;
    if (p.category) it.item_category = String(p.category).slice(0, 100);
    if (p.brand) it.item_brand = String(p.brand).slice(0, 100);
    return it;
  }
  function sumOf(items) { return (items || []).reduce(function (n, i) { return n + (+i.price || 0) * (+i.qty || 1); }, 0); }
  var HANDLERS = {};
  function on(name, fn) { HANDLERS[name] = fn; }
  function handle(entry) {
    try { var fn = entry && HANDLERS[entry[0]]; if (fn) fn(entry[1] || {}); } catch (x) {}
  }

  on('view_item', function (p) {
    if (!p.id) return;
    beacon('view', p.id);
    ga('view_item', { currency: CURRENCY, value: +p.price || 0, items: [item(p)] });
  });
  on('add_to_cart', function (d) {
    var p = d.product || d; if (!p || !p.id) return;
    var qty = +d.qty || 1;
    beacon('add_to_cart', p.id, { qty: qty });
    ga('add_to_cart', { currency: CURRENCY, value: (+p.price || 0) * qty, items: [item(p, qty)] });
  });
  on('begin_checkout', function (d) {
    if (ss('sadko-checkout-sent')) return;          // once per session, not per reload
    ss('sadko-checkout-sent', '1');
    beacon('checkout_start');
    ga('begin_checkout', { currency: CURRENCY, value: d.value != null ? +d.value : sumOf(d.items),
                           items: (d.items || []).map(function (i) { return item(i); }) });
  });
  on('purchase', function (d) {
    ss('sadko-checkout-sent', '');
    ga('purchase', { transaction_id: String(d.ref || ''), currency: CURRENCY,
                     value: d.value != null ? +d.value : sumOf(d.items),
                     shipping: +d.shipping || 0, coupon: d.coupon || undefined,
                     items: (d.items || []).map(function (i) { return item(i); }) });
  });

  /* Hotline, WhatsApp and social-profile clicks: the calls a marketer can't
     otherwise see. Delegated, so links added later count too. */
  document.addEventListener('click', function (e) {
    var a = e.target && e.target.closest && e.target.closest('a[href]');
    if (!a) return;
    var href = a.getAttribute('href') || '';
    if (/^tel:/i.test(href)) ga('contact', { method: 'phone', number: href.slice(4).replace(/\s+/g, '') });
    else if (/wa\.me|whatsapp\.com/i.test(href) && !/[?&]text=https?%3A/i.test(href)) ga('contact', { method: 'whatsapp' });
    else if (/facebook\.com\/sharer|twitter\.com\/intent|linkedin\.com\/sharing|wa\.me\/\?text=/i.test(href)) ga('share', { method: (href.match(/facebook|twitter|linkedin|wa\.me/i) || ['other'])[0].toLowerCase(), item_id: location.pathname });
    else if (/(facebook|instagram|youtube|tiktok)\.com\//i.test(href)) ga('social_click', { network: (href.match(/facebook|instagram|youtube|tiktok/i) || [''])[0].toLowerCase() });
  }, true);

  function searchEvent() {
    var q = new URLSearchParams(location.search).get('q');
    if (q && /\/shop(\.html)?$/.test(location.pathname)) ga('search', { search_term: q.slice(0, 100) });
  }

  /* ---- boot ---- */
  /* One visit per session, plus a new one whenever a campaign or ad link is
     opened mid-session, so that ad is credited (the ad link maker's links). */
  function visit() {
    var tagged = /[?&](utm_source|utm_campaign|gclid|gbraid|wbraid|fbclid|ttclid|msclkid)=/i.test(location.search || '');
    if (ss(VISIT_KEY) && !tagged) return;
    ss(VISIT_KEY, '1');
    beacon('visit', null, sourceOf(location, document.referrer));
  }

  window.skTags = {
    sourceOf: sourceOf,
    // lets a page re-open the choice (e.g. a "cookie settings" link)
    openConsent: function () { var b = document.getElementById('skConsent'); if (b) b.remove(); showConsent(); },
    consent: consentState,
  };

  visit();
  /* Replay what the page queued before this file ran, then take new ones live. */
  var early = Array.isArray(window.skEvQ) ? window.skEvQ : [];
  window.skEvQ = { push: function () { for (var i = 0; i < arguments.length; i++) handle(arguments[i]); } };
  early.forEach(handle);
  fetch('/api/tags', { credentials: 'same-origin' }).then(function (r) { return r.ok ? r.json() : {}; }).catch(function () { return {}; })
    .then(function (cfg) {
      cfg = cfg || {};
      CLARITY = cfg.clarity || null;
      if (cfg.ga4) startGA(cfg.ga4);
      startClarity();
      searchEvent();
      flush();
      if ((cfg.ga4 || cfg.clarity) && !consentState()) {
        if (document.body) showConsent(); else document.addEventListener('DOMContentLoaded', showConsent);
      }
    });
})();
