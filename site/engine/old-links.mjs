/* ============================================================================
   Addresses of the old website, sent to the matching page here.

   Google, Facebook posts and customers' own bookmarks still hold them:
     /<name>-p<product id>   /shop/<name>-p<product id>
     /<name>-c<category id>  and a category's bare Arabic name
     a few named pages (/return-policy, /contact-us ...)
   The ids are Ecwid's, so they are the same ones used today. A product no
   longer sold gets null: the "page not found" page is the honest answer.
   ========================================================================== */
const PAGES = {
  'return-policy': '/warranty', 'pages/returns': '/warranty', 'returns': '/warranty', 'warranty-policy': '/warranty',
  'contact-us': '/contact', 'contacts': '/contact', 'contacts/index': '/contact',
  'about-us': '/about', 'about-sadko': '/about', 'stores-location': '/showrooms',
  'shipping-payment-info': '/delivery', 'terms-conditions': '/terms', 'privacy-policy': '/privacy',
  'tv-audio': '/category/38022381', 'search': '/shop',
  'favicon.ico': '/assets/img/sadko-logo-256.png', 'apple-touch-icon.png': '/assets/img/sadko-logo-256.png',
  'apple-touch-icon-precomposed.png': '/assets/img/sadko-logo-256.png',
};
/* only the marks that say where a visitor came from are carried over */
const KEEP = /^(utm_[a-z]+|gclid|fbclid|srsltid)$/;
const norm = s => String(s || '').replace(/[\u064B-\u065F\u0670\u0640]/g, '').replace(/[أإآ]/g, 'ا').replace(/ى/g, 'ي').replace(/ة/g, 'ه').replace(/[-_\s]+/g, ' ').trim();

/* p: the decoded path. data(): { products: Set of ids, categories: [{id,name}] },
   read only when an address looks like an old one. */
export async function oldLink(p, params, data) {
  const path = String(p || '').replace(/^\/+|\/+$/g, '');
  if (!path || /^(api|data|assets|category)\//.test(path)) return null;
  const go = (to, extra = []) => {
    const q = new URLSearchParams(extra);
    for (const [k, v] of params || []) if (KEEP.test(k)) q.append(k, v);
    const s = q.toString(); return to + (s ? '?' + s : '');
  };
  const low = path.toLowerCase();
  if (Object.hasOwn(PAGES, low)) {
    const words = low === 'search' && params ? params.get('q') || params.get('keyword') : '';
    return go(PAGES[low], words ? [['q', words]] : []);
  }
  const last = path.slice(path.lastIndexOf('/') + 1), m = /(?:^|-)([pc])(\d{6,12})$/.exec(last);
  if (m) {
    const d = await data();
    if (m[1] === 'p') return d.products.has(m[2]) ? go('/product', [['id', m[2]]]) : null;
    return d.categories.some(c => String(c.id) === m[2]) ? go('/category/' + m[2]) : null;
  }
  if (/[\u0600-\u06FF]/.test(last)) {
    const want = norm(last), hit = (await data()).categories.filter(c => norm(c.name) === want);
    if (hit.length === 1) return go('/category/' + hit[0].id);
  }
  return null;
}
