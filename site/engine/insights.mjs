/* ============================================================================
   SADKO "Products & lost sales": turns raw counts into something to act on.
   Pure functions: numbers from engine/analytics.mjs, products from the
   catalogue mirror. Nothing here reads a database.
   ========================================================================== */
export const LOOKED_AT = 20;          // fewer viewers than this says nothing yet

const median = a => { if (!a.length) return null; const s = [...a].sort((x, y) => x - y), m = s.length >> 1; return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2; };
/* Some Ecwid names carry HTML codes; the page escapes text, so they would show as written. */
export const cleanName = s => String(s || '').replace(/&nbsp;|&#160;/g, ' ').replace(/&quot;/g, '"').replace(/&amp;/g, '&').replace(/\s+/g, ' ').trim() || null;
export const outOf = p => !!p && (p.inStock === false || (p.stockTracked === true && Number(p.quantity) <= 0));

/* What can be checked about a product people look at and do not buy. Codes, so
   the page words them in either language. */
export function reasonsToCheck(p, middlePrice) {
  if (!p) return ['gone'];
  const out = [];
  if (p.enabled === false) out.push('hidden');
  if (outOf(p)) out.push('stock');
  const pics = Array.isArray(p.images) ? p.images.length : p.image ? 1 : 0;
  if (!pics) out.push('nophoto'); else if (pics === 1) out.push('onephoto');
  if (String(p.description || '').trim().length < 80) out.push('details');
  if (middlePrice && p.price > middlePrice * 1.25) out.push('price');
  return out;
}

/* raw = analytics.products(days); catalogue = every product, hidden ones too */
export function productInsights(raw, catalogue) {
  const by = new Map((catalogue || []).map(p => [String(p.id), p]));
  const prices = new Map();
  for (const p of by.values()) if (p.enabled !== false && p.price > 0 && p.categoryId) {
    if (!prices.has(p.categoryId)) prices.set(p.categoryId, []);
    prices.get(p.categoryId).push(p.price);
  }
  const middle = id => { const a = prices.get(id); return a && a.length >= 4 ? median(a) : null; };
  const sum = k => raw.rows.reduce((n, r) => n + (r[k] || 0), 0);
  const cartRate = sum('view') ? sum('add_to_cart') / sum('view') : 0;
  const rows = raw.rows.map(r => {
    const p = by.get(String(r.id));
    // many looked, nobody bought, and it goes in the cart less than half as often as the shop does overall
    const stuck = r.view >= LOOKED_AT && !r.orders && (!r.add_to_cart || r.add_to_cart / r.view < cartRate / 2);
    return { id: r.id, title: p ? cleanName(p.title) : null, image: p ? p.thumb || p.image || '' : '', price: p ? p.price : null, out: outOf(p), hidden: !p || p.enabled === false,
      views: r.view, saves: r.save, carts: r.add_to_cart, orders: r.orders, units: r.units, revenue: r.revenue,
      stuck, check: stuck ? reasonsToCheck(p, middle(p && p.categoryId)) : [] };
  });
  // carts that were filled and never became an order, at today's prices
  const left = { n: 0, value: 0, atCheckout: 0 }, items = new Map();
  for (const c of raw.leftCarts) {
    let v = 0;
    for (const i of c.items) {
      const p = by.get(String(i.id)), worth = p && p.price > 0 ? p.price * i.qty : 0; v += worth;
      const it = items.get(i.id) || { id: i.id, title: p ? cleanName(p.title) : null, n: 0, value: 0 }; it.n++; it.value += worth; items.set(i.id, it);
    }
    left.n++; left.value += v; if (c.checkout) left.atCheckout++;
  }
  left.value = Math.round(left.value);
  left.items = [...items.values()].sort((a, b) => b.n - a.n || b.value - a.value).slice(0, 10);
  return { days: raw.days, totals: raw.totals, prev: raw.prev, rows, left, reasons: raw.reasons, notes: raw.notes };
}
