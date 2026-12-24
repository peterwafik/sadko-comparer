/* SADKO admin portal: Heat maps (خرائط النقر).
   The real page in a frame, with SADKO's own click and scroll counts drawn over
   it (GET /api/admin/analytics/heat, 'products' permission). Each click was
   stored as "this element, this spot inside it", so it lands on the right thing
   whatever the screen size, and follows it when the page scrolls. */
(function () {
  'use strict';
  const A = window.ADM, t = A.t, esc = A.esc;
  const SIZE = { phone: [390, 780], tablet: [1024, 760], desktop: [1440, 810] };
  const NAMES = {
    '/': ['الصفحة الرئيسية', 'Home page'], '/shop': ['المتجر', 'Shop'], '/product': ['صفحة المنتج (كل المنتجات معاً)', 'Product page (all products together)'],
    '/finder': ['ساعدنى أختار', 'Help me choose'], '/showrooms': ['المعارض', 'Showrooms'], '/contact': ['تواصل معنا', 'Contact'], '/about': ['من نحن', 'About'],
    '/cart': ['السلة', 'Cart'], '/checkout': ['إتمام الطلب', 'Checkout'], '/account': ['الحساب', 'Account'], '/orders': ['الطلبات', 'Orders'], '/saved': ['المحفوظات', 'Saved'],
    '/warranty': ['الضمان', 'Warranty'], '/delivery': ['التوصيل', 'Delivery'], '/privacy': ['الخصوصية', 'Privacy'], '/terms': ['الشروط', 'Terms'], '/care': ['خدمة العملاء', 'Customer care'], '/values': ['قيمنا', 'Our values'], '/soon': ['قريباً', 'Coming soon'],
  };
  A.pageName = p => (NAMES[p] ? t(NAMES[p][0], NAMES[p][1]) : /^\/category\//.test(p) ? t('قسم ', 'Category ') + p.split('/').pop() : p);
  const DEV = { phone: ['موبايل', 'Phone'], tablet: ['تابلت', 'Tablet'], desktop: ['كمبيوتر', 'Computer'] };
  A.deviceName = d => (DEV[d] ? t(DEV[d][0], DEV[d][1]) : d);

  /* blue -> green -> yellow -> red, one colour per strength */
  let RAMP = null;
  function ramp() {
    if (RAMP) return RAMP;
    const c = document.createElement('canvas'); c.width = 256; c.height = 1;
    const x = c.getContext('2d'), g = x.createLinearGradient(0, 0, 256, 0);
    [[0, '#2b5cff'], [0.35, '#13c4d6'], [0.55, '#3ccf4e'], [0.75, '#ffd60a'], [1, '#ff2d2d']].forEach(s => g.addColorStop(s[0], s[1]));
    x.fillStyle = g; x.fillRect(0, 0, 256, 1);
    return (RAMP = x.getImageData(0, 0, 256, 1).data);
  }

  A.page('heatmaps', {
    group: 'top', icon: 'eye', perm: 'products',
    label: ['خرائط النقر', 'Heat maps'],
    sub: ['أين يضغط الزوار فى كل صفحة، وإلى أى مدى ينزلون فيها.', 'Where visitors click on each page, and how far down they go.'],
    async render(el, ctx) {
      const days = +(ctx.query.get('d') || 30);
      const list = await A.api('GET', 'analytics/heat?days=' + days);
      if (ctx.stale()) return;
      if (!list.ok || !list.available) { el.innerHTML = '<div class="note note--warn">' + esc(list.message || t('الخرائط غير متاحة الآن.', 'Heat maps are not available right now.')) + '</div>'; return; }
      const byPage = new Map([['/', 0], ['/shop', 0], ['/product', 0]]);
      (list.pages || []).forEach(p => byPage.set(p.page, (byPage.get(p.page) || 0) + p.n));
      const pages = [...byPage].sort((a, b) => b[1] - a[1]);
      const want = ctx.query.get('p'), page = want && byPage.has(want) ? want : pages[0][0];
      const devs = Object.fromEntries((list.pages || []).filter(p => p.page === page).map(p => [p.dev, p.n]));
      const busiest = Object.entries(devs).sort((a, b) => b[1] - a[1])[0];
      const dev = SIZE[ctx.query.get('v')] ? ctx.query.get('v') : busiest ? busiest[0] : 'phone';
      const mode = ctx.query.get('m') === 'scroll' ? 'scroll' : 'click';
      const go = o => { const q = new URLSearchParams(Object.assign({ d: days, p: page, v: dev, m: mode }, o)); location.hash = '#/heatmaps?' + q; };
      const link = (o, on, label) => '<a class="btn btn--sm ' + (on ? 'btn--primary' : 'btn--ghost') + '" style="flex:0 0 auto;width:auto" href="#/heatmaps?' + esc(new URLSearchParams(Object.assign({ d: days, p: page, v: dev, m: mode }, o))) + '">' + esc(label) + '</a>';

      const d = await A.api('GET', 'analytics/heat?days=' + days + '&dev=' + dev + '&page=' + encodeURIComponent(page));
      if (ctx.stale()) return;
      if (!d.ok) { el.innerHTML = '<div class="note note--bad">' + esc(d.message || 'error') + '</div>'; return; }

      el.innerHTML = '<div id="hm"><div class="card"><div style="display:flex;gap:8px;flex-wrap:wrap;align-items:center">' +
          '<select class="input" id="hmPage" style="max-width:320px" aria-label="' + esc(t('الصفحة', 'Page')) + '">' + pages.map(p => '<option value="' + esc(p[0]) + '"' + (p[0] === page ? ' selected' : '') + '>' + esc(A.pageName(p[0])) + ' (' + A.num(p[1]) + ')</option>').join('') + '</select>' +
          Object.keys(DEV).map(k => link({ v: k }, k === dev, A.deviceName(k) + (devs[k] ? ' ' + A.num(devs[k]) : ''))).join('') + '</div>' +
          '<div class="mt8" style="display:flex;gap:8px;flex-wrap:wrap">' + link({ m: 'click' }, mode === 'click', t('أماكن الضغط', 'Clicks')) + link({ m: 'scroll' }, mode === 'scroll', t('عمق النزول', 'Scroll depth')) +
          '<span style="width:12px"></span>' + [[7, '7 أيام', '7 days'], [30, '30 يوماً', '30 days'], [90, '90 يوماً', '90 days'], [180, '6 أشهر', '6 months']].map(p => link({ d: p[0] }, p[0] === days, t(p[1], p[2]))).join('') + '</div></div>' +
        '<div style="display:flex;flex-wrap:wrap;gap:14px;margin-top:14px;align-items:flex-start">' +
          '<div class="card" style="flex:1 1 560px;min-width:0"><p class="small" id="hmInfo" style="margin:0 0 10px"></p>' +
            '<div id="hmBox" style="position:relative;overflow:hidden;border:1px solid var(--line);border-radius:10px;margin-inline:auto;background:#fff" dir="ltr">' +
              '<iframe id="hmFrame" title="' + esc(A.pageName(page)) + '" style="border:0;position:absolute;inset:0 auto auto 0;transform-origin:0 0"></iframe>' +
              '<canvas id="hmCanvas" style="position:absolute;inset:0;pointer-events:none"></canvas></div>' +
            '<div class="small muted mt8" style="display:flex;gap:8px;align-items:center;flex-wrap:wrap">' + (mode === 'click'
              ? esc(t('أقل', 'Fewer')) + '<span dir="ltr" style="width:120px;height:9px;border-radius:9px;background:linear-gradient(90deg,#2b5cff,#13c4d6,#3ccf4e,#ffd60a,#ff2d2d)"></span>' + esc(t('أكثر ضغطاً. حرّك الصفحة داخل الإطار لترى باقى الأماكن.', 'More clicks. Scroll inside the frame to see the rest of the page.'))
              : esc(t('حرّك الصفحة داخل الإطار: الخط يبيّن كم من الزوار وصل إلى هذا العمق.', 'Scroll inside the frame: the lines show how many visitors got that far.'))) + '</div></div>' +
          '<div class="card" style="flex:1 1 280px;min-width:0;margin-top:0"><h2>' + esc(mode === 'click' ? t('الأكثر ضغطاً', 'Most clicked') : t('كم وصلوا؟', 'How many got there?')) + '</h2><div id="hmList"></div></div>' +
        '</div></div>';
      el.querySelector('#hmPage').onchange = e => go({ p: e.target.value, v: '' });
      if (!A.num) return;

      const views = (d.scroll || {}).views || 0;
      el.querySelector('#hmInfo').innerHTML = mode === 'click'
        ? (d.total ? '<b>' + A.num(d.total) + '</b> ' + esc(t('ضغطة على هذه الصفحة من ', 'clicks on this page from ') + A.deviceName(dev)) : esc(t('لا توجد ضغطات مسجلة هنا بعد لهذا الجهاز. تظهر الخريطة وحدها مع أول الزوار.', 'No clicks recorded here yet for this device. The map fills in by itself as visitors come.')))
        : (views ? '<b>' + A.num(views) + '</b> ' + esc(t('مشاهدة لهذه الصفحة', 'views of this page')) : esc(t('لا توجد مشاهدات مسجلة بعد لهذا الجهاز.', 'No views recorded yet for this device.')));

      /* ---- the frame, scaled to fit ---- */
      const box = el.querySelector('#hmBox'), frame = el.querySelector('#hmFrame'), canvas = el.querySelector('#hmCanvas');
      const [W, H] = SIZE[dev];
      let k = 1;
      const fit = () => {
        const room = box.parentElement.clientWidth - 36;
        if (room <= 0) return;
        k = Math.min(1, room / W);
        box.style.width = W * k + 'px'; box.style.height = H * k + 'px';
        frame.style.width = W + 'px'; frame.style.height = H + 'px'; frame.style.transform = 'scale(' + k + ')';
        canvas.width = Math.round(W * k); canvas.height = Math.round(H * k);
      };
      fit();
      const q = page === '/product' ? '?id=' + encodeURIComponent(list.product || '') + '&' : '?';
      frame.src = page + q + 'skheat=1';
      frame.addEventListener('load', () => {
        try {   // look, don't click: a tap must not walk the frame to another page
          frame.contentDocument.addEventListener('click', e => { e.preventDefault(); e.stopPropagation(); }, true);
          frame.contentDocument.addEventListener('submit', e => e.preventDefault(), true);
        } catch (e) {}
      });

      /* ---- finding the clicked elements in the frame ---- */
      const groups = new Map();
      (d.points || []).forEach(p => { if (!groups.has(p.sel)) groups.set(p.sel, []); groups.get(p.sel).push(p); });
      const doc = () => { try { return frame.contentDocument; } catch (e) { return null; } };
      const found = new Map();
      const find = sel => {
        const had = found.get(sel); if (had && had.isConnected) return had;
        const dd = doc(); let n = null;
        try {
          const all = dd ? [...dd.querySelectorAll(sel)] : [];
          n = all.find(shown) || all[0] || null;
        } catch (e) {}
        found.set(sel, n); return n;
      };
      function shown(n) {
        if (!n.getClientRects().length) return false;
        return n.checkVisibility ? n.checkVisibility({ opacityProperty: true, visibilityProperty: true, checkOpacity: true, checkVisibilityCSS: true }) : true;
      }
      const nameOf = (n, sel) => {
        // only a control or a short label names itself; a big area is just an area
        const big = n && !n.matches('a,button,input,select,textarea,label,summary,[role=button]') && (n.innerText || '').trim().length > 40;
        const s = n && !big && ((n.getAttribute('aria-label') || '').trim() || (n.innerText || '').trim() || (n.getAttribute('title') || '').trim() || (n.getAttribute('placeholder') || '').trim() || ((n.querySelector && n.querySelector('img[alt]')) || { alt: '' }).alt);
        if (s) return s.replace(/\s+/g, ' ').slice(0, 60);
        const h = /a\[href="([^"]+)"\]/.exec(sel); if (h) return h[1];
        if (page === '/' && /world/.test(sel)) return t('مكان فى صورة الغرفة', 'A spot in the room picture');
        return /^html|^body/.test(sel) || !n ? t('مكان فى الصفحة', 'A spot on the page') : t('صورة أو مساحة', 'A picture or empty area');
      };

      function paint() {
        const dd = doc(), g = canvas.getContext('2d'); g.clearRect(0, 0, canvas.width, canvas.height);
        if (!dd || !dd.documentElement) return;
        if (mode === 'scroll') {
          if (!views) return;
          const full = dd.documentElement.scrollHeight, top = frame.contentWindow.scrollY;
          let from = 0;
          (d.scroll.reach || []).forEach(r => {
            const y0 = (full * from / 100 - top) * k, y1 = (full * r.at / 100 - top) * k; from = r.at;
            if (y1 < 0 || y0 > canvas.height) return;
            const i = Math.round(r.pct * 2.55) * 4, c = ramp();
            g.fillStyle = 'rgba(' + c[i] + ',' + c[i + 1] + ',' + c[i + 2] + ',.22)'; g.fillRect(0, y0, canvas.width, y1 - y0);
            g.fillStyle = 'rgba(16,40,44,.86)'; g.fillRect(8, y1 - 26, 62, 21);
            g.fillStyle = '#fff'; g.font = '700 13px Cairo,sans-serif'; g.fillText(r.pct + '%', 16, y1 - 11);
          });
          return;
        }
        const pts = [];
        groups.forEach((ps, sel) => {
          const n = find(sel); if (!n || !shown(n)) return;
          const r = n.getBoundingClientRect();
          ps.forEach(p => { const x = (r.left + r.width * (p.x + 12) / 1000) * k, y = (r.top + r.height * (p.y + 12) / 1000) * k; if (x > -40 && y > -40 && x < canvas.width + 40 && y < canvas.height + 40) pts.push([x, y, p.n]); });
        });
        if (!pts.length) return;
        const max = Math.max(...(d.points || []).map(p => p.n)), R = Math.max(14, 30 * Math.sqrt(k));
        pts.forEach(p => {
          const a = 0.22 + 0.68 * Math.sqrt(p[2] / max), gr = g.createRadialGradient(p[0], p[1], 0, p[0], p[1], R);
          gr.addColorStop(0, 'rgba(0,0,0,' + a + ')'); gr.addColorStop(1, 'rgba(0,0,0,0)');
          g.fillStyle = gr; g.fillRect(p[0] - R, p[1] - R, R * 2, R * 2);
        });
        const im = g.getImageData(0, 0, canvas.width, canvas.height), px = im.data, c = ramp();
        for (let i = 0; i < px.length; i += 4) { const v = px[i + 3]; if (!v) continue; px[i] = c[v * 4]; px[i + 1] = c[v * 4 + 1]; px[i + 2] = c[v * 4 + 2]; px[i + 3] = Math.min(215, 40 + v); }
        g.putImageData(im, 0, 0);
      }

      /* ---- the list beside it ---- */
      const listEl = el.querySelector('#hmList');
      function paintList() {
        if (mode === 'scroll') {
          listEl.innerHTML = views ? '<table class="tbl"><tbody>' + d.scroll.reach.map(r => '<tr><td>' + (r.at === 100 ? esc(t('آخر الصفحة', 'The very end')) : r.at + '%') + '</td><td style="width:60%"><div style="background:var(--line-2);border-radius:6px"><div style="background:#2E7E88;height:9px;border-radius:6px;width:' + r.pct + '%"></div></div></td><td class="num">' + r.pct + '%</td></tr>').join('') + '</tbody></table>' : '<p class="muted small">' + esc(t('لا توجد بيانات بعد.', 'No data yet.')) + '</p>';
          return;
        }
        const rows = new Map(); let hidden = 0;
        (d.elements || []).forEach(e => {
          const n = find(e.sel); if (!n || !n.getClientRects().length) hidden += e.n;
          const name = nameOf(n, e.sel), r = rows.get(name) || { name, n: 0, rage: 0, sel: e.sel }; r.n += e.n; r.rage += e.rage || 0; rows.set(name, r);
        });
        const top = [...rows.values()].sort((a, b) => b.n - a.n).slice(0, 15);
        listEl.innerHTML = top.length ? '<table class="tbl"><tbody>' + top.map((r, i) => '<tr class="click" data-i="' + i + '"><td>' + esc(r.name) + (r.rage ? ' <span class="chip chip--warn">' + esc(t('ضغط متكرر ', 'Repeated ') + A.num(r.rage)) + '</span>' : '') + '</td><td class="num"><b>' + A.num(r.n) + '</b></td><td class="num muted">' + Math.round(r.n / d.total * 100) + '%</td></tr>').join('') + '</tbody></table>' +
          '<p class="small muted mt8">' + esc(t('اضغط على سطر لتنتقل إلى مكانه. «ضغط متكرر» يعنى أن الزائر ضغط بسرعة عدة مرات، وغالباً توقع شيئاً لم يحدث.', 'Click a row to jump to it. "Repeated" means a visitor clicked several times quickly, usually expecting something that did not happen.')) +
          (hidden ? ' ' + esc(t('منها ' + A.num(hidden) + ' على قوائم أو نوافذ مغلقة الآن، أو أشياء لم تعد فى الصفحة، فلا تظهر على الصورة.', A.num(hidden) + ' of them were on menus or pop-ups that are closed now, or things no longer on the page, so they are not on the picture.')) : '') + '</p>'
          : '<p class="muted small">' + esc(t('لا توجد بيانات بعد.', 'No data yet.')) + '</p>';
        listEl.querySelectorAll('[data-i]').forEach(tr => { tr.onclick = () => { const n = find(top[+tr.dataset.i].sel); if (n) n.scrollIntoView({ block: 'center', behavior: 'smooth' }); }; });
      }
      paintList();

      /* the page inside moves (scroll, animation, late content): repaint gently */
      let n = 0;
      const timer = setInterval(() => {
        if (!canvas.isConnected) { clearInterval(timer); window.removeEventListener('resize', fit); return; }
        if (document.visibilityState !== 'visible') return;
        paint();
        if (++n % 15 === 0 && n < 120) { found.clear(); paintList(); }
      }, 120);
      window.addEventListener('resize', fit);
    },
  });
})();
