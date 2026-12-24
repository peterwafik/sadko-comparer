import { DatabaseSync } from 'node:sqlite';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
const SITE = 'https://sadko-group.com', LOGO = SITE + '/assets/img/sadko-logo-256.png';
const DB = path.join(path.dirname(fileURLToPath(import.meta.url)), 'data', 'ecwid.db');
const AD = new Set(['210712261', '210720756']);
const SO = '<scr' + 'ipt type="application/ld+json">', SC = '</scr' + 'ipt>';
const LK = '<li' + 'nk rel=', STO = '<sty' + 'le>', STC = '</sty' + 'le>';
const SHARE = encodeURIComponent(SITE + '/');
const HOME_TEXT = [
 '<h2>صادكو جروب: أجهزة منزلية كهربائية لمنزلك بالكامل</h2>',
 '<p>صادكو جروب تبيع الأجهزة المنزلية الكهربائية فى مصر منذ ١٩٨٦. ',
 'على موقع صادكو جروب تجد أجهزة منزلك بالكامل فى مكان واحد: ',
 'ثلاجات نو فروست وديفروست، فريزرات أفقية ورأسية، أفران وبوتاجازات ٤ و٥ شعلة وأفران كهربائية، ',
 'غسالات ملابس وغسالات أطباق، تكييفات هواء، سخانات مياه بالغاز والكهرباء، تليفزيونات، ',
 'مبردات مياه، مراوح ومبردات هواء، وأجهزة منزلية صغيرة مثل المكانس والمكاوى ',
 'والخلاطات والقلايات وماكينات القهوة والميكروويف.</p>',
 '<p>كل الأسعار على موقع صادكو جروب بالجنيه المصرى ومحدّثة باستمرار، ',
 'مع التوصيل داخل مصر وإمكانية التقسيط. تقدر تتصفح المنتجات حسب القسم، ',
 'أو تقارن بين الموديلات، أو تستخدم صفحة ساعدنى أختار ',
 'لتعرف أنسب جهاز لمساحة منزلك واستخدامك وميزانيتك.</p>',
 '<p>وفى صادكو جروب تقدر كمان تتجوّل داخل منزل صادكو، جولة تفاعلية بين غرف منزل كامل ',
 'تشوف فيها الأجهزة المنزلية الكهربائية فى مكانها الطبيعى قبل ما تختار، ',
 'من المطبخ لغرفة الغسيل لغرفة المعيشة.</p>',
 '<p>خبرة صادكو جروب منذ ١٩٨٦ فى الأجهزة المنزلية الكهربائية معناها إنك تلاقى الجهاز المناسب ',
 'بالسعر المناسب وخدمة عملاء تتابع معاك بعد الشراء. ',
 'لأى سؤال عن منتج أو طلب أو توصيل أو تقسيط، كلّم الخط الساخن 19140 أو زور صفحة خدمة العملاء.</p>',
 '<p>شارك صادكو جروب: ',
 '<a href="https://www.facebook.com/sharer/sharer.php?u=' + SHARE + '" rel="noopener">فيسبوك</a> - ',
 '<a href="https://wa.me/?text=' + SHARE + '" rel="noopener">واتساب</a> - ',
 '<a href="https://twitter.com/intent/tweet?url=' + SHARE + '" rel="noopener">إكس</a> - ',
 '<a href="https://www.linkedin.com/sharing/share-offsite/?url=' + SHARE + '" rel="noopener">لينكدإن</a></p>'
].join('');
let cache = null, at = 0;
function load() {
  if (cache && Date.now() - at < 600000) return cache;
  const d = new DatabaseSync(DB, { readOnly: true });
  try {
    const P = new Map(), C = new Map();
    for (const r of d.prepare('SELECT id, data_json FROM s18028328_products').all()) {
      const j = JSON.parse(r.data_json);
      if (j.enabled === false || (j.categoryIds || []).some(i => AD.has(String(i)))) continue;
      P.set(String(r.id), j);
    }
    for (const r of d.prepare('SELECT id, data_json FROM s18028328_categories').all()) {
      const j = JSON.parse(r.data_json);
      if (j.enabled === false || AD.has(String(r.id))) continue;
      C.set(String(r.id), j);
    }
    cache = { P, C }; at = Date.now();
  } finally { d.close(); }
  return cache;
}
const ESC = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ESC[c]);
const strip = s => String(s ?? '').replace(/<[^>]*>/g, ' ').replace(/&nbsp;/g, ' ').replace(/\s+/g, ' ').trim();
const ld = o => SO + JSON.stringify(o).replace(/</g, '\\u003c') + SC;
const priceOf = j => (j.price != null && isFinite(Number(j.price))) ? Math.round(Number(j.price)) : null;
const fmt = n => n.toLocaleString('ar-EG');
const clip = (t, n = 158) => {
  t = String(t); if (t.length <= n) return t;
  const c = t.slice(0, n); const i = c.lastIndexOf(' ');
  return (i > 80 ? c.slice(0, i) : c).replace(/[،,:\s-]+$/, '') + '…';
};
const meta = (k, v, attr = 'property') => '<meta ' + attr + '="' + k + '" content="' + esc(v) + '">';
function head(html, { title, desc, url, image, type, extra }) {
  const h = html.replace(/<title>[\s\S]*?<\/title>/i, '').replace(/<meta\s+name=["']description["'][^>]*>/ig, '');
  desc = clip(desc);
  const tags = [
    '<title>' + esc(title) + '</title>',
    meta('description', desc, 'name'),
    LK + '"canonical" href="' + esc(url) + '">',
    meta('og:site_name', 'صادكو جروب'),
    meta('og:locale', 'ar_EG'),
    meta('og:type', type),
    meta('og:title', title),
    meta('og:description', desc),
    meta('og:url', url),
    meta('og:image', image),
    meta('twitter:card', 'summary_large_image', 'name'),
    meta('twitter:title', title, 'name'),
    meta('twitter:description', desc, 'name'),
    meta('twitter:image', image, 'name'),
    LK + '"apple-touch-icon" href="' + LOGO + '">',
    STO + '#ssr-seo{position:absolute!important;width:1px;height:1px;overflow:hidden;clip:rect(0 0 0 0);white-space:nowrap}' + STC,
    extra || ''
  ].join('\n');
  return /<\/head>/i.test(h) ? h.replace(/<\/head>/i, tags + '\n</head>') : h;
}
const body = (h, sec) => h.replace(/<body(\s[^>]*)?>/i, m => m + '<section id="ssr-seo" aria-hidden="true">' + sec + '</section>');
function product(html, id) {
  const { P, C } = load(); const j = P.get(id); if (!j) return null;
  const name = strip(j.title || j.name), pr = priceOf(j), url = SITE + '/product?id=' + encodeURIComponent(id);
  const cat = (j.categoryIds || []).map(String).map(c => [c, C.get(c)]).find(x => x[1]);
  const about = strip(j.description).slice(0, 400), img = j.image || LOGO;
  const desc = name + (pr != null ? ' بسعر ' + fmt(pr) + ' جنيه' : '') + ' من صادكو جروب، مع التوصيل داخل مصر والتقسيط.';
  const sku = j.sku && !String(j.sku).includes('~') ? String(j.sku) : undefined;
  const offers = pr != null ? {
    '@type': 'Offer', price: pr, priceCurrency: 'EGP', url,
    seller: { '@type': 'Organization', name: 'SADKO Group' },
    ...(typeof j.inStock === 'boolean' ? { availability: 'https://schema.org/' + (j.inStock ? 'InStock' : 'OutOfStock') } : {})
  } : undefined;
  const extra = ld({
      '@context': 'https://schema.org', '@type': 'Product', name, image: [img], description: about || name, sku,
      brand: j.brand ? { '@type': 'Brand', name: strip(j.brand) } : undefined, url, offers }) +
    (cat ? ld({ '@context': 'https://schema.org', '@type': 'BreadcrumbList', itemListElement: [
      { '@type': 'ListItem', position: 1, name: 'الرئيسية', item: SITE + '/' },
      { '@type': 'ListItem', position: 2, name: strip(cat[1].name), item: SITE + '/category/' + cat[0] },
      { '@type': 'ListItem', position: 3, name, item: url }] }) : '');
  return body(head(html, { title: name + ' | صادكو جروب', desc, url, image: img, type: 'product', extra }),
    '<h1>' + esc(name) + '</h1>' +
    (pr != null ? '<p>السعر: ' + esc(fmt(pr)) + ' جنيه</p>' : '') +
    (about ? '<p>' + esc(about) + '</p>' : '') +
    (cat ? '<p><a href="/category/' + esc(cat[0]) + '">' + esc(strip(cat[1].name)) + '</a></p>' : '') +
    '<p><a href="/shop">كل منتجات صادكو</a></p>');
}
function category(html, id) {
  const { P, C } = load(); const c = C.get(id); if (!c) return null;
  const ids = new Set([id]); for (const [k, v] of C) if (String(v.parentId) === id) ids.add(k);
  const items = [...P.entries()].filter(([, j]) => (j.categoryIds || []).some(x => ids.has(String(x))));
  const name = strip(c.name), url = SITE + '/category/' + id, list = items.slice(0, 100);
  const desc = 'تسوّق ' + name + ' من صادكو جروب: ' + items.length + ' منتج بالأسعار بالجنيه المصرى، مع التوصيل داخل مصر والتقسيط.';
  const extra = ld({ '@context': 'https://schema.org', '@type': 'CollectionPage', name, url, mainEntity: {
    '@type': 'ItemList', numberOfItems: items.length,
    itemListElement: list.map(([pid, j], i) => ({ '@type': 'ListItem', position: i + 1, url: SITE + '/product?id=' + pid, name: strip(j.title || j.name) })) } });
  return body(head(html, { title: name + ' | صادكو جروب', desc, url, image: LOGO, type: 'website', extra }),
    '<h1>' + esc(name) + '</h1><p>' + esc(desc) + '</p><ul>' + list.map(([pid, j]) => {
      const pr = priceOf(j);
      return '<li><a href="/product?id=' + esc(pid) + '">' + esc(strip(j.title || j.name)) + '</a>' +
        (pr != null ? ' - ' + esc(fmt(pr)) + ' جنيه' : '') + '</li>';
    }).join('') + '</ul>');
}
const FAQ = [
 ['إيه المنتجات اللى بتبيعها صادكو جروب؟',
  'صادكو جروب بتبيع أجهزة منزلية كهربائية لمنزلك بالكامل: ثلاجات وفريزرات وأفران وبوتاجازات ' +
  'وغسالات ملابس وأطباق وتكييفات وسخانات مياه وتليفزيونات ومبردات ومراوح وأجهزة منزلية صغيرة.'],
 ['الأسعار على الموقع بأى عملة؟', 'كل الأسعار على موقع صادكو جروب بالجنيه المصرى، ومحدّثة من نفس كتالوج المتجر.'],
 ['هل فيه توصيل؟', 'أيوه، صادكو جروب بتوصّل الطلبات داخل مصر. تقدر تطلب أونلاين من الموقع وتتابع طلبك.'],
 ['هل ينفع أشترى بالتقسيط؟', 'أيوه، التقسيط متاح. لمعرفة الخطط المتاحة للمنتج اللى عاجبك كلّم الخط الساخن 19140.'],
 ['مش عارف أختار أى جهاز، أعمل إيه؟',
  'استخدم صفحة ساعدنى أختار على الموقع، أو اتجوّل داخل منزل صادكو وشوف الأجهزة فى مكانها، أو كلّم خدمة العملاء على 19140.'],
 ['صادكو جروب موجودة من إمتى؟', 'صادكو جروب فى مجال الأجهزة المنزلية الكهربائية فى مصر منذ ١٩٨٦.']
];
function home(html) {
  const { P, C } = load();
  const top = [...C.entries()].filter(([, c]) => !c.parentId);
  const kids = id => [...C.entries()].filter(([, c]) => String(c.parentId) === id);
  const featIds = new Set(['195273251', '173607281']);
  const feat = [...P.entries()].filter(([, j]) => (j.categoryIds || []).some(x => featIds.has(String(x)))).slice(0, 40);
  const desc = 'صادكو جروب منذ ١٩٨٦: ثلاجات وغسالات وتكييفات وسخانات وتليفزيونات بالأسعار بالجنيه المصرى، مع التوصيل داخل مصر والتقسيط.';
  const extra = ld({
      '@context': 'https://schema.org', '@type': 'Organization', name: 'SADKO Group', alternateName: 'صادكو جروب', url: SITE + '/',
      logo: LOGO, foundingDate: '1986',
      contactPoint: { '@type': 'ContactPoint', telephone: '19140', contactType: 'customer service', areaServed: 'EG', availableLanguage: ['ar', 'en'] } }) +
    ld({ '@context': 'https://schema.org', '@type': 'WebSite', name: 'صادكو جروب', url: SITE + '/',
      potentialAction: { '@type': 'SearchAction', target: SITE + '/shop?q={search_term_string}', 'query-input': 'required name=search_term_string' } }) +
    ld({ '@context': 'https://schema.org', '@type': 'FAQPage',
      mainEntity: FAQ.map(([q, a]) => ({ '@type': 'Question', name: q, acceptedAnswer: { '@type': 'Answer', text: a } })) });
  const cats = top.map(([id, c]) => {
    const k = kids(id);
    return '<h3><a href="/category/' + esc(id) + '">' + esc(strip(c.name)) + '</a></h3>' +
      (k.length ? '<ul>' + k.map(([kid, kc]) => '<li><a href="/category/' + esc(kid) + '">' + esc(strip(kc.name)) + '</a></li>').join('') + '</ul>' : '');
  }).join('');
  const offers = feat.length ? '<h2>عروض صادكو والأكثر مبيعاً</h2><ul>' + feat.map(([pid, j]) => {
    const pr = priceOf(j);
    return '<li><a href="/product?id=' + esc(pid) + '">' + esc(strip(j.title || j.name)) + '</a>' +
      (pr != null ? ' بسعر ' + esc(fmt(pr)) + ' جنيه' : '') + '</li>';
  }).join('') + '</ul>' : '';
  const faq = '<h2>أسئلة شائعة عن صادكو جروب</h2>' + FAQ.map(([q, a]) => '<h3>' + esc(q) + '</h3><p>' + esc(a) + '</p>').join('');
  return body(head(html, { title: 'صادكو جروب | أجهزة منزلية كهربائية منذ ١٩٨٦ - منزلك بالكامل', desc, url: SITE + '/', image: LOGO, type: 'website', extra }),
    '<h1>صادكو جروب: أجهزة منزلية كهربائية منذ ١٩٨٦</h1><p>' + esc(desc) + '</p>' + HOME_TEXT +
    '<h2>أقسام صادكو جروب</h2>' + cats + offers + faq +
    '<p><a href="/shop">كل المنتجات</a> - <a href="/finder">ساعدنى أختار</a> - <a href="/care">خدمة العملاء</a> - الخط الساخن 19140</p>');
}
export function wrap(handle) {
  return (req, res) => {
    let u; try { u = new URL(req.url, 'http://x'); } catch { return handle(req, res); }
    const kind = (u.pathname === '/' || u.pathname === '/index.html') ? 'home'
      : ((u.pathname === '/product' || u.pathname === '/product.html') && u.searchParams.get('id')) ? 'product'
      : /^\/category\/[^/.]+$/.test(u.pathname) ? 'category' : null;
    if (!kind || req.method !== 'GET') return handle(req, res);
    const chunks = [], end = res.end.bind(res);
    const add = (c, enc) => {
      if (c != null && typeof c !== 'function') chunks.push(Buffer.isBuffer(c) ? c : Buffer.from(c, typeof enc === 'string' ? enc : 'utf8'));
    };
    res.write = (c, enc, cb) => { add(c, enc); const f = typeof enc === 'function' ? enc : cb; if (f) f(); return true; };
    res.end = (c, enc, cb) => {
      add(c, enc); let out = Buffer.concat(chunks);
      try {
        const ct = String(res.getHeader('content-type') || '');
        const fixedLen = res.headersSent && res.getHeader('content-length');
        if (res.statusCode === 200 && ct.includes('text/html') && !res.getHeader('content-encoding') && !fixedLen) {
          const html = out.toString('utf8');
          const r = kind === 'home' ? home(html)
            : kind === 'product' ? product(html, u.searchParams.get('id'))
            : category(html, decodeURIComponent(u.pathname.slice(10)));
          if (r) { out = Buffer.from(r, 'utf8'); res.removeHeader('etag'); if (!res.headersSent) res.setHeader('content-length', out.length); }
        }
      } catch (e) { console.error('[seo-ssr]', e && e.message); }
      return end(out, typeof c === 'function' ? c : typeof enc === 'function' ? enc : cb);
    };
    return handle(req, res);
  };
}
